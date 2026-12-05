import asyncio
import threading
from concurrent.futures import ThreadPoolExecutor

import httpx
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session
from sqlalchemy.pool import QueuePool

from backend import main, products


@pytest.fixture
def small_pool(monkeypatch, tmp_path):
    engine = create_engine('sqlite:///' + (tmp_path / 'pool.db').as_posix(),
        connect_args={'check_same_thread': False}, poolclass=QueuePool,
        pool_size=1, max_overflow=0, pool_timeout=.15)
    main.Base.metadata.create_all(engine)
    monkeypatch.setattr(main, 'engine', engine)
    monkeypatch.setenv('AUTH_PROVIDER', 'telegram')
    monkeypatch.setenv('DEV_AUTH', 'true')
    yield engine
    assert engine.pool.checkedout() == 0
    engine.dispose()


def test_slow_product_parser_does_not_hold_auth_connection(small_pool, monkeypatch):
    engine = small_pool
    client = TestClient(main.app)
    token = client.post('/api/auth', json={'dev_id': 'pool'}).json()['token']
    headers = {'Authorization': 'Bearer ' + token}
    started, release = threading.Event(), threading.Event()
    async def resolve(*args):
        assert engine.pool.checkedout() == 0
        started.set()
        await asyncio.to_thread(release.wait, 5)
        return {'t': 'Gift'}
    monkeypatch.setattr(products, 'resolve_product', resolve)
    with ThreadPoolExecutor(max_workers=2) as executor:
        parsing = executor.submit(client.post, '/api/products/import', headers=headers, json={'value': 'https://www.ozon.ru/product/123456/'})
        try:
            assert started.wait(3)
            assert client.get('/health').status_code == 200
            assert client.get('/api/me', headers=headers).status_code == 200
            # Returning the connection must not break writes to the authenticated User.
            assert client.put('/api/me/settings', headers=headers, json={'d': False, 'm': True, 'r': True}).status_code == 200
            assert client.get('/api/me', headers=headers).json()['settings']['d'] is False
        finally:
            release.set()
        assert parsing.result(timeout=5).status_code == 200


def test_telegram_notice_waits_without_holding_connection(small_pool, monkeypatch):
    engine = small_pool
    with Session(engine) as s:
        u = main.User(telegram='123', name='Snow')
        s.add(u); s.flush()
        s.add(main.Notice(user=u.id, text='Hello', kind='d')); s.commit()
    class Remote:
        def __init__(self, **kwargs): pass
        async def __aenter__(self): return self
        async def __aexit__(self, *args): pass
        async def post(self, url, **kwargs):
            assert engine.pool.checkedout() == 0
            with Session(engine) as s:
                assert s.scalar(select(main.User.name)) == 'Snow'
            return httpx.Response(200, json={'ok': True})
    monkeypatch.setattr(main.httpx, 'AsyncClient', Remote)
    asyncio.run(main.send_pending_notices())
    with Session(engine) as s:
        n = s.scalar(select(main.Notice))
        assert n.sent == 1 and n.attempts == 1


def test_pool_exhaustion_returns_friendly_503_and_recovers(small_pool):
    engine = small_pool
    client = TestClient(main.app)
    with engine.connect():
        response = client.get('/health')
        assert response.status_code == 503
        assert response.headers['retry-after'] == '3'
        assert 'QueuePool' not in response.text and 'sqlalchemy' not in response.text
    assert client.get('/health').status_code == 200
