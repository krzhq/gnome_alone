import { tr } from './i18n.js'
import { useEffect, useRef, useState } from 'react'
import { FlowSurface } from './CorporateMode.jsx'
import { Px } from './Px.jsx'
import { FAC2, SANTA, TREE } from './sprites.js'
import './gift-story.css'
export { default as GiftComposer } from './GiftComposer.jsx'
import Character from './Character.jsx'
import { api } from './api.js'

export function GiftStoryScene({ story, phase }) {
  const [broken, setBroken] = useState(false)
  const prepared = Boolean(story.title || story.image)
  return <>
    <div className="gift-story-dots" aria-label={tr("Глава {0} из 3", [phase + 1])}>{[0, 1, 2].map(i => <i key={i} className={i <= phase ? 'read' : ''} />)}</div>
    {phase === 0 ? <><span className="flow-eyebrow">{tr("01 / THE ELF FACTORY")}</span><h1>{tr("На фабрике")}<br />{tr("зажёгся свет")}</h1><div className="gift-factory-scene"><Px m={FAC2} s={10} /><i className="factory-star star-a" /><i className="factory-star star-b" /><i className="factory-star star-c" /></div><p className="flow-caption">{tr("Эльфы уже собирались пить какао, когда Санта заметил особенную посылку. На бирке было ваше имя.")}</p></>
      : phase === 1 ? <><span className="flow-eyebrow">{tr("02 / SPECIAL DELIVERY")}</span><h1>{tr("Кто-то очень")}<br />{tr("ждал этого момента")}</h1><div className="gift-snow-route"><Px m={TREE} s={5} /><div className="gift-route-santa"><Px m={SANTA} s={9} /></div><Px m={TREE} s={4} /></div><p className="flow-caption">{tr("Санта стряхнул снежинки с шапки. «Кажется, здесь спрятан чей-то маленький секрет… Пора узнать, кто приготовил вам сюрприз!»")}</p></>
        : <><span className="flow-eyebrow">{tr("03 / YOUR SECRET SANTA")}</span><p className="gift-from-label">{tr("Вам дарит")}</p><h1 className="gift-giver-name">{story.giver_name || tr("Ваш Тайный Санта")}</h1>
          <div className={'gift-final-handover' + (prepared ? ' with-present' : '')}><Character value={story.character} size={170} giving={prepared} />{prepared && <div className="gift-final-present card">{story.image && !broken && <img src={story.image} alt={story.title || tr("Ваш подарок")} onError={() => setBroken(true)} />}{story.title && <strong>{story.title}</strong>}{!story.title && (!story.image || broken) && <strong>{tr("Для вас — с теплом")}</strong>}</div>}</div>
          <p className="flow-caption">{prepared ? tr("Вот чей секрет хранила фабрика. Этот подарок — для вас!") : tr("Главный секрет раскрыт. Именно этот человек приготовил вам новогодний сюрприз.")}</p>
          <p className="gift-screenshot-note">{tr("Можно сделать скриншот на память.")}<br />{tr("Закройте историю крестиком, когда захотите.")}</p></>}
  </>
}

const friendly = e => ['API_NETWORK_ERROR', 'API_RESPONSE_INVALID'].includes(e.code) ? tr("Иногда даже на фабрике бывают ошибки. Попробуйте ещё раз.") : e.message.replace(/\s*\(HTTP \d+,[^)]*\)$/, '')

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
      if (!d) throw new Error(tr("История ещё готовится. Попробуйте открыть её чуть позже."))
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
  return <>{group.gift_available && <button className="btn iv" disabled={loading} onClick={show}>{loading ? tr("Открываем историю…") : group.gift_opened ? tr("Посмотреть историю подарка") : tr("Вам подарок — открыть историю")}</button>}
    {error && !story && <p role="alert" className="flow-error">{tr(error)}</p>}
    {story && <FlowSurface label={tr("История вашего подарка")} onClose={() => setStory(null)}><div className="gift-ceremony"><div className={'flow-stage gift-story-stage gift-chapter-' + phase} key={phase}>
      <GiftStoryScene story={story} phase={phase} />
      {phase < 2 && <button className="btn iv" onClick={() => { const next = phase + 1; setPhase(next); if (next === 2 && !receipt) received() }}>{phase === 0 ? tr("Что нашли эльфы? →") : tr("Кто мой Санта? →")}</button>}
      {phase === 2 && saving && <p className="gift-receipt-status" role="status">{tr("Сохраняем получение…")}</p>}
      {phase === 2 && error && <><p role="alert" className="flow-error">{tr(error)}</p>{!receipt && <button className="btn ol" disabled={saving} onClick={received}>{tr("Повторить сохранение получения")}</button>}</>}
    </div></div></FlowSurface>}
  </>
}
