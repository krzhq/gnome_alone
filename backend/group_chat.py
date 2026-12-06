"""Persistent Telegram-chat membership, exchange setup and daily Advent wishes."""
import asyncio
import html
import json
import logging
import os
import re
import secrets
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import parse_qsl
from zoneinfo import ZoneInfo

import httpx
from sqlalchemy import select, delete, func, or_
from sqlalchemy.orm import Session

RANDOM = secrets.SystemRandom()
PHRASES = json.loads((Path(__file__).parent / 'data' / 'advent_messages.json').read_text(encoding='utf-8'))
HELP = ('🎄 Команды фабрики в Telegram-чате:\n'
        '/creategroup (или /create) — создать обмен; автор команды станет организатором.\n'
        '/advent — включить ежедневные персональные пожелания в этом чате.\n'
        '/adventoff — выключить адвент.\n'
        '/stats — общий прогресс без тайных пар.\n'
        '/unbind — отвязать чат и удалить связанный обмен после подтверждения.\n'
        '/help — эта подсказка.\n\n'
        'Сделайте бота администратором с правом отправлять сообщения: так он увидит '
        'обычные сообщения и события участников. Telegram не отдаёт полный список '
        'людей: молчавшим участникам достаточно открыть группу кнопкой Mini App '
        'или один раз написать в чат, пока бот здесь.')


def models():
    from backend import main
    return main


async def telegram(method, payload):
    m = models()
    if not m.TOKEN:
        return None
    try:
        async with httpx.AsyncClient(timeout=10) as client:
            response = await client.post(f'https://api.telegram.org/bot{m.TOKEN}/{method}', json=payload)
        data = response.json()
        return data.get('result') if response.is_success and data.get('ok') else None
    except (httpx.HTTPError, ValueError):
        # Never log exceptions containing the token-bearing URL.
        logging.warning('Telegram request failed: method=%s', method)
        return None


async def chat_roster(chat_id):
    admins, count = await asyncio.gather(
        telegram('getChatAdministrators', {'chat_id': chat_id}),
        telegram('getChatMemberCount', {'chat_id': chat_id}))
    return [item.get('user', {}) for item in (admins or [])], count


async def enroll_launch(s, user, init_data):
    """Called only AFTER Telegram HMAC validation by auth/resume.

    A previously silent member can open the group's Mini App link and join with
    no extra form. The signed start parameter alone is not membership proof:
    getChatMember must independently confirm that account in the real chat.
    """
    m = models()
    values = dict(parse_qsl(init_data))
    target = re.fullmatch(r'group_(\d+)', values.get('start_param', ''))
    if not target or not user.telegram.isdecimal():
        return
    group = s.get(m.Group, int(target.group(1)))
    if not group:
        return
    # A signed relaunch by an existing member needs no Telegram lookup. Do not
    # lock the entire exchange on every auth/resume from its invitation link.
    if s.get(m.RemovedGroupMember, (group.id, user.id)) or s.scalar(select(m.Member.id).where(m.Member.group == group.id, m.Member.user == user.id)):
        return
    link = s.scalar(select(m.TelegramGroupLink).where(m.TelegramGroupLink.group == group.id))
    chat = s.get(m.TelegramChat, link.chat_id) if link else None
    if not chat or not chat.active:
        return
    chat_id, gid, tid = chat.chat_id, group.id, user.telegram
    s.commit()  # Verified profile updates can persist; release DB before network.
    membership = await telegram('getChatMember', {'chat_id': chat_id, 'user_id': int(tid)})
    if not membership or not (membership.get('status') in ('member', 'administrator', 'creator') or membership.get('status') == 'restricted' and membership.get('is_member')):
        return
    person = membership.get('user') or json.loads(values.get('user', '{}'))
    if str(person.get('id')) == tid:
        group = s.scalar(select(m.Group).where(m.Group.id == gid).with_for_update())
        chat = s.get(m.TelegramChat, chat_id, populate_existing=True)
        link = s.get(m.TelegramGroupLink, chat_id, populate_existing=True)
        if group and chat and chat.active and link and link.group == gid:
            record_person(s, chat, person)


