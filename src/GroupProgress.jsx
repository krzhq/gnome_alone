import { tr } from './i18n.js'
import { useState } from 'react'
import Modal from './Modal.jsx'
import { api } from './api.js'

export default function GroupProgress({ group, onRefresh }) {
  const [confirm, setConfirm] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState('')
  const { bought, received, total, prepared } = group.progress
  const charged = group.drawn && total > 0 && bought === total
  const delivered = group.drawn && total > 0 && received === total
  const percent = delivered ? 100 : total ? Math.min(100, (bought / total * 90) + (received / total * 10)) : 0
  return <div className={'card factory-progress' + (charged ? ' charged' : '') + (delivered ? ' delivered' : '')}>
    <div className="row"><div className="stat"><b>{bought} / {total}</b><span>{tr("куплено")}</span></div><div className="stat"><b>{received} / {total}</b><span>{tr("получено")}</span></div></div>
    <div className="factory-meter" role="progressbar" aria-label={tr("Прогресс фабрики")} aria-valuenow={Math.round(percent)} aria-valuemin={0} aria-valuemax={100}><i style={{ width: percent + '%' }} /></div>
    <p className="factory-state">{delivered ? tr("DELIVERED TO THE FACTORY") : group.revealed ? tr("DELIVERING THE GIFTS") : charged ? tr("FACTORY CHARGED — READY TO DELIVER") : tr("LOADING THE GIFT FACTORY")}</p>
    {group.drawn && !group.revealed && <p className="sub">{tr("В дату вручения истории откроются автоматически, даже без отметок покупки. Анонсы с фото или названием:") + " "}{prepared} / {total}{" " + tr("(необязательно).")}</p>}
    {group.owner && group.drawn && !group.revealed && <button className="btn iv" onClick={() => setConfirm(true)} disabled={busy}>{tr("Провести вручение сейчас")}</button>}
    {group.revealed && !delivered && <p className="sub">{tr("Ждём, когда все завершат историю вручения.")}</p>}
    {confirm && <Modal title={tr("Провести вручение сейчас?")} onClose={() => { if (!busy) setConfirm(false) }}><p className="sub">{tr("Дата вручения изменится на текущую. Это действие нельзя отменить: участники узнают своих Сант и увидят их персонажей. После истории вручения подарок отметится полученным.")}</p>{!charged && <p className="member-reset-warning">{tr("Не все отметили покупку подарка. Вручение всё равно начнётся; отметки покупки автоматически не изменятся.")}</p>}{error && <p role="alert">{error.message || error}</p>}<div className="group-confirm-actions"><button className="btn ol" disabled={busy} onClick={() => setConfirm(false)}>{tr("Нет, отмена")}</button><button className="btn iv" disabled={busy} onClick={async () => { setBusy(true); setError(''); try { await api(`/groups/${group.id}/announce/now`, 'POST', { confirm: true, round: group.round }); setConfirm(false); await onRefresh() } catch (e) { setError(e.message.replace(/\s*\(HTTP \d+,[^)]*\)$/, '')) } finally { setBusy(false) } }}>{busy ? tr("Начинаем…") : tr("Да, провести сейчас")}</button></div></Modal>}
  </div>
}
