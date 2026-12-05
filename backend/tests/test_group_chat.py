import asyncio
import hashlib
import hmac
import json
import time
from datetime import datetime, timedelta, timezone
from urllib.parse import urlencode

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, select, func, event
from sqlalchemy.orm import Session
from sqlalchemy.pool import StaticPool

from backend import main, bot, group_chat

CHAT = {'id': -1001234567890, 'type': 'supergroup', 'title': 'Друзья Санты'}


def person(tid):
    return {'id': tid, 'first_name': 'Гном ' + str(tid), 'username': 'gnome_' + str(tid), 'is_bot': False}


@pytest.fixture
def app(monkeypatch):
    engine = create_engine('sqlite://', connect_args={'check_same_thread': False}, poolclass=StaticPool)

    @event.listens_for(engine, 'connect')
    def foreign_keys(connection, _):
        connection.execute('PRAGMA foreign_keys=ON')

    main.Base.metadata.create_all(engine)
    monkeypatch.setattr(main, 'engine', engine)
    monkeypatch.setattr(main, 'TOKEN', '123456:test-bot')
    monkeypatch.setattr(bot, 'BOT_HANDLE', 'factory_test_bot')
    monkeypatch.setenv('BOT_MODE', 'webhook')
    monkeypatch.setenv('TELEGRAM_WEBHOOK_SECRET', 's' * 40)
    monkeypatch.setenv('APP_URL', 'https://mini.example')
    monkeypatch.setenv('AUTH_PROVIDER', 'telegram')
    monkeypatch.setenv('DEV_AUTH', 'false')
    sent = []

    async def remote(method, payload):
        if method == 'getChatAdministrators':
            return [{'user': person(10), 'status': 'administrator'}, {'user': person(20), 'status': 'creator'}]
        if method == 'getChatMemberCount':
            return 6
        if method == 'getChatMember':
            return {'status': 'administrator' if payload['user_id'] == 10 else 'member'}
        if method == 'sendMessage':
            sent.append(payload)
            return {'message_id': len(sent)}
        if method == 'getMe':
            return {'username': 'factory_test_bot'}
        raise AssertionError(method)

    monkeypatch.setattr(group_chat, 'telegram', remote)
    client = TestClient(main.app)
    seq = [0]

    def update(message=None, **fields):
        seq[0] += 1
        data = {'update_id': seq[0], **fields}
        if message is not None:
            data['message'] = {'chat': CHAT, **message}
        response = client.post(bot.WEBHOOK_PATH, json=data, headers={'X-Telegram-Bot-Api-Secret-Token': bot.webhook_secret()})
        assert response.status_code == 200, response.text
        return response.json(), data

    def login(tid, start_param=None):
        values = {'auth_date': str(int(time.time())), 'user': json.dumps(person(tid))}
        if start_param:
            values['start_param'] = start_param
        check = '\n'.join(f'{key}={value}' for key, value in sorted(values.items()))
        secret = hmac.new(b'WebAppData', main.TOKEN.encode(), hashlib.sha256).digest()
        values['hash'] = hmac.new(secret, check.encode(), hashlib.sha256).hexdigest()
        response = client.post('/api/auth', json={'init_data': urlencode(values)})
        assert response.status_code == 200, response.text
        return {'Authorization': 'Bearer ' + response.json()['token']}

    return client, update, login, engine, sent