def record_person(s, chat, person, active=True):
    m = models()
    if not isinstance(person, dict) or person.get('is_bot') or not isinstance(person.get('id'), int):
        return None
    tid = person['id']
    user = s.scalar(select(m.User).where(m.User.telegram == str(tid)))
    name = (' '.join(filter(None, [person.get('first_name'), person.get('last_name')])) or person.get('username') or 'Гном')[:100]
    if not user:
        user = m.User(telegram=str(tid), name=name, avatar='')
        s.add(user)
        s.flush()
    else:
        user.name = name
    profile = s.get(m.Profile, user.id)
    if not profile:
        profile = m.Profile(user=user.id)
        s.add(profile)
    profile.username = str(person.get('username', ''))[:64]
    person_row = s.get(m.TelegramChatMember, (chat.chat_id, tid))
    if not person_row:
        person_row = m.TelegramChatMember(chat_id=chat.chat_id, telegram_id=tid, user=user.id)
        s.add(person_row)
    person_row.active = int(active)
    person_row.user = user.id
    if active:
        link = s.get(m.TelegramGroupLink, chat.chat_id)
        group = s.get(m.Group, link.group) if link else None
        if group and not group.drawn and not s.get(m.RemovedGroupMember, (group.id, user.id)) and not s.scalar(select(m.Member).where(m.Member.group == group.id, m.Member.user == user.id)):
            s.add(m.Member(group=group.id, user=user.id))
            from backend.funds import invite_new_member
            invite_new_member(s, group.id, user.id)
    else:
        link = s.get(m.TelegramGroupLink, chat.chat_id)
        group = s.get(m.Group, link.group) if link else None
        if group and not group.drawn and group.owner != user.id:
            from backend.funds import remove_member_funds
            remove_member_funds(s, group.id, user.id)
            s.execute(delete(m.Exclusion).where(m.Exclusion.group == group.id, or_(m.Exclusion.a == user.id, m.Exclusion.b == user.id)))
            s.execute(delete(m.Member).where(m.Member.group == group.id, m.Member.user == user.id))
    # Leaving a chat stops Advent; a completed draw never changes silently.
    return user


def delete_exchange(s, gid):
    m = models()
    from backend.funds import remove_group_funds
    remove_group_funds(s, gid)
    pairs = select(m.Pair.id).where(m.Pair.group == gid)
    s.execute(delete(m.Message).where(m.Message.pair.in_(pairs)))
    s.execute(delete(m.Delivery).where(m.Delivery.pair.in_(pairs)))
    for model in (m.Pair, m.Exclusion, m.Member, m.RemovedGroupMember, m.CorporateInvitation, m.DrawState, m.DrawRuntime, m.DrawArchive, m.GameScore, m.TelegramGroupLink):
        s.execute(delete(model).where(model.group == gid))
    s.execute(delete(m.Group).where(m.Group.id == gid))


async def may_manage(s, chat, sender_id):
    m = models()
    link = s.get(m.TelegramGroupLink, chat.chat_id)
    group = s.get(m.Group, link.group) if link else None
    user = s.scalar(select(m.User).where(m.User.telegram == str(sender_id)))
    if group and user and group.owner == user.id:
        return True
    membership = await telegram('getChatMember', {'chat_id': chat.chat_id, 'user_id': sender_id})
    return bool(membership and membership.get('status') in ('creator', 'administrator'))


async def group_button(gid):
    from backend import bot
    handle = bot.BOT_HANDLE
    if not handle:
        info = await telegram('getMe', {})
        if info:
            handle = info.get('username', '')
            bot.BOT_HANDLE = handle
    if not re.fullmatch(r'[A-Za-z0-9_]+', handle or ''):
        return None
    # Telegram group chats do not support inline web_app buttons, but Mini App
    # deep links do. The server still checks actual exchange membership.
    return {'inline_keyboard': [[{'text': '🎁 Открыть группу на фабрике',
                                'url': f'https://t.me/{handle}?startapp=group_{gid}'}]]}


