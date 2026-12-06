import { tr } from './i18n.js'
import { useEffect, useRef, useState } from 'react'

export default function GroupSwitcher({ groups, selected, onSelect, onOpen }) {
  const [open, setOpen] = useState(false), root = useRef(null), trigger = useRef(null)
  useEffect(() => {
    const outside = e => { if (!root.current?.contains(e.target)) setOpen(false) }
    const escape = e => { if (e.key === 'Escape') { setOpen(false); trigger.current?.focus() } }
    document.addEventListener('pointerdown', outside); document.addEventListener('keydown', escape)
    return () => { document.removeEventListener('pointerdown', outside); document.removeEventListener('keydown', escape) }
  }, [])
  return <div className="group-toolbar card" ref={root}>
    <button className="group-trigger" ref={trigger} aria-label={tr("Выбрать группу")} aria-expanded={open} aria-haspopup="menu" onClick={() => setOpen(!open)}><span>{groups.find(g => g.id === selected)?.name || tr("Мои группы")}</span><span className={'group-chevron' + (open ? ' open' : '')}>⌄</span></button>
    <span className="group-divider" aria-hidden="true" />
    <button className="group-join" onClick={() => { setOpen(false); onOpen('join') }}>{tr("Вступить")}</button>
    <button className="group-create" aria-label={tr("Создать новую группу")} onClick={() => { setOpen(false); onOpen('choice') }}>+</button>
    {open && <div className="group-menu card" role="menu" aria-label={tr("Мои группы")}>{groups.map(g => <button role="menuitem" className={g.id === selected ? 'selected' : ''} key={g.id} onClick={() => { onSelect(g.id); setOpen(false); trigger.current?.focus() }}><span>{g.name}</span>{g.id === selected && <span aria-hidden="true">✓</span>}</button>)}</div>}
  </div>
}
