import DeerProgress from './DeerProgress.jsx'
import BottomNav from './BottomNav.jsx'
import Exchange from './Exchange.jsx'
import { cloneElement, Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Px, PixText } from './Px.jsx'
import { glassify, initGlass } from './glass.js'
import { ELF, DEER, GNOME, TREE, GIFT, MOOSE, FAC2, IC, TABS, SF } from './sprites.js'

const people = [['Ты', 'А', 1], ['Данияр', 'Д', 1], ['Айгерим', 'Ай', 1], ['Тимур', 'Т', 0], ['Мадина', 'М', 1], ['Ерлан', 'Е', 1]]

const b5 = { fontWeight: 500, color: '#fff' }

const hero = (t, sub, art, c) => (
  <div className="hero">
    <div>
      <h1 className={c || ''} aria-label={c ? 'Gnome Alone' : undefined}>{t}</h1>
      <div className="sub">{sub}</div>
    </div>
    {art}
  </div>
)

function Snow() {
  const flakes = useMemo(
    () =>
      Array.from({ length: 28 }, (_, i) => ({
        s: 2 + (i % 3),
        left: Math.random() * 96 + '%',
        dur: 7 + Math.random() * 9 + 's',
        delay: -Math.random() * 14 + 's',
      })),
    []
  )
  return (
    <div className="snow">
      {flakes.map((f, i) => (
        <FlakeSvg key={i} f={f} />
      ))}
    </div>
  )
}

// Снежинка: тот же svg, что и в оригинале (px(SF, 2 + i % 3)), со стилями анимации на самом svg.
function FlakeSvg({ f }) {
  const rects = []
  SF.forEach((row, y) =>
    [...row].forEach((c, x) => {
      if (c === 'W') rects.push(<rect key={x + '-' + y} x={x} y={y} width="1" height="1" fill="#f3eedc" />)
    })
  )
  return (
    <svg
      viewBox={'0 0 ' + SF[0].length + ' ' + SF.length}
      width={SF[0].length * f.s}
      height={SF.length * f.s}
      shapeRendering="crispEdges"
      aria-hidden="true"
      style={{ left: f.left, animationDuration: f.dur, animationDelay: f.delay }}
    >
      {rects}
    </svg>
  )
}

function Garland({ bottom }) {
  const cols = ['#d6402f', '#e9c46a', '#5fb67f', '#f3eedc']
  const bulbs = []
  for (let i = 0; i < 14; i++)
    bulbs.push(
      <i
        key={i}
        style={{
          color: cols[i % 4],
          animationDelay: (-(i * 0.37) % 2).toFixed(2) + 's',
          animationDuration: 1.6 + (i % 3) * 0.5 + 's',
        }}
      />
    )
  return <div className={bottom ? 'gar b' : 'gar'}>{bulbs}</div>
}

function Storm() {
  const drops = useMemo(
    () =>
      Array.from({ length: 80 }, () => {
        const z = 2 + Math.floor(Math.random() * 4)
        return {
          left: Math.random() * 100 + '%',
          w: z,
          h: z * 3,
          dur: 0.7 + Math.random() * 0.9 + 's',
          delay: Math.random() * 0.35 + 's',
        }
      }),
    []
  )
  return (
    <div className="storm">
      {drops.map((d, i) => (
        <span key={i} style={{ left: d.left, width: d.w + 'px', height: d.h + 'px', animationDuration: d.dur, animationDelay: d.delay }} />
      ))}
    </div>
  )
}

