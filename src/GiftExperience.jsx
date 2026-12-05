import { useEffect, useRef, useState } from 'react'
import { FlowSurface } from './CorporateMode.jsx'
import { Px } from './Px.jsx'
import { FAC2, SANTA, TREE } from './sprites.js'
import './gift-story.css'
import Character from './Character.jsx'
import { api } from './api.js'

export function GiftComposer({ group, onSent }) {
  const [title, setTitle] = useState(''), [image, setImage] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState(''), [sent, setSent] = useState(false)
  useEffect(() => {
    let active = true
    api(`/groups/${group.id}/delivery/outgoing`).then(d => { if (active && d) { setTitle(d.title); setImage(d.image); setSent(d.opened) } }).catch(() => {})
    return () => { active = false }
  }, [group.id])
  return <details className="card gift-compose"><summary>Подготовить историю подарка</summary><p className="sub">Фото или название и ваш персонаж появятся у получателя только после анонса. Покупку отметьте отдельной кнопкой ниже.</p><form onSubmit={async e => { e.preventDefault(); setBusy(true); setError(''); try { await api(`/groups/${group.id}/delivery`, 'PUT', { title, image, round: group.round }); await onSent(); setError('История сохранена для анонса!') } catch (e) { setError(e.message) } finally { setBusy(false) } }}>
    {group.recipient.wishlist.length > 0 && <select aria-label="Подарок из вишлиста" defaultValue="" onChange={e => { if (e.target.value !== '') { const i = group.recipient.wishlist[Number(e.target.value)]; setTitle(i.t); setImage(i.image || '') } }}><option value="">Выбрать из вишлиста</option>{group.recipient.wishlist.map((i, k) => <option key={k} value={k}>{i.t}</option>)}</select>}
    <input required maxLength={200} aria-label="Название подарка" placeholder="Название подарка" value={title} disabled={sent || group.revealed} onChange={e => setTitle(e.target.value)} /><input type="url" aria-label="Фото подарка" placeholder="Ссылка на фото (необязательно)" value={image} disabled={sent || group.revealed} onChange={e => setImage(e.target.value)} />{error && <p role="status" className="sub">{error}</p>}<button className="btn iv" disabled={busy || sent || group.revealed}>{group.revealed ? 'Подарок уже объявлен' : 'Сохранить для анонса'}</button>
  </form></details>
}

export function GiftStoryScene({ story, phase }) {
  const [broken, setBroken] = useState(false)
  const prepared = Boolean(story.title || story.image)
  return <>
    <div className="gift-story-dots" aria-label={`Глава ${phase + 1} из 3`}>{[0, 1, 2].map(i => <i key={i} className={i <= phase ? 'read' : ''} />)}</div>
    {phase === 0 ? <><span className="flow-eyebrow">01 / THE ELF FACTORY</span><h1>На фабрике<br />зажёгся свет</h1><div className="gift-factory-scene"><Px m={FAC2} s={10} /><i className="factory-star star-a" /><i className="factory-star star-b" /><i className="factory-star star-c" /></div><p className="flow-caption">Эльфы уже собирались пить какао, когда Санта заметил особенную посылку. На бирке было ваше имя.</p></>
      : phase === 1 ? <><span className="flow-eyebrow">02 / SPECIAL DELIVERY</span><h1>Кто-то очень<br />ждал этого момента</h1><div className="gift-snow-route"><Px m={TREE} s={5} /><div className="gift-route-santa"><Px m={SANTA} s={9} /></div><Px m={TREE} s={4} /></div><p className="flow-caption">Санта стряхнул снежинки с шапки. «Кажется, здесь спрятан чей-то маленький секрет… Пора узнать, кто приготовил вам сюрприз!»</p></>
        : <><span className="flow-eyebrow">03 / YOUR SECRET SANTA</span><p className="gift-from-label">Вам дарит</p><h1 className="gift-giver-name">{story.giver_name || 'Ваш Тайный Санта'}</h1>
          <div className={'gift-final-handover' + (prepared ? ' with-present' : '')}><Character value={story.character} size={170} giving={prepared} />{prepared && <div className="gift-final-present card">{story.image && !broken && <img src={story.image} alt={story.title || 'Ваш подарок'} onError={() => setBroken(true)} />}{story.title && <strong>{story.title}</strong>}{!story.title && (!story.image || broken) && <strong>Для вас — с теплом</strong>}</div>}</div>
          <p className="flow-caption">{prepared ? 'Вот чей секрет хранила фабрика. Этот подарок — для вас!' : 'Главный секрет раскрыт. Именно этот человек приготовил вам новогодний сюрприз.'}</p>
          <p className="gift-screenshot-note">Можно сделать скриншот на память.<br />Закройте историю крестиком, когда захотите.</p></>}
  </>
}

