from sqlalchemy import select, func
from sqlalchemy.orm import Session

from backend import main
from backend.tests.test_group_chat import app, person  # shared signed Telegram/API fixture


def setup_exchange(app):
    client, update, login, engine, _ = app
    update({'from': person(30), 'text': '/creategroup'})
    update({'from': person(40), 'text': 'Привет'})
    owner, target, outsider = login(30), login(10), login(40)
    group = client.get('/api/groups', headers=owner).json()[0]
    path = f'/api/groups/{group["id"]}'
    with Session(engine) as session:
        target_id = session.scalar(select(main.User.id).where(main.User.telegram == '10'))
        owner_id = session.scalar(select(main.User.id).where(main.User.telegram == '30'))
    return client, update, login, engine, owner, target, outsider, path, group['id'], target_id, owner_id


def test_organizer_removal_blocks_rejoin_and_preserves_other_groups(app):
    client, update, login, engine, owner, target, outsider, path, gid, target_id, owner_id = setup_exchange(app)
    body = {'confirm': True, 'round': 1}
    endpoint = path + f'/members/{target_id}'
    assert client.request('DELETE', endpoint, headers=outsider, json=body).status_code == 403
    assert client.request('DELETE', path + f'/members/{owner_id}', headers=owner, json=body).status_code == 409
    assert client.request('DELETE', endpoint, headers=owner, json={**body, 'confirm': False}).status_code == 409
    assert client.request('DELETE', endpoint, headers=owner, json=body).status_code == 200
    assert client.get(path, headers=target).status_code == 403
    assert client.get('/api/me', headers=target).status_code == 200
    update({'from': person(10), 'text': 'Бот не должен добавить меня обратно'})
    update({'from': person(30), 'text': '/create'})
    login(10, 'group_' + str(gid))
    group = client.get(path, headers=owner).json()
    assert len(group['members']) == 3
    assert client.post('/api/groups/join', headers=target, json={'code': group['code']}).status_code == 403
    with Session(engine) as session:
        assert session.get(main.RemovedGroupMember, (gid, target_id)) is not None
        assert session.scalar(select(func.count()).select_from(main.User)) == 4
    other = client.post('/api/groups', headers=owner, json={'name': 'Другой обмен', 'budget': 5000, 'draw_at': '2030-12-20T12:00:00Z', 'gift_at': '2030-12-25T12:00:00Z'}).json()['id']
    update({'from': person(30), 'text': '/advent'})
    with Session(engine) as session:
        session.add(main.GameScore(user=owner_id, group=None, scope='global', score=123))
        session.add(main.GameScore(user=owner_id, group=gid, scope=f'group:{gid}', score=100))
        session.commit()
    assert client.request('DELETE', path, headers=outsider, json=body).status_code == 403
    assert client.request('DELETE', path, headers=owner, json={**body, 'confirm': False}).status_code == 409
    assert client.request('DELETE', path, headers=owner, json={**body, 'round': 99}).status_code == 409
    assert client.request('DELETE', path, headers=owner, json=body).status_code == 200
    with Session(engine) as session:
        assert session.get(main.Group, gid) is None
        assert session.get(main.Group, other) is not None
        assert session.get(main.User, target_id) is not None
        assert session.scalar(select(func.count()).select_from(main.RemovedGroupMember)) == 0
        assert session.scalar(select(func.count()).select_from(main.AdventDelivery)) == 0
        assert session.scalar(select(func.count()).select_from(main.GameScore)) == 1
        assert session.scalar(select(main.GameScore)).scope == 'global'
    assert client.get('/api/me', headers=owner).status_code == 200
    assert client.get('/api/groups', headers=owner).json()[0]['id'] == other


def test_removal_after_draw_requires_explicit_reset_and_rejects_stale_actions(app):
    client, _, _, engine, owner, target, _, path, gid, target_id, _ = setup_exchange(app)
    settings = {'name': 'Друзья', 'budget': 5000, 'draw_at': '2030-12-20T12:00:00Z', 'gift_at': '2030-12-25T12:00:00Z'}
    assert client.put(path + '/settings', headers=owner, json=settings).status_code == 200
    assert client.post(path + '/draw', headers=owner).status_code == 200
    assert client.put(path + '/delivery', headers=owner, json={'title': 'Подарок', 'round': 1}).status_code == 200
    assert client.post(path + '/chat/gift', headers=owner, json={'text': 'Анонимное сообщение', 'round': 1}).status_code == 200
    body = {'confirm': True, 'round': 1}
    assert client.request('DELETE', path + f'/members/{target_id}', headers=owner, json=body).status_code == 409
    with Session(engine) as session:
        assert session.scalar(select(func.count()).select_from(main.Pair)) == 4
        assert session.scalar(select(func.count()).select_from(main.Message)) == 1
    response = client.request('DELETE', path + f'/members/{target_id}', headers=owner, json={**body, 'reset_draw': True})
    assert response.status_code == 200 and response.json()['draw_reset']
    group = client.get(path, headers=owner).json()
    assert not group['drawn'] and group['round'] == 2 and group['setup_pending']
    assert group['recipient'] is None and len(group['members']) == 3
    with Session(engine) as session:
        for model in (main.Pair, main.Message, main.Delivery):
            assert session.scalar(select(func.count()).select_from(model)) == 0
        assert session.scalar(select(func.count()).select_from(main.User)) == 4
    assert client.get(path, headers=target).status_code == 403
    assert client.post(path + '/chat/gift', headers=owner, json={'text': 'Старый запрос', 'round': 1}).status_code == 409
    assert client.post(path + '/draw', headers=owner).status_code == 200
    assert client.get(path, headers=owner).json()['pairs'] == []
    assert client.request('DELETE', path, headers=owner, json={'confirm': True, 'round': 2}).status_code == 200
    with Session(engine) as session:
        assert session.scalar(select(func.count()).select_from(main.Pair)) == 0
