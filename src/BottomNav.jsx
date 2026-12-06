import { tr, getLanguage } from './i18n.js'
import { useEffect, useRef, useState } from 'react'
import { Px } from './Px.jsx'
import { IC, TABS } from './sprites.js'

export default function BottomNav({ tab, onChange }) {
  const tabLabel = label => getLanguage() === 'kk' && label === 'Вишлист' ? 'Тілектер' : tr(label)
  const nav = useRef(null), pointer = useRef(null), frame = useRef(0), position = useRef(tab), target = useRef(tab)
  const [holding, setHolding] = useState(false)
  function animate() {
    position.current += (target.current - position.current) * .24
    if (Math.abs(target.current - position.current) < .002) position.current = target.current
    nav.current?.style.setProperty('--lens-index', String(position.current))
    frame.current = position.current !== target.current ? requestAnimationFrame(animate) : 0
  }
  function aim(value) { target.current = value; if (!frame.current) frame.current = requestAnimationFrame(animate) }
  useEffect(() => { aim(tab) }, [tab])
  useEffect(() => () => cancelAnimationFrame(frame.current), [])
  function coordinate(e) {
    const r = nav.current.getBoundingClientRect()
    return Math.max(0, Math.min(TABS.length - 1, (e.clientX - r.left - 6) / ((r.width - 12) / TABS.length) - .5))
  }
  function move(e) { if (pointer.current === e.pointerId) aim(coordinate(e)) }
  function finish(e, commit) {
    if (pointer.current !== e.pointerId) return
    const index = Math.round(coordinate(e))
    pointer.current = null; setHolding(false); aim(commit ? index : tab)
    if (commit) onChange(index)
  }
  return <nav ref={nav} className={'nav round-nav stable-glass-nav' + (holding ? ' holding' : '')} id="n" style={{ '--lens-index': tab }} aria-label={tr("Navigation")}
    onPointerDown={e => { if (e.button !== 0) return; pointer.current = e.pointerId; e.currentTarget.setPointerCapture(e.pointerId); setHolding(true); move(e) }}
    onPointerMove={move} onPointerUp={e => finish(e, true)} onPointerCancel={e => finish(e, false)} onLostPointerCapture={() => { if (pointer.current !== null) { pointer.current = null; setHolding(false); aim(tab) } }}>
    {TABS.map((t, i) => <button key={i} type="button" aria-current={tab === i ? 'page' : undefined} className={'tab' + (tab === i ? ' on' : '')} onClick={e => { if (e.detail === 0) { aim(i); onChange(i) } }}><span className="nav-icon"><Px m={IC[t[0]]} s={3} /></span><span className="nav-label">{tabLabel(t[1])}</span></button>)}
    <div className="nav-glass-lens" aria-hidden="true"><div className="nav-lens-magnifier"><div className="nav-lens-strip">{TABS.map((t, i) => <span className="nav-lens-item" key={i}><span className="nav-icon"><Px m={IC[t[0]]} s={3} /></span><span className="nav-label">{tabLabel(t[1])}</span></span>)}</div></div></div>
  </nav>
}
