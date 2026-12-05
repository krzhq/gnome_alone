import hashlib
import hmac
import json
import time
from urllib.parse import urlencode

import httpx
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session
from sqlalchemy.pool import StaticPool

from backend import main, supabase_auth
from backend.database import ISODateTime
from sqlalchemy.dialects import postgresql
import pytest
from fastapi import HTTPException


def test_supabase_telegram_login_refresh_and_delete(monkeypatch):
    engine = create_engine('sqlite://', connect_args={'check_same_thread': False}, poolclass=StaticPool)
    main.Base.metadata.create_all(engine)
    with engine.begin() as connection:
        connection.exec_driver_sql("attach database ':memory:' as public")
        connection.exec_driver_sql('create table public.profiles(id text, telegram_id text)')
    monkeypatch.setattr(main, 'engine', engine)
    monkeypatch.setattr(main, 'TOKEN', 'test-bot-token')
    monkeypatch.setenv('AUTH_PROVIDER', 'supabase')
    monkeypatch.setenv('DEV_AUTH', 'false')
    monkeypatch.setenv('SUPABASE_URL', 'https://test.supabase.co')
    monkeypatch.setenv('SUPABASE_ANON_KEY', 'public-test-key')
    monkeypatch.setenv('SUPABASE_SERVICE_ROLE_KEY', 'private-test-key')
    monkeypatch.setenv('SUPABASE_TELEGRAM_SECRET', 's' * 40)
    uid = '11111111-1111-4111-8111-111111111111'
    calls = []
    deleting = {'fail': True}
    identity = {'id': uid, 'app_metadata': {'telegram_id': '123'}}

    def remote(method, url, *, headers, json, timeout):
        path = url.split('/auth/v1/')[1]
        calls.append((method, path, headers, json))
        if path.startswith('admin/'):
            assert headers['apikey'] == 'private-test-key'
        else:
            assert headers['apikey'] == 'public-test-key'
        if method == 'DELETE':
            return httpx.Response(503 if deleting['fail'] else 200, json={})
        if path == 'admin/users':
            assert json['app_metadata'] == {'telegram_id': '123'}
            assert json['email_confirm'] is True
            assert 'password' in json and json['password'] != main.TOKEN
            return httpx.Response(200, json=identity)
        if path == 'user':
            if headers['Authorization'] != 'Bearer access-token':
                return httpx.Response(401, json={})
            return httpx.Response(200, json=identity)
        if path.startswith('token?'):
            if 'refresh_token' in json:
                assert json['refresh_token'] == 'refresh-token'
            return httpx.Response(200, json={'access_token': 'access-token', 'refresh_token': 'refresh-token', 'expires_in': 3600, 'user': identity})
        return httpx.Response(200, json=identity)

    monkeypatch.setattr(supabase_auth.httpx, 'request', remote)
    values = {'auth_date': str(int(time.time())), 'user': json.dumps({'id': 123, 'first_name': 'Snow', 'username': 'snow'})}
    check = '\n'.join(f'{k}={v}' for k, v in sorted(values.items()))
    secret = hmac.new(b'WebAppData', main.TOKEN.encode(), hashlib.sha256).digest()
    values['hash'] = hmac.new(secret, check.encode(), hashlib.sha256).hexdigest()
    payload = {'init_data': urlencode(values)}
    client = TestClient(main.app)
    assert client.post('/api/auth', json={'dev_id': '123'}).status_code == 401
    response = client.post('/api/auth', json=payload)
    assert response.status_code == 200, response.text
    assert response.json()['refresh_token'] == 'refresh-token'
    assert 'private-test-key' not in response.text
    headers = {'Authorization': 'Bearer access-token'}
    user = client.get('/api/me', headers=headers).json()
    assert user['name'] == 'Snow' and user['username'] == 'snow'
    assert client.get('/api/me', headers={'Authorization': 'Bearer forged'}).status_code == 401
    assert client.post('/api/auth/resume', json=payload, headers=headers).status_code == 200
    assert client.post('/api/auth/refresh', json={'refresh_token': 'refresh-token'}).status_code == 200
    # A second login reuses the linked Supabase account, without creating another.
    assert client.post('/api/auth', json=payload).status_code == 200
    assert len([c for c in calls if c[:2] == ('POST', 'admin/users')]) == 1
    assert client.delete('/api/me', headers=headers).status_code == 200
    assert client.get('/api/me', headers=headers).status_code == 401
    with Session(engine) as session:
        assert session.scalar(select(main.User)).auth_user_id is None
        assert session.scalar(select(main.AuthDeletionJob)) is not None
    # Temporary Auth outage cannot resurrect an account awaiting erasure.
    assert client.post('/api/auth', json=payload).status_code == 409
    deleting['fail'] = False
    main.cleanup_auth_deletions()
    with Session(engine) as session:
        assert session.scalar(select(main.AuthDeletionJob)) is None


