"""Telegram webhook for the shared API process; optional local polling launcher."""
import asyncio
import hashlib
import logging
import os
import re
from urllib.parse import urlsplit, urlunsplit, parse_qsl, urlencode

import httpx
from dotenv import load_dotenv

load_dotenv()
WEBHOOK_PATH = '/api/telegram/webhook'
BOT_HANDLE = os.getenv('BOT_USERNAME', '').lstrip('@')
GROUP_COMMANDS = [
    {'command': 'creategroup', 'description': 'Создать обмен для этого чата'},
    {'command': 'advent', 'description': 'Ежедневные пожелания участникам'},
    {'command': 'adventoff', 'description': 'Выключить адвент'},
    {'command': 'stats', 'description': 'Общий прогресс обмена'},
    {'command': 'unbind', 'description': 'Отвязать чат с подтверждением'},
    {'command': 'help', 'description': 'Краткая помощь'},
]
UPDATE_TYPES = ['message', 'my_chat_member', 'chat_member']


def webhook_enabled():
    return os.getenv('BOT_MODE', 'disabled') == 'webhook'


def webhook_secret():
    secret = os.getenv('TELEGRAM_WEBHOOK_SECRET', '')
    if not 32 <= len(secret) <= 256:
        raise RuntimeError('TELEGRAM_WEBHOOK_SECRET must be 32-256 characters')
    # Render generates base64 secrets. Hex ensures Telegram's restricted header
    # alphabet is respected even when the original contains + / or =.
    return hashlib.sha256(secret.encode()).hexdigest()


def webhook_config():
    token = os.getenv('BOT_TOKEN', '')
    app_url = os.getenv('APP_URL', '').rstrip('/')
    base = (os.getenv('TELEGRAM_WEBHOOK_BASE_URL') or os.getenv('RENDER_EXTERNAL_URL', '')).rstrip('/')
    secret = webhook_secret()
    if not token:
        raise RuntimeError('Webhook requires BOT_TOKEN')
    for name, url in [('APP_URL', app_url), ('TELEGRAM_WEBHOOK_BASE_URL or RENDER_EXTERNAL_URL', base)]:
        parts = urlsplit(url)
        if parts.scheme != 'https' or not parts.netloc or parts.username or parts.password or parts.query or parts.fragment:
            raise RuntimeError(name + ' must be a public HTTPS URL without credentials/query/fragment')
    if urlsplit(base).path not in ('', '/'):
        raise RuntimeError('Webhook base URL must contain only the API origin')
    return token, app_url, base + WEBHOOK_PATH, secret


def start_reply(update, app_url):
    message = update.get('message')
    if not isinstance(message, dict):
        return None
    chat, text = message.get('chat'), message.get('text')
    if not isinstance(chat, dict) or chat.get('type') != 'private' or not isinstance(chat.get('id'), int) or not isinstance(text, str):
        return None
    command = text.split(maxsplit=1)[0].split('@', 1)[0] if text.strip() else ''
    if command != '/start':
        return None
    payload = text.split(maxsplit=1)[1].strip() if len(text.split(maxsplit=1)) == 2 else ''
    group = re.fullmatch(r'group_([1-9][0-9]{0,18})', payload)
    invite = re.fullmatch(r'invite_([A-Fa-f0-9]{10})', payload)
    if group or invite:
        parts = urlsplit(app_url)
        query = [(k, v) for k, v in parse_qsl(parts.query) if k not in ('group', 'join')]
        query.append(('group', group[1]) if group else ('join', invite[1].upper()))
        app_url = urlunsplit(parts._replace(query=urlencode(query)))
    return {'method': 'sendMessage', 'chat_id': chat['id'],
            'text': '🎄 Привет, это Gnome Alone!\nСобирай друзей, загадывай подарки и становись чьим-то Тайным Сантой. Фабрика позаботится о жеребьёвке!',
            'reply_markup': {'inline_keyboard': [[{'text': 'Открыть фабрику →', 'web_app': {'url': app_url}}]]}}


