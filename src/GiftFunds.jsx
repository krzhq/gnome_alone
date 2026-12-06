import { tr, localeTag } from './i18n.js'
import { useEffect, useId, useRef, useState } from 'react'
import Character from './Character.jsx'
import Modal from './Modal.jsx'
import { api } from './api.js'
import { startPolling, isTemporaryFailure } from './polling.js'
import './gift-funds.css'

const money = value => new Intl.NumberFormat(localeTag(), { maximumFractionDigits: 2 }).format(value) + ' ₸'
const date = value => new Date(value).toLocaleString(localeTag(), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
const localDate = value => { const d = new Date(value); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16) }
const friendlyError = error => error.message

export function PiggyBank({ paid = 0, total = 1, compact = false }) {
  const key = 'pig-' + useId().replace(/:/g, '')
  const ratio = total ? Math.min(1, paid / total) : 0
  const path = 'M44 36h12V20h20v12h60V20h20v20h12v16h16v8h16v28h-16v12h-20v12h-12v16h-20v-16H76v16H56v-20H40V96H28V60h16Z'
  return <figure className={'piggy-bank' + (compact ? ' compact' : '')} role="img" aria-label={tr("{0} из {1} участников отметили взнос", [paid, total])}>
    <svg viewBox="0 0 216 148" aria-hidden="true" shapeRendering="crispEdges">
      <defs><clipPath id={key + '-clip'}><path d={path} /></clipPath><linearGradient id={key + '-glass'} x2=".8" y2="1"><stop stopColor="#f3eedc" stopOpacity=".2" /><stop offset=".45" stopColor="#8ab8a1" stopOpacity=".04" /><stop offset="1" stopColor="#f3eedc" stopOpacity=".18" /></linearGradient></defs>
      <ellipse cx="112" cy="138" rx="68" ry="5" fill="#0003" />
      <path d="M28 72H16V60h8V48H8" fill="none" stroke="#f3eedc66" strokeWidth="3" />
      <path d={path} fill={`url(#${key}-glass)`} stroke="#e8eee078" strokeWidth="2" />
      <g clipPath={`url(#${key}-clip)`}>
        <rect className="pig-gold-level" x="32" y="0" width="160" height="130" fill="#e6bb4520" style={{ transform: `translateY(${112 - ratio * 82}px)` }} />
        {Array.from({ length: 30 }, (_, i) => <g key={i} className={'pig-coin' + (i < Math.round(ratio * 30) ? ' visible' : '')} style={{ transitionDelay: `${i % 6 * 22}ms` }}><rect x={44 + i % 6 * 21} y={98 - Math.floor(i / 6) * 14} width="16" height="10" fill="#f2c958" stroke="#9c7028" strokeWidth="1" /><path d={`M${48 + i % 6 * 21} ${101 - Math.floor(i / 6) * 14}h8`} stroke="#fff0a5" strokeWidth="2" /></g>)}
        <path d="M40 52h32v8H48v20h-8ZM84 38h44v5H84ZM164 66h8v28h-8" fill="#ffffff38" />
      </g>
      <path d={path} fill="none" stroke="#e7eed047" strokeWidth="1" />
      <path d="M94 32h30v4H94" fill="#071d13" /><rect x="158" y="55" width="5" height="6" fill="#f3eedcb3" /><path d="M186 72v12m7-12v12" stroke="#d0deca80" strokeWidth="2" />
      {paid > 0 && !compact && <g className="pig-dropping-coin" key={paid}><rect x="102" y="0" width="15" height="11" fill="#f2c958" stroke="#ffe89b" /><path d="M107 3h5v5h-5" stroke="#a27a26" fill="none" /></g>}
    </svg>
    {!compact && <figcaption><b>{paid}</b>{" " + tr("из") + " "}{total}{" " + tr("отметили взнос")}</figcaption>}
  </figure>
}

