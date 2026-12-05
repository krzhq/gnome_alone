import { useEffect, useRef, useState } from 'react'
import { api } from './api.js'
import './gift-composer.css'

const friendly = e => ['API_NETWORK_ERROR', 'API_RESPONSE_INVALID'].includes(e.code) ? 'Не удалось связаться с фабрикой. Попробуйте ещё раз.' : e.message.replace(/\s*\(HTTP \d+,[^)]*\)$/, '')

async function galleryPhoto(file) {
  if (file.size > 20 * 1024 * 1024) throw new Error('Выберите фото размером до 20 МБ.')
  const url = URL.createObjectURL(file)
  try {
    const photo = await new Promise((resolve, reject) => {
      const image = new Image()
      image.onload = () => resolve(image)
      image.onerror = () => reject(new Error('Не удалось открыть фото. Попробуйте JPEG, PNG или WebP.'))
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
  const [title, setTitle] = useState(''), [image, setImage] = useState(''), [link, setLink] = useState('')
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
  async function resolveLink() {
    let source = link.trim()
    const shared = source.match(/https?:\/\/[^\s<>"«»]+/i)
    if (shared) source = shared[0]
    if (!/^https?:\/\//i.test(source)) source = 'https://' + source
    const result = await api(`/groups/${group.id}/delivery/photo`, 'POST', { source })
    setImage(result.image); setBroken(false); setLink('')
    return result.image
  }
  async function run(fn) {
    if (pending.current) return
    pending.current = true; setBusy(true); setError('')
    try { await fn() } catch (e) { setError(friendly(e)) } finally { pending.current = false; setBusy(false) }
  }
  return <details className="card gift-compose"><summary>Подготовить историю подарка</summary>
    <p className="sub">Фото, название и ваш персонаж появятся у получателя во время вручения. Это необязательно: без анонса он всё равно узнает, кто его Санта.</p>
    <form onSubmit={e => { e.preventDefault(); run(async () => {
      const photo = link.trim() ? await resolveLink() : image
      await api(`/groups/${group.id}/delivery`, 'PUT', { title: title.trim(), image: photo, round: group.round })
      setSaved(true); await onSent()
    }) }}>
      {group.recipient.wishlist.length > 0 && <label>Из вишлиста получателя<select aria-label="Подарок из вишлиста" defaultValue="" disabled={busy || locked} onChange={e => {
        if (e.target.value === '') return
        const item = group.recipient.wishlist[Number(e.target.value)]
        changed(); setTitle(item.t); setImage(item.image || ''); setLink('')
      }}><option value="">Выбрать подарок</option>{group.recipient.wishlist.map((item, i) => <option key={i} value={i}>{item.t}</option>)}</select></label>}
      <label>Название подарка<input required maxLength={200} aria-label="Название подарка" placeholder="Что вы приготовили?" value={title} disabled={busy || locked} onChange={e => { changed(); setTitle(e.target.value) }} /></label>
      {image && <div className="gift-photo-preview">{!broken ? <img src={image} alt={title || 'Фото подарка'} onError={() => setBroken(true)} /> : <p className="sub">Фото по старой ссылке недоступно. Выберите другое или загрузите из галереи.</p>}{!locked && <button type="button" className="gift-photo-remove" disabled={busy} onClick={() => { changed(); setImage(''); setLink('') }}>Убрать фото</button>}</div>}
      {!locked && <><label>Ссылка на фото или страницу с фото<input type="text" inputMode="url" autoCapitalize="none" autoCorrect="off" spellCheck={false} aria-label="Ссылка на фото подарка" placeholder="Вставьте ссылку сюда" value={link} disabled={busy} onChange={e => { changed(); setLink(e.target.value) }} /></label>
        {link.trim() && <button type="button" className="btn ol" disabled={busy} onClick={() => run(resolveLink)}>Показать фото по ссылке</button>}
        <label className="gift-gallery-button btn ol"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="3" /><circle cx="8" cy="8" r="1.5" /><path d="m3 17 5-5 4 4 4-6 5 7" /></svg><span>{busy ? 'Готовим фото…' : 'Выбрать фото из галереи'}</span><input type="file" accept="image/*" disabled={busy} onChange={e => {
          const file = e.target.files?.[0]; e.target.value = ''
          if (file) run(async () => { const photo = await galleryPhoto(file); changed(); setImage(photo); setLink('') })
        }} /></label></>}
      {error && <p role="alert" className="flow-error">{error}</p>}{saved && <p role="status" className="sub">Сохранено для вручения!</p>}
      <button className="btn iv" disabled={busy || locked || !title.trim()}>{locked ? 'Вручение уже началось' : busy ? 'Сохраняем…' : 'Сохранить для анонса'}</button>
    </form>
  </details>
}
