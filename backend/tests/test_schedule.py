from datetime import datetime, timezone

from sqlalchemy import select, func
from sqlalchemy.orm import Session

from backend import main
from backend.tests.test_group_chat import app
from backend.tests.test_gift_ceremony import ceremony


def body(group, **dates):
    return {'draw_at': group['draw_at'], 'gift_at': group['gift_at'], 'previous_draw_at': group['draw_at'],
            'previous_gift_at': group['gift_at'], 'round': group['round'], **dates}


def test_schedule_before_draw_persists_for_all_and_rejects_stale_edits(app):
    client, _, login, engine, _ = app
    owner, user = login(10), login(20)
    gid = client.post('/api/groups', headers=owner, json={'name': 'Расписание', 'budget': 5000,
        'draw_at': '2030-12-20T12:00:00Z', 'gift_at': '2030-12-25T12:00:00Z'}).json()['id']
    path = f'/api/groups/{gid}'
    group = client.get(path, headers=owner).json()
    client.post('/api/groups/join', headers=user, json={'code': group['code']})
    data = body(group, draw_at='2031-12-20T18:00:00+05:00', gift_at='2031-12-25T19:00:00+05:00')
    assert client.put(path + '/schedule', headers=user, json=data).status_code == 403
    assert client.put(path + '/schedule', headers=owner, json={**data, 'gift_at': '2031-12-10T12:00:00Z'}).status_code == 422
    assert client.put(path + '/schedule', headers=owner, json={**data, 'gift_at': '2031-12-25T12:00:00'}).status_code == 422
    assert client.put(path + '/schedule', headers=owner, json=data).status_code == 200
    updated = client.get(path, headers=user).json()
    assert datetime.fromisoformat(updated['draw_at']) == datetime.fromisoformat(data['draw_at'])
    assert datetime.fromisoformat(updated['gift_at']) == datetime.fromisoformat(data['gift_at'])
    assert client.put(path + '/schedule', headers=owner, json=data).status_code == 409
    assert client.put(path + '/schedule', headers=owner, json=body(updated)).status_code == 200
    with Session(engine) as s:
        assert s.scalar(select(func.count()).select_from(main.Notice).where(main.Notice.text.like('%изменились даты%'))) == 2
        assert not s.get(main.Group, gid).reminded
        assert s.get(main.Group, gid).name == 'Расписание'


def test_schedule_after_draw_keeps_pairs_and_original_draw_stamp(app):
    client, users, engine, gid, path = ceremony(app)
    original = client.get(path, headers=users[0]).json()
    with Session(engine) as s:
        pairs = [(p.id, p.giver, p.receiver) for p in s.scalars(select(main.Pair).where(main.Pair.group == gid))]
    assert client.put(path + '/schedule', headers=users[0], json=body(original, draw_at='2031-12-20T12:00:00Z')).status_code == 409
    assert client.put(path + '/schedule', headers=users[0], json=body(original, gift_at='2031-12-25T12:00:00Z')).status_code == 200
    updated = client.get(path, headers=users[1]).json()
    assert updated['drawn_at'] == original['drawn_at'] and updated['round'] == original['round']
    with Session(engine) as s:
        assert [(p.id, p.giver, p.receiver) for p in s.scalars(select(main.Pair).where(main.Pair.group == gid))] == pairs


def test_force_handover_requires_owner_confirmation_and_is_idempotent(app):
    client, users, engine, gid, path = ceremony(app)
    old = client.get(path, headers=users[0]).json()
    data = {'confirm': True, 'round': old['round']}
    assert client.post(path + '/announce/now', headers=users[1], json=data).status_code == 403
    assert client.post(path + '/announce/now', headers=users[0], json={**data, 'confirm': False}).status_code == 409
    assert client.post(path + '/announce/now', headers=users[0], json={**data, 'round': 999}).status_code == 409
    assert client.get(path, headers=users[1]).json()['gift_at'] == old['gift_at']
    before = datetime.now(timezone.utc)
    response = client.post(path + '/announce/now', headers=users[0], json=data)
    assert response.status_code == 200 and response.json()['revealed']
    assert datetime.fromisoformat(response.json()['gift_at']) >= before
    repeated = client.post(path + '/announce/now', headers=users[0], json=data)
    assert repeated.json() == response.json()
    for h in users[:3]:
        group = client.get(path, headers=h).json()
        assert group['gift_available'] and group['revealed'] and group['pairs'] == []
        assert group['progress']['bought'] == 0
        assert client.get(path + '/delivery/incoming', headers=h).json()['giver_name']
        assert client.post(path + '/delivery/open', headers=h, json={'round': 1}).status_code == 200
    final = client.get(path, headers=users[0]).json()
    assert final['progress']['received'] == 3
    assert client.put(path + '/schedule', headers=users[0], json=body(final, gift_at='2032-12-25T12:00:00Z')).status_code == 409
    with Session(engine) as s:
        assert len(list(s.scalars(select(main.Notice).where(main.Notice.text.like('%раскрыли Санту%'))))) == 3


def test_owner_leaves_only_after_transferring_to_member_and_other_groups_survive(app):
    client, users, engine, gid, path = ceremony(app)
    other = client.post('/api/groups', headers=users[0], json={'name': 'Другой обмен', 'budget': 1000,
        'draw_at': '2030-12-15T12:00:00Z', 'gift_at': '2030-12-25T12:00:00Z'}).json()['id']
    successor = client.get('/api/me', headers=users[1]).json()['id']
    outsider = client.get('/api/me', headers=users[3]).json()['id']
    data = {'confirm': True, 'round': 1, 'reset_draw': True}
    assert client.post(path + '/leave', headers=users[0], json=data).status_code == 409
    assert client.post(path + '/leave', headers=users[0], json={**data, 'new_owner': outsider}).status_code == 409
    assert client.post(path + '/leave', headers=users[0], json={**data, 'new_owner': successor, 'confirm': False}).status_code == 409
    assert client.post(path + '/leave', headers=users[0], json={**data, 'new_owner': successor}).status_code == 200
    assert client.get(path, headers=users[0]).status_code == 403
    transferred = client.get(path, headers=users[1]).json()
    assert transferred['owner'] and not transferred['drawn'] and transferred['round'] == 2
    assert client.get(f'/api/groups/{other}', headers=users[0]).status_code == 200
    # Explicitly leaving an empty owned group deletes only that empty exchange.
    assert client.post(f'/api/groups/{other}/leave', headers=users[0], json={'confirm': True, 'round': 1}).status_code == 409
    assert client.post(f'/api/groups/{other}/leave', headers=users[0], json={'confirm': True, 'round': 1, 'delete_if_empty': True}).status_code == 200
    assert client.get('/api/me', headers=users[0]).status_code == 200
