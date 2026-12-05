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
        if (gift <= draw) throw new Error('Вручение должно быть позже жеребьёвки. Вернитесь и измените дату или время.')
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
    name: ['01 / THE CREW', 'Как назовём группу?', 'У каждой команды есть своя история.'],
    budget: ['02 / THE GIFT', 'Какой бюджет?', 'Передвиньте ползунок или введите сумму в тенге.'],
    'draw-date': ['03 / THE SECRET', 'Когда жеребьёвка?', 'В этот день каждый узнает своего получателя.'],
    'draw-time': ['03 / THE SECRET', 'Во сколько начинаем?', 'Жеребьёвка пройдёт автоматически по вашему местному времени.'],
    'gift-date': ['04 / THE MAGIC', 'Когда вручение?', 'День, которого все будут ждать.'],
    'gift-time': ['04 / THE MAGIC', 'Во сколько дарим?', 'Остался один маленький шаг.'],
    join: ['JOIN THE CREW', 'У вас есть приглашение?', 'Введите код группы или вставьте ссылку.'],
  }[step]
  return <section className="onboarding" aria-label="Мастер группы">
    {canClose && !busy && step !== 'success' && <header className="flow-header"><button type="button" onClick={onClose} aria-label="Закрыть мастер">✕</button></header>}
    <div className={'flow-stage flow-' + actual} key={actual}>
      <div className="flow-character"><div className="gnome-shadow" /><div className="gnome-sprite"><Px m={GNOME} s={8} /></div><span className="pixel-spark spark-one">✦</span><span className="pixel-spark spark-two">✧</span></div>
      {actual === 'exclusions' && <CreationExclusions gid={result} onDone={() => setStep('success')} />}
      {actual === 'corporate-import' && <CorporateImport gid={result} onBusy={setBusy} onDone={() => next('exclusions')} />}
      {actual === 'loading' && <><PixText lines={['HO HO HO']} s={4} /><p className="flow-caption">THE FACTORY IS WAKING UP<span className="loading-dots">...</span></p><div className="pixel-loader"><i /></div></>}
      {actual === 'auth' && <><h1>YOUR GNOME<br />IS WAITING</h1><p className="flow-caption">{authCaption(authCode)}</p><p role="alert" className="flow-error">{authError}</p><button className="btn iv" onClick={() => location.reload()}>Повторить вход</button></>}
      {actual === 'chat-intro' && <><span className="flow-eyebrow">YOUR CHAT, YOUR FACTORY</span><h1>У вас новая<br />группа!</h1><p className="flow-caption">Вы — организатор «{setupGroup.name}». Участники уже добавлены. Давайте по шагам настроим ваш обмен подарками.</p><button type="button" className="btn iv" onClick={() => next('name')}>Настроить обмен →</button></>}
      {actual === 'welcome' && <><span className="flow-eyebrow">A LITTLE SECRET. A LOT OF MAGIC.</span><h1>WELCOME GNOME<br />TO GNOME ALONE!</h1><p className="flow-caption">Добро пожаловать на фабрику подарков.<br />Ваше новогоднее приключение начинается здесь.</p><button className="btn iv" onClick={() => next('choice')}>Начать приключение →</button></>}
      {actual === 'choice' && <><span className="flow-eyebrow">LET’S MAKE SOME MAGIC</span><h1>Соберём<br />своих гномов?</h1><p className="flow-caption">Создайте свою группу или присоединитесь к друзьям.</p><button className="btn iv" onClick={() => next('name')}>Создать группу →</button><button className="btn ol" onClick={() => next('join')}>Присоединиться по коду</button></>}
      {actual === 'choice' && <button className="btn ol corporate-choice" onClick={() => next('name', true)}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 21V7h18v14M8 7V3h8v4M8 11v2m8-2v2m-4-2v2m-4 3v2m8-2v2m-4-2v5" /></svg><span className="corporate-choice-label">Корпоративный режим</span></button>}
      {actual === 'budget-ok' && <><h1>GOT IT!</h1><p className="flow-caption">{Number(draft.budget).toLocaleString('ru-RU')} ₸ — гномы всё записали.</p><Px m={GIFT} s={5} /></>}
      {actual === 'success' && <><span className="flow-eyebrow">SPECIAL DELIVERY</span><h1>THE FACTORY<br />GOT YOUR REQUEST!</h1><p className="flow-caption">Гномы уже готовят вашу группу…</p><div className="factory-stamp"><Px m={FAC2} s={5} /><span>ACCEPTED ✓</span></div>{error && <><p role="alert" className="flow-error">{error}</p><button className="btn iv" onClick={() => Promise.resolve(onComplete(result)).catch(e => setError(e.message))}>Открыть группу</button></>}</>}
      {question && !loading && authenticated && <form className="flow-question" onSubmit={e => {
        e.preventDefault()
        if (step === 'join') return submit(true)
        if (step === 'gift-time') return submit(false)
        const steps = { name: 'budget', budget: 'budget-ok', 'draw-date': 'draw-time', 'draw-time': 'gift-date', 'gift-date': 'gift-time' }
        next(steps[step])
      }}>
        <span className="flow-eyebrow">{question[0]}</span><h1>{question[1]}</h1><p className="flow-caption">{question[2]}</p>
        {step === 'name' && <input autoFocus required maxLength={100} aria-label="Название группы" placeholder="Например, Офисные гномы" value={draft.name} onChange={e => update('name', e.target.value)} />}
        {step === 'budget' && <><div className="budget-value"><input autoFocus required type="number" min="1" max="100000000" aria-label="Бюджет" value={draft.budget} onChange={e => update('budget', e.target.value)} /><span>₸</span></div><input type="range" min="500" max="100000" step="500" aria-label="Ползунок бюджета" value={Math.min(100000, Math.max(500, Number(draft.budget)))} onChange={e => update('budget', Number(e.target.value))} /><div className="budget-scale"><span>500 ₸</span><span>100 000 ₸</span></div></>}
        {['draw-date', 'gift-date'].includes(step) && <input autoFocus required type="date" aria-label={step === 'draw-date' ? 'Дата жеребьёвки' : 'Дата вручения'} min={step === 'gift-date' ? draft.drawDate : undefined} value={step === 'draw-date' ? draft.drawDate : draft.giftDate} onChange={e => update(step === 'draw-date' ? 'drawDate' : 'giftDate', e.target.value)} />}
        {['draw-time', 'gift-time'].includes(step) && <input autoFocus required type="time" aria-label={step === 'draw-time' ? 'Время жеребьёвки' : 'Время вручения'} value={step === 'draw-time' ? draft.drawTime : draft.giftTime} onChange={e => update(step === 'draw-time' ? 'drawTime' : 'giftTime', e.target.value)} />}
        {step === 'join' && <input autoFocus required aria-label="Приглашение" placeholder="Код или ссылка" value={code} onChange={e => setCode(e.target.value)} />}
        {error && <p role="alert" className="flow-error">{error}</p>}
        <button className="btn iv" disabled={busy}>{busy ? 'Отправляем на фабрику…' : step === 'gift-time' ? 'Отправить на фабрику →' : step === 'join' ? 'Присоединиться →' : 'Далее →'}</button>
        <button className="flow-back" type="button" disabled={busy} onClick={() => next(back[step])}>← Назад</button>
      </form>}
    </div>
    <footer className="flow-footer">MADE BY GNOMES. DELIVERED WITH LOVE.</footer>
  </section>
}