async def handle_update(update):
    m = models()
    message = update.get('message') or {}
    event = update.get('my_chat_member') or update.get('chat_member') or {}
    info = event.get('chat') or message.get('chat') or {}
    if info.get('type') not in ('group', 'supergroup') or not isinstance(info.get('id'), int):
        if message.get('text', '').split('@')[0].strip() == '/help':
            return {'method': 'sendMessage', 'chat_id': info.get('id'), 'text': HELP}
        return None
    sender = event.get('from') or message.get('from') or {}
    raw = message.get('text', '').strip()
    parts = raw.split(maxsplit=1)
    command_token = parts[0][1:] if parts and parts[0].startswith('/') else ''
    from backend import bot
    if '@' in command_token:
        command_token, target = command_token.split('@', 1)
        if bot.BOT_HANDLE and target.casefold() != bot.BOT_HANDLE.casefold():
            command_token = ''
    command = {'create': 'creategroup', 'статистика': 'stats', 'statistika': 'stats'}.get(command_token.casefold(), command_token.casefold())
    admins, count = ([], None)
    if update.get('my_chat_member') or command in ('creategroup', 'advent'):
        admins, count = await chat_roster(info['id'])
    with Session(m.engine) as s, s.begin():
        # Atomic receipt insertion protects mutations from Telegram retries/restarts.
        uid = update.get('update_id')
        if isinstance(uid, int):
            from sqlalchemy.dialects.postgresql import insert as pg_insert
            from sqlalchemy.dialects.sqlite import insert as sqlite_insert
            insert = pg_insert if s.bind.dialect.name == 'postgresql' else sqlite_insert
            if s.scalar(insert(m.TelegramUpdate).values(update_id=uid, created=int(time.time())).on_conflict_do_nothing().returning(m.TelegramUpdate.update_id)) is None:
                return {'ok': True}
        chat = s.scalar(select(m.TelegramChat).where(m.TelegramChat.chat_id == info['id']).with_for_update())
        if not chat:
            chat = m.TelegramChat(chat_id=info['id'], title=str(info.get('title', 'Друзья фабрики'))[:100],
                                  added_by=sender.get('id', 0), timezone=os.getenv('ADVENT_TIMEZONE', 'Asia/Qyzylorda'))
            s.add(chat)
            s.flush()
            if s.get(m.TelegramGroupLink, chat.chat_id):
                chat.setup_complete = 1  # An older manual binding already has settings.
        chat.title = str(info.get('title') or chat.title)[:100]
        if isinstance(count, int):
            chat.member_count = count

        def answer(text, markup=None):
            reply = {'method': 'sendMessage', 'chat_id': chat.chat_id, 'text': text}
            if markup:
                reply['reply_markup'] = markup
                if markup.get('force_reply') and isinstance(message.get('message_id'), int):
                    reply['reply_parameters'] = {'message_id': message['message_id'], 'allow_sending_without_reply': True}
            return reply

        # Persist the real chat ID across a basic-group -> supergroup migration.
        if message.get('migrate_to_chat_id'):
            new_id = message['migrate_to_chat_id']
            new_chat = s.get(m.TelegramChat, new_id)
            if not new_chat:
                new_chat = m.TelegramChat(chat_id=new_id, title=chat.title, added_by=chat.added_by,
                    active=chat.active, member_count=chat.member_count, setup_complete=chat.setup_complete,
                    advent_enabled=chat.advent_enabled, advent_started_by=chat.advent_started_by, timezone=chat.timezone)
                s.add(new_chat)
                s.flush()
            else:
                new_chat.setup_complete = max(new_chat.setup_complete, chat.setup_complete)
                new_chat.advent_enabled = max(new_chat.advent_enabled, chat.advent_enabled)
                new_chat.advent_started_by = new_chat.advent_started_by or chat.advent_started_by
                new_chat.timezone = chat.timezone
            for person in s.scalars(select(m.TelegramChatMember).where(m.TelegramChatMember.chat_id == chat.chat_id)).all():
                if not s.get(m.TelegramChatMember, (new_id, person.telegram_id)):
                    s.add(m.TelegramChatMember(chat_id=new_id, telegram_id=person.telegram_id, user=person.user, active=person.active))
            link = s.get(m.TelegramGroupLink, chat.chat_id)
            if link and not s.get(m.TelegramGroupLink, new_id):
                s.add(m.TelegramGroupLink(chat_id=new_id, group=link.group, linked_by=link.linked_by))
                s.delete(link)
            for job in s.scalars(select(m.AdventDelivery).where(m.AdventDelivery.chat_id == chat.chat_id)).all():
                duplicate = s.scalar(select(m.AdventDelivery).where(m.AdventDelivery.chat_id == new_id, m.AdventDelivery.day == job.day, m.AdventDelivery.telegram_id == job.telegram_id))
                if not duplicate:
                    job.chat_id = new_id
                else:
                    job.status = 'skipped'
            chat.active, chat.advent_enabled = 0, 0
            return None
        if update.get('my_chat_member'):
            old = event.get('old_chat_member', {}).get('status')
            new = event.get('new_chat_member', {})
            state = new.get('status')
            chat.active = int(state in ('member', 'administrator', 'creator') or state == 'restricted' and new.get('is_member') and new.get('can_send_messages', True))
            if not chat.active:
                chat.advent_enabled = 0
                return None
            for person in [sender, *admins]:
                record_person(s, chat, person)
            if old in ('left', 'kicked', 'restricted') or old is None:
                return answer('🎄 Фабрика подключена к этому чату!\n/creategroup — создать обмен, /advent — пожелания каждому, /help — все команды.\nНазначьте меня администратором с правом отправки сообщений: тогда я смогу замечать участников автоматически. Telegram не передаёт мне полный список молчавших людей.')
        if not chat.active:
            if command == 'adventoff':
                return answer('Адвент выключен. Чтобы снова включить, отправьте /advent.')
            # /creategroup explicitly reconnects after a confirmed /unbind.
            if command not in ('creategroup', 'help', 'start'):
                return None
            if command == 'creategroup':
                chat.active = 1
        user = record_person(s, chat, sender)
        for person in admins + message.get('new_chat_members', []):
            record_person(s, chat, person)
        if message.get('left_chat_member'):
            record_person(s, chat, message['left_chat_member'], False)
        if update.get('chat_member'):
            changed = event.get('new_chat_member', {})
            present = changed.get('status') in ('member', 'administrator', 'creator') or changed.get('status') == 'restricted' and changed.get('is_member')
            record_person(s, chat, changed.get('user', {}), bool(present))
            return None
        if command in ('help', 'start'):
            return answer(HELP)
        # Old /bind intentionally has no command handler or menu entry.
        link = s.get(m.TelegramGroupLink, chat.chat_id)
        group = s.get(m.Group, link.group) if link else None
        sender_id = sender.get('id')
        if raw == 'ОТВЯЗАТЬБОТА':
            if not chat.unbind_by or chat.unbind_until < time.time():
                return answer('Подтверждение истекло или не запрашивалось. Сначала отправьте /unbind.')
            if sender_id != chat.unbind_by:
                return answer('Подтвердить должен тот, кто отправил /unbind.')
            if not await may_manage(s, chat, sender_id):
                return answer('Удалить обмен может его организатор или администратор этого Telegram-чата.')
            if group:
                delete_exchange(s, group.id)
            s.execute(delete(m.AdventDelivery).where(m.AdventDelivery.chat_id == chat.chat_id))
            s.execute(delete(m.TelegramChatMember).where(m.TelegramChatMember.chat_id == chat.chat_id))
            chat.active, chat.advent_enabled, chat.unbind_by, chat.unbind_until = 0, 0, None, 0
            return answer('Фабрика отвязана. Связанный обмен, его чаты и расписание адвента удалены. Профили и другие группы сохранены.')
        if command == 'unbind':
            if not await may_manage(s, chat, sender_id):
                return answer('Отвязать чат может организатор обмена или администратор Telegram-чата.')
            chat.unbind_by, chat.unbind_until = sender_id, int(time.time()) + 300
            return answer('Удалить связанный обмен и остановить адвент?\nВ течение 5 минут ответьте на это сообщение точным текстом: ОТВЯЗАТЬБОТА\nЭто удалит только обмен, привязанный к этому чату.', {'force_reply': True, 'selective': True, 'input_field_placeholder': 'ОТВЯЗАТЬБОТА'})
        if command == 'creategroup':
            if not user:
                return answer('Отправьте /creategroup от своего личного Telegram-аккаунта, без анонимного режима администратора.')
            if not group:
                now = datetime.now(timezone.utc)
                group = m.Group(owner=user.id, name=chat.title, budget=15000,
                    draw_at=(now + timedelta(days=3)).isoformat(), gift_at=(now + timedelta(days=10)).isoformat(), code=secrets.token_hex(5).upper())
                s.add(group)
                s.flush()
                s.add(m.DrawState(group=group.id, ready=0, error=''))
                s.add(m.TelegramGroupLink(chat_id=chat.chat_id, group=group.id, linked_by=user.id))
                chat.setup_complete = 0
            if not group.drawn:
                for person in s.scalars(select(m.TelegramChatMember).where(m.TelegramChatMember.chat_id == chat.chat_id, m.TelegramChatMember.active == 1)):
                    if not s.get(m.RemovedGroupMember, (group.id, person.user)) and not s.scalar(select(m.Member).where(m.Member.group == group.id, m.Member.user == person.user)):
                        s.add(m.Member(group=group.id, user=person.user))
                        from backend.funds import invite_new_member
                        invite_new_member(s, group.id, person.user)
            n = s.scalar(select(func.count()).select_from(m.Member).where(m.Member.group == group.id))
            return answer(f'🎁 Обмен «{group.name}» готов. Добавлено участников: {n}.\nАвтор первой команды — организатор; откройте Mini App и настройте бюджет и даты.\nМолчавшим участникам достаточно открыть группу кнопкой ниже или один раз написать в этом чате до жеребьёвки. Их профиль и членство создадутся автоматически, без регистрации.', await group_button(group.id))
        if command in ('advent', 'adventoff'):
            stop = command == 'adventoff' or len(parts) > 1 and parts[1].casefold() in ('stop', 'стоп')
            if stop:
                if sender_id != chat.advent_started_by and not await may_manage(s, chat, sender_id):
                    return answer('Остановить адвент может запустивший его участник, организатор или администратор.')
                chat.advent_enabled = 0
                return answer('Адвент выключен. Чтобы снова включить, отправьте /advent.')
            chat.advent_enabled, chat.advent_started_by = 1, chat.advent_started_by or sender_id or 0
            plan_day(s, chat, datetime.now(timezone.utc))
            return answer('Адвент включён! Ожидайте сюрпризов и тёплых пожеланий!\n\nЧтобы выключить, отправьте /adventoff.')
        if command == 'stats':
            if not group:
                return answer('Обмен ещё не создан. Отправьте /creategroup. Адвент можно запустить отдельно: /advent.')
            n = s.scalar(select(func.count()).select_from(m.Member).where(m.Member.group == group.id))
            pairs = s.scalars(select(m.Pair).where(m.Pair.group == group.id)).all()
            return answer(f'🎁 {group.name}\nУчастников: {n}\nЖеребьёвка: {"проведена" if group.drawn else "ожидается"}\nКуплено: {sum(p.bought for p in pairs)}/{len(pairs)}\nПолучено: {sum(p.received for p in pairs)}/{len(pairs)}\nПары остаются тайными.')
    return None


