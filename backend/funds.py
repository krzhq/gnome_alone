"""Private gift contributions: declarations only, no payment processing."""
from datetime import datetime, timezone
from decimal import Decimal
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, Header, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select, delete, or_

router = APIRouter(prefix='/api/groups/{gid}/funds', tags=['gift funds'])


def models():
    from backend import main
    return main


def database():
    yield from models().db()


def current(authorization: str = Header(default=''), s=Depends(database)):
    return models().current(authorization=authorization, s=s)


class CreateFundIn(BaseModel):
    request_id: UUID = Field(default_factory=uuid4)
    recipient_id: int | None = Field(default=None, gt=0)
    use_my_recipient: bool = False
    round: int | None = Field(default=None, ge=1)
    goal: str = Field(min_length=1, max_length=180)
    target_amount: Decimal = Field(gt=0, le=100_000_000, decimal_places=2)
    deadline: datetime


class ContributionIn(BaseModel):
    amount: Decimal | None = Field(default=None, gt=0, le=100_000_000, decimal_places=2)


class ConfirmIn(BaseModel):
    confirm: bool = False


class InviteIn(BaseModel):
    user_id: int = Field(gt=0)


def _visible(s, gid, fund_id, uid):
    m = models()
    try:
        fid = str(UUID(str(fund_id)))
    except ValueError:
        raise HTTPException(404, 'Сбор не найден.') from None
    # Group organizers have no special permission to inspect hidden gifts.
    fund = s.scalar(select(m.GiftFund).where(m.GiftFund.id == fid, m.GiftFund.group == gid).with_for_update())
    participant = s.get(m.GiftFundMember, (fid, uid)) if fund else None
    membership = s.scalar(select(m.Member).where(m.Member.group == gid, m.Member.user == uid))
    if not fund or fund.recipient == uid or not membership or not participant or participant.state == 'left':
        raise HTTPException(404, 'Сбор не найден.')
    return fund, participant


def _open(fund):
    if datetime.fromisoformat(fund.deadline) <= datetime.now(timezone.utc):
        raise HTTPException(409, 'Срок сбора завершён.')


def serialize_many(s, funds, uid):
    if not funds:
        return []
    m = models()
    buckets, names = {}, {}
    for participant, name in s.execute(select(m.GiftFundMember, m.User.name)
        .join(m.GiftFund, m.GiftFund.id == m.GiftFundMember.fund)
        .join(m.Member, (m.Member.user == m.GiftFundMember.user) & (m.Member.group == m.GiftFund.group))
        .join(m.User, m.User.id == m.GiftFundMember.user)
        .where(m.GiftFundMember.fund.in_([fund.id for fund in funds]), m.GiftFundMember.user != m.GiftFund.recipient)):
        buckets.setdefault(participant.fund, []).append(participant)
        names[participant.user] = name
    return [result for fund in funds if (result := pack_fund(fund, uid, buckets.get(fund.id, []), names)) is not None]


def serialize(s, fund, uid):
    result = serialize_many(s, [fund], uid)
    if not result:
        raise HTTPException(404, 'Сбор не найден.')
    return result[0]


