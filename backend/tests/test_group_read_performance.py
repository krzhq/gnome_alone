import asyncio
import json
from urllib.parse import urlencode

from fastapi.testclient import TestClient
from sqlalchemy import event, select
from sqlalchemy.orm import Session

from backend import main, group_chat
from backend.tests.test_connection_lifecycle import small_pool


def seed_group(engine, size):
    with Session(engine) as s:
        users = [main.User(telegram=f'dev-perf-{size}-{i}', name='Member ' + str(i)) for i in range(size)]
        s.add_all(users); s.flush()
        group = main.Group(owner=users[0].id, name='Read load', budget=1000, code='PERF' + str(size),
                           draw_at='2030-12-20T12:00:00Z', gift_at='2030-12-25T12:00:00Z', drawn=1)
        s.add(group); s.flush()
        for i, user in enumerate(users):
            s.add(main.Member(group=group.id, user=user.id, wishlist=json.dumps([{'t': 'private-' + str(user.id)}])))
            s.add(main.Profile(user=user.id, username='person_' + str(i), character=json.dumps(main.DEFAULT_CHARACTER)))
        s.add(main.DrawState(group=group.id, ready=1, error=''))
        s.add(main.DrawRuntime(group=group.id, version=1, performed_at='2026-12-01T12:00:00Z'))
        for i, user in enumerate(users):
            pair = main.Pair(group=group.id, giver=user.id, receiver=users[(i + 1) % size].id)
            s.add(pair); s.flush()
            s.add(main.Delivery(pair=pair.id, title='Prepared', image='data:image/jpeg;base64,' + 'A' * 100_000,
                                character=json.dumps(main.DEFAULT_CHARACTER)))
        gid, uid = group.id, users[0].id
        s.commit()
    return gid, uid


def test_group_read_is_bounded_and_does_not_load_photo_blobs(small_pool):
    engine = small_pool
    counts = []
    for size in (3, 60):
        gid, uid = seed_group(engine, size)
        statements, locks = [], []
        def query(connection, cursor, sql, parameters, context, many):
            statements.append(sql)
            clause = getattr(getattr(context, 'compiled', None), 'statement', None)
            lock = getattr(clause, '_for_update_arg', None)
            if lock is not None:
                locks.append(lock)
        event.listen(engine, 'before_cursor_execute', query)
        try:
            with Session(engine) as s:
                result = main.group(gid, s.get(main.User, uid), s)
                assert engine.pool.checkedout() == 0, 'release before JSON serialization/transfer'
            assert len(result['members']) == size
            assert result['progress']['prepared'] == size and result['pairs'] == []
            assert result['recipient']['wishlist'] == [{'t': 'private-' + str(uid + 1)}]
            assert all('wishlist' not in person for person in result['members'])
            assert 'data:image' not in json.dumps(result)
            assert locks and all(lock.read for lock in locks), 'ordinary reads must not take an exclusive group lock'
            counts.append(len(statements))
        finally:
            event.remove(engine, 'before_cursor_execute', query)
    assert counts[1] <= counts[0] + 1, counts
    assert max(counts) <= 16, counts


def test_telegram_enrollment_releases_connection_before_network(small_pool, monkeypatch):
    engine = small_pool
    with Session(engine) as s:
        owner = main.User(telegram='1', name='Owner')
        user = main.User(telegram='2', name='New participant')
        s.add_all([owner, user]); s.flush()
        group = main.Group(owner=owner.id, name='Chat', code='CHATCODE', budget=1000,
                           draw_at='2030-12-20T12:00:00Z', gift_at='2030-12-25T12:00:00Z')
        s.add(group); s.flush()
        s.add(main.TelegramChat(chat_id=-100123, title='Chat', added_by=1, active=1))
        s.flush()
        s.add(main.TelegramGroupLink(chat_id=-100123, group=group.id, linked_by=owner.id))
        uid, gid = user.id, group.id
        s.commit()
    calls = []
    async def remote(method, payload):
        calls.append(method)
        assert engine.pool.checkedout() == 0
        with Session(engine) as s:
            assert s.get(main.Group, gid).name == 'Chat'
        return {'status': 'member', 'user': {'id': 2, 'first_name': 'New participant'}}
    monkeypatch.setattr(group_chat, 'telegram', remote)
    launch = urlencode({'start_param': 'group_' + str(gid)})
    with Session(engine) as s:
        asyncio.run(group_chat.enroll_launch(s, s.get(main.User, uid), launch))
        s.commit()
    assert calls == ['getChatMember']
    with Session(engine) as s:
        assert s.scalar(select(main.Member).where(main.Member.group == gid, main.Member.user == uid))
        asyncio.run(group_chat.enroll_launch(s, s.get(main.User, uid), launch))
    assert calls == ['getChatMember'], 'known members must not repeat network verification on resume'
