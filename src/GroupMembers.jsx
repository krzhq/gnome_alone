import { tr } from './i18n.js'
import { useState } from 'react'
import Character from './Character.jsx'
import Modal from './Modal.jsx'
import { api } from './api.js'

export default function GroupMembers({ group, currentUserId, gameButton, onChanged, onDeleted }) {
  const [editing, setEditing] = useState(false), [target, setTarget] = useState(null)
  const [busy, setBusy] = useState(false), [error, setError] = useState('')
  const choose = value => { setError(''); setTarget(value) }
  async function confirm() {
    if (busy) return
    setBusy(true); setError('')
    try {
      const deletingGroup = target.type === 'group'
      await api(`/groups/${group.id}` + (deletingGroup ? '' : `/members/${target.id}`), 'DELETE', {
        confirm: true, round: group.round, reset_draw: !deletingGroup && group.drawn,
      })
      setTarget(null)
      if (deletingGroup) await onDeleted(group.id)
      else await onChanged()
    } catch (e) { setError(e.message) } finally { setBusy(false) }
  }
  return <section className={'group-members' + (editing ? ' managing' : '')}>
    <div className="home-game-row"><h2>{tr("Участники")}</h2><div className="group-member-tools">{gameButton}
      {group.owner && <button type="button" className={'group-manage-toggle' + (editing ? ' active' : '')} aria-label={editing ? tr("Завершить управление группой") : tr("Управление группой")} aria-expanded={editing} onClick={() => { setEditing(!editing); setError('') }}>
        {editing ? <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12 4 4L19 6" /></svg> : <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="1.6" /><circle cx="12" cy="12" r="1.6" /><circle cx="19" cy="12" r="1.6" /></svg>}
      </button>}
    </div></div>
    <div className="card">{group.members.map(person => <div className="pl" key={person.id}>
      {editing && group.owner && person.id !== currentUserId && <button className="member-remove" type="button" aria-label={tr("Удалить участника {0}", [person.name])} onClick={() => choose({ type: 'member', id: person.id, name: person.name })}><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5 10h10" /></svg></button>}
      <Character value={person.character} size={42} /><div className="member-display-name">{person.name}</div><span className={'chip ' + (person.ready ? 'ok' : '')}>{person.ready ? tr("вишлист готов") : tr("ждём")}</span>
    </div>)}</div>
    {editing && group.owner && <button type="button" className="btn ol delete-exchange" onClick={() => choose({ type: 'group' })}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5" /></svg>{tr("Удалить группу")}</button>}
    {error && !target && <p role="alert" className="flow-error">{tr(error)}</p>}
    {target && <Modal title={target.type === 'group' ? tr("Удалить группу?") : tr("Удалить участника?")} onClose={() => { if (!busy) setTarget(null) }}>
      {target.type === 'group' ? <><p>{tr("Вы уверены, что хотите удалить группу «{0}»?", [group.name])}</p><p className="sub">{tr("Удалятся её вишлисты, анонимные чаты, жеребьёвка и групповые игровые рекорды. Профили и другие группы сохранятся.")}</p>{group.telegram_chat && <p className="sub">{tr("Привязка к Telegram-чату будет отключена, адвент этого чата — остановлен.")}</p>}</> : <><p>{tr("Вы уверены, что хотите исключить {0} из группы?", [target.name])}</p><p className="sub">{tr("Участник потеряет доступ к этому обмену. Его профиль и другие группы сохранятся.")}</p>{group.drawn && <div className="member-reset-warning">{tr("Текущая жеребьёвка будет сброшена. Её анонимные чаты и истории вручения удалятся. После исключения нужно будет провести жеребьёвку заново.")}</div>}</>}
      {error && <p role="alert" className="flow-error">{tr(error)}</p>}
      <div className="group-confirm-actions"><button className="btn ol" type="button" disabled={busy} onClick={() => setTarget(null)}>{tr("Отмена")}</button><button className="btn" type="button" disabled={busy} onClick={confirm}>{busy ? tr("Удаляем…") : target.type === 'group' ? tr("Удалить группу") : tr("Исключить")}</button></div>
    </Modal>}
  </section>
}
