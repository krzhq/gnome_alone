from fastapi.testclient import TestClient
from sqlalchemy import create_engine, select, func
from sqlalchemy.orm import Session
from sqlalchemy.pool import StaticPool
from backend import main
from backend.draw import draw_pairs
from fastapi import HTTPException
import pytest


def test_randomness_and_symmetric_exclusions():
    rules = [(0, 1), (1, 0), (2, 3), (3, 2)]
    outcomes = set()
    for _ in range(50):
        result = draw_pairs(range(6), rules)
        assert len(set(result.values())) == 6
        assert all(a != b and (a, b) not in rules for a, b in result.items())
        outcomes.add(tuple(sorted(result.items())))
    assert len(outcomes) > 1


def test_exclusion_validation_single_result_and_ceremony(monkeypatch):
    engine = create_engine('sqlite://', connect_args={'check_same_thread': False}, poolclass=StaticPool)
    monkeypatch.setattr(main, 'engine', engine)
    monkeypatch.setenv('DEV_AUTH', 'true')
    main.Base.metadata.create_all(engine)
    c = TestClient(main.app)
    users = []
    for i in range(5):
        raw = c.post('/api/auth', json={'dev_id': str(i)}).json()['token']
        users.append({'Authorization': 'Bearer ' + raw})
    ids = [c.get('/api/me', headers=h).json()['id'] for h in users]
    gid = c.post('/api/groups', headers=users[0], json={'name': 'Round test', 'budget': 1000, 'draw_at': '2030-12-15T12:00:00Z', 'gift_at': '2030-12-25T12:00:00Z', 'setup_pending': True}).json()['id']
    path = f'/api/groups/{gid}'
    code = c.get(path, headers=users[0]).json()['code']
    for h in users[1:4]: assert c.post('/api/groups/join', headers=h, json={'code': code}).status_code == 200
    with Session(engine) as s, pytest.raises(HTTPException) as blocked:
        main.perform_draw(s, s.get(main.Group, gid))
    assert blocked.value.status_code == 409
    rules = [{'a': ids[0], 'b': ids[1]}, {'a': ids[2], 'b': ids[3]}]
    assert c.put(path + '/exclusions', headers=users[0], json=rules).status_code == 200
    impossible = [{'a': ids[0], 'b': other} for other in ids[1:4]]
    assert c.put(path + '/exclusions', headers=users[0], json=impossible).status_code == 422
    assert c.get(path, headers=users[0]).json()['exclusions'] == rules
    assert c.post(path + '/draw/setup/complete', headers=users[0]).status_code == 200
    assert c.post(path + '/draw', headers=users[0]).status_code == 200
    stamp = c.get(path, headers=users[0]).json()['drawn_at']
    assert stamp and c.post(path + '/draw', headers=users[0]).status_code == 409
    with Session(engine) as s:
        old = {p.giver: p.receiver for p in s.scalars(select(main.Pair).where(main.Pair.group == gid))}
        session_count = s.scalar(select(func.count()).select_from(main.Login))
    assert old[ids[0]] != ids[1] and old[ids[1]] != ids[0]
    c.post(path + '/chat/gift', headers=users[0], json={'text': 'Archived message'})
    assert c.post(path + '/draw/again', headers=users[0], json={'confirm': True, 'exclusions': impossible}).status_code == 422
    with Session(engine) as s:
        assert {p.giver: p.receiver for p in s.scalars(select(main.Pair))} == old
        assert s.scalar(select(func.count()).select_from(main.DrawArchive)) == 0
    assert c.post(path + '/draw/again', headers=users[1], json={'confirm': True}).status_code == 403
    assert c.post(path + '/draw/again', headers=users[0], json={'confirm': True}).status_code == 200
    with Session(engine) as s:
        new = {p.giver: p.receiver for p in s.scalars(select(main.Pair))}
        assert all(new[a] != old[a] for a in old)
        assert s.scalar(select(func.count()).select_from(main.Login)) == session_count
    assert c.get(path + '/history', headers=users[0]).status_code == 404
    assert c.get(path + '/chat/gift', headers=users[0]).json() == []
    with Session(engine) as s:
        assert s.scalar(select(func.count()).select_from(main.DrawArchive)) == 0
    assert c.get(path, headers=users[0]).json()['round'] == 2
    assert c.put(path + '/status/bought', headers=users[0], json={'value': True, 'round': 1}).status_code == 409
    assert c.post(path + '/chat/gift', headers=users[0], json={'text': 'Old screen', 'round': 1}).status_code == 409
    assert c.post(path + '/delivery/open', headers=users[0], json={'round': 1}).status_code == 409
    for h in users[:4]:
        assert c.put(path + '/status/bought', headers=h, json={'value': True}).status_code == 200
        assert c.put(path + '/delivery', headers=h, json={'title': 'Gift'}).status_code == 200
        assert c.put(path + '/status/received', headers=h, json={'value': True}).status_code == 409
    for h in users[:4]:
        assert c.post(path + '/delivery/open', headers=h).status_code == 409
    g = c.get(path, headers=users[0]).json()
    assert g['progress']['bought'] == 4 and g['progress']['received'] == 0
    assert c.post(path + '/announce', headers=users[0]).status_code == 409
    with Session(engine) as s:
        s.get(main.Group, gid).gift_at = '2000-12-25T12:00:00+00:00'
        s.commit()
    assert c.post(path + '/announce', headers=users[0]).status_code == 200
    for h in users[:4]:
        assert c.get(path, headers=h).json()['gift_opened'] is False
        gift = c.get(path + '/delivery/incoming', headers=h).json()
        assert gift['giver_name'] and not gift['anonymous']
        assert c.post(path + '/delivery/open', headers=h).status_code == 200
    g = c.get(path, headers=users[0]).json()
    assert g['progress']['received'] == g['progress']['total'] == 4
    assert g['pairs'] == []
    assert c.put(path + '/status/bought', headers=users[0], json={'value': False}).status_code == 409
    again = c.post('/api/auth', json={'dev_id': '0'}).json()['token']
    restored = c.get(path, headers={'Authorization': 'Bearer ' + again}).json()
    assert restored['progress'] == g['progress'] and restored['recipient'] == g['recipient']