export default function App() {
  const [tab, setTab] = useState(0)
  const [gameOpen, setGameOpen] = useState(false)
  const [reduceMotion, setReduceMotion] = useState(() => { try { return localStorage.getItem('gnome-reduce-motion') === 'true' } catch { return false } })
  // tick: каждая перерисовка пересобирает содержимое экрана заново (как innerHTML в оригинале)
  const [tick, setTick] = useState(0)
  const [go, setGo] = useState(false)
  const [dx, setDx] = useState(0)
  const [storms, setStorms] = useState([])
  const [toasts, setToasts] = useState([])
  const nid = useRef(0)

  const vRef = useRef(null)
  const ni = useRef(null)
  const nc = useRef(null)
  const nl = useRef(null)
  const noRef = useRef(null)
  const mi = useRef(null)

  useEffect(() => initGlass(vRef.current), [])
  useEffect(() => {
    if (!gameOpen) return
    const closeOnEscape = e => { if (e.key === 'Escape') setGameOpen(false) }
    window.addEventListener('keydown', closeOnEscape)
    return () => window.removeEventListener('keydown', closeOnEscape)
  }, [gameOpen])
  useLayoutEffect(() => {
    glassify()
  }, [tick])
  useEffect(() => {
    try {
      if (window.Telegram && window.Telegram.WebApp) {
        window.Telegram.WebApp.expand()
        window.Telegram.WebApp.setHeaderColor('#0e2a1e')
      }
    } catch (x) {}
  }, [])

  const draw = () => {
    setGo(false)
    setTick((t) => t + 1)
  }

  const toast = (text) => {
    const id = ++nid.current
    setToasts((a) => [...a, { id, text }])
    setTimeout(() => setToasts((a) => a.filter((x) => x.id !== id)), 1600)
  }

  const storm = () => {
    if (reduceMotion || matchMedia('(prefers-reduced-motion:reduce)').matches) return
    const id = ++nid.current
    setStorms((a) => [...a, id])
    setTimeout(() => setStorms((a) => a.filter((x) => x !== id)), 2100)
  }

  const goTab = (t) => {
    if (t === tab) return
    const d = t > tab ? 1 : -1
    setTab(t)
    vRef.current.scrollTop = 0
    setDx(d * 44)
    setGo(true)
    setTick((x) => x + 1)
    if (t !== 4) storm()
    try {
      window.Telegram.WebApp.HapticFeedback.selectionChanged()
    } catch (x) {}
  }

  const touch = useRef({ x: 0, y: 0 })
  const onTouchStart = (e) => { touch.current = { x: e.touches[0].clientX, y: e.touches[0].clientY } }
  const onTouchEnd = (e) => {
    if (e.target.closest('.onboarding,input,textarea,select')) return
    const dX = e.changedTouches[0].clientX - touch.current.x
    const dY = e.changedTouches[0].clientY - touch.current.y
    if (!gameOpen && Math.abs(dX) > 70 && Math.abs(dY) < 40) goTab(Math.max(0, Math.min(TABS.length - 1, tab + (dX < 0 ? 1 : -1))))
  }


  return (
    <>
      <svg width="0" height="0" style={{ position: 'absolute' }} aria-hidden="true">
        <filter id="lg" x="0" y="0" width="100%" height="100%">
          <feTurbulence type="fractalNoise" baseFrequency=".012 .02" numOctaves="2" seed="3" result="n" />
          <feDisplacementMap in="SourceGraphic" in2="n" scale="24" xChannelSelector="R" yChannelSelector="G" />
        </filter>
      </svg>
      <svg id="gf" width="0" height="0" style={{ position: 'absolute' }} aria-hidden="true" />
      <div className={'app' + (reduceMotion ? ' reduce-motion' : '') + (gameOpen ? ' game-open' : '')}>
        {!gameOpen && <Snow />}
        {!gameOpen && <Garland />}
        <main className={'view' + (go ? ' go' : '') + (gameOpen ? ' game-view' : '')} id="v" ref={vRef} style={{ '--dx': dx }} onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
          <Exchange onHome={() => goTab(0)} tab={tab} gameOpen={gameOpen} onGameClose={() => setGameOpen(false)} hero={hero} art={<Px m={tab === 0 ? GNOME : tab === 1 ? TREE : tab === 3 ? DEER : ELF} s={6} />} toast={toast} sleigh={(n, t) => <DeerProgress n={n} t={t} />} reduceMotion={reduceMotion} onReduceMotionChange={value => { setReduceMotion(value); try { localStorage.setItem('gnome-reduce-motion', String(value)) } catch {} }} />
        </main>
        {!gameOpen && <BottomNav tab={tab} onChange={goTab} />}
        {!gameOpen && <button type="button" className="game-launcher" aria-label="Открыть игру Щелкунчик" title="Открыть игру" onClick={() => setGameOpen(true)}><svg viewBox="0 0 32 32" aria-hidden="true"><path d="M9 17h14a5 5 0 0 1 4.7 6.8l-.6 1.5a2.8 2.8 0 0 1-4.5.9l-3.1-2.8h-7l-3.1 2.8a2.8 2.8 0 0 1-4.5-.9l-.6-1.5A5 5 0 0 1 9 17Z"/><path d="M11 19v6M8 22h6M22 21h.1M25 24h.1"/></svg></button>}
        {!gameOpen && <Garland bottom />}
        {storms.map((id) => <Storm key={id} />)}
        {toasts.map((t) => (
          <div
            key={t.id}
            style={{ position: 'absolute', zIndex: 7, left: 18, right: 18, bottom: 90, background: '#f3eedc', color: '#0a0a0a', padding: 12, borderRadius: 12, fontWeight: 500, fontSize: 14, textAlign: 'center' }}
          >
            {t.text}
          </div>
        ))}
      </div>
    </>
  )
}
