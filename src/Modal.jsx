import { tr } from './i18n.js'
import { useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'

export default function Modal({ title, onClose, children }) {
  const dialog = useRef(null), close = useRef(onClose)
  close.current = onClose
  useEffect(() => {
    const node = dialog.current
    node.showModal()
    const cancel = e => { e.preventDefault(); close.current() }
    node.addEventListener('cancel', cancel)
    return () => { node.removeEventListener('cancel', cancel); node.close() }
  }, [])
  return createPortal(<dialog ref={dialog} className="app-modal" aria-label={title} onClick={e => { if (e.target === dialog.current) close.current() }}><div className="modal-sheet"><header><h2>{title}</h2><button type="button" aria-label={tr("Закрыть окно")} onClick={onClose}>✕</button></header>{children}</div></dialog>, document.body)
}
