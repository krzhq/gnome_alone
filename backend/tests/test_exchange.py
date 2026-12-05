import os
os.environ['DATABASE_URL'] = 'sqlite://'
os.environ['DEV_AUTH'] = 'true'
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session
from sqlalchemy.pool import StaticPool
from backend import main
from backend.draw import draw_pairs
import pytest


def test_matching():
    for n in (3, 6, 60):
        for _ in range(10):
            result = draw_pairs(range(n), [(0, 1)])
            assert set(result) == set(result.values()) == set(range(n))
            assert all(a != b for a, b in result.items())
            assert result[0] != 1
    with pytest.raises(ValueError):
        draw_pairs([1, 2, 3], [(1, 2), (1, 3)])


def test_full_exchange_and_privacy():
    main.engine = create_engine('sqlite://', connect_args={'check_same_thread': False}, poolclass=StaticPool)
    main.Base.metadata.create_all(main.engine)
    client = TestClient(main.app)
    def headers(i):
        token = client.post('/api/auth', json={'dev_id': str(i)}).json()['token']
        return {'Authorization': 'Bearer ' + token}
    users = [headers(i) for i in range(4)]
    gid = client.post('/api/groups', headers=users[0], json={'name': 'Test', 'budget': 1000, 'draw_at': '2030-12-15T12:00:00Z', 'gift_at': '2030-12-25T12:00:00Z', 'setup_pending': True}).json()['id']
    path = f'/api/groups/{gid}'
    g = client.get(path, headers=users[0]).json()
    for h in users[1:3]:
        assert client.post('/api/groups/join', headers=h, json={'code': g['code']}).status_code == 200
    product = {'t': 'Gift', 'c': 'Size M', 'l': 'https://kaspi.kz/shop/p/example-123456/', 'image': 'https://resources.cdn-kaspi.kz/photo.jpg', 'price': 12000, 'currency': 'KZT', 'description': 'Description', 'market': 'kaspi', 'fetched_at': 12345}
    assert client.put(path + '/wishlist', headers=users[0], json={'items': [product], 'avoid': ''}).status_code == 200
    assert client.get(path, headers=users[0]).json()['wishlist'][0] == product
    assert client.get(path, headers=users[3]).status_code == 403
    assert client.post(path + '/draw', headers=users[1]).status_code == 403
    assert client.post(path + '/draw', headers=users[0]).status_code == 200
    ids = {client.get('/api/me', headers=h).json()['id'] for h in users[:3]}
    with Session(main.engine) as s:
        pairs = s.scalars(select(main.Pair).where(main.Pair.group == gid)).all()
        assert {p.giver for p in pairs} == {p.receiver for p in pairs} == ids
        assert all(p.giver != p.receiver for p in pairs)
    assert client.get(path, headers=users[0]).json()['exclusions'] == []
    assert client.post(path + '/draw', headers=users[0]).status_code == 409
    for h in users[:3]:
        g = client.get(path, headers=h).json()
        assert g['pairs'] == []
        assert set(g['recipient']) == {'name', 'avatar', 'character', 'wishlist', 'avoid', 'bought', 'received'}
        assert client.post(path + '/chat/gift', headers=h, json={'text': 'Hello'}).status_code == 200
        assert client.put(path + '/status/bought', headers=h, json={'value': True}).status_code == 200
    for h in users[:3]:
        messages = client.get(path + '/chat/santa', headers=h).json()
        assert messages[0]['w'] == 'th'
        assert set(messages[0]) == {'id', 'w', 't'}
    assert client.get(path + '/chat/gift', headers=users[3]).status_code == 403
    assert client.post(path + '/reveal', headers=users[0]).status_code == 409
    assert client.get(path, headers=users[0]).json()['progress']['bought'] == 3
    assert client.delete('/api/me', headers=users[2]).status_code == 200
    assert client.get('/api/me', headers=users[2]).status_code == 401


def test_reject_forged_telegram():
    client = TestClient(main.app)
    assert client.post('/api/auth', json={'init_data': 'user=%7B%22id%22:1%7D&auth_date=1&hash=bad'}).status_code == 401