def test_automatic_bind_creation_membership_setup_and_safe_unbind(app):
    client, update, login, engine, sent = app
    reply, _ = update(my_chat_member={'chat': CHAT, 'from': person(10),
        'old_chat_member': {'status': 'left'}, 'new_chat_member': {'status': 'administrator'}})
    assert 'подключена' in reply['text']
    reply, command = update({'from': person(30), 'text': '/creategroup@factory_test_bot'})
    assert 'Добавлено участников: 3' in reply['text']
    with Session(engine) as session:
        group = session.scalar(select(main.Group))
        gid, owner = group.id, group.owner
        assert session.get(main.User, owner).telegram == '30'
        assert not group.drawn and session.get(main.DrawState, gid).ready == 0
    assert reply['reply_markup']['inline_keyboard'][0][0]['url'].endswith('startapp=group_' + str(gid))
    # A retried Telegram update cannot repeat mutations or emit a second reply.
    assert client.post(bot.WEBHOOK_PATH, json=command, headers={'X-Telegram-Bot-Api-Secret-Token': bot.webhook_secret()}).json() == {'ok': True}
    update({'from': person(40), 'text': 'Привет, фабрика!'})
    update({'from': person(10), 'new_chat_members': [person(50)]})
    owner_headers = login(30)
    other_headers = login(40)
    path = f'/api/groups/{gid}'
    group = client.get(path, headers=owner_headers).json()
    assert group['owner'] and group['chat_setup_required'] and len(group['members']) == 5
    assert client.get('/api/groups', headers=other_headers).json()[0]['id'] == gid
    with Session(engine) as session:
        assert session.scalar(select(func.count()).select_from(main.User)) == 5
    assert client.post(path + '/draw', headers=owner_headers).status_code == 409
    settings = {'name': 'Новогодние друзья', 'budget': 8000, 'draw_at': '2030-12-20T12:00:00Z', 'gift_at': '2030-12-25T12:00:00Z'}
    assert client.put(path + '/settings', headers=other_headers, json=settings).status_code == 403
    assert client.put(path + '/settings', headers=owner_headers, json=settings).status_code == 200
    assert not client.get(path, headers=owner_headers).json()['chat_setup_required']
    assert client.post(path + '/draw', headers=owner_headers).status_code == 200
    # Late observations never mutate an existing assignment.
    update({'from': person(60), 'text': 'Поздний участник'})
    assert len(client.get(path, headers=owner_headers).json()['members']) == 5
    with Session(engine) as session:
        assert session.scalar(select(func.count()).select_from(main.Pair)) == 5
    # A second command does not create another group or transfer ownership.
    update({'from': person(10), 'text': '/create'})
    with Session(engine) as session:
        assert session.scalar(select(func.count()).select_from(main.Group)) == 1
        assert session.get(main.Group, gid).owner == owner
        independent = main.Group(owner=owner, name='Другой обмен', budget=1000, code='OTHER', draw_at=settings['draw_at'], gift_at=settings['gift_at'])
        session.add(independent)
        session.commit()
        other_gid = independent.id
    denied, _ = update({'from': person(40), 'text': '/unbind'})
    assert 'может' in denied['text']
    warning, _ = update({'from': person(30), 'text': '/unbind'})
    assert warning['reply_markup']['force_reply'] and 'ОТВЯЗАТЬБОТА' in warning['text']
    wrong, _ = update({'from': person(40), 'text': 'ОТВЯЗАТЬБОТА'})
    assert 'тот' in wrong['text']
    confirmed, _ = update({'from': person(30), 'text': 'ОТВЯЗАТЬБОТА'})
    assert 'отвязана' in confirmed['text']
    with Session(engine) as session:
        assert session.get(main.Group, gid) is None
        assert session.get(main.Group, other_gid) is not None
        assert session.get(main.User, owner) is not None
        assert session.scalar(select(func.count()).select_from(main.Pair)) == 0
        assert session.get(main.TelegramChat, CHAT['id']).active == 0
    assert client.get('/api/me', headers=owner_headers).status_code == 200