def plan_day(s, chat, now):
    m = models()
    local = now.astimezone(ZoneInfo(chat.timezone))
    start = local.replace(hour=9, minute=0, second=0, microsecond=0)
    end = local.replace(hour=22, minute=0, second=0, microsecond=0)
    if local >= end - timedelta(minutes=2):
        start, end = start + timedelta(days=1), end + timedelta(days=1)
    start = max(start, local + timedelta(minutes=1))
    day = start.date().isoformat()
    already = set(s.scalars(select(m.AdventDelivery.telegram_id).where(m.AdventDelivery.chat_id == chat.chat_id, m.AdventDelivery.day == day)))
    people = [p for p in s.scalars(select(m.TelegramChatMember).where(m.TelegramChatMember.chat_id == chat.chat_id, m.TelegramChatMember.active == 1)) if p.telegram_id not in already]
    RANDOM.shuffle(people)
    slot = max(1, (end - start).total_seconds() / max(len(people), 1))
    for i, person in enumerate(people):
        history = set(s.scalars(select(m.AdventDelivery.phrase).where(m.AdventDelivery.chat_id == chat.chat_id, m.AdventDelivery.telegram_id == person.telegram_id).order_by(m.AdventDelivery.id.desc()).limit(399)))
        available = list(set(range(len(PHRASES))) - history)
        due = start + timedelta(seconds=slot * (i + RANDOM.uniform(.12, .78)))
        s.add(m.AdventDelivery(chat_id=chat.chat_id, telegram_id=person.telegram_id, user=person.user,
            day=day, scheduled_at=due.astimezone(timezone.utc).isoformat(), phrase=RANDOM.choice(available)))