async def configure_webhook():
    """Retry setup without delaying HTTP startup (including Render cold starts)."""
    token, app_url, webhook_url, secret = webhook_config()
    global BOT_HANDLE
    async with httpx.AsyncClient(timeout=15) as client:
        while True:
            try:
                me = await client.post(f'https://api.telegram.org/bot{token}/getMe', json={})
                identity = me.json().get('result')
                if not me.is_success or not me.json().get('ok') or not isinstance(identity, dict):
                    raise ValueError('Cannot load bot identity')
                BOT_HANDLE = identity.get('username', BOT_HANDLE)
                from backend.localization import translate_reply
                basic_commands = [{'command': 'start', 'description': 'Открыть Mini App'}, {'command': 'help', 'description': 'Краткая помощь'}]
                localized_commands = []
                for language in ('en', 'kk'):
                    localized_commands.extend([
                        ('setMyCommands', {'language_code': language, 'commands': translate_reply(basic_commands, language)}),
                        ('setMyCommands', {'language_code': language, 'scope': {'type': 'all_group_chats'}, 'commands': translate_reply(GROUP_COMMANDS, language)}),
                    ])
                for method, payload in [
                    ('setChatMenuButton', {'menu_button': {'type': 'web_app', 'text': 'Gnome Alone', 'web_app': {'url': app_url}}}),
                    ('setMyCommands', {'commands': [{'command': 'start', 'description': 'Открыть Mini App'}, {'command': 'help', 'description': 'Краткая помощь'}]}),
                    ('setMyCommands', {'scope': {'type': 'all_group_chats'}, 'commands': GROUP_COMMANDS}),
                    *localized_commands,
                    ('setWebhook', {'url': webhook_url, 'secret_token': secret,
                                    'allowed_updates': UPDATE_TYPES, 'max_connections': 4,
                                    'drop_pending_updates': False}),
                ]:
                    response = await client.post(f'https://api.telegram.org/bot{token}/{method}', json=payload)
                    if not response.is_success or not response.json().get('ok'):
                        raise ValueError('Telegram rejected configuration')
                logging.info('Telegram webhook configured')
                return
            except (httpx.HTTPError, ValueError):
                # HTTP exceptions can contain the bot token in their URL. Never log them.
                logging.warning('Telegram webhook setup failed; retrying in 30 seconds')
                await asyncio.sleep(30)


async def main():
    """Local polling only. Render starts just uvicorn and uses the webhook route."""
    if webhook_enabled():
        raise RuntimeError('BOT_MODE=webhook: start backend.main with uvicorn; do not start a separate polling bot')
    token, app_url = os.environ['BOT_TOKEN'], os.environ['APP_URL']
    if not token or not app_url.startswith('https://'):
        raise RuntimeError('Set BOT_TOKEN and HTTPS APP_URL')
    base = f'https://api.telegram.org/bot{token}/'
    async with httpx.AsyncClient(timeout=40) as client:
        info = await client.post(base + 'getWebhookInfo')
        if not info.is_success or not info.json().get('ok'):
            raise RuntimeError('Cannot check Telegram webhook')
        if info.json()['result'].get('url'):
            raise RuntimeError('A webhook is active. Stop the webhook deployment before switching to local polling')
        result = await client.post(base + 'setChatMenuButton', json={'menu_button': {'type': 'web_app', 'text': 'Gnome Alone', 'web_app': {'url': app_url}}})
        if not result.is_success or not result.json().get('ok'):
            raise RuntimeError('Cannot configure bot menu')
        global BOT_HANDLE
        identity = await client.post(base + 'getMe', json={})
        if identity.is_success:
            BOT_HANDLE = identity.json().get('result', {}).get('username', BOT_HANDLE)
        result = await client.post(base + 'setMyCommands', json={'commands': GROUP_COMMANDS})
        if not result.is_success or not result.json().get('ok'):
            raise RuntimeError('Cannot configure bot commands')
        offset = 0
        while True:
            try:
                response = await client.post(base + 'getUpdates', json={'offset': offset, 'timeout': 25, 'allowed_updates': UPDATE_TYPES})
                data = response.json()
                if response.status_code == 409:
                    raise RuntimeError('Telegram polling conflict: another poller or webhook is active')
                if not response.is_success or not data.get('ok'):
                    await asyncio.sleep(5)
                    continue
                for update in data.get('result', []):
                    offset = update['update_id'] + 1
                    from backend.main import telegram_update_reply
                    reply = await asyncio.to_thread(telegram_update_reply, update, app_url)
                    if reply:
                        reply.pop('method')
                        await client.post(base + 'sendMessage', json=reply)
            except (httpx.HTTPError, ValueError):
                await asyncio.sleep(5)


if __name__ == '__main__':
    asyncio.run(main())
