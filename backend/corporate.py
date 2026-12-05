"""Bounded spreadsheet import; no client-supplied identity is trusted for login."""
import base64
import binascii
import csv
import io
import os
import re
import zipfile
from datetime import datetime, timezone, timedelta

from fastapi import APIRouter, Depends, Header, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select, func

router = APIRouter(prefix='/api/groups/{gid}/corporate')
MAX_BYTES, MAX_ROWS, MAX_COLUMNS = 5 * 1024 * 1024, 1000, 100


def models():
    from backend import main
    return main


def db():
    yield from models().db()


def current(authorization: str = Header(default=''), s=Depends(db)):
    return models().current(authorization=authorization, s=s)


class ImportIn(BaseModel):
    filename: str = Field(min_length=1, max_length=200)
    content: str = Field(max_length=7 * 1024 * 1024)
    confirm: bool = False


def bounded_rows(source):
    rows = []
    for number, row in enumerate(source, 1):
        if number > MAX_ROWS + 20 or len(row) > MAX_COLUMNS:
            raise HTTPException(422, 'В файле должно быть не больше 1000 участников и 100 столбцов.')
        values = [str(x).strip()[:300] if x is not None else '' for x in row]
        if any(values):
            rows.append((number, values))
    return rows


def read_rows(data):
    try:
        raw = base64.b64decode(data.content, validate=True)
    except (ValueError, binascii.Error):
        raise HTTPException(422, 'Не удалось прочитать файл. Загрузите CSV или Excel .xlsx.')
    if not raw or len(raw) > MAX_BYTES:
        raise HTTPException(422, 'Размер файла должен быть от 1 байта до 5 МБ.')
    suffix = data.filename.lower().rsplit('.', 1)[-1]
    try:
        if suffix == 'csv':
            try:
                text = raw.decode('utf-8-sig')
            except UnicodeDecodeError:
                text = raw.decode('cp1251')
            try:
                dialect = csv.Sniffer().sniff(text[:8192], delimiters=',;\t|')
            except csv.Error:
                dialect = csv.excel
            return bounded_rows(csv.reader(io.StringIO(text), dialect))
        if suffix == 'xlsx':
            with zipfile.ZipFile(io.BytesIO(raw)) as archive:
                if len(archive.infolist()) > 1000 or sum(x.file_size for x in archive.infolist()) > 25 * 1024 * 1024:
                    raise HTTPException(422, 'Этот Excel слишком большой. Оставьте только список участников.')
            from openpyxl import load_workbook
            workbook = load_workbook(io.BytesIO(raw), read_only=True, data_only=True, keep_links=False)
            try:
                for sheet in workbook.worksheets:
                    if (sheet.max_column or 0) > MAX_COLUMNS:
                        raise HTTPException(422, 'В таблице должно быть не больше 100 столбцов.')
                    rows = bounded_rows(sheet.iter_rows(values_only=True, max_row=min(sheet.max_row or MAX_ROWS + 21, MAX_ROWS + 21),
                                                       max_col=min(sheet.max_column or MAX_COLUMNS, MAX_COLUMNS)))
                    if rows:
                        return rows
                return []
            finally:
                workbook.close()
    except HTTPException:
        raise
    except Exception:
        raise HTTPException(422, 'Не удалось прочитать таблицу. Сохраните её как CSV или Excel .xlsx.')
    raise HTTPException(422, 'Поддерживаются CSV и Excel .xlsx.')


def identity(value, hint=''):
    value = value.strip()
    handle = re.fullmatch(r'(?:@|(?:https?://)?(?:www\.)?(?:t\.me|telegram\.me)/)([A-Za-z][A-Za-z0-9_]{3,31})/?', value, re.I)
    if handle:
        return 'username', handle[1].lower()
    if hint == 'username' and re.fullmatch(r'[A-Za-z][A-Za-z0-9_]{3,31}', value):
        return 'username', value.lower()
    if hint == 'id' and re.fullmatch(r'[1-9][0-9]{0,15}', value):
        return 'id', value
    digits = re.sub(r'[\s()+.\-]', '', value)
    if (hint == 'phone' or value.startswith('+')) and re.fullmatch(r'[0-9]{10,15}', digits):
        return 'phone', '+' + digits
    return None


def header_hint(value):
    key = re.sub(r'[\s_\-]+', '', value.lower())
    if key in ('telegramid', 'tgid', 'телеграмid'):
        return 'id'
    if any(x in key for x in ('телефон', 'phone', 'мобильн')):
        return 'phone'
    if any(x in key for x in ('telegram', 'телеграм', 'username', 'юзернейм')) or key in ('тг', 'user', 'ник', 'tg', 'тгученика', 'тгпользователя'):
        return 'username'
    return ''


