import { useState } from 'react'
import { api } from './api.js'
import { getLanguage, setLanguage, tr } from './i18n.js'
import './language.css'

export default function LanguageSetting({ value, onSaved }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState('')
  const [pendingLanguage, setPendingLanguage] = useState(null)
  return <section className="card language-setting"><div className="language-setting-row">
    <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" /><ellipse cx="12" cy="12" rx="4" ry="9" /><path d="M3 12h18M5 7h14M5 17h14" /></svg>
    <label htmlFor="profile-language">{tr('Язык интерфейса')}<small>{tr('Настройка сохраняется в вашем аккаунте.')}</small></label>
    <select id="profile-language" aria-label={tr('Язык')} value={pendingLanguage || value || getLanguage()} disabled={busy} onChange={async e => {
      const language = e.target.value
      setPendingLanguage(language); setBusy(true); setError('')
      try { await api('/me/language', 'PUT', { language }); onSaved(language); setLanguage(language) }
      catch (e) { setError(e.message) } finally { setBusy(false); setPendingLanguage(null) }
    }}><option value="ru">Русский</option><option value="kk">Қазақша</option><option value="en">English</option></select>
  </div>{error && <p role="alert" className="flow-error">{error}</p>}</section>
}
