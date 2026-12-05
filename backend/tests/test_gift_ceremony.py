from sqlalchemy import select, func, delete
from sqlalchemy.orm import Session

from backend import main
from backend.characters import DEFAULT_CHARACTER
from backend.tests.test_group_chat import app


def ceremony(app):
    client, _, login, engine, _ = app
    users = [login(i) for i in (10, 20, 30, 40)]
    gid = client.post('/api/groups', headers=users[0], json={'name': 'Фабрика', 'budget': 1000,
        'draw_at': '2030-12-15T12:00:00Z', 'gift_at': '2030-12-25T12:00:00Z'}).json()['id']
    path = f'/api/groups/{gid}'
    code = client.get(path, headers=users[0]).json()['code']
    for headers in users[1:3]:
        assert client.post('/api/groups/join', headers=headers, json={'code': code}).status_code == 200
    assert client.post(path + '/draw', headers=users[0]).status_code == 200
    return client, users, engine, gid, path


def test_empty_wishes_and_missing_announcement_do_not_block_story(app):
    client, users, engine, gid, path = ceremony(app)
    ids = [client.get('/api/me', headers=h).json()['id'] for h in users[:3]]
    skin = {**DEFAULT_CHARACTER, 'accessory': 'antlers', 'coat': '#4168a1'}
    assert client.put('/api/me/character', headers=users[2], json=skin).status_code == 200
    assert client.put(path + '/delivery', headers=users[0], json={'title': 'Книга', 'image': 'https://example.com/book.jpg'}).status_code == 200
    assert client.put(path + '/delivery', headers=users[1], json={'title': 'Тёплый шарф'}).status_code == 200
    for headers in users[:3]:
        assert client.get(path + '/delivery/incoming', headers=headers).json() is None
        assert client.put(path + '/status/bought', headers=headers, json={'value': True}).status_code == 200
    assert client.post(path + '/announce', headers=users[0]).status_code == 409
    with Session(engine) as s:
        s.get(main.Group, gid).gift_at = '2000-12-25T12:00:00+00:00'
        pairs = {p.receiver: p.giver for p in s.scalars(select(main.Pair).where(main.Pair.group == gid))}
        s.commit()
    group = client.get(path, headers=users[0]).json()
    assert group['revealed'] and group['gift_available'] and group['progress']['prepared'] == 2
    assert group['pairs'] == [] and group['progress']['received'] == 0
    for uid, headers in zip(ids, users):
        story = client.get(path + '/delivery/incoming', headers=headers).json()
        giver = pairs[uid]
        assert story['giver_name'] == 'Гном ' + str((10, 20, 30)[ids.index(giver)])
        assert not story['anonymous'] and not story['opened']
        if giver == ids[0]:
            assert story['title'] == 'Книга' and story['image'] and story['has_gift']
        elif giver == ids[1]:
            assert story['title'] == 'Тёплый шарф' and not story['image'] and story['has_gift']
        else:
            assert not story['title'] and not story['image'] and not story['has_gift']
            assert story['character'] == skin
        assert client.post(path + '/delivery/open', headers=headers, json={'round': 1}).status_code == 200
        assert client.post(path + '/delivery/open', headers=headers, json={'round': 1}).status_code == 200
    assert client.get(path + '/delivery/incoming', headers=users[3]).status_code == 403
    assert client.post(path + '/announce', headers=users[0]).status_code == 200
    final = client.get(path, headers=users[0]).json()
    assert final['progress']['received'] == 3 and final['gift_opened']
    with Session(engine) as s:
        notices = list(s.scalars(select(main.Notice).where(main.Notice.text.like('%раскрыли Санту%'))))
        assert len(notices) == 3
        assert s.scalar(select(func.count()).select_from(main.Delivery)) == 3


def test_direct_story_request_publishes_and_repairs_legacy_missing_record(app):
    client, users, engine, gid, path = ceremony(app)
    with Session(engine) as s:
        s.get(main.Group, gid).gift_at = '2000-12-25T12:00:00+00:00'
        s.commit()
    assert client.get(path, headers=users[0]).json()['revealed'] is False
    for headers in users[:3]:
        assert client.put(path + '/status/bought', headers=headers, json={'value': True}).status_code == 200
    story = client.get(path + '/delivery/incoming', headers=users[1]).json()
    assert story['giver_name'] and not story['has_gift']
    with Session(engine) as s:
        s.execute(delete(main.Delivery))
        s.commit()
    repaired = client.get(path, headers=users[1]).json()
    assert repaired['gift_available'] and repaired['progress']['prepared'] == 0
    with Session(engine) as s:
        assert s.scalar(select(func.count()).select_from(main.Delivery)) == 3
        assert len(list(s.scalars(select(main.Notice).where(main.Notice.text.like('%раскрыли Санту%'))))) == 3
