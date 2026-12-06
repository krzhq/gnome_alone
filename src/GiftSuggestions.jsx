import { tr, localeTag } from './i18n.js'
import { useState } from 'react'
import { api } from './api.js'

const markets = [
  ['Kaspi', query => `https://kaspi.kz/shop/search/?text=${encodeURIComponent(query)}`],
  ['Wildberries', query => `https://www.wildberries.ru/catalog/0/search.aspx?search=${encodeURIComponent(query)}`],
  ['Ozon', query => `https://www.ozon.ru/search/?text=${encodeURIComponent(query)}`],
]

function parseIdeas(text) {
  const lines = text.replace(/\s+-\s+(?=\*\*)/g, '\n- ').split(/\n+/).map(line => line.trim()).filter(Boolean)
  const intro = [], ideas = []
  for (const line of lines) {
    const isBullet = /^[-*]\s+/.test(line)
    const content = line.replace(/^[-*]\s+/, '')
    const match = content.match(/^\*\*(.+?)\*\*\s*(?:[—–-]\s*)?(.*)$/)
    if (isBullet || match) {
      ideas.push({ title: match?.[1]?.trim() || content.replaceAll('**', '').trim(), reason: match?.[2]?.trim() || '' })
    } else intro.push(content)
  }
  return { intro: intro.join(' '), ideas }
}

export default function GiftSuggestions({ groupId, budget }) {
  const [interests, setInterests] = useState('')
  const [ideas, setIdeas] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const parsed = ideas ? parseIdeas(ideas) : null

  async function suggest(e) {
    e.preventDefault()
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const result = await api(`/groups/${groupId}/gift-suggestions`, 'POST', { interests })
      setIdeas(result.ideas)
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  return <section className="card gift-suggestions">
    <h2>{tr("Не знаешь, что подарить?")}</h2>
    <p className="sub">{tr("ИИ предложит несколько идей по вишлисту и бюджету") + " "}{budget.toLocaleString(localeTag())} ₸.</p>
    <form onSubmit={suggest}>
      <input maxLength={500} aria-label={tr("Интересы получателя")} placeholder={tr("Интересы, если знаешь (необязательно)")} value={interests} onChange={e => setInterests(e.target.value)} />
      <button className="btn iv" disabled={busy}>{busy ? tr("Ищем идеи…") : ideas ? tr("Предложить ещё") : tr("Подобрать идеи с ИИ")}</button>
    </form>
    {error && <p className="flow-error" role="alert">{tr(error)}</p>}
    {parsed && <div className="gift-suggestion-result" aria-live="polite">
      {parsed.intro && <p>{parsed.intro}</p>}
      {parsed.ideas.length > 0 && <ul>{parsed.ideas.map((idea, index) => <li key={index}>
        <strong>{idea.title}</strong>{idea.reason && <> — {idea.reason}</>}
        <div className="gift-market-links"><span>{tr("Искать:")}</span>{markets.map(([name, url]) => <a key={name} href={url(idea.title)} target="_blank" rel="noreferrer">{name} ↗</a>)}</div>
      </li>)}</ul>}
    </div>}
  </section>
}