function FundWizard({ group, currentUserId, paired, onClose, onCreated }) {
  const [step, setStep] = useState('intro'), [personId, setPersonId] = useState('')
  const [goal, setGoal] = useState(''), [amount, setAmount] = useState(group.budget)
  const [deadline, setDeadline] = useState(() => localDate(Math.max(new Date(group.gift_at).getTime(), Date.now() + 86400000)))
  const [requestId] = useState(() => crypto.randomUUID())
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [saved, setSaved] = useState(null)
  const callback = useRef(onCreated); callback.current = onCreated
  useEffect(() => {
    if (step !== 'success') return
    const timer = setTimeout(() => Promise.resolve(callback.current(saved)).catch(e => setError(friendlyError(e))), 1400)
    return () => clearTimeout(timer)
  }, [step, saved])
  const selected = paired ? group.recipient : group.members.find(p => p.id === Number(personId))
  const next = value => { setError(''); setStep(value) }
  async function submit() {
    if (busy) return
    setBusy(true); setError('')
    try {
      const fund = await api(`/groups/${group.id}/funds`, 'POST', { request_id: requestId, goal: goal.trim(), target_amount: Number(amount), deadline: new Date(deadline).toISOString(), ...(paired ? { use_my_recipient: true, round: group.round } : { recipient_id: Number(personId) }) })
      setSaved(fund); setStep('success')
    } catch (e) { setError(friendlyError(e)) } finally { setBusy(false) }
  }
  const back = { person: 'intro', goal: paired ? 'intro' : 'person', amount: 'goal', deadline: 'amount', confirm: 'deadline' }
  return <section className="onboarding fund-wizard" aria-label={tr("Создание тайного сбора")}>
    {!busy && step !== 'success' && <header className="flow-header"><span>{tr("ONE BIG LITTLE GIFT")}</span><button type="button" aria-label={tr("Закрыть создание сбора")} onClick={onClose}>×</button></header>}
    <div className={'flow-stage fund-step-' + step} key={step}>
      <PiggyBank paid={0} total={Math.max(1, group.members.length - 1)} />
      {step === 'intro' && <><span className="flow-eyebrow">{tr("A SECRET WORTH SHARING")}</span><h1>{tr("Большой подарок")}<br />{tr("вместе?")}</h1><p className="flow-caption">{tr("Позовите друзей скинуться. Получатель не увидит ни карточку сбора, ни приглашения.")}</p><button className="btn iv" onClick={() => next(paired ? 'goal' : 'person')}>{tr("Начать сбор →")}</button></>}
      {step === 'success' && <><span className="flow-eyebrow">{tr("THE PIGGY BANK IS READY")}</span><h1>{tr("Копилка открыта!")}</h1><p className="flow-caption">{tr("Приглашения уже отправлены. Маленькие взносы складываются в большой подарок.")}</p>{error && <><p className="flow-error" role="alert">{tr(error)}</p><button className="btn iv" onClick={() => Promise.resolve(callback.current(saved)).catch(e => setError(friendlyError(e)))}>{tr("Открыть сбор")}</button></>}</>}
      {step === 'person' && <><span className="flow-eyebrow">{tr("01 / A LITTLE SECRET")}</span><h1>{tr("Кому готовим")}<br />{tr("сюрприз?")}</h1><p className="flow-caption">{tr("Выбор останется между вами и фабрикой.")}</p><div className="fund-person-picker">{group.members.filter(p => p.id !== currentUserId).map(p => <button type="button" key={p.id} className={Number(personId) === p.id ? 'selected' : ''} onClick={() => setPersonId(p.id)} aria-pressed={Number(personId) === p.id}><Character value={p.character} size={38} /><span>{p.name}</span><i /></button>)}</div><button className="btn iv" disabled={!personId} onClick={() => next('goal')}>{tr("Далее →")}</button><button className="flow-back" onClick={() => next('intro')}>{tr("← Назад")}</button></>}
      {['goal', 'amount', 'deadline'].includes(step) && <form className="flow-question" onSubmit={e => { e.preventDefault(); next({ goal: 'amount', amount: 'deadline', deadline: 'confirm' }[step]) }}>
        <span className="flow-eyebrow">{step === 'goal' ? '02 / THE PRESENT' : step === 'amount' ? '03 / A LITTLE FROM EVERYONE' : '04 / THE DATE'}</span>
        <h1>{step === 'goal' ? tr("На что собираем?") : step === 'amount' ? tr("Сколько нужно?") : tr("До какого момента?")}</h1>
        <p className="flow-caption">{step === 'goal' ? tr("Опишите подарок. Имя получателя в описание не добавляйте.") : step === 'amount' ? tr("Укажите общую цель в тенге.") : tr("Выберите удобный срок, чтобы успеть подготовить сюрприз.")}</p>
        {step === 'goal' && <textarea autoFocus required maxLength={180} rows={3} aria-label={tr("Цель сбора")} placeholder={tr("Например, набор для зимних приключений")} value={goal} onChange={e => setGoal(e.target.value)} />}
        {step === 'amount' && <div className="budget-value"><input autoFocus required type="number" min="1" max="100000000" step="1" aria-label={tr("Сумма сбора")} value={amount} onChange={e => setAmount(e.target.value)} /><span>₸</span></div>}
        {step === 'deadline' && <input autoFocus required type="datetime-local" aria-label={tr("Дедлайн сбора")} min={localDate(Date.now() + 60000)} value={deadline} onChange={e => setDeadline(e.target.value)} />}
        <button className="btn iv" disabled={step === 'goal' && !goal.trim()}>{tr("Далее →")}</button><button type="button" className="flow-back" onClick={() => next(back[step])}>{tr("← Назад")}</button>
      </form>}
      {step === 'confirm' && <><span className="flow-eyebrow">{tr("KEEP IT A SURPRISE")}</span><h1>{tr("Всё готово?")}</h1><div className="fund-summary card"><p><small>{tr("Сюрприз для")}</small><b>{selected?.name}</b></p><p><small>{tr("Подарок")}</small><b>{goal}</b></p><p><small>{tr("Цель")}</small><b>{money(amount)}</b></p><p><small>{tr("До")}</small><b>{date(deadline)}</b></p></div><p className="flow-caption">{tr("Имя получателя не появится в карточке. Остальные участники получат приглашение.")}</p>{error && <p role="alert" className="flow-error">{tr(error)}</p>}<button className="btn iv" disabled={busy} onClick={submit}>{busy ? tr("Готовим приглашения…") : tr("Позвать скинуться →")}</button><button className="flow-back" disabled={busy} onClick={() => next('deadline')}>{tr("← Назад")}</button></>}
    </div><footer className="flow-footer">{tr("SMALL COINS. BIG SURPRISES.")}</footer>
  </section>
}

