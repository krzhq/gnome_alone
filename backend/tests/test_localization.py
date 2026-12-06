import json
from sqlalchemy import select
from sqlalchemy.orm import Session

from backend import main
from backend.localization import translate, CATALOG
from backend.group_chat import PHRASES
from backend.tests.test_group_chat import app, person


def test_language_persists_without_changing_notifications_or_other_accounts(app):
    client, _, login, engine, _ = app
    me, other = login(10), login(20)
    assert client.put('/api/me/settings', headers=me, json={'d': False, 'm': True, 'r': False}).status_code == 200
    assert client.put('/api/me/language', headers=me, json={'language': 'kk'}).status_code == 200
    settings = client.get('/api/me', headers=login(10)).json()['settings']
    assert settings == {'d': False, 'm': True, 'r': False, 'language': 'kk'}
    assert client.get('/api/me', headers=other).json()['settings'].get('language', 'ru') == 'ru'
    assert client.put('/api/me/settings', headers=me, json={'d': True, 'm': True, 'r': False}).status_code == 200
    assert client.get('/api/me', headers=me).json()['settings']['language'] == 'kk'
    assert client.put('/api/me/language', headers=me, json={'language': 'unknown'}).status_code == 422
    assert client.put('/api/me/language', json={'language': 'en'}).status_code == 401
    response = client.get('/api/groups/999999', headers={**me, 'Accept-Language': 'en-US'})
    assert response.status_code == 403 and response.json()['detail'] == 'You do not have access to this group'


def test_bot_and_notifications_use_selected_language(app):
    client, update, login, engine, _ = app
    headers = login(10)
    client.put('/api/me/language', headers=headers, json={'language': 'en'})
    reply, _ = update({'from': person(10), 'text': '/help'})
    assert 'Factory commands' in reply['text'] and '/creategroup' in reply['text']
    with Session(engine) as s:
        user = s.scalar(select(main.User).where(main.User.telegram == '10'))
        s.add(main.Notice(user=user.id, text='В «Профиль» раскрыли Санту! Откройте свою историю вручения.', kind='d'))
        s.commit()
    jobs = main.pending_notices()
    assert any('Santa has been revealed in «Профиль»!' in job[3] for job in jobs)
    # The original saved content remains stable; it is translated for delivery.
    with Session(engine) as s:
        assert 'раскрыли Санту' in s.scalar(select(main.Notice.text))


def test_all_advent_messages_are_localized_and_names_stay_intact():
    assert len(PHRASES) == 400
    for language in ('en', 'kk'):
        messages = [translate(phrase, language) for phrase in PHRASES]
        assert len(set(messages)) == 400
        assert all(localized != original for localized, original in zip(messages, PHRASES))
    assert translate('В «Профиль» изменились даты обмена. Новое расписание уже в приложении.', 'en').startswith('Exchange dates changed in «Профиль»')
    for value in ('HOHO', 'HAPPY NEW YEAR', 'ON MY WAY', 'Gnome Alone'):
        assert translate(value, 'kk') == value
