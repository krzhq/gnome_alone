import { tr } from './i18n.js'
import { useEffect, useState } from 'react'
import Modal from './Modal.jsx'
import { api } from './api.js'

function ExclusionFields({ group, value, onChange, disabled = false }) {
  const [selected, setSelected] = useState([])
  useEffect(() => setSelected([]), [group.id])
  async function add() {
    const next = [...value]
    for (let i = 0; i < selected.length; i++) for (let j = i + 1; j < selected.length; j++) {
      const a = selected[i], b = selected[j]
      if (!next.some(e => e.a === a && e.b === b || e.a === b && e.b === a)) next.push({ a, b })
    }
    if (await onChange(next) !== false) setSelected([])
  }
  return <div className="exclusion-fields"><p className="sub">{tr("Выберите двух или нескольких участников. Все выбранные люди будут исключены друг для друга в обе стороны. Можно добавить несколько таких наборов.")}</p>
    <div className="exclusion-people">{group.members.map(p => <label key={p.id}><input type="checkbox" disabled={disabled} checked={selected.includes(p.id)} onChange={e => setSelected(e.target.checked ? [...selected, p.id] : selected.filter(id => id !== p.id))} /><span>{p.name}</span></label>)}</div>
    <button type="button" className="btn ol" disabled={disabled || selected.length < 2} onClick={add}>{tr("Добавить исключения")}</button>
    {value.map((e, i) => <div className="exclusion-row" key={`${e.a}-${e.b}`}><span>{group.members.find(p => p.id === e.a)?.name} ↔ {group.members.find(p => p.id === e.b)?.name}</span><button type="button" disabled={disabled} aria-label={tr("Убрать исключение")} onClick={() => onChange(value.filter((_, k) => k !== i))}>×</button></div>)}
    {value.length > 0 && <button type="button" className="btn ol" disabled={disabled} onClick={() => onChange([])}>{tr("Убрать все исключения")}</button>}
  </div>
}

export default function DrawPanel({ group, onRefresh, setup = false, onDone, onlyRedraw = false }) {
  const [rules, setRules] = useState(group.exclusions), [busy, setBusy] = useState(false), [failure, setFailure] = useState(''), [redrawing, setRedrawing] = useState(false), [confirmed, setConfirmed] = useState(false)
  useEffect(() => { if (!redrawing) setRules(group.exclusions) }, [group.id, group.round, JSON.stringify(group.exclusions), redrawing])
  async function action(fn) { if (busy) return false; setBusy(true); try { await fn(); return true } catch (e) { setFailure(e.message); return false } finally { setBusy(false) } }
  async function save(value) { await api(`/groups/${group.id}/exclusions`, 'PUT', value); setRules(value); await onRefresh() }
  return <>
    {!group.drawn && !onlyRedraw && <div className="card draw-panel"><h2>{tr("Исключения")}</h2>{group.members.length < 3 && <p className="sub">{tr("Дождитесь участников: для проверки исключений нужно минимум три человека.")}</p>}<ExclusionFields group={group} value={rules} disabled={busy} onChange={value => action(() => save(value))} />
      {group.draw_error && <p role="status" className="flow-error">{group.draw_error}</p>}
      {group.setup_pending && <button className="btn iv" disabled={busy} onClick={() => action(async () => { await api(`/groups/${group.id}/draw/setup/complete`, 'POST'); if (onDone) onDone(); else await onRefresh() })}>{setup ? tr("Всё готово →") : tr("Завершить настройку")}</button>}
      {!setup && <button className="btn" disabled={busy} onClick={() => action(async () => { await api(`/groups/${group.id}/draw`, 'POST'); await onRefresh() })}>{tr("Провести жеребьёвку сейчас")}</button>}
    </div>}
    {group.drawn && onlyRedraw && <button className="btn ol" disabled={busy} onClick={() => { setConfirmed(false); setRedrawing(true) }}>{tr("Провести жеребьёвку заново")}</button>}
    {redrawing && <Modal title={tr("Новая жеребьёвка")} onClose={() => { if (!busy) setRedrawing(false) }}><p className="sub">{tr("Сохранится только новый результат. Старые чаты и подготовленные подарки будут сброшены. Здесь можно заново задать исключения; чужие пары вам не показываются.")}</p><ExclusionFields group={group} value={rules} disabled={busy} onChange={value => action(async () => { await api(`/groups/${group.id}/exclusions/check`, 'POST', value); setRules(value) })} /><label className="confirm-redraw"><input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} />{tr("Подтверждаю новую жеребьёвку")}</label><button className="btn" disabled={busy || !confirmed} onClick={() => action(async () => { await api(`/groups/${group.id}/draw/again`, 'POST', { confirm: true, exclusions: rules }); setRedrawing(false); await onRefresh() })}>{tr("Подтвердить новую жеребьёвку")}</button></Modal>}
    {failure && <Modal title={tr("Проверьте условия")} onClose={() => setFailure('')}><p role="alert" className="flow-error">{failure}</p><button className="btn iv" onClick={() => setFailure('')}>{tr("Вернуться к настройке")}</button></Modal>}
  </>
}

export function CreationExclusions({ gid, onDone }) {
  const [group, setGroup] = useState(null), [error, setError] = useState('')
  const refresh = async () => { try { setGroup(await api(`/groups/${gid}`)) } catch (e) { setError(e.message) } }
  useEffect(() => { refresh(); const timer = setInterval(refresh, 5000); return () => clearInterval(timer) }, [gid])
  return <div className="creation-exclusions"><span className="flow-eyebrow">{tr("05 / KEEP IT SECRET")}</span><h1>{tr("Пригласите своих гномов")}</h1><p className="flow-caption">{tr("Исключения можно настроить здесь или позже в группе — до жеребьёвки.")}</p>{error && <p role="alert">{tr(error)}</p>}{group && <><div className="invite-setup"><span>{tr("Код приглашения")}</span><strong>{group.code}</strong><button className="btn ol" onClick={() => navigator.clipboard.writeText(group.code).catch(() => setError(tr("Скопируйте код вручную")))}>{tr("Скопировать код")}</button><small>{tr("Вступило:") + " "}{group.members.length}</small></div><DrawPanel group={group} onRefresh={refresh} setup onDone={onDone} /></>}</div>
}