async def advent_tick(now=None):
    """Persist schedules, then claim at most one due wish per chat per tick."""
    m = models()
    now = now or datetime.now(timezone.utc)
    with Session(m.engine) as s, s.begin():
        for chat in s.scalars(select(m.TelegramChat).where(m.TelegramChat.active == 1, m.TelegramChat.advent_enabled == 1).with_for_update(skip_locked=True)):
            plan_day(s, chat, now)
            today = now.astimezone(ZoneInfo(chat.timezone)).date().isoformat()
            s.query(m.AdventDelivery).filter(m.AdventDelivery.chat_id == chat.chat_id, m.AdventDelivery.day < today, m.AdventDelivery.status.in_(['pending', 'sending'])).update({'status': 'skipped'})
        # Expire old receipts without keeping Telegram message contents.
        s.execute(delete(m.TelegramUpdate).where(m.TelegramUpdate.created < int(now.timestamp()) - 7 * 86400))
    with Session(m.engine) as s:
        ids = list(s.scalars(select(m.TelegramChat.chat_id).where(m.TelegramChat.active == 1, m.TelegramChat.advent_enabled == 1)))
    for chat_id in ids:
        with Session(m.engine) as s, s.begin():
            chat = s.scalar(select(m.TelegramChat).where(m.TelegramChat.chat_id == chat_id).with_for_update(skip_locked=True))
            if not chat or not chat.active or not chat.advent_enabled or chat.next_send_at and datetime.fromisoformat(chat.next_send_at) > now:
                continue
            if not 9 <= now.astimezone(ZoneInfo(chat.timezone)).hour < 22:
                continue
            job = s.scalar(select(m.AdventDelivery).where(m.AdventDelivery.chat_id == chat_id,
                m.AdventDelivery.status.in_(['pending', 'sending']), m.AdventDelivery.scheduled_at <= now.isoformat(),
                m.AdventDelivery.lease_until <= int(now.timestamp()), m.AdventDelivery.attempts < 5)
                .order_by(m.AdventDelivery.scheduled_at).with_for_update(skip_locked=True).limit(1))
            if not job:
                continue
            participant = s.get(m.TelegramChatMember, (chat_id, job.telegram_id))
            if not participant or not participant.active:
                job.status = 'skipped'
                continue
            user, profile = s.get(m.User, job.user), s.get(m.Profile, job.user)
            if not user or user.telegram != str(job.telegram_id):
                job.status = 'skipped'
                continue
            username = profile.username if profile else ''
            label = '@' + username if re.fullmatch(r'[A-Za-z][A-Za-z0-9_]{4,31}', username) else user.name
            mention = f'<a href="tg://user?id={job.telegram_id}">{html.escape(label)}</a>'
            from backend.localization import translate, language_of
            text = f'🎄 {mention}, {html.escape(translate(PHRASES[job.phrase], language_of(user)))}'
            job_id = job.id
            job.status, job.lease_until, job.attempts = 'sending', int(now.timestamp()) + 120, job.attempts + 1
            people = s.scalar(select(func.count()).select_from(m.TelegramChatMember).where(m.TelegramChatMember.chat_id == chat_id, m.TelegramChatMember.active == 1)) or 1
            delay = min(600, max(30, int(13 * 3600 / people / 4)))
            chat.next_send_at = (now + timedelta(seconds=delay)).isoformat()
        result = await telegram('sendMessage', {'chat_id': chat_id, 'text': text, 'parse_mode': 'HTML'})
        with Session(m.engine) as s, s.begin():
            job = s.get(m.AdventDelivery, job_id)
            if job:
                if result is not None:
                    job.status, job.sent_at = 'sent', now.isoformat()
                else:
                    job.status = 'pending' if job.attempts < 5 else 'failed'
                    job.lease_until = int(now.timestamp()) + min(3600, 120 * 2 ** job.attempts)