def test_advent_persisted_daily_slots_mentions_no_burst_or_repeat(app, monkeypatch):
    _, update, _, engine, sent = app
    now = datetime(2026, 12, 5, 4, tzinfo=timezone.utc)  # 09:00 Qyzylorda

    class Clock(datetime):
        @classmethod
        def now(cls, tz=None):
            return now.astimezone(tz) if tz else now.replace(tzinfo=None)

    monkeypatch.setattr(group_chat, 'datetime', Clock)
    for tid in (30, 40, 50):
        update({'from': person(tid), 'text': 'Всем привет'})
    reply, _ = update({'from': person(30), 'text': '/advent'})
    assert reply['text'] == 'Адвент включён! Ожидайте сюрпризов и тёплых пожеланий!\n\nЧтобы выключить, отправьте /adventoff.'
    assert len(group_chat.PHRASES) == len(set(group_chat.PHRASES)) == 400
    with Session(engine) as session:
        jobs = session.scalars(select(main.AdventDelivery).order_by(main.AdventDelivery.scheduled_at)).all()
        assert len(jobs) == 5
        times = [datetime.fromisoformat(job.scheduled_at) for job in jobs]
        assert len(set(times)) == 5
        assert all(now < value < now + timedelta(hours=13) for value in times)
        assert all((b - a).total_seconds() > 30 * 60 for a, b in zip(times, times[1:]))
        snapshot = [(job.telegram_id, job.scheduled_at, job.phrase) for job in jobs]
    update({'from': person(30), 'text': '/advent'})
    with Session(engine) as session:
        assert [(job.telegram_id, job.scheduled_at, job.phrase) for job in session.scalars(select(main.AdventDelivery).order_by(main.AdventDelivery.scheduled_at))] == snapshot
        for job in session.scalars(select(main.AdventDelivery)):
            job.scheduled_at = (now + timedelta(minutes=1)).isoformat()
        session.commit()
    # Waking after sleep does not send five messages at once.
    due = now + timedelta(minutes=2)
    asyncio.run(group_chat.advent_tick(due))
    asyncio.run(group_chat.advent_tick(due))
    assert len(sent) == 1
    for i in range(1, 5):
        asyncio.run(group_chat.advent_tick(due + timedelta(minutes=11 * i)))
    assert len(sent) == 5 and all(item['chat_id'] == CHAT['id'] for item in sent)
    assert len(set(item['text'].split(',')[0] for item in sent)) == 5
    with Session(engine) as session:
        assert session.scalar(select(func.count()).select_from(main.AdventDelivery).where(main.AdventDelivery.status == 'sent')) == 5
    asyncio.run(group_chat.advent_tick(due + timedelta(minutes=60)))
    assert len(sent) == 5
    stop, _ = update({'from': person(30), 'text': '/adventoff'})
    assert 'выключен' in stop['text']
    asyncio.run(group_chat.advent_tick(now + timedelta(days=1)))
    with Session(engine) as session:
        assert session.scalar(select(func.count()).select_from(main.AdventDelivery)) == 5


def test_member_left_and_400_message_history(app):
    _, update, _, engine, _ = app
    update({'from': person(30), 'text': '/advent'})
    update(chat_member={'chat': CHAT, 'from': person(10), 'new_chat_member': {'status': 'left', 'user': person(30)}})
    with Session(engine) as session:
        assert not session.get(main.TelegramChatMember, (CHAT['id'], 30)).active
        assert session.scalar(select(func.count()).select_from(main.Group)) == 0
    reply, _ = update({'from': person(10), 'text': '/help'})
    assert '/creategroup' in reply['text'] and '/adventoff' in reply['text'] and '/bind' not in reply['text']


def test_precreated_chat_profile_links_to_supabase_without_duplicate(app, monkeypatch):
    client, update, login, engine, _ = app
    update({'from': person(30), 'text': '/creategroup'})
    with Session(engine) as session:
        uid = session.scalar(select(main.User.id).where(main.User.telegram == '30'))
        gid = session.scalar(select(main.Group.id))
    with engine.begin() as connection:
        connection.exec_driver_sql("attach database ':memory:' as public")
        connection.exec_driver_sql('create table public.profiles(id text, telegram_id text)')
    monkeypatch.setenv('AUTH_PROVIDER', 'supabase')
    monkeypatch.setenv('SUPABASE_TELEGRAM_SECRET', 'b' * 40)
    auth_id = '33333333-3333-4333-8333-333333333333'
    identity = {'id': auth_id, 'app_metadata': {'telegram_id': '30'}}

    def auth_remote(method, path, **kwargs):
        if path.startswith('admin/'):
            return identity
        if path.startswith('token?'):
            return {'user': identity, 'access_token': 'real-bridge-access', 'refresh_token': 'bridge-refresh', 'expires_in': 3600}
        if path == 'user':
            return identity
        raise AssertionError(path)

    monkeypatch.setattr(main.supabase_auth, 'request', auth_remote)
    headers = login(30)
    assert client.get('/api/me', headers=headers).json()['id'] == uid
    assert client.get('/api/groups', headers=headers).json()[0]['id'] == gid
    with Session(engine) as session:
        assert session.scalar(select(main.User).where(main.User.telegram == '30')).auth_user_id == auth_id
        assert session.scalar(select(func.count()).select_from(main.User)) == 3


