import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { api } from './api.js'
import { Px } from './Px.jsx'
import { GIFT } from './sprites.js'
import './corporate.css'

const friendly = e => ['API_NETWORK_ERROR', 'API_RESPONSE_INVALID'].includes(e.code)
  ? 'Иногда даже на фабрике бывают ошибки. Попробуйте ещё раз.'
  : e.message.replace(/\s*\(HTTP \d+,[^)]*\)$/, '')
const statuses = {
  ready: 'Готов к приглашению', queued: 'Добавлен · сообщение в очереди', member: 'Уже в группе',
  on_launch: 'Добавим при первом входе', pending: 'Ожидаем первого входа',
  share_link: 'Пригласите по ссылке', excluded: 'Ранее покинул группу или исключён',
  duplicate: 'Повтор в файле', unrecognized: 'Контакт не найден',
}

export function FlowSurface({ children, onClose, busy = false, label }) {
  const root = useRef(null)
  useEffect(() => {
    const previous = document.activeElement
    root.current?.focus()
    return () => previous?.focus?.()
  }, [])
  return createPortal(<section ref={root} tabIndex={-1} role="dialog" aria-modal="true" aria-label={label}
    className="onboarding corporate-surface" onKeyDown={e => {
      if (e.key === 'Escape' && !busy) { e.stopPropagation(); onClose() }
      if (e.key === 'Tab') {
        const elements = [...root.current.querySelectorAll('button:not(:disabled), input:not(:disabled), a[href], [tabindex="0"]')]
        const first = elements[0], last = elements.at(-1)
        if (e.shiftKey && (document.activeElement === first || document.activeElement === root.current)) { e.preventDefault(); last?.focus() }
        else if (!e.shiftKey && (document.activeElement === last || document.activeElement === root.current)) { e.preventDefault(); first?.focus() }
      }
    }}>
    <header className="flow-header"><button type="button" disabled={busy} aria-label="Закрыть" onClick={onClose}>×</button></header>
    {children}
    <footer className="flow-footer">MADE BY GNOMES. DELIVERED WITH LOVE.</footer>
  </section>, document.body)
}

export function CorporateImport({ gid, onDone, onBusy = () => {} }) {
  const [file, setFile] = useState(null), [report, setReport] = useState(null)
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [copied, setCopied] = useState(false)
  async function choose(value) {
    if (!value || busy) return
    setError(''); setReport(null); setFile(null)
    if (!/\.(csv|xlsx)$/i.test(value.name) || value.size > 5 * 1024 * 1024) {
      setError('Выберите CSV или Excel .xlsx размером до 5 МБ.'); return
    }
    setBusy(true); onBusy(true)
    try {
      const content = await new Promise((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(String(reader.result).split(',')[1])
        reader.onerror = () => reject(new Error('Не удалось открыть файл. Попробуйте выбрать его снова.'))
        reader.readAsDataURL(value)
      })
      const data = { filename: value.name, content }
      setFile(data); setReport(await api(`/groups/${gid}/corporate/import`, 'POST', data))
    } catch (e) { setError(friendly(e)) } finally { setBusy(false); onBusy(false) }
  }
  async function confirm() {
    if (busy) return
    setBusy(true); onBusy(true); setError('')
    try { setReport(await api(`/groups/${gid}/corporate/import`, 'POST', { ...file, confirm: true })) }
    catch (e) { setError(friendly(e)) } finally { setBusy(false); onBusy(false) }
  }
  const stage = report?.confirmed ? 'imported' : report ? 'preview' : 'upload'
  return <div className="corporate-import flow-question" key={stage}>
    <span className="flow-eyebrow">{report?.confirmed ? 'THE CREW IS GROWING' : 'CORPORATE MAGIC'}</span>
    <h1>{report?.confirmed ? 'Приглашения готовы!' : report ? 'Проверим список?' : 'Вся команда —\nв одной группе'}</h1>
    <p className="flow-caption">{report?.confirmed ? 'Знакомые фабрике участники добавлены. Новые появятся после входа в бота под своим Telegram-аккаунтом.' : 'Загрузите CSV или Excel .xlsx. Найдём Telegram, @username, ссылки t.me и номера телефонов. До 1000 участников.'}</p>
    {!report?.confirmed && <label className="corporate-file card"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 16V3m-5 5 5-5 5 5M4 15v6h16v-6" /></svg><span>{busy ? 'Гномы читают список…' : file?.filename || 'Выбрать CSV / Excel'}</span><input type="file" accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" disabled={busy} onChange={e => { choose(e.target.files?.[0]); e.target.value = '' }} /></label>}
    {report && <><div className="corporate-results card" aria-label="Результат импорта">{report.rows.map(row => <div className="corporate-person" key={row.row}><span><small>Строка {row.row}</small><b>{row.kind === 'username' ? '@' : ''}{row.contact || 'Без контакта'}</b></span><small className={'import-status status-' + row.status}>{statuses[row.status]}</small></div>)}</div><p className="sub">Бот может написать только тем, кто разрешил ему личные сообщения. По телефону Telegram не даёт найти аккаунт — отправьте человеку ссылку на группу.</p></>}
    {error && <p className="flow-error" role="alert">{error}</p>}
    {report && !report.confirmed && <button className="btn iv" disabled={busy} onClick={confirm}>{busy ? 'Приглашаем…' : 'Подтвердить приглашения →'}</button>}
    {report?.confirmed && <button className="btn ol" onClick={async () => { try { await navigator.clipboard.writeText(report.invite_link); setCopied(true) } catch { setError('Не удалось скопировать: ' + report.invite_link) } }}>{copied ? 'Ссылка скопирована' : 'Скопировать приглашение'}</button>}
    <button className={report?.confirmed ? 'btn iv' : 'flow-back'} disabled={busy} onClick={onDone}>{report?.confirmed ? 'Готово →' : 'Добавлю участников позже'}</button>
  </div>
}

