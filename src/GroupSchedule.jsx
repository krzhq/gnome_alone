import { tr } from './i18n.js'
import { useState } from 'react'
import { api } from './api.js'
import { FlowSurface } from './CorporateMode.jsx'
import './group-settings.css'

const local = value => { const d = new Date(value); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16) }
const friendly = e => ['API_NETWORK_ERROR', 'API_RESPONSE_INVALID'].includes(e.code) ? tr("Иногда даже на фабрике бывают ошибки. Попробуйте ещё раз.") : e.message.replace(/\s*\(HTTP \d+,[^)]*\)$/, '')
export function Pencil() {
  return <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 5 4 4M4 20l5-1L21 7l-4-4L5 15l-1 5Z" /></svg>
}

export default function GroupSchedule({ group, onClose, onSaved }) {
  const [draft] = useState(group)
  const [draw, setDraw] = useState(() => local(group.draw_at)), [gift, setGift] = useState(() => local(group.gift_at))
  const [busy, setBusy] = useState(false), [error, setError] = useState('')
  return <FlowSurface label={tr("Изменить даты обмена")} busy={busy} onClose={onClose}><div className="flow-stage schedule-flow">
    <span className="flow-eyebrow">{tr("A CHANGE OF PLANS")}</span><h1>{tr("Настроим")}<br />{tr("новое время")}</h1><p className="flow-caption">{draft.name}<br />{tr("Время указано по часовому поясу вашего устройства.")}</p>
    <form className="flow-question schedule-form" onSubmit={async e => {
      e.preventDefault(); if (busy) return; setBusy(true); setError('')
      try {
        await api(`/groups/${draft.id}/schedule`, 'PUT', {
          draw_at: draft.drawn ? draft.draw_at : new Date(draw).toISOString(), gift_at: new Date(gift).toISOString(),
          previous_draw_at: draft.draw_at, previous_gift_at: draft.gift_at, round: draft.round,
        })
        await onSaved(); onClose()
      } catch (e) { setError(friendly(e)) } finally { setBusy(false) }
    }}>
      <label>{tr("Жеребьёвка")}<input aria-label={tr("Дата и время жеребьёвки")} type="datetime-local" required disabled={busy || draft.drawn} value={draft.drawn ? local(draft.drawn_at || draft.draw_at) : draw} onChange={e => setDraw(e.target.value)} /></label>
      {draft.drawn && <p className="sub">{tr("Жеребьёвка уже проведена, её результат сохраняется.")}</p>}
      <label>{tr("Вручение подарков")}<input aria-label={tr("Дата и время вручения")} type="datetime-local" required disabled={busy} value={gift} onChange={e => setGift(e.target.value)} /></label>
      <p className="sub">{tr("Если новое время уже наступило, событие сможет начаться сразу после сохранения.")}</p>
      {error && <p role="alert" className="flow-error">{tr(error)}</p>}
      <button className="btn iv" disabled={busy}>{busy ? tr("Сохраняем…") : tr("Сохранить даты →")}</button><button className="flow-back" type="button" disabled={busy} onClick={onClose}>{tr("Отмена")}</button>
    </form>
  </div></FlowSurface>
}

export function ProfileGroups({ groups, selected, group, onSelect, onLeave }) {
  return <section className="profile-groups"><h2>{tr("Мои группы")}</h2><div className="card profile-group-list" aria-label={tr("Выберите группу")}>
    {groups.map(item => <button type="button" key={item.id} className={'profile-group-row' + (item.id === selected ? ' selected' : '')} aria-pressed={item.id === selected} onClick={() => onSelect(item.id)}><span className="profile-group-mark" aria-hidden="true" /><span><b>{item.name}</b><small>{item.owner ? tr("Вы организатор") : tr("Участник")}{item.id === selected ? tr(" · выбрана") : ''}</small></span>{item.id === selected && <svg viewBox="0 0 20 20" aria-hidden="true"><path d="m4 10 4 4 8-8" /></svg>}</button>)}
  </div>
    {group?.id === selected && <button className="btn ol profile-leave" type="button" onClick={onLeave}>{tr("Покинуть выбранную группу")}</button>}
    {(!group || group.id !== selected) && <p className="sub" role="status">{tr("Загружаем выбранную группу…")}</p>}
  </section>
}
