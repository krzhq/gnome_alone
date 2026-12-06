import catalog from '../backend/data/locales.json' with { type: 'json' }

const valid = value => ['ru', 'kk', 'en'].includes(value)
const namespace = () => {
  try { return window.Telegram?.WebApp?.initDataUnsafe?.user?.id || 'dev-' + (new URLSearchParams(location.search).get('dev') || '1') } catch { return 'guest' }
}
const cacheKey = () => 'gnome-language:' + namespace()
let language = 'ru'
try { const saved = localStorage.getItem(cacheKey()); if (valid(saved)) language = saved } catch {}
try { const requested = new URLSearchParams(location.search).get('lang'); if (valid(requested)) language = requested } catch {}
const listeners = new Set()
export const getLanguage = () => language
export const localeTag = () => ({ ru: 'ru-RU', kk: 'kk-KZ', en: 'en-US' })[language]
export const subscribeLanguage = callback => { listeners.add(callback); return () => listeners.delete(callback) }
export function setLanguage(value) {
  if (!valid(value)) value = 'ru'
  try { localStorage.setItem(cacheKey(), value) } catch {}
  if (typeof document !== 'undefined') document.documentElement.lang = value
  if (language === value) return
  language = value
  for (const callback of listeners) callback()
}
const escaped = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const patterns = Object.entries(catalog).filter(([key]) => /\{\d+\}/.test(key)).map(([key, values]) => {
  const ids = [...key.matchAll(/\{(\d+)\}/g)].map(m => Number(m[1]))
  const parts = key.split(/\{\d+\}/)
  return { key, values, ids, regex: new RegExp('^' + parts.map(escaped).join('([\\s\\S]*?)') + '$'), weight: parts.join('').length }
}).sort((a, b) => b.weight - a.weight)
const insert = (text, params) => text.replace(/\{(\d+)\}/g, (whole, index) => params?.[index] === undefined ? whole : String(params[index]))
const originals = new Map()
for (const [key, value] of Object.entries(catalog)) for (const lang of ['en', 'kk']) {
  if (!originals.has(value[lang])) originals.set(value[lang], key)
}
export function tr(text, params, selected = language) {
  if (typeof text !== 'string') return text
  // A previously displayed system error can remain in React state while the
  // user switches languages. Restore its source key before translating again.
  if (!catalog[text] && originals.has(text)) text = originals.get(text)
  if (selected === 'ru') return insert(text, params)
  const entry = catalog[text]
  if (entry) return insert(entry[selected] || text, params)
  // Backend notices/errors arrive with interpolated values. Only known templates
  // are matched; names, product descriptions and chat messages are never traversed.
  if (!params) for (const pattern of patterns) {
    const match = pattern.regex.exec(text)
    if (!match) continue
    const args = []
    pattern.ids.forEach((id, i) => { args[id] = match[i + 1] })
    return insert(pattern.values[selected] || pattern.key, args)
  }
  return insert(text, params)
}
if (typeof document !== 'undefined') document.documentElement.lang = language