def test_supergroup_migration_preserves_exchange_and_advent(app):
    _, update, _, engine, _ = app
    update({'from': person(30), 'text': '/creategroup'})
    update({'from': person(30), 'text': '/advent'})
    new_id = -1009876543210
    update({'from': person(10), 'migrate_to_chat_id': new_id})
    with Session(engine) as session:
        assert session.get(main.TelegramGroupLink, new_id) is not None
        assert session.get(main.TelegramGroupLink, CHAT['id']) is None
        assert session.get(main.TelegramChat, new_id).advent_enabled
        assert not session.get(main.TelegramChat, CHAT['id']).active
        assert session.scalar(select(func.count()).select_from(main.AdventDelivery).where(main.AdventDelivery.chat_id == new_id)) == 3


def test_silent_member_opening_group_deep_link_is_verified_and_auto_added(app, monkeypatch):
    client, update, login, engine, _ = app
    update({'from': person(30), 'text': '/creategroup'})
    with Session(engine) as session:
        gid = session.scalar(select(main.Group.id))
        assert session.scalar(select(func.count()).select_from(main.Member)) == 3
    headers = login(40, 'group_' + str(gid))
    assert client.get('/api/groups', headers=headers).json()[0]['id'] == gid
    with Session(engine) as session:
        assert session.scalar(select(func.count()).select_from(main.Member)) == 4
    original = group_chat.telegram

    async def deny_outsider(method, payload):
        if method == 'getChatMember':
            return {'status': 'left'}
        return await original(method, payload)

    monkeypatch.setattr(group_chat, 'telegram', deny_outsider)
    outsider = login(70, 'group_' + str(gid))
    assert client.get('/api/groups', headers=outsider).json() == []
    assert client.get(f'/api/groups/{gid}', headers=outsider).status_code == 403


def test_chat_setup_stays_complete_after_reopen_repeated_commands_and_stale_submission(app):
    client, update, login, engine, _ = app
    update({'from': person(30), 'text': '/creategroup'})
    owner = login(30)
    gid = client.get('/api/groups', headers=owner).json()[0]['id']
    path = f'/api/groups/{gid}'
    assert client.get(path, headers=owner).json()['chat_setup_required']
    settings = {'name': 'Настроенные друзья', 'budget': 7000, 'draw_at': '2030-12-20T12:30:00Z', 'gift_at': '2030-12-25T16:00:00Z', 'initial_setup': True}
    response = client.put(path + '/settings', headers=owner, json=settings)
    assert response.status_code == 200 and response.json()['id'] == gid
    for _ in range(4):
        assert not client.get(path, headers=owner).json()['chat_setup_required']
    update({'from': person(30), 'text': '/creategroup'})
    reopened = login(30, 'group_' + str(gid))
    assert not client.get('/api/groups', headers=reopened).json()[0]['chat_setup_required']
    # A stale tab's initial setup cannot replace the settings already committed.
    stale = {**settings, 'budget': 15000, 'name': 'Старый черновик'}
    assert client.put(path + '/settings', headers=reopened, json=stale).status_code == 200
    result = client.get(path, headers=reopened).json()
    assert result['budget'] == 7000 and result['name'] == settings['name']
    assert not result['chat_setup_required']
    with Session(engine) as session:
        assert session.get(main.TelegramChat, CHAT['id']).setup_complete == 1
        assert session.get(main.DrawState, gid).ready == 1
        assert session.scalar(select(func.count()).select_from(main.Group)) == 1


def test_configuring_group_marks_all_linked_chats_complete(app):
    client, update, login, engine, _ = app
    update({'from': person(30), 'text': '/creategroup'})
    owner = login(30)
    gid = client.get('/api/groups', headers=owner).json()[0]['id']
    with Session(engine) as session:
        group = session.get(main.Group, gid)
        session.add(main.TelegramChat(chat_id=-100000222, title='Второй связанный чат'))
        session.flush()
        session.add(main.TelegramGroupLink(chat_id=-100000222, group=gid, linked_by=group.owner))
        session.commit()
    settings = {'name': 'Друзья', 'budget': 6000, 'draw_at': '2030-12-20T12:30:00Z', 'gift_at': '2030-12-25T16:00:00Z', 'initial_setup': True}
    assert client.put(f'/api/groups/{gid}/settings', headers=owner, json=settings).status_code == 200
    with Session(engine) as session:
        assert all(chat.setup_complete for chat in session.scalars(select(main.TelegramChat)))
    assert not client.get(f'/api/groups/{gid}', headers=owner).json()['chat_setup_required']
