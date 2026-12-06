import { tr } from './i18n.js'
import { useState } from 'react'
import Modal from './Modal.jsx'

export const defaultCharacter = { kind: 'gnome', skin: '#f0c9a0', hair: '#f3eedc', coat: '#d6402f', eyes: '#272b26', beard: 'full', accessory: 'none' }

export default function Character({ value, size = 56, giving = false }) {
  const c = { ...defaultCharacter, ...value }
  return <svg className={'character' + (giving ? ' giving' : '')} width={size} height={size} viewBox="0 0 32 36" shapeRendering="crispEdges" role="img" aria-label={c.kind === 'santa' ? tr("Персонаж Дед Мороз") : tr("Персонаж гном")}>
    <ellipse cx="16" cy="34" rx="10" ry="1" fill="#0003" />
    <path d="M10 30h5v4h-6v-3h1m7-1h5v3h1v1h-6" fill="#252a27" />
    <path d="M9 22h14v10H9zM6 23h3v7H6zm17 0h3v7h-3z" fill={c.coat} />
    <path d="M9 29h14v2H9z" fill="#292e2a" /><path d="M15 29h3v2h-3z" fill="#d5b45c" />
    <path d="M8 13h16v11H8zM6 16h2v5H6zm18 0h2v5h-2z" fill={c.skin} />
    <path d="M8 12h16v4h-3v-1H11v2H8z" fill={c.hair} />
    <path d="M11 17h2v3h-2zm8 0h2v3h-2z" fill={c.eyes} /><path d="M14 20h4v2h-4z" fill="#d99978" />
    {c.beard !== 'none' ? <path d={c.beard === 'full' ? 'M8 20h3v3h10v-3h3v6h-2v3h-3v2h-6v-2h-3v-3H8z' : 'M9 22h3v2h8v-2h3v4h-3v2h-8v-2H9z'} fill={c.hair} /> : <path d="M13 24h6v1h-6z" fill="#934f44" />}
    {c.kind === 'gnome' ? <path d="M15 2h3v3h2v3h2v3h3v3H7v-3h3V8h2V5h3z" fill={c.coat} /> : <><path d="M11 5h10v2h3v3h3v4h-5v-3H9V8h2z" fill={c.coat} /><path d="M7 12h17v3H7zm18 1h4v4h-4z" fill="#f3eedc" /></>}
    {c.accessory === 'antlers' && <path d="M8 12V6H5V3h2v2h3V2h2v6h-2v4zm16 0V6h3V3h-2v2h-3V2h-2v6h2v4z" fill="#bc8a55" />}
    {c.accessory === 'glasses' && <path d="M9 17h6v5H9zm8 0h6v5h-6zm-2 1h2v1h-2" fill="none" stroke="#28322e" strokeWidth="1" />}
    {c.accessory === 'earmuffs' && <path d="M5 16h4v7H5zm18 0h4v7h-4zM7 14v-3h18v3h-2v-1H9v1z" fill="#8fa9cb" />}
    {c.accessory === 'scarf' && <path d="M8 24h16v3H8zm11 3h4v5h-4" fill="#e4c86c" />}
    <g className="character-hand"><path d="M24 26h5v3h-5z" fill={c.skin} />{giving && <path d="M23 30h5v3h-5z" fill={c.skin} />}</g>
  </svg>
}

export function CharacterEditor({ value, onSave, onClose }) {
  const [draft, setDraft] = useState({ ...defaultCharacter, ...value }), [busy, setBusy] = useState(false), [error, setError] = useState('')
  const options = [
    ['kind', tr("Персонаж"), [['gnome', tr("Гном")], ['santa', tr("Дед Мороз")]]],
    ['beard', tr("Борода"), [['full', tr("Длинная")], ['short', tr("Короткая")], ['none', tr("Без бороды")]]],
    ['accessory', tr("Аксессуар"), [['none', tr("Без аксессуаров")], ['antlers', tr("Оленьи рожки")], ['glasses', tr("Очки")], ['earmuffs', tr("Тёплые наушники")], ['scarf', tr("Шарф")]]],
  ]
  const colors = [['skin', tr("Тон кожи"), ['#f0c9a0', '#d9a078', '#ad7250', '#704832']], ['hair', tr("Волосы и борода"), ['#f3eedc', '#deb76a', '#82543c', '#302721', '#b65b3d']], ['coat', tr("Костюм и шапка"), ['#d6402f', '#397957', '#4168a1', '#8b579c', '#343c48']], ['eyes', tr("Цвет глаз"), ['#272b26', '#477196', '#588251', '#8d6744']]]
  return <Modal title={tr("Мой персонаж")} onClose={onClose}><div className="character-preview"><Character value={draft} size={160} /></div>
    {options.map(([key, label, list]) => <label className="editor-field" key={key}>{label}<select value={draft[key]} onChange={e => setDraft({ ...draft, [key]: e.target.value })}>{list.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></label>)}
    {colors.map(([key, label, list]) => <fieldset className="character-colors" key={key}><legend>{label}</legend>{list.map((color, i) => <button type="button" aria-label={`${label}: ${i + 1}`} aria-pressed={draft[key] === color} key={color} style={{ background: color }} onClick={() => setDraft({ ...draft, [key]: color })} />)}</fieldset>)}
    {error && <p role="alert">{tr(error)}</p>}<button className="btn iv" disabled={busy} onClick={async () => { setBusy(true); try { await onSave(draft); onClose() } catch (e) { setError(e.message) } finally { setBusy(false) } }}>{tr("Сохранить персонажа")}</button>
  </Modal>
}