def test_postgres_timestamps_keep_api_iso_format():
    from datetime import datetime, timezone
    adapter = ISODateTime()
    dialect = postgresql.dialect()
    iso = '2026-12-25T12:00:00+00:00'
    assert str(adapter.load_dialect_impl(dialect)) == 'DATETIME'
    value = adapter.process_bind_param(iso, dialect)
    assert value == datetime(2026, 12, 25, 12, tzinfo=timezone.utc)
    assert adapter.process_result_value(value, dialect) == iso


@pytest.mark.parametrize('status,body,expected', [
    (401, {'message': 'private-key-in-upstream-text'}, 'SUPABASE_KEYS_INVALID'),
    (422, {'code': 'email_provider_disabled'}, 'SUPABASE_EMAIL_DISABLED'),
    (500, {'msg': 'private-user-data-in-upstream-text'}, 'SUPABASE_AUTH_UNAVAILABLE'),
    (429, {}, 'SUPABASE_RATE_LIMIT'),
    (405, {}, 'SUPABASE_ENDPOINT_INVALID'),
])
def test_supabase_errors_are_actionable_without_leaking_upstream_data(monkeypatch, status, body, expected):
    monkeypatch.setenv('SUPABASE_URL', 'https://test.supabase.co')
    monkeypatch.setenv('SUPABASE_SERVICE_ROLE_KEY', 'server-secret')
    monkeypatch.setattr(supabase_auth.httpx, 'request', lambda *args, **kwargs: httpx.Response(status, json=body))
    with pytest.raises(HTTPException) as caught:
        supabase_auth.request('POST', 'admin/users', admin=True, payload={})
    assert caught.value.detail['code'] == expected
    assert 'Supabase HTTP ' + str(status) in caught.value.detail['message']
    assert 'private-' not in str(caught.value.detail) and 'server-secret' not in str(caught.value.detail)


def test_bot_token_and_bridge_secret_have_different_roles(monkeypatch):
    monkeypatch.setattr(main, 'TOKEN', '')
    with pytest.raises(HTTPException) as caught:
        main.telegram_identity(main.AuthIn(init_data='hash=invalid&auth_date=0'))
    assert caught.value.status_code == 503 and caught.value.detail['code'] == 'BOT_TOKEN_MISSING'
    monkeypatch.setenv('SUPABASE_TELEGRAM_SECRET', 'short')
    with pytest.raises(HTTPException) as caught:
        supabase_auth.sign_in('123', 'Name', '', '')
    assert caught.value.detail['code'] == 'SUPABASE_BRIDGE_SECRET_INVALID'


@pytest.mark.parametrize('value', [
    'https://supabase.com/dashboard/org/kdbgmnbmfntklbcifycn',
    '[https://supabase.com/dashboard/org/example](https://supabase.com/dashboard/org/example)',
    'https://supabase.com/dashboard/project/example',
    'https://gnome-alone-api.onrender.com',
    'https://project.supabase.co/rest/v1/profiles',
    'https://project.supabase.co@wrong.example',
    'https://user:private@project.supabase.co',
])
def test_dashboard_and_wrong_hosts_never_receive_server_credentials(monkeypatch, value):
    monkeypatch.setenv('SUPABASE_URL', value)
    monkeypatch.setenv('SUPABASE_SERVICE_ROLE_KEY', 'private-key')

    def unexpected_request(*args, **kwargs):
        pytest.fail('No request should be sent to an invalid Supabase host')

    monkeypatch.setattr(supabase_auth.httpx, 'request', unexpected_request)
    with pytest.raises(HTTPException) as caught:
        supabase_auth.request('POST', 'admin/users', admin=True, payload={})
    assert caught.value.status_code == 503
    assert caught.value.detail['code'] == 'SUPABASE_URL_INVALID'
    assert 'private-key' not in str(caught.value.detail)


@pytest.mark.parametrize('value', [
    'https://example.supabase.co',
    ' https://example.supabase.co/ ',
    '[Project URL](https://example.supabase.co)',
    'https://example.supabase.co/auth/v1/',
    'https://example.supabase.co/rest/v1',
])
def test_project_url_has_one_auth_prefix(monkeypatch, value):
    monkeypatch.setenv('SUPABASE_URL', value)
    monkeypatch.setenv('SUPABASE_SERVICE_ROLE_KEY', 'private-key')
    calls = []

    def remote(method, url, **kwargs):
        calls.append((method, url))
        return httpx.Response(200, json={})

    monkeypatch.setattr(supabase_auth.httpx, 'request', remote)
    supabase_auth.request('POST', 'admin/users', admin=True, payload={})
    assert calls == [('POST', 'https://example.supabase.co/auth/v1/admin/users')]
