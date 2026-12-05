"""Server-only Telegram -> Supabase Auth bridge. Never import in the frontend."""
import hashlib
import hmac
import os
import time
import logging
import re
from urllib.parse import urlsplit

import httpx
from fastapi import HTTPException


def enabled():
    return os.getenv('AUTH_PROVIDER', 'telegram') == 'supabase'


def project_url():
    """Validate the hosted project's origin before attaching any secret headers."""
    value = os.getenv('SUPABASE_URL', '').strip()
    markdown = re.fullmatch(r'\[[^\]]+\]\((https://[^\s)]+)\)', value)
    if markdown:
        value = markdown.group(1)
    try:
        url = urlsplit(value)
        hostname = url.hostname or ''
        if (url.scheme != 'https' or not re.fullmatch(r'[a-z0-9-]+\.supabase\.co', hostname)
                or url.username or url.password or url.port not in (None, 443)
                or url.query or url.fragment or re.search(r'[\s\[\]"\'<>]', value)
                or url.path.rstrip('/') not in ('', '/auth/v1', '/rest/v1')):
            raise ValueError()
    except ValueError:
        raise HTTPException(503, {
            'code': 'SUPABASE_URL_INVALID',
            'message': 'Неверный SUPABASE_URL на Render. Нужен Project URL конкретного проекта: https://<project-ref>.supabase.co. Адрес supabase.com/dashboard/org/... — панель организации, а не API. Скопируйте Project URL в настройках проекта Supabase.',
        }) from None
    return 'https://' + hostname


def upstream_error(response, *, admin, bearer, path):
    # Return known diagnostic messages, never arbitrary upstream text/user data.
    try:
        body = response.json()
    except ValueError:
        body = {}
    if not isinstance(body, dict):
        body = {}
    code = body.get('error_code') or body.get('code')
    known = {
        'email_provider_disabled': ('SUPABASE_EMAIL_DISABLED', 'В Supabase Auth отключён Email/password provider. Включите его для Telegram-входа.'),
        'email_not_confirmed': ('SUPABASE_EMAIL_UNCONFIRMED', 'Supabase не подтвердил технический email аккаунта. Проверьте настройки серверного Auth.'),
        'email_exists': ('SUPABASE_ACCOUNT_UNLINKED', 'Аккаунт Supabase уже существует, но профиль не связан. Проверьте backfill в supabase_init.sql.'),
        'user_already_exists': ('SUPABASE_ACCOUNT_UNLINKED', 'Аккаунт Supabase уже существует, но профиль не связан. Проверьте backfill в supabase_init.sql.'),
    }
    if isinstance(code, str) and code in known:
        error_code, message = known[code]
        status = 503
    elif response.status_code in (404, 405):
        error_code, message, status = 'SUPABASE_ENDPOINT_INVALID', 'Supabase Auth endpoint не найден или не поддерживает метод. Проверьте Project URL в SUPABASE_URL; адрес Dashboard и адрес организации не подходят.', 503
    elif response.status_code == 429:
        error_code, message, status = 'SUPABASE_RATE_LIMIT', 'Supabase временно ограничил число попыток входа. Попробуйте позже.', 503
    elif response.status_code >= 500:
        error_code, message, status = 'SUPABASE_AUTH_UNAVAILABLE', 'Ошибка Supabase Auth. Проверьте Auth Logs; при создании пользователя — SQL и триггер handle_new_user().', 503
    elif response.status_code in (401, 403) and not bearer:
        error_code, message, status = 'SUPABASE_KEYS_INVALID', 'Supabase отклонил ключ API. Проверьте SUPABASE_URL и серверные anon/service_role ключи одного проекта.', 503
    elif admin:
        error_code, message, status = 'SUPABASE_ADMIN_ERROR', 'Supabase не выполнил серверную операцию с аккаунтом. Проверьте Auth Logs и service_role ключ.', 503
    else:
        error_code, message, status = 'SUPABASE_SESSION_INVALID', 'Supabase не подтвердил сессию аккаунта.', 401
    stage = 'admin' if admin else 'refresh' if 'refresh_token' in path else 'session' if bearer else 'login'
    logging.warning('Supabase Auth failed: stage=%s status=%s code=%s', stage, response.status_code, error_code)
    return HTTPException(status, {'code': error_code, 'message': f'{message} (Supabase HTTP {response.status_code}, {stage})'})


def request(method, path, *, admin=False, bearer=None, payload=None):
    url = project_url()
    key = os.environ['SUPABASE_SERVICE_ROLE_KEY'] if admin else os.environ['SUPABASE_ANON_KEY']
    headers = {'apikey': key, 'Authorization': 'Bearer ' + (bearer or key)}
    try:
        response = httpx.request(method, url + '/auth/v1/' + path, headers=headers, json=payload, timeout=15)
    except httpx.HTTPError:
        raise HTTPException(503, {'code': 'SUPABASE_NETWORK_ERROR', 'message': 'Сервер не смог связаться с Supabase Auth. Проверьте SUPABASE_URL и доступность проекта.'}) from None
    if method == 'DELETE' and response.status_code == 404:
        return {}
    if not response.is_success:
        raise upstream_error(response, admin=admin, bearer=bearer, path=path)
    return response.json() if response.content else {}


def sign_in(tid, name, avatar, username, auth_id=None):
    if not tid.isdecimal():
        raise HTTPException(401, 'В production доступен только вход через Telegram')
    secret = os.environ['SUPABASE_TELEGRAM_SECRET']
    if len(secret) < 32:
        raise HTTPException(503, {'code': 'SUPABASE_BRIDGE_SECRET_INVALID', 'message': 'SUPABASE_TELEGRAM_SECRET на сервере должен содержать минимум 32 символа.'})
    password = hmac.new(secret.encode(), ('telegram:' + tid).encode(), hashlib.sha256).hexdigest() + 'aA1!'
    email = 'tg-' + tid + '@telegram.gnome-alone.invalid'
    metadata = {'full_name': name, 'avatar_url': avatar, 'username': username}
    if auth_id:
        request('PUT', 'admin/users/' + str(auth_id), admin=True,
                payload={'user_metadata': metadata})
    else:
        result = request('POST', 'admin/users', admin=True,
                         payload={'email': email, 'password': password, 'email_confirm': True,
                                  'app_metadata': {'telegram_id': tid}, 'user_metadata': metadata})
        auth_id = result['id']
    try:
        result = request('POST', 'token?grant_type=password', payload={'email': email, 'password': password})
    except HTTPException as error:
        if error.status_code != 401:
            raise
        # Recover after an operator rotates the bridge secret. Only called after
        # verifying fresh Telegram initData, never during refresh/token validation.
        request('PUT', 'admin/users/' + str(auth_id), admin=True,
                payload={'email': email, 'email_confirm': True, 'password': password})
        result = request('POST', 'token?grant_type=password', payload={'email': email, 'password': password})
    if result['user']['id'] != str(auth_id) or result['user'].get('app_metadata', {}).get('telegram_id') != tid:
        raise HTTPException(401, 'Telegram-аккаунт не соответствует сессии')
    return str(auth_id), session(result)


def session(result):
    return {'token': result['access_token'], 'refresh_token': result['refresh_token'],
            'expires': result.get('expires_at') or int(time.time()) + result['expires_in']}


def identity(token):
    if not token:
        raise HTTPException(401, 'Откройте приложение через Telegram')
    return request('GET', 'user', bearer=token)


def refresh(token):
    return request('POST', 'token?grant_type=refresh_token', payload={'refresh_token': token})


def delete_user(auth_id):
    request('DELETE', 'admin/users/' + str(auth_id), admin=True)
