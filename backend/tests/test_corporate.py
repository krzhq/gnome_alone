import base64
import io

from openpyxl import Workbook
from sqlalchemy import select, func
from sqlalchemy.orm import Session

from backend import main
from backend.corporate import contacts, read_rows, ImportIn
from backend.tests.test_group_chat import app, person


def payload(text, confirm=False, encoding='utf-8-sig'):
    return {'filename': 'team.csv', 'content': base64.b64encode(text.encode(encoding)).decode(), 'confirm': confirm}


def new_group(client, owner):
    result = client.post('/api/groups', headers=owner, json={'name': 'Команда', 'budget': 5000,
        'draw_at': '2030-12-20T12:00:00Z', 'gift_at': '2030-12-25T12:00:00Z'})
    assert result.status_code == 200
    return result.json()['id']


def test_csv_preview_confirm_deduplicate_and_claim_signed_username(app):
    client, _, login, engine, _ = app
    owner, known, outsider = login(10), login(20), login(40)
    gid = new_group(client, owner)
    path = f'/api/groups/{gid}/corporate/import'
    data = payload('Имя;Telegram;Телефон\nАня;gnome_20;+7 777 111 22 33\nБоря;https://t.me/gnome_30;\nПовтор;@GNOME_20;\nВася;;+7 777 222 33 44\nНет;;', encoding='cp1251')
    assert client.post(path, headers=outsider, json=data).status_code == 403
    result = client.post(path, headers=owner, json=data)
    assert result.status_code == 200, result.text
    assert [x['status'] for x in result.json()['rows']] == ['ready', 'on_launch', 'duplicate', 'share_link', 'unrecognized']
    assert client.get(f'/api/groups/{gid}', headers=known).status_code == 403
    data['confirm'] = True
    result = client.post(path, headers=owner, json=data).json()
    assert result['confirmed']
    assert '?start=invite_' in result['invite_link'] and 'startapp=' not in result['invite_link']
    assert result['rows'][0]['status'] == 'queued'
    assert client.get(f'/api/groups/{gid}', headers=known).status_code == 200
    # Repeating the same request cannot duplicate memberships or notifications.
    assert client.post(path, headers=owner, json=data).status_code == 200
    with Session(engine) as s:
        assert s.scalar(select(func.count()).select_from(main.Member)) == 2
        assert s.scalar(select(func.count()).select_from(main.Notice).where(main.Notice.kind == 'i')) == 1
        text = s.scalar(select(main.Notice.text).where(main.Notice.kind == 'i'))
        assert f'https://t.me/factory_test_bot?start=group_{gid}' in text
        assert s.scalar(select(func.count()).select_from(main.CorporateInvitation)) == 1
    stranger = login(50)
    assert client.get('/api/groups', headers=stranger).json() == []
    newcomer = login(30)
    assert client.get('/api/groups', headers=newcomer).json()[0]['id'] == gid
    login(30)
    with Session(engine) as s:
        assert s.scalar(select(func.count()).select_from(main.CorporateInvitation)) == 0
        assert s.scalar(select(func.count()).select_from(main.Notice).where(main.Notice.kind == 'i')) == 2
        assert s.scalar(select(main.User.telegram).where(main.User.id == s.get(main.Group, gid).owner)) == '10'
    assert client.request('DELETE', f'/api/groups/{gid}', headers=owner, json={'confirm': True, 'round': 1}).status_code == 200


def test_xlsx_detects_reordered_columns_and_numeric_phone():
    workbook = Workbook()
    sheet = workbook.active
    sheet.append(['ФИО', 'Телефон', 'Telegram username'])
    sheet.append(['Ученик', 77771112233, 'gnome_20'])
    sheet.append(['Другой', 77772223344, None])
    stream = io.BytesIO()
    workbook.save(stream)
    data = ImportIn(filename='students.xlsx', content=base64.b64encode(stream.getvalue()).decode())
    rows = contacts(read_rows(data))
    assert rows[0]['kind'] == 'username' and rows[0]['contact'] == 'gnome_20'
    assert rows[1]['kind'] == 'phone' and rows[1]['contact'] == '+77772223344'


def test_bad_files_and_import_after_draw(app):
    client, _, login, _, _ = app
    owner = login(10)
    gid = new_group(client, owner)
    path = f'/api/groups/{gid}/corporate/import'
    for data in [payload('Имя,Класс\nПетя,10'), {'filename': 'a.xlsx', 'content': '!!!'},
                 payload('Telegram\n' + '\n'.join('@gnome_' + str(x) for x in range(1021)))]:
        assert client.post(path, headers=owner, json=data).status_code == 422
    for tid in (20, 30):
        login(tid)
    assert client.post(path, headers=owner, json=payload('Telegram\n@gnome_20\n@gnome_30', True)).status_code == 200
    assert client.post(f'/api/groups/{gid}/draw', headers=owner).status_code == 200
    assert client.post(path, headers=owner, json=payload('Telegram\n@gnome_40', True)).status_code == 409


def test_leave_requires_confirmation_prevents_autoenroll_allows_explicit_rejoin(app):
    client, update, login, engine, _ = app
    update({'from': person(30), 'text': '/creategroup'})
    owner, participant = login(30), login(10)
    gid = client.get('/api/groups', headers=owner).json()[0]['id']
    path = f'/api/groups/{gid}'
    code = client.get(path, headers=owner).json()['code']
    assert client.post(path + '/leave', headers=owner, json={'confirm': True, 'round': 1}).status_code == 409
    assert client.post(path + '/leave', headers=participant, json={'confirm': False, 'round': 1}).status_code == 409
    assert client.post(path + '/leave', headers=participant, json={'confirm': True, 'round': 1}).status_code == 200
    update({'from': person(10), 'text': 'Я всё ещё в чате'})
    login(10, 'group_' + str(gid))
    assert client.get('/api/groups', headers=participant).json() == []
    assert client.get('/api/me', headers=participant).status_code == 200
    assert client.post('/api/groups/join', headers=participant, json={'code': code}).status_code == 200
    settings = {'name': 'Друзья', 'budget': 5000, 'draw_at': '2030-12-20T12:00:00Z', 'gift_at': '2030-12-25T12:00:00Z'}
    assert client.put(path + '/settings', headers=owner, json=settings).status_code == 200
    assert client.post(path + '/draw', headers=owner).status_code == 200
    assert client.post(path + '/leave', headers=participant, json={'confirm': True, 'round': 1}).status_code == 409
    assert client.post(path + '/leave', headers=participant, json={'confirm': True, 'round': 1, 'reset_draw': True}).json()['draw_reset']
    group = client.get(path, headers=owner).json()
    assert not group['drawn'] and group['round'] == 2 and group['recipient'] is None
    with Session(engine) as s:
        assert s.scalar(select(func.count()).select_from(main.Pair)) == 0
        assert s.scalar(select(func.count()).select_from(main.User)) == 3
