import json
from datetime import datetime, timedelta, timezone
from uuid import uuid4

from sqlalchemy import select, func
from sqlalchemy.orm import Session

from backend import main
from backend.tests.test_group_chat import app, person


def setup_fund(app, recipient=30, creator=10):
    client, update, login, engine, _ = app
    update({'from': person(30), 'text': '/creategroup'})
    update({'from': person(40), 'text': 'Привет'})
    headers = {tid: login(tid) for tid in (10, 20, 30, 40)}
    with Session(engine) as session:
        ids = {int(user.telegram): user.id for user in session.scalars(select(main.User))}
        gid = session.scalar(select(main.Group.id))
    base = f'/api/groups/{gid}/funds'
    body = {'request_id': str(uuid4()), 'recipient_id': ids[recipient], 'goal': 'Большой набор конструктора', 'target_amount': 12000,
            'deadline': (datetime.now(timezone.utc) + timedelta(days=3)).isoformat()}
    response = client.post(base, headers=headers[creator], json=body)
    assert response.status_code == 200, response.text
    return client, engine, headers, ids, gid, base, body, response.json()


def test_recipient_even_organizer_cannot_see_fund_or_notifications(app):
    client, engine, headers, ids, gid, base, body, fund = setup_fund(app)
    assert client.get(base, headers=headers[30]).json() == []
    hidden = base + '/' + fund['id']
    for method, suffix, payload in [('GET', '', None), ('POST', '/paid', {}), ('POST', '/leave', {'confirm': True}), ('POST', '/invite', {'user_id': ids[20]})]:
        response = client.request(method, hidden + suffix, headers=headers[30], **({'json': payload} if payload is not None else {}))
        assert response.status_code == 404, response.text
        assert response.json()['detail'] == 'Сбор не найден.'
    assert client.get(base + '/not-a-uuid', headers=headers[30]).status_code == 404
    public_group = client.get(f'/api/groups/{gid}', headers=headers[30]).json()
    assert fund['id'] not in json.dumps(public_group)
    forbidden_keys = {'recipient', 'recipient_id', 'creator', 'creator_id', 'pair', 'giver', 'receiver', 'members', 'request_key'}
    for tid in (10, 20, 40):
        item = client.get(base, headers=headers[tid]).json()[0]
        assert not forbidden_keys.intersection(item)
        assert item['left_members'] == [] and item['participants_count'] == 3
        assert person(30)['first_name'] not in json.dumps(item, ensure_ascii=False)
    with Session(engine) as session:
        notices = session.scalars(select(main.Notice).where(main.Notice.kind == 'c')).all()
        assert len(notices) == 3 and all(n.user != ids[30] for n in notices)
    # Retrying a creation is idempotent and does not duplicate invitations.
    again = client.post(base, headers=headers[10], json=body).json()
    assert again['id'] == fund['id']
    with Session(engine) as session:
        assert session.scalar(select(func.count()).select_from(main.GiftFund)) == 1
        assert session.scalar(select(func.count()).select_from(main.Notice).where(main.Notice.kind == 'c')) == 3
    # The client nonce is not a fund ID and is scoped to its creator, avoiding
    # an existence oracle for a recipient trying other users' creation nonces.
    assert fund['id'] != body['request_id']
    other = client.post(base, headers=headers[30], json={**body, 'recipient_id': ids[40]})
    assert other.status_code == 200 and other.json()['id'] != fund['id']


def test_contribution_leave_and_reinvite_are_persistent_and_idempotent(app):
    client, engine, headers, ids, _, base, _, fund = setup_fund(app)
    path = base + '/' + fund['id']
    paid = client.post(path + '/paid', headers=headers[10], json={'amount': 2500.25})
    assert paid.status_code == 200
    assert paid.json()['my_state'] == 'paid' and paid.json()['paid_count'] == 1
    assert paid.json()['contributed_amount'] == 2500.25
    duplicate = client.post(path + '/paid', headers=headers[10], json={'amount': 9999}).json()
    assert duplicate['contributed_amount'] == 2500.25 and duplicate['paid_count'] == 1
    second = client.post(path + '/paid', headers=headers[20], json={'amount': 3000}).json()
    assert second['paid_count'] == 2 and second['contributed_amount'] == 5500.25
    assert client.post(path + '/leave', headers=headers[10], json={'confirm': False}).status_code == 409
    assert client.post(path + '/leave', headers=headers[10], json={'confirm': True}).status_code == 200
    assert client.get(base, headers=headers[10]).json() == []
    assert client.get(path, headers=headers[10]).status_code == 404
    current = client.get(path, headers=headers[20]).json()
    assert current['paid_count'] == 1 and current['participants_count'] == 2
    assert current['contributed_amount'] == 3000
    assert current['left_members'] == [{'id': ids[10], 'name': person(10)['first_name']}]
    # The excluded recipient can never be invited accidentally or by direct API.
    assert client.post(path + '/invite', headers=headers[20], json={'user_id': ids[30]}).status_code == 404
    for _ in range(2):
        assert client.post(path + '/invite', headers=headers[20], json={'user_id': ids[10]}).status_code == 200
    restored = client.get(base, headers=headers[10]).json()[0]
    assert restored['my_state'] == 'invited' and restored['my_amount'] == 0
    assert restored['participants_count'] == 3 and restored['paid_count'] == 1
    with Session(engine) as session:
        assert session.scalar(select(func.count()).select_from(main.GiftFundMember).where(main.GiftFundMember.fund == fund['id'])) == 3
        assert session.scalar(select(func.count()).select_from(main.Notice).where(main.Notice.kind == 'c', main.Notice.user == ids[10])) == 2


