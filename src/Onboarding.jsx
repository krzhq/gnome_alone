import { tr, localeTag } from './i18n.js'
import { useEffect, useRef, useState } from 'react'
import { Px, PixText } from './Px.jsx'
import { GNOME, FAC2, GIFT } from './sprites.js'
import { api, authCaption } from './api.js'
import { CreationExclusions } from './DrawPanel.jsx'
import { CorporateImport } from './CorporateMode.jsx'

function initialDraft(group) {
  const localParts = value => {
    const date = new Date(value)
    const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString()
    return [local.slice(0, 10), local.slice(11, 16)]
  }
  const [drawDate, drawTime] = group ? localParts(group.draw_at) : ['', '18:00']
  const [giftDate, giftTime] = group ? localParts(group.gift_at) : ['', '18:00']
  return { name: group?.name || '', budget: group?.budget || 15000, drawDate, drawTime, giftDate, giftTime }
}

export default function Onboarding({ loading = false, authenticated = true, authError = '', authCode = '', welcome = false, initialStep = 'choice', setupGroup = null, canClose = false, onClose, onComplete }) {
  const [step, setStep] = useState(setupGroup ? 'chat-intro' : welcome ? 'welcome' : initialStep)
  const [draft, setDraft] = useState(() => initialDraft(setupGroup))
  const [corporate, setCorporate] = useState(false)
  const [code, setCode] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState(''), [result, setResult] = useState(null)
  const actual = loading ? 'loading' : !authenticated ? 'auth' : step
  const complete = useRef(onComplete)
  complete.current = onComplete
  useEffect(() => { if (welcome) setStep('welcome') }, [welcome])
  useEffect(() => {
    if (step !== 'budget-ok') return
    const timer = setTimeout(() => setStep('draw-date'), 900)
    return () => clearTimeout(timer)
  }, [step])
  useEffect(() => {
    if (step !== 'success' || !result) return
    const timer = setTimeout(() => Promise.resolve(complete.current(result)).catch(e => setError(e.message)), 1700)
    return () => clearTimeout(timer)
  }, [step, result])
  const update = (key, value) => setDraft(d => ({ ...d, [key]: value }))
  const next = (value, mode = false) => { if (step === 'choice' && value === 'name') setCorporate(mode); setError(''); setStep(value) }
  const back = { name: setupGroup ? 'chat-intro' : 'choice', budget: 'name', 'draw-date': 'budget', 'draw-time': 'draw-date', 'gift-date': 'draw-time', 'gift-time': 'gift-date', join: 'choice' }
  const submit = async joining => {
    if (busy) return
    setError(''); setBusy(true)
    try {
      let response
      if (joining) {
        let invite = code.trim()
        try { const url = new URL(invite); invite = url.searchParams.get('join') || url.searchParams.get('startapp') || /^invite_([a-f0-9]{10})$/i.exec(url.searchParams.get('start') || '')?.[1] || invite } catch {}
        response = await api('/groups/join', 'POST', { code: invite })
      } else {
        const draw = new Date(`${draft.drawDate}T${draft.drawTime}`), gift = new Date(`${draft.giftDate}T${draft.giftTime}`)
        if (gift <= draw) throw new Error(tr("Вручение должно быть позже жеребьёвки. Вернитесь и измените дату или время."))
        const data = { name: draft.name.trim(), budget: Number(draft.budget), draw_at: draw.toISOString(), gift_at: gift.toISOString() }
        if (setupGroup) {
          await api(`/groups/${setupGroup.id}/settings`, 'PUT', { ...data, initial_setup: true })
          response = { id: setupGroup.id }
        } else response = await api('/groups', 'POST', { ...data, setup_pending: true })
      }
      setResult(response.id); setStep(joining || setupGroup ? 'success' : corporate ? 'corporate-import' : 'exclusions')
    } catch (e) { setError(e.message) } finally { setBusy(false) }
  }
  const question = {
    name: ['01 / THE CREW', tr("Как назовём группу?"), tr("У каждой команды есть своя история.")],
    budget: ['02 / THE GIFT', tr("Какой бюджет?"), tr("Передвиньте ползунок или введите сумму в тенге.")],
    'draw-date': ['03 / THE SECRET', tr("Когда жеребьёвка?"), tr("В этот день каждый узнает своего получателя.")],
    'draw-time': ['03 / THE SECRET', tr("Во сколько начинаем?"), tr("Жеребьёвка пройдёт автоматически по вашему местному времени.")],
    'gift-date': ['04 / THE MAGIC', tr("Когда вручение?"), tr("День, которого все будут ждать.")],
    'gift-time': ['04 / THE MAGIC', tr("Во сколько дарим?"), tr("Остался один маленький шаг.")],
    join: [tr("JOIN THE CREW"), tr("У вас есть приглашение?"), tr("Введите код группы или вставьте ссылку.")],
  }[step]
  return <section className="onboarding" aria-label={tr("Мастер группы")}>
    {canClose && !busy && step !== 'success' && <header className="flow-header"><button type="button" onClick={onClose} aria-label={tr("Закрыть мастер")}>✕</button></header>}
    <div className={'flow-stage flow-' + actual} key={actual}>
      <div className="flow-character"><div className="gnome-shadow" /><div className="gnome-sprite"><Px m={GNOME} s={8} /></div><span className="pixel-spark spark-one">✦</span><span className="pixel-spark spark-two">✧</span></div>
      {actual === 'exclusions' && <CreationExclusions gid={result} onDone={() => setStep('success')} />}
      {actual === 'corporate-import' && <CorporateImport gid={result} onBusy={setBusy} onDone={() => next('exclusions')} />}
      {actual === 'loading' && <><PixText lines={['HO HO HO']} s={4} /><p className="flow-caption">{tr("THE FACTORY IS WAKING UP")}<span className="loading-dots">...</span></p><div className="pixel-loader"><i /></div></>}
      {actual === 'auth' && <><h1>{tr("YOUR GNOME")}<br />{tr("IS WAITING")}</h1><p className="flow-caption">{authCaption(authCode)}</p><p role="alert" className="flow-error">{tr(authError)}</p><button className="btn iv" onClick={() => location.reload()}>{tr("Повторить вход")}</button></>}
      {actual === 'chat-intro' && <><span className="flow-eyebrow">{tr("YOUR CHAT, YOUR FACTORY")}</span><h1>{tr("У вас новая")}<br />{tr("группа!")}</h1><p className="flow-caption">{tr("Вы — организатор «{0}». Участники уже добавлены. Давайте по шагам настроим ваш обмен подарками.", [setupGroup.name])}</p><button type="button" className="btn iv" onClick={() => next('name')}>{tr("Настроить обмен →")}</button></>}
      {actual === 'welcome' && <><span className="flow-eyebrow">{tr("A LITTLE SECRET. A LOT OF MAGIC.")}</span><h1>{tr("WELCOME GNOME")}<br />{tr("TO GNOME ALONE!")}</h1><p className="flow-caption">{tr("Добро пожаловать на фабрику подарков.")}<br />{tr("Ваше новогоднее приключение начинается здесь.")}</p><button className="btn iv" onClick={() => next('choice')}>{tr("Начать приключение →")}</button></>}
      {actual === 'choice' && <><span className="flow-eyebrow">{tr("LET’S MAKE SOME MAGIC")}</span><h1>{tr("Соберём")}<br />{tr("своих гномов?")}</h1><p className="flow-caption">{tr("Создайте свою группу или присоединитесь к друзьям.")}</p><button className="btn iv" onClick={() => next('name')}>{tr("Создать группу →")}</button><button className="btn ol" onClick={() => next('join')}>{tr("Присоединиться по коду")}</button></>}
      {actual === 'choice' && <button className="btn ol corporate-choice" onClick={() => next('name', true)}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 21V7h18v14M8 7V3h8v4M8 11v2m8-2v2m-4-2v2m-4 3v2m8-2v2m-4-2v5" /></svg><span className="corporate-choice-label">{tr("Корпоративный режим")}</span></button>}
      {actual === 'budget-ok' && <><h1>{tr("GOT IT!")}</h1><p className="flow-caption">{Number(draft.budget).toLocaleString(localeTag())}{" " + tr("₸ — гномы всё записали.")}</p><Px m={GIFT} s={5} /></>}
      {actual === 'success' && <><span className="flow-eyebrow">{tr("SPECIAL DELIVERY")}</span><h1>{tr("THE FACTORY")}<br />{tr("GOT YOUR REQUEST!")}</h1><p className="flow-caption">{tr("Гномы уже готовят вашу группу…")}</p><div className="factory-stamp"><Px m={FAC2} s={5} /><span>{tr("ACCEPTED ✓")}</span></div>{error && <><p role="alert" className="flow-error">{tr(error)}</p><button className="btn iv" onClick={() => Promise.resolve(onComplete(result)).catch(e => setError(e.message))}>{tr("Открыть группу")}</button></>}</>}
      {question && !loading && authenticated && <form className="flow-question" onSubmit={e => {
        e.preventDefault()
        if (step === 'join') return submit(true)
        if (step === 'gift-time') return submit(false)
        const steps = { name: 'budget', budget: 'budget-ok', 'draw-date': 'draw-time', 'draw-time': 'gift-date', 'gift-date': 'gift-time' }
        next(steps[step])
      }}>
        <span className="flow-eyebrow">{question[0]}</span><h1>{question[1]}</h1><p className="flow-caption">{question[2]}</p>
        {step === 'name' && <input autoFocus required maxLength={100} aria-label={tr("Название группы")} placeholder={tr("Например, Офисные гномы")} value={draft.name} onChange={e => update('name', e.target.value)} />}
        {step === 'budget' && <><div className="budget-value"><input autoFocus required type="number" min="1" max="100000000" aria-label={tr("Бюджет")} value={draft.budget} onChange={e => update('budget', e.target.value)} /><span>₸</span></div><input type="range" min="500" max="100000" step="500" aria-label={tr("Ползунок бюджета")} value={Math.min(100000, Math.max(500, Number(draft.budget)))} onChange={e => update('budget', Number(e.target.value))} /><div className="budget-scale"><span>500 ₸</span><span>100 000 ₸</span></div></>}
        {['draw-date', 'gift-date'].includes(step) && <input autoFocus required type="date" aria-label={step === 'draw-date' ? tr("Дата жеребьёвки") : tr("Дата вручения")} min={step === 'gift-date' ? draft.drawDate : undefined} value={step === 'draw-date' ? draft.drawDate : draft.giftDate} onChange={e => update(step === 'draw-date' ? 'drawDate' : 'giftDate', e.target.value)} />}
        {['draw-time', 'gift-time'].includes(step) && <input autoFocus required type="time" aria-label={step === 'draw-time' ? tr("Время жеребьёвки") : tr("Время вручения")} value={step === 'draw-time' ? draft.drawTime : draft.giftTime} onChange={e => update(step === 'draw-time' ? 'drawTime' : 'giftTime', e.target.value)} />}
        {step === 'join' && <input autoFocus required aria-label={tr("Приглашение")} placeholder={tr("Код или ссылка")} value={code} onChange={e => setCode(e.target.value)} />}
        {error && <p role="alert" className="flow-error">{tr(error)}</p>}
        <button className="btn iv" disabled={busy}>{busy ? tr("Отправляем на фабрику…") : step === 'gift-time' ? tr("Отправить на фабрику →") : step === 'join' ? tr("Присоединиться →") : tr("Далее →")}</button>
        <button className="flow-back" type="button" disabled={busy} onClick={() => next(back[step])}>{tr("← Назад")}</button>
      </form>}
    </div>
    <footer className="flow-footer">{tr("MADE BY GNOMES. DELIVERED WITH LOVE.")}</footer>
  </section>
}