export default function GiftFunds({ group, currentUserId, recipientMode = false }) {
  const [funds, setFunds] = useState([]), [selected, setSelected] = useState(null), [listOpen, setListOpen] = useState(false)
  const [wizard, setWizard] = useState(null), [busy, setBusy] = useState(false), [error, setError] = useState('')
  const [leaving, setLeaving] = useState(false), [inviting, setInviting] = useState(false), [amount, setAmount] = useState('')
  const generation = useRef(0), selectedId = useRef(null), busyRef = useRef(false), wizardRef = useRef(null)
  selectedId.current = selected?.id || null; wizardRef.current = wizard
  async function load(id = selectedId.current) {
    const request = ++generation.current
    const items = await api(`/groups/${group.id}/funds`)
    if (request !== generation.current) return items
    setFunds(items)
    if (id) {
      const value = items.find(item => item.id === id)
      if (selectedId.current === id) setSelected(value || null)
    }
    return items
  }
  useEffect(() => {
    let active = true
    const poller = startPolling(() => load(), {
      interval: 15000, enabled: () => active && !document.hidden && !busyRef.current && !wizardRef.current,
      onError: e => { if (active && !isTemporaryFailure(e)) setError(friendlyError(e)) },
    })
    return () => { active = false; generation.current++; poller.stop() }
  }, [group.id])
  const pending = funds.filter(f => !f.closed && f.my_state === 'invited').length
  function openFund(fund) { setSelected(fund); setAmount(fund.my_state === 'paid' ? fund.my_amount : fund.suggested_amount); setListOpen(false); setError(''); setInviting(false) }
  async function action(fn) {
    if (busyRef.current) return
    busyRef.current = true; setBusy(true); setError(''); generation.current++
    try { await fn() } catch (e) { setError(friendlyError(e)) } finally { busyRef.current = false; setBusy(false) }
  }
  return <section className="gift-funds-hub" aria-label={tr("Общие подарки")}>
    <div className="fund-hub-buttons">
      {funds.length > 0 && <button className={'fund-hub-button' + (pending ? ' funds-pending' : '')} type="button" onClick={() => { setError(''); setListOpen(true) }}><PiggyBank paid={funds.reduce((n, f) => n + f.paid_count, 0)} total={funds.reduce((n, f) => n + f.participants_count, 0)} compact /><span>{tr("Общий подарок")}<small>{pending ? tr("Вас пригласили скинуться") : tr("Ваши сборы")}</small></span>{pending > 0 && <b className="fund-invite-count">{pending}</b>}</button>}
      <button className="fund-start-button" type="button" onClick={() => { setError(''); setWizard({ paired: recipientMode && Boolean(group.recipient) }) }}><span className="fund-start-icon" aria-hidden="true"><svg viewBox="0 0 18 18"><path d="M9 4v10M4 9h10" /></svg></span><span className="fund-start-label">{recipientMode ? tr("Позвать скинуться на подарок") : tr("Начать сбор на подарок")}</span></button>
    </div>
    {error && !selected && !listOpen && !wizard && <p className="flow-error" role="alert">{tr(error)}</p>}
    {wizard && <FundWizard group={group} currentUserId={currentUserId} paired={wizard.paired} onClose={() => setWizard(null)} onCreated={async fund => { await load(); setWizard(null); openFund(fund) }} />}
    {listOpen && <Modal title={tr("Общие подарки")} onClose={() => setListOpen(false)}><p className="sub">{tr("Маленький вклад каждого — большой сюрприз для одного из нас.")}</p><div className="fund-list">{funds.map(fund => <button key={fund.id} type="button" className="card fund-list-card" onClick={() => openFund(fund)}><PiggyBank paid={fund.paid_count} total={fund.participants_count} compact /><span><b>{fund.goal}</b><small>{fund.paid_count}{" " + tr("из") + " "}{fund.participants_count}{" " + tr("отметились ·") + " "}{money(fund.target_amount)}</small></span>{fund.my_state === 'invited' && !fund.closed && <i className="fund-unread-dot" />}</button>)}</div>{!funds.length && <p className="sub">{tr("Пока нет активных сборов.")}</p>}{error && <p role="alert" className="flow-error">{tr(error)}</p>}</Modal>}
    {selected && <Modal title={tr("Тайная копилка")} onClose={() => { if (!busy) { setSelected(null); setLeaving(false); setInviting(false) } }}>
      <div className="fund-detail"><span className="flow-eyebrow">{tr("ONE GIFT, MANY LITTLE COINS")}</span><p className="fund-secret-caption">{tr("Идёт сбор на подарок для одного из участников группы")}</p><PiggyBank paid={selected.paid_count} total={selected.participants_count} />
        <h3>{selected.goal}</h3><div className="fund-money-row"><b>{money(selected.contributed_amount)}</b><span>{tr("из") + " "}{money(selected.target_amount)}</span></div>
        <div className="fund-meter" role="progressbar" aria-label={tr("Участники, отметившие взнос")} aria-valuenow={selected.paid_count} aria-valuemax={selected.participants_count} aria-valuemin={0}><i style={{ width: `${selected.participants_count ? selected.paid_count / selected.participants_count * 100 : 0}%` }} /></div><p className="fund-deadline">{selected.closed ? tr("Сбор завершён") : tr("Собираем до ") + date(selected.deadline)}</p>
        {selected.my_state === 'paid' ? <div className="fund-paid-note">{tr("Вы отметили взнос:") + " "}{money(selected.my_amount)}{tr(". Спасибо за участие!")}</div> : !selected.closed && <form className="fund-contribution" onSubmit={e => { e.preventDefault(); action(async () => { const value = await api(`/groups/${group.id}/funds/${selected.id}/paid`, 'POST', { amount: Number(amount) }); setSelected(value); await load(value.id) }) }}><label>{tr("Ваш взнос, ₸")}<input required type="number" min="0.01" max="100000000" step="0.01" value={amount} onChange={e => setAmount(e.target.value)} /></label><button className="btn iv" disabled={busy}>{busy ? tr("Сохраняем…") : tr("Скинулся")}</button><p className="fund-payment-note">{tr("Здесь отмечаем взносы. О переводе договоритесь между собой.")}</p></form>}
        {error && <p className="flow-error" role="alert">{tr(error)}</p>}
        {!selected.closed && selected.left_members.length > 0 && <><button className="btn ol" type="button" disabled={busy} onClick={() => setInviting(!inviting)}>{tr("Пригласить снова")}</button>{inviting && <div className="fund-reinvite-list">{selected.left_members.map(person => <button type="button" disabled={busy} key={person.id} onClick={() => action(async () => { const value = await api(`/groups/${group.id}/funds/${selected.id}/invite`, 'POST', { user_id: person.id }); setSelected(value); await load(value.id) })}><span>{person.name}</span><b>{tr("Пригласить")}</b></button>)}</div>}</>}
        <button className="fund-leave-button" type="button" disabled={busy} onClick={() => { setError(''); setLeaving(true) }}>{tr("Выйти из сбора")}</button>
      </div>
    </Modal>}
    {leaving && selected && <Modal title={tr("Выйти из сбора?")} onClose={() => { if (!busy) setLeaving(false) }}><p>{tr("Вы уверены, что хотите выйти? Карточка сбора исчезнет, пока вас не пригласят снова.")}</p>{selected.my_state === 'paid' && <p className="sub">{tr("Отметка о вашем взносе будет снята.")}</p>}{error && <p role="alert" className="flow-error">{tr(error)}</p>}<div className="group-confirm-actions"><button type="button" className="btn ol" disabled={busy} onClick={() => setLeaving(false)}>{tr("Нет, остаться")}</button><button type="button" className="btn" disabled={busy} onClick={() => action(async () => { await api(`/groups/${group.id}/funds/${selected.id}/leave`, 'POST', { confirm: true }); setLeaving(false); setSelected(null); setListOpen(false); await load(null) })}>{busy ? tr("Выходим…") : tr("Да, выйти")}</button></div></Modal>}
  </section>
}