def pack_fund(fund, uid, people, names):
    own = next((p for p in people if p.user == uid), None)
    if not own or own.state == 'left':
        return None
    active = [p for p in people if p.state != 'left']
    paid = [p for p in active if p.state == 'paid']
    # No recipient, creator ID, pair ID or active participant roster is exposed.
    # Only those who explicitly left can be shown for reinvitation.
    left = [{'id': p.user, 'name': names[p.user]} for p in people if p.state == 'left']
    return {'id': fund.id, 'title': 'Сбор на подарок для одного из участников группы',
            'goal': fund.goal, 'target_amount': fund.target_minor / 100, 'currency': 'KZT',
            'deadline': fund.deadline, 'created_at': fund.created_at,
            'closed': datetime.fromisoformat(fund.deadline) <= datetime.now(timezone.utc),
            'paid_count': len(paid), 'participants_count': len(active),
            'contributed_amount': sum(p.amount_minor for p in paid) / 100,
            'my_state': own.state, 'my_amount': own.amount_minor / 100,
            'suggested_amount': ((fund.target_minor + max(1, len(active)) - 1) // max(1, len(active))) / 100,
            'left_members': left}


@router.get('')
def list_funds(gid: int, u=Depends(current), s=Depends(database)):
    m = models()
    m.member(s, gid, u.id)
    funds = s.scalars(select(m.GiftFund).join(m.GiftFundMember, m.GiftFundMember.fund == m.GiftFund.id)
        .where(m.GiftFund.group == gid, m.GiftFund.recipient != u.id,
               m.GiftFundMember.user == u.id, m.GiftFundMember.state != 'left')
        .order_by(m.GiftFund.created_at.desc(), m.GiftFund.id)).all()
    result = serialize_many(s, funds, u.id)
    s.rollback()
    return result


@router.post('')
def create_fund(gid: int, data: CreateFundIn, u=Depends(current), s=Depends(database)):
    m = models()
    group, _ = m.member(s, gid, u.id)
    group = s.scalar(select(m.Group).where(m.Group.id == gid).with_for_update().execution_options(populate_existing=True))
    if not group:
        raise HTTPException(404, 'Группа не найдена.')
    m.member(s, gid, u.id)
    existing = s.scalar(select(m.GiftFund).where(m.GiftFund.group == gid, m.GiftFund.creator == u.id, m.GiftFund.request_key == str(data.request_id)))
    if existing:
        fund, _ = _visible(s, gid, existing.id, u.id)
        return serialize(s, fund, u.id)
    if not data.deadline.tzinfo or data.deadline <= datetime.now(timezone.utc):
        raise HTTPException(422, 'Выберите будущую дату и время завершения сбора.')
    goal = data.goal.strip()
    if not goal:
        raise HTTPException(422, 'Напишите, на какой подарок собираем.')
    recipient = data.recipient_id
    if data.use_my_recipient:
        if recipient is not None:
            raise HTTPException(422, 'Выберите один способ указать получателя.')
        if data.round is None:
            raise HTTPException(409, 'Обновите страницу получателя перед созданием сбора.')
        m.check_round(s, gid, data.round)
        pair = s.scalar(select(m.Pair).where(m.Pair.group == gid, m.Pair.giver == u.id))
        if not pair:
            raise HTTPException(409, 'Ваш получатель появится после жеребьёвки.')
        recipient = pair.receiver
    if not recipient or recipient == u.id or not s.scalar(select(m.Member).where(m.Member.group == gid, m.Member.user == recipient)):
        raise HTTPException(422, 'Выберите другого участника своей группы.')
    fund = m.GiftFund(request_key=str(data.request_id), group=gid, creator=u.id, recipient=recipient,
        goal=goal, target_minor=int(data.target_amount * 100), deadline=data.deadline.astimezone(timezone.utc).isoformat())
    s.add(fund)
    s.flush()
    for uid in s.scalars(select(m.Member.user).where(m.Member.group == gid, m.Member.user != recipient)):
        s.add(m.GiftFundMember(fund=fund.id, user=uid))
        m.notice(s, uid, f'В «{group.name}» идёт сбор на подарок для одного из участников. Загляните на фабрику!', 'c')
    s.flush()
    result = serialize(s, fund, u.id)
    s.commit()
    return result


@router.get('/{fund_id}')
def get_fund(gid: int, fund_id: str, u=Depends(current), s=Depends(database)):
    fund, _ = _visible(s, gid, fund_id, u.id)
    return serialize(s, fund, u.id)


@router.post('/{fund_id}/paid')
def mark_paid(gid: int, fund_id: str, data: ContributionIn, u=Depends(current), s=Depends(database)):
    fund, participant = _visible(s, gid, fund_id, u.id)
    if participant.state == 'paid':
        return serialize(s, fund, u.id)
    _open(fund)
    before = serialize(s, fund, u.id)
    amount = data.amount if data.amount is not None else Decimal(str(before['suggested_amount']))
    participant.state, participant.amount_minor = 'paid', int(amount * 100)
    participant.paid_at = datetime.now(timezone.utc).isoformat()
    s.flush()
    result = serialize(s, fund, u.id)
    s.commit()
    return result


@router.post('/{fund_id}/leave')
def leave_fund(gid: int, fund_id: str, data: ConfirmIn, u=Depends(current), s=Depends(database)):
    fund, participant = _visible(s, gid, fund_id, u.id)
    if not data.confirm:
        raise HTTPException(409, 'Подтвердите выход из сбора.')
    participant.state, participant.amount_minor, participant.paid_at = 'left', 0, None
    s.commit()
    return {'ok': True}


@router.post('/{fund_id}/invite')
def reinvite(gid: int, fund_id: str, data: InviteIn, u=Depends(current), s=Depends(database)):
    m = models()
    fund, _ = _visible(s, gid, fund_id, u.id)
    _open(fund)
    participant = s.get(m.GiftFundMember, (fund.id, data.user_id))
    membership = s.scalar(select(m.Member).where(m.Member.group == gid, m.Member.user == data.user_id))
    if data.user_id == fund.recipient or not participant or not membership:
        raise HTTPException(404, 'Участник недоступен для приглашения.')
    if participant.state == 'left':
        participant.state, participant.amount_minor, participant.paid_at = 'invited', 0, None
        participant.invited_at = datetime.now(timezone.utc).isoformat()
        group = s.get(m.Group, gid)
        m.notice(s, participant.user, f'В «{group.name}» вас снова пригласили в сбор на общий подарок. Загляните на фабрику!', 'c')
    s.flush()
    result = serialize(s, fund, u.id)
    s.commit()
    return result


def _delete_funds(s, selection):
    m = models()
    ids = list(s.scalars(selection))
    if ids:
        s.execute(delete(m.GiftFundMember).where(m.GiftFundMember.fund.in_(ids)))
        s.execute(delete(m.GiftFund).where(m.GiftFund.id.in_(ids)))


def invite_new_member(s, gid, uid):
    """New group members get eligible invitations; explicit exits stay exited."""
    m = models()
    group = s.get(m.Group, gid)
    for fund in s.scalars(select(m.GiftFund).where(m.GiftFund.group == gid, m.GiftFund.recipient != uid,
            m.GiftFund.deadline > datetime.now(timezone.utc).isoformat())):
        if not s.get(m.GiftFundMember, (fund.id, uid)):
            s.add(m.GiftFundMember(fund=fund.id, user=uid))
            m.notice(s, uid, f'В «{group.name}» идёт сбор на подарок для одного из участников. Загляните на фабрику!', 'c')


def remove_group_funds(s, gid):
    m = models()
    _delete_funds(s, select(m.GiftFund.id).where(m.GiftFund.group == gid))


def remove_member_funds(s, gid, uid):
    m = models()
    _delete_funds(s, select(m.GiftFund.id).where(m.GiftFund.group == gid, or_(m.GiftFund.creator == uid, m.GiftFund.recipient == uid)))
    s.execute(delete(m.GiftFundMember).where(m.GiftFundMember.user == uid,
        m.GiftFundMember.fund.in_(select(m.GiftFund.id).where(m.GiftFund.group == gid))))


def remove_account_funds(s, uid):
    m = models()
    _delete_funds(s, select(m.GiftFund.id).where(or_(m.GiftFund.creator == uid, m.GiftFund.recipient == uid)))
    s.execute(delete(m.GiftFundMember).where(m.GiftFundMember.user == uid))
