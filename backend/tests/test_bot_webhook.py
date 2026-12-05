import asyncio
import hashlib
import os

import httpx
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.pool import StaticPool

from backend import main, bot


def configure(monkeypatch):
    monkeypatch.setenv('BOT_MODE', 'webhook')
    monkeypatch.setenv('BOT_TOKEN', 'test-token')
    monkeypatch.setenv('APP_URL', 'https://mini.example')
    monkeypatch.setenv('RENDER_EXTERNAL_URL', 'https://api.onrender.com')
    monkeypatch.delenv('TELEGRAM_WEBHOOK_BASE_URL', raising=False)
    monkeypatch.setenv('TELEGRAM_WEBHOOK_SECRET', 'base64-secret-with+/and-padding=' + 's' * 20)


def test_api_and_webhook_share_startup_health_and_shutdown(monkeypatch):
    configure(monkeypatch)
    monkeypatch.setenv('AUTH_PROVIDER', 'telegram')
    monkeypatch.setenv('AUTO_CREATE_TABLES', 'true')
    engine = create_engine('sqlite://', connect_args={'check_same_thread': False}, poolclass=StaticPool)
    monkeypatch.setattr(main, 'engine', engine)
    stopped, started, calls = [], [], []

    async def scheduler():
        started.append(True)
        try:
            await asyncio.Event().wait()
        finally:
            stopped.append(True)

    class TelegramClient:
        def __init__(self, **kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            pass

        async def post(self, url, *, json):
            calls.append((url.rsplit('/', 1)[1], json))
            return httpx.Response(200, json={'ok': True, 'result': {'id': 123, 'username': 'factory_bot'} if url.endswith('/getMe') else True})

    monkeypatch.setattr(main, 'worker', scheduler)
    monkeypatch.setattr(bot.httpx, 'AsyncClient', TelegramClient)
    with TestClient(main.app) as client:
        assert client.get('/health').json() == {'ok': True}
        assert client.get('/api/health').status_code == 200
        update = {'update_id': 123, 'message': {'chat': {'id': 456, 'type': 'private'}, 'text': '/start invite'}}
        path = bot.WEBHOOK_PATH
        assert client.post(path, json=update).status_code == 403
        assert client.post(path, json=update, headers={'X-Telegram-Bot-Api-Secret-Token': 'wrong'}).status_code == 403
        headers = {'X-Telegram-Bot-Api-Secret-Token': bot.webhook_secret()}
        response = client.post(path, json=update, headers=headers)
        assert response.status_code == 200
        reply = response.json()
        assert reply['method'] == 'sendMessage' and reply['chat_id'] == 456
        assert reply['reply_markup']['inline_keyboard'][0][0]['web_app']['url'] == 'https://mini.example'
        assert client.post(path, json={'update_id': 124}, headers=headers).json() == {'ok': True}
        assert client.get('/health').status_code == 200
        expected = ['getMe', 'setChatMenuButton', 'setMyCommands', 'setMyCommands', 'setWebhook']
        assert [name for name, _ in calls] == expected
        group_commands = calls[3][1]
        assert group_commands['scope'] == {'type': 'all_group_chats'}
        assert 'bind' not in {item['command'] for item in group_commands['commands']}
        assert {'creategroup', 'advent', 'adventoff', 'help', 'unbind'} <= {item['command'] for item in group_commands['commands']}
        webhook = calls[4][1]
        assert webhook['url'] == 'https://api.onrender.com/api/telegram/webhook'
        assert webhook['secret_token'] == hashlib.sha256(os.environ['TELEGRAM_WEBHOOK_SECRET'].encode()).hexdigest()
        assert webhook['drop_pending_updates'] is False
        assert webhook['allowed_updates'] == ['message', 'my_chat_member', 'chat_member']
    assert started == [True] and stopped == [True]
    # Never poll or delete the webhook on shutdown; free-service wakeups keep working.
    assert [name for name, _ in calls] == expected
    monkeypatch.setenv('BOT_MODE', 'disabled')
    assert TestClient(main.app).post(bot.WEBHOOK_PATH, json={}).status_code == 404


def test_polling_cannot_run_in_webhook_mode(monkeypatch):
    configure(monkeypatch)
    with pytest.raises(RuntimeError, match='do not start a separate polling bot'):
        asyncio.run(bot.main())
    assert bot.start_reply({'message': {'chat': {'id': 1, 'type': 'group'}, 'text': '/start'}}, 'https://mini.example') is None
    assert bot.start_reply({'message': {'chat': {'id': 1, 'type': 'private'}, 'text': '/starter'}}, 'https://mini.example') is None


def test_start_invitation_preserves_destination_without_main_mini_app():
    def url(text):
        reply = bot.start_reply({'message': {'chat': {'id': 1, 'type': 'private'}, 'text': text}}, 'https://mini.example/')
        return reply['reply_markup']['inline_keyboard'][0][0]['web_app']['url']
    assert url('/start group_42') == 'https://mini.example/?group=42'
    assert url('/start@factory_bot invite_aabbcc0011') == 'https://mini.example/?join=AABBCC0011'
    assert url('/start') == 'https://mini.example/'
    assert url('/start group_42&join=BAD') == 'https://mini.example/'
    assert url('/start invite_https://evil.example') == 'https://mini.example/'


def test_webhook_setup_outage_does_not_block_http_startup(monkeypatch):
    configure(monkeypatch)
    monkeypatch.setenv('AUTH_PROVIDER', 'telegram')
    monkeypatch.setenv('AUTO_CREATE_TABLES', 'true')
    monkeypatch.setattr(main, 'engine', create_engine('sqlite://', connect_args={'check_same_thread': False}, poolclass=StaticPool))
    stopped = []

    async def blocked():
        try:
            await asyncio.Event().wait()
        finally:
            stopped.append(True)

    monkeypatch.setattr(main, 'worker', blocked)
    monkeypatch.setattr(bot, 'configure_webhook', blocked)
    with TestClient(main.app) as client:
        assert client.get('/health').status_code == 200
    assert len(stopped) == 2


def test_invalid_webhook_configuration_fails_early(monkeypatch):
    configure(monkeypatch)
    monkeypatch.setenv('TELEGRAM_WEBHOOK_SECRET', 'short')
    with pytest.raises(RuntimeError, match='32-256'):
        bot.webhook_config()