export default function CorporateMode({ group, onClose, onDone }) {
  const [busy, setBusy] = useState(false)
  return <FlowSurface onClose={onClose} busy={busy} label="Импорт участников"><div className="flow-stage"><CorporateImport gid={group.id} onBusy={setBusy} onDone={onDone} /></div></FlowSurface>
}

export function LeaveGroup({ group, currentUserId, onClose, onLeft }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [done, setDone] = useState(false)
  const [successor, setSuccessor] = useState('')
  const deletingEmpty = group.owner && group.members.length === 1
  const complete = useRef(onLeft); complete.current = onLeft
  useEffect(() => {
    if (!done) return
    const timer = setTimeout(() => complete.current(group.id), 1000)
    return () => clearTimeout(timer)
  }, [done, group.id])
  return <FlowSurface label="Покинуть группу" busy={busy || done} onClose={onClose}><div className="flow-stage" key={done ? 'left' : 'leave'}>
    <Px m={GIFT} s={5} /><span className="flow-eyebrow">{done ? 'SEE YOU, GNOME' : 'A LITTLE PAUSE'}</span>
    <h1>{done ? 'До новых подарков!' : 'Покинуть группу?'}</h1>
    <p className="flow-caption">{done ? 'Вы вышли из группы. Ваш профиль сохранён.' : `Вы уверены, что хотите покинуть «${group.name}»? Профиль, адрес и другие группы останутся с вами.`}</p>
    {!done && <>{group.owner && !deletingEmpty && <label className="leave-successor">Передать организацию группы<select aria-label="Новый организатор" value={successor} disabled={busy} onChange={e => setSuccessor(e.target.value)}><option value="">Выберите участника</option>{group.members.filter(person => person.id !== currentUserId).map(person => <option key={person.id} value={person.id}>{person.name}</option>)}</select></label>}{deletingEmpty && <p className="member-reset-warning">Вы единственный участник. После выхода эта группа будет удалена. Ваш профиль и другие группы сохранятся.</p>}{group.drawn && <p className="member-reset-warning">Жеребьёвка будет сброшена, её чаты и истории вручения удалятся. Организатору понадобится распределить участников заново.</p>}
      {error && <p role="alert" className="flow-error">{error}</p>}
      <button className="btn iv" disabled={busy} onClick={onClose}>Нет, остаться</button><button className="btn ol" disabled={busy || (group.owner && !deletingEmpty && !successor)} onClick={async () => {
        if (busy) return
        setBusy(true); setError('')
        try { await api(`/groups/${group.id}/leave`, 'POST', { confirm: true, round: group.round, reset_draw: Boolean(group.drawn), new_owner: successor ? Number(successor) : null, delete_if_empty: deletingEmpty }); setDone(true) }
        catch (e) { setError(friendly(e)) } finally { setBusy(false) }
      }}>{busy ? 'Выходим…' : 'Да, покинуть группу'}</button></>}
  </div></FlowSurface>
}