const friendly = e => ['API_NETWORK_ERROR', 'API_RESPONSE_INVALID'].includes(e.code) ? 'Не удалось связаться с фабрикой. Попробуйте ещё раз.' : e.message.replace(/\s*\(HTTP \d+,[^)]*\)$/, '')

export default function GiftExperience({ group, onOpened }) {
  const [story, setStory] = useState(null), [phase, setPhase] = useState(0), [error, setError] = useState('')
  const [loading, setLoading] = useState(false), [saving, setSaving] = useState(false), [receipt, setReceipt] = useState(false)
  const shown = useRef(new Set()), pending = useRef(false), active = useRef(true), callback = useRef(onOpened)
  callback.current = onOpened
  useEffect(() => { active.current = true; return () => { active.current = false } }, [])
  async function show() {
    if (pending.current) return
    pending.current = true; setLoading(true); setError('')
    try {
      const d = await api(`/groups/${group.id}/delivery/incoming`)
      if (!active.current) return
      if (!d) throw new Error('История ещё готовится. Попробуйте открыть её чуть позже.')
      shown.current.add(`${group.id}:${group.round}`)
      setStory(d); setReceipt(Boolean(d.opened)); setPhase(0)
    } catch (e) { if (active.current) setError(friendly(e)) }
    finally { pending.current = false; if (active.current) setLoading(false) }
  }
  useEffect(() => {
    if (group.gift_available && !group.gift_opened && !shown.current.has(`${group.id}:${group.round}`)) show()
  }, [group.id, group.round, group.gift_available, group.gift_opened])
  async function received() {
    if (saving || receipt) return
    setSaving(true); setError('')
    try {
      await api(`/groups/${group.id}/delivery/open`, 'POST', { round: group.round })
      if (active.current) setReceipt(true)
      await callback.current()
    } catch (e) { if (active.current) { setError(friendly(e)); if (e.status === 409 || e.status === 404 || e.status === 403) setStory(null) } }
    finally { if (active.current) setSaving(false) }
  }
  return <>{group.gift_available && <button className="btn iv" disabled={loading} onClick={show}>{loading ? 'Открываем историю…' : group.gift_opened ? 'Посмотреть историю подарка' : 'Вам подарок — открыть историю'}</button>}
    {error && !story && <p role="alert" className="flow-error">{error}</p>}
    {story && <FlowSurface label="История вашего подарка" onClose={() => setStory(null)}><div className="gift-ceremony"><div className={'flow-stage gift-story-stage gift-chapter-' + phase} key={phase}>
      <GiftStoryScene story={story} phase={phase} />
      {phase < 2 && <button className="btn iv" onClick={() => { const next = phase + 1; setPhase(next); if (next === 2 && !receipt) received() }}>{phase === 0 ? 'Что нашли эльфы? →' : 'Кто мой Санта? →'}</button>}
      {phase === 2 && saving && <p className="gift-receipt-status" role="status">Сохраняем получение…</p>}
      {phase === 2 && error && <><p role="alert" className="flow-error">{error}</p>{!receipt && <button className="btn ol" disabled={saving} onClick={received}>Повторить сохранение получения</button>}</>}
    </div></div></FlowSurface>}
  </>
}
