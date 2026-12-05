import { useState } from 'react'
import { api } from './api.js'

const localDate = value => {
  const date = new Date(value)
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
}

export default function ChatGroupSetup({ group, onSaved }) {
  const [name, setName] = useState(group.name), [budget, setBudget] = useState(group.budget)
  const [draw, setDraw] = useState(localDate(group.draw_at)), [gift, setGift] = useState(localDate(group.gift_at))
  const [busy, setBusy] = useState(false), [error, setError] = useState('')
  return <form className="card chat-group-setup" onSubmit={async event => {
    event.preventDefault()
    if (busy) return
    setBusy(true); setError('')
    try {
      await api(`/groups/${group.id}/settings`, 'PUT', { name, budget: Number(budget), draw_at: new Date(draw).toISOString(), gift_at: new Date(gift).toISOString() })
      await onSaved()
    } catch (e) { setError(e.message) } finally { setBusy(false) }
  }}><span className="flow-eyebrow">YOUR CHAT, YOUR FACTORY</span><h2>Настройте обмен</h2><p className="sub">Вы — организатор. Участники, которых уже заметил бот в Telegram-чате, добавлены автоматически.</p>
    <label>Название<input required maxLength={100} value={name} onChange={e => setName(e.target.value)} /></label>
    <label>Бюджет, ₸<input required type="number" min={1} max={100000000} value={budget} onChange={e => setBudget(e.target.value)} /></label>
    <label>Жеребьёвка<input required type="datetime-local" value={draw} onChange={e => setDraw(e.target.value)} /></label>
    <label>Вручение<input required type="datetime-local" value={gift} onChange={e => setGift(e.target.value)} /></label>
    <p className="sub">Время указано в часовом поясе вашего устройства. Проверьте список участников до жеребьёвки.</p>
    {error && <p role="alert" className="flow-error">{error}</p>}<button className="btn iv" disabled={busy}>{busy ? 'Сохраняем…' : 'Сохранить и запустить фабрику'}</button>
  </form>
}
