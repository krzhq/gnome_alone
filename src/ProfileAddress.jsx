import { tr } from './i18n.js'
import { useEffect, useState } from 'react'
import Modal from './Modal.jsx'
import { api } from './api.js'
import './profile-address.css'

export default function ProfileAddress() {
  const [saved, setSaved] = useState(null), [loading, setLoading] = useState(true)
  const [editing, setEditing] = useState(false), [draft, setDraft] = useState('')
  const [saving, setSaving] = useState(false), [error, setError] = useState(''), [updated, setUpdated] = useState(false)
  async function load() {
    setLoading(true); setError('')
    try { setSaved(await api('/me/address')) }
    catch { setError(tr("Не удалось загрузить адрес. Попробуйте ещё раз.")) }
    finally { setLoading(false) }
  }
  useEffect(() => {
    let active = true
    api('/me/address').then(value => { if (active) setSaved(value) })
      .catch(() => { if (active) setError(tr("Не удалось загрузить адрес. Попробуйте ещё раз.")) })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [])
  function edit() { setDraft(saved?.address || ''); setError(''); setUpdated(false); setEditing(true) }
  function closeEditor() { if (!saving) { setEditing(false); setError('') } }
  return <section className="card profile-address" aria-label={tr("Мой адрес доставки")}>
    <header className="profile-address-heading"><h2>{tr("Адрес доставки")}</h2>{saved?.address && <button type="button" className="profile-address-edit" aria-label={tr("Изменить адрес доставки")} onClick={edit}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 5 4 4M5 15 16.5 3.5a2.8 2.8 0 0 1 4 4L9 19l-5 1 1-5Z" /></svg></button>}</header>
    {loading ? <p className="sub" role="status">{tr("Загружаем адрес…")}</p> : saved?.address ? <p className="profile-address-value">{saved.address}</p> : !error && <><p className="sub">{tr("Сохраните адрес один раз — он останется в вашем профиле для следующих обменов.")}</p><button type="button" className="btn ol" onClick={edit}>{tr("Указать адрес доставки")}</button></>}
    <p className="profile-address-private"><svg viewBox="0 0 20 20" aria-hidden="true"><rect x="4" y="9" width="12" height="8" rx="2" /><path d="M6 9V6a4 4 0 0 1 8 0v3" /></svg><span>{tr("Даритель и участники группы не видят ваш адрес.")}</span></p>
    {updated && <p role="status" className="profile-address-saved">{tr("Адрес сохранён")}</p>}
    {error && !editing && <><p className="flow-error" role="alert">{tr(error)}</p><button type="button" className="btn ol" disabled={loading} onClick={load}>{tr("Повторить")}</button></>}
    {editing && <Modal title={saved?.address ? tr("Изменить адрес") : tr("Адрес для подарков")} onClose={closeEditor}><form className="profile-address-form" onSubmit={async event => {
      event.preventDefault()
      if (saving) return
      setSaving(true); setError('')
      try {
        const result = await api('/me/address', 'PUT', { address: draft.trim() })
        setSaved(result); setEditing(false); setUpdated(true)
      } catch { setError(tr("Не удалось сохранить адрес. Проверьте, что он заполнен полностью, и повторите попытку.")) }
      finally { setSaving(false) }
    }}><p className="sub">{tr("Укажите адрес целиком: страну, город, улицу, дом и квартиру. Можно добавить почтовый индекс.")}</p><label htmlFor="delivery-address">{tr("Ваш адрес")}<textarea id="delivery-address" autoFocus required minLength={8} maxLength={1200} rows={5} autoComplete="street-address" placeholder={tr("Город, улица, дом, квартира…")} value={draft} onChange={event => setDraft(event.target.value)} /></label><p className="profile-address-private">{tr("Адрес сохраняется только в вашем профиле.")}</p>{error && <p className="flow-error" role="alert">{tr(error)}</p>}<div className="group-confirm-actions"><button type="button" className="btn ol" disabled={saving} onClick={closeEditor}>{tr("Отмена")}</button><button type="submit" className="btn iv" disabled={saving || draft.trim().length < 8}>{saving ? tr("Сохраняем…") : tr("Сохранить адрес")}</button></div></form></Modal>}
  </section>
}