def test_matched_recipient_is_resolved_on_server_and_deadline_enforced(app):
    client, engine, headers, _, gid, base, _, _ = setup_fund(app)
    assert client.put(f'/api/groups/{gid}/settings', headers=headers[30], json={'name': 'Друзья', 'budget': 5000, 'draw_at': '2030-12-20T12:00:00Z', 'gift_at': '2030-12-25T12:00:00Z'}).status_code == 200
    assert client.post(f'/api/groups/{gid}/draw', headers=headers[30]).status_code == 200
    body = {'use_my_recipient': True, 'round': 1, 'goal': 'Общий подарок', 'target_amount': 20000, 'deadline': '2030-12-22T12:00:00Z'}
    assert client.post(base, headers=headers[20], json={**body, 'round': 99}).status_code == 409
    result = client.post(base, headers=headers[20], json=body)
    assert result.status_code == 200
    with Session(engine) as session:
        actor = session.scalar(select(main.User).where(main.User.telegram == '20'))
        pair = session.scalar(select(main.Pair).where(main.Pair.group == gid, main.Pair.giver == actor.id))
        created = session.get(main.GiftFund, result.json()['id'])
        assert created.recipient == pair.receiver
        created.deadline = (datetime.now(timezone.utc) - timedelta(minutes=1)).isoformat()
        session.commit()
    path = base + '/' + result.json()['id']
    assert client.post(path + '/paid', headers=headers[20], json={'amount': 2000}).status_code == 409
    assert client.get(path, headers=headers[20]).json()['closed']
    assert client.post(path + '/leave', headers=headers[20], json={'confirm': True}).status_code == 200


def test_group_and_account_cleanup_remove_private_funds(app):
    client, engine, headers, _, gid, _, _, _ = setup_fund(app)
    assert client.delete('/api/me', headers=headers[10]).status_code == 200
    with Session(engine) as session:
        assert session.scalar(select(func.count()).select_from(main.GiftFund)) == 0
        assert session.scalar(select(func.count()).select_from(main.GiftFundMember)) == 0
        assert session.get(main.Group, gid) is not None
    # Create a new fund by a surviving member, then delete only the exchange.
    with Session(engine) as session:
        recipient = session.scalar(select(main.User.id).where(main.User.telegram == '40'))
    assert client.post(f'/api/groups/{gid}/funds', headers=headers[20], json={'recipient_id': recipient, 'goal': 'Сюрприз', 'target_amount': 5000, 'deadline': '2030-12-22T12:00:00Z'}).status_code == 200
    assert client.request('DELETE', f'/api/groups/{gid}', headers=headers[30], json={'confirm': True, 'round': 1}).status_code == 200
    with Session(engine) as session:
        assert session.scalar(select(func.count()).select_from(main.GiftFund)) == 0
        assert session.scalar(select(func.count()).select_from(main.GiftFundMember)) == 0
        assert session.scalar(select(func.count()).select_from(main.User)) == 4


def test_nonmembers_cannot_create_or_inspect_and_removal_cleans_funds(app):
    client, engine, headers, ids, gid, base, body, fund = setup_fund(app)
    _, _, login, _, _ = app
    outsider = login(70)
    assert client.get(base, headers=outsider).status_code == 403
    assert client.post(base, headers=outsider, json=body).status_code == 403
    assert client.get(base + '/' + fund['id'], headers=outsider).status_code == 404
    assert client.post(base, headers=headers[10], json={**body, 'request_id': str(uuid4()), 'recipient_id': ids[10]}).status_code == 422
    assert client.request('DELETE', f'/api/groups/{gid}/members/{ids[10]}', headers=headers[30], json={'confirm': True, 'round': 1}).status_code == 200
    with Session(engine) as session:
        assert session.scalar(select(func.count()).select_from(main.GiftFund)) == 0
        assert session.scalar(select(func.count()).select_from(main.GiftFundMember)) == 0


def test_new_group_members_get_invitation_without_reviving_explicit_exits(app):
    client, _, headers, _, gid, base, _, fund = setup_fund(app)
    _, update, login, _, _ = app
    newcomer = login(70)
    group = client.get(f'/api/groups/{gid}', headers=headers[30]).json()
    assert client.post('/api/groups/join', headers=newcomer, json={'code': group['code']}).status_code == 200
    invited = client.get(base, headers=newcomer).json()
    assert len(invited) == 1 and invited[0]['my_state'] == 'invited'
    path = base + '/' + fund['id']
    assert client.post(path + '/leave', headers=newcomer, json={'confirm': True}).status_code == 200
    update({'from': person(70), 'text': 'Я всё ещё участник чата'})
    assert client.get(base, headers=newcomer).json() == []
    assert client.get(base, headers=headers[30]).json() == []