def contacts(rows):
    header = next(((i, {c: header_hint(v) for c, v in enumerate(values) if header_hint(v)})
                   for i, (_, values) in enumerate(rows[:10]) if any(header_hint(v) for v in values)), None)
    start, hints = (header[0] + 1, header[1]) if header else (0, {})
    result, seen = [], set()
    for number, row in rows[start:]:
        found = [identity(v, hints.get(c, '')) for c, v in enumerate(row)]
        found = [x for x in found if x]
        item = next((x for x in found if x[0] != 'phone'), found[0] if found else None)
        if not item:
            result.append({'row': number, 'kind': 'unknown', 'contact': '', 'status': 'unrecognized'})
        elif item in seen:
            result.append({'row': number, 'kind': item[0], 'contact': item[1], 'status': 'duplicate'})
        else:
            seen.add(item)
            result.append({'row': number, 'kind': item[0], 'contact': item[1], 'status': ''})
    if len(result) > MAX_ROWS:
        raise HTTPException(422, 'Можно импортировать не больше 1000 участников за раз.')
    if not any(x['kind'] != 'unknown' for x in result):
        raise HTTPException(422, 'Не нашли контакты. Добавьте столбец Telegram с @username или столбец «Телефон».')
    return result


def invite_notice(s, group, uid):
    m = models()
    from backend import bot
    link = f'https://t.me/{bot.BOT_HANDLE}?start=group_{group.id}' if bot.BOT_HANDLE else os.getenv('APP_URL', '').rstrip('/') + '?group=' + str(group.id)
    m.notice(s, uid, f'Вас пригласили в группу «{group.name}»! Откройте фабрику и заполните вишлист.\n{link}', 'i')


def claim_invitations(s, user, username):
    """Called only with a username from freshly verified Telegram initData."""
    if not username:
        return
    m = models()
    username = username.lower()
    ids = list(s.scalars(select(m.CorporateInvitation.group).where(m.CorporateInvitation.username == username).order_by(m.CorporateInvitation.group)))
    for gid in ids:
        group = s.scalar(select(m.Group).where(m.Group.id == gid).with_for_update())
        pending = s.get(m.CorporateInvitation, (gid, username), populate_existing=True)
        if not group or not pending:
            continue
        if group.drawn or datetime.fromisoformat(pending.created_at) < datetime.now(timezone.utc) - timedelta(days=30):
            s.delete(pending)
            continue
        if s.get(m.RemovedGroupMember, (gid, user.id)):
            continue
        if not s.scalar(select(m.Member).where(m.Member.group == gid, m.Member.user == user.id)):
            s.add(m.Member(group=gid, user=user.id))
            s.flush()
            from backend.funds import invite_new_member
            invite_new_member(s, gid, user.id)
            invite_notice(s, group, user.id)
        s.delete(pending)


@router.post('/import')
def import_members(gid: int, data: ImportIn, u=Depends(current), s=Depends(db)):
    m = models()
    m.member(s, gid, u.id, True)
    m.check_round(s, gid)
    group = s.get(m.Group, gid)
    if group.drawn:
        raise HTTPException(409, 'Импорт доступен до жеребьёвки.')
    result = contacts(read_rows(data))
    for row in result:
        if row['status']:
            continue
        user = None
        if row['kind'] == 'username':
            matches = list(s.scalars(select(m.User).join(m.Profile, m.Profile.user == m.User.id).where(func.lower(m.Profile.username) == row['contact'])))
            user = matches[0] if len(matches) == 1 else None
        elif row['kind'] == 'id':
            user = s.scalar(select(m.User).where(m.User.telegram == row['contact']))
        if user and s.get(m.RemovedGroupMember, (gid, user.id)):
            row['status'] = 'excluded'
        elif user and s.scalar(select(m.Member).where(m.Member.group == gid, m.Member.user == user.id)):
            row['status'] = 'member'
        elif user:
            row['status'] = 'queued' if data.confirm else 'ready'
            if data.confirm:
                s.add(m.Member(group=gid, user=user.id))
                s.flush()
                from backend.funds import invite_new_member
                invite_new_member(s, gid, user.id)
                invite_notice(s, group, user.id)
        elif row['kind'] == 'username':
            row['status'] = 'pending' if data.confirm else 'on_launch'
            if data.confirm and not s.get(m.CorporateInvitation, (gid, row['contact'])):
                s.add(m.CorporateInvitation(group=gid, username=row['contact']))
        else:
            row['status'] = 'share_link'
    if data.confirm:
        s.commit()
    from backend import bot
    link = f'https://t.me/{bot.BOT_HANDLE}?start=invite_{group.code}' if bot.BOT_HANDLE else os.getenv('APP_URL', '').rstrip('/') + '?join=' + group.code
    return {'rows': result, 'confirmed': data.confirm, 'invite_link': link}
