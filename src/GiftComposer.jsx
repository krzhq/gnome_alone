import { tr } from './i18n.js'
import { useEffect, useRef, useState } from 'react'
import { api, FACTORY_ERROR } from './api.js'
import './gift-composer.css'

const friendly = e => e.code || /^(Выберите фото|Не удалось открыть фото)/.test(e.message) ? e.message : tr(FACTORY_ERROR)

async function galleryPhoto(file) {
  if (file.size > 20 * 1024 * 1024) throw new Error(tr("Выберите фото размером до 20 МБ."))
  const url = URL.createObjectURL(file)
  try {
    const photo = await new Promise((resolve, reject) => {
      const image = new Image()
      image.onload = () => resolve(image)
      image.onerror = () => reject(new Error(tr("Не удалось открыть фото. Попробуйте JPEG, PNG или WebP.")))
      image.src = url
    })
    const ratio = Math.min(1, 1280 / Math.max(photo.naturalWidth, photo.naturalHeight))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(photo.naturalWidth * ratio)); canvas.height = Math.max(1, Math.round(photo.naturalHeight * ratio))
    const context = canvas.getContext('2d')
    context.fillStyle = '#f3eedc'; context.fillRect(0, 0, canvas.width, canvas.height)
    context.drawImage(photo, 0, 0, canvas.width, canvas.height)
    return canvas.toDataURL('image/jpeg', .83)
  } finally { URL.revokeObjectURL(url) }
}

export default function GiftComposer({ group, onSent }) {
  const [title, setTitle] = useState(''), [image, setImage] = useState('')
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [saved, setSaved] = useState(false)
  const [broken, setBroken] = useState(false), dirty = useRef(false), pending = useRef(false)
  const locked = group.revealed
  function changed() { dirty.current = true; setSaved(false); setError(''); setBroken(false) }
  useEffect(() => {
    let active = true
    api(`/groups/${group.id}/delivery/outgoing`).then(d => {
      if (active && d && !dirty.current) { setTitle(d.title); setImage(d.image) }
    }).catch(() => {})
    return () => { active = false }
  }, [group.id])
  async function run(fn) {
    if (pending.current) return
    pending.current = true; setBusy(true); setError('')
    try { await fn() } catch (e) { setError(friendly(e)) } finally { pending.current = false; setBusy(false) }
  }
  return <details className="card gift-compose"><summary>{tr("Подготовить историю подарка")}</summary>
    <p className="sub">{tr("Фото, название и ваш персонаж появятся у получателя во время вручения. Это необязательно: без анонса он всё равно узнает, кто его Санта.")}</p>
    <form onSubmit={e => { e.preventDefault(); run(async () => {
      await api(`/groups/${group.id}/delivery`, 'PUT', { title: title.trim(), image, round: group.round })
      setSaved(true); await onSent()
    }) }}>
      {group.recipient.wishlist.length > 0 && <label>{tr("Из вишлиста получателя")}<select aria-label={tr("Подарок из вишлиста")} defaultValue="" disabled={busy || locked} onChange={e => {
        if (e.target.value === '') return
        const item = group.recipient.wishlist[Number(e.target.value)]
        changed(); setTitle(item.t); setImage(item.image || '')
      }}><option value="">{tr("Выбрать подарок")}</option>{group.recipient.wishlist.map((item, i) => <option key={i} value={i}>{item.t}</option>)}</select></label>}
      <label>{tr("Название подарка")}<input required maxLength={200} aria-label={tr("Название подарка")} placeholder={tr("Что вы приготовили?")} value={title} disabled={busy || locked} onChange={e => { changed(); setTitle(e.target.value) }} /></label>
      {image && <div className="gift-photo-preview">{!broken ? <img src={image} alt={title || tr("Фото подарка")} onError={() => setBroken(true)} /> : <p className="sub">{tr("Фото по старой ссылке недоступно. Выберите другое или загрузите из галереи.")}</p>}{!locked && <button type="button" className="gift-photo-remove" disabled={busy} onClick={() => { changed(); setImage('') }}>{tr("Убрать фото")}</button>}</div>}
      {!locked && <>
        <label className="gift-gallery-button btn ol"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="3" /><circle cx="8" cy="8" r="1.5" /><path d="m3 17 5-5 4 4 4-6 5 7" /></svg><span>{busy ? tr("Готовим фото…") : tr("Выбрать фото из галереи")}</span><input type="file" accept="image/*" disabled={busy} onChange={e => {
          const file = e.target.files?.[0]; e.target.value = ''
          if (file) run(async () => { const photo = await galleryPhoto(file); changed(); setImage(photo) })
        }} /></label></>}
      {error && <p role="alert" className="flow-error">{tr(error)}</p>}{saved && <p role="status" className="sub">{tr("Сохранено для вручения!")}</p>}
      <button className="btn iv" disabled={busy || locked || !title.trim()}>{locked ? tr("Вручение уже началось") : busy ? tr("Сохраняем…") : tr("Сохранить для анонса")}</button>
    </form>
  </details>
}
