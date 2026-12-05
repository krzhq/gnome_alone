import json

from sqlalchemy import select, func
from sqlalchemy.orm import Session

from backend import main
from backend.tests.test_group_chat import app, person

ADDRESS = 'Казахстан, Тестовый город\nУлица Подарков, дом 10, квартира 5\nИндекс 000000'


def test_owner_address_persists_across_login_groups_and_edits(app):
    client, update, login, engine, _ = app
    update({'from': person(30), 'text': '/creategroup'})
    owner, other = login(30), login(10)
    assert client.get('/api/me/address', headers=owner).json()['address'] == ''
    response = client.put('/api/me/address', headers=owner, json={'address': '  ' + ADDRESS + '  '})
    assert response.status_code == 200, response.text
    assert response.json()['address'] == ADDRESS
    assert response.headers['cache-control'] == 'no-store'
    assert client.get('/api/me/address', headers=other).json()['address'] == ''
    reopened = login(30)
    saved = client.get('/api/me/address', headers=reopened)
    assert saved.json()['address'] == ADDRESS and saved.headers['cache-control'] == 'no-store'
    # Joining/creating another exchange reuses the same per-account address.
    created = client.post('/api/groups', headers=reopened, json={'name': 'Ещё одна группа', 'budget': 5000,
        'draw_at': '2030-12-20T12:00:00Z', 'gift_at': '2030-12-25T12:00:00Z'})
    assert created.status_code == 200
    assert client.get('/api/me/address', headers=reopened).json()['address'] == ADDRESS
    edited = ADDRESS.replace('дом 10', 'дом 12')
    assert client.put('/api/me/address', headers=reopened, json={'address': edited}).json()['address'] == edited
    with Session(engine) as session:
        assert session.scalar(select(func.count()).select_from(main.DeliveryAddress)) == 1
        assert session.scalar(select(main.DeliveryAddress)).address == edited
    victim_id = client.get('/api/me', headers=other).json()['id']
    assert client.put('/api/me/address', headers=reopened, json={'address': ADDRESS, 'user_id': victim_id}).status_code == 422
    assert client.get('/api/me/address', headers=other).json()['address'] == ''


def test_address_never_leaks_to_group_giver_funds_or_delivery(app):
    client, update, login, engine, _ = app
    update({'from': person(30), 'text': '/creategroup'})
    headers = {tid: login(tid) for tid in (10, 20, 30)}
    assert client.put('/api/me/address', headers=headers[10], json={'address': ADDRESS}).status_code == 200
    gid = client.get('/api/groups', headers=headers[30]).json()[0]['id']
    path = f'/api/groups/{gid}'
    assert client.put(path + '/settings', headers=headers[30], json={'name': 'Друзья', 'budget': 5000,
        'draw_at': '2030-12-20T12:00:00Z', 'gift_at': '2030-12-25T12:00:00Z'}).status_code == 200
    assert client.post(path + '/draw', headers=headers[30]).status_code == 200
    for actor in headers.values():
        group = client.get(path, headers=actor)
        assert group.status_code == 200
        for response in [group, client.get('/api/me', headers=actor), client.get('/api/groups', headers=actor),
                         client.get(path + '/funds', headers=actor), client.get(path + '/chat/gift', headers=actor)]:
            assert 'Улица Подарков' not in json.dumps(response.json(), ensure_ascii=False)
        assert 'address' not in group.json()['recipient']
        assert client.put(path + '/delivery', headers=actor, json={'title': 'Подарок', 'round': 1}).status_code == 200
        assert 'Улица Подарков' not in json.dumps(client.get(path + '/delivery/outgoing', headers=actor).json(), ensure_ascii=False)
    with Session(engine) as session:
        assert all('Улица Подарков' not in notice.text for notice in session.scalars(select(main.Notice)))
    assert client.get('/api/me/address').status_code == 401
    assert client.put('/api/me/address', json={'address': ADDRESS}).status_code == 401


def test_group_deletion_preserves_address_account_deletion_erases_it(app):
    client, update, login, engine, _ = app
    update({'from': person(30), 'text': '/creategroup'})
    owner, member = login(30), login(10)
    assert client.put('/api/me/address', headers=member, json={'address': ADDRESS}).status_code == 200
    gid = client.get('/api/groups', headers=owner).json()[0]['id']
    assert client.request('DELETE', f'/api/groups/{gid}', headers=owner, json={'confirm': True, 'round': 1}).status_code == 200
    assert client.get('/api/me/address', headers=member).json()['address'] == ADDRESS
    assert client.delete('/api/me', headers=member).status_code == 200
    with Session(engine) as session:
        assert session.scalar(select(func.count()).select_from(main.DeliveryAddress)) == 0
    assert client.get('/api/me/address', headers=member).status_code == 401


def test_empty_or_invalid_address_is_not_saved(app):
    client, _, login, engine, _ = app
    headers = login(30)
    for value in ('        ', 'short', 'Город, улица\x00дом', 'a' * 1201):
        assert client.put('/api/me/address', headers=headers, json={'address': value}).status_code == 422
    with Session(engine) as session:
        assert session.scalar(select(func.count()).select_from(main.DeliveryAddress)) == 0
