import { tr, getLanguage } from './i18n.js'
let token = '', storageKey = '', refreshToken = '', expires = 0, refreshing = null
const pendingReads = new Map()
const API_BASE = import.meta.env.VITE_API_BASE_URL || '/api'
export const FACTORY_ERROR = 'Иногда даже на фабрике бывают ошибки. Попробуйте ещё раз.'
function failure(message, code, status, path) {
  const technical = status >= 500 || /^(API_|SUPABASE_|BOT_TOKEN_|DATABASE_|TELEGRAM_SDK_|TELEGRAM_SIGNATURE_|TELEGRAM_DATA_INVALID)/.test(code || '') || /HTTP\s*\d|VITE_|CORS|QueuePool|sqlalchemy|service_role|traceback|\/api\//i.test(message)
  const error = new Error(tr(technical ? FACTORY_ERROR : message))
  Object.assign(error, { code, status, path })
  return error
}
export function normalizeApiBase(value) {
  let base = value.trim()
  // Hosting dashboards sometimes receive a copied Markdown link instead of its URL.
  const markdown = base.match(/^\[[^\]]+\]\((https?:\/\/[^\s)]+)\)$/)
  if (markdown) base = markdown[1]
  if (/^\/[^\s?#\[\]]*$/.test(base) && !base.startsWith('//')) return base.replace(/\/+$/, '')
  try {
    const url = new URL(base)
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.search || url.hash || /[\s\[\]"'<>]/.test(base)) throw new Error()
    return url.origin + url.pathname.replace(/\/+$/, '')
  } catch {
    throw failure(tr("Неверный VITE_API_BASE_URL. Укажите обычный адрес API вида https://your-api.onrender.com/api и пересоберите фронтенд."), 'API_URL_INVALID')
  }
}
export function authCaption(code) {
  if (code === 'TELEGRAM_INIT_DATA_MISSING') return tr("Откройте приложение через Telegram, чтобы войти в свой аккаунт.")
  if (code === 'TELEGRAM_SDK_UNAVAILABLE') return tr(FACTORY_ERROR)
  return tr("Не удалось войти в аккаунт. Причина ошибки указана ниже.")
}
const read = key => { try { return localStorage.getItem(key) } catch { return null } }
const write = (key, value) => { try { localStorage.setItem(key, value) } catch {} }
export function clearLogin() {
  pendingReads.clear()
  token = ''
  refreshToken = ''; expires = 0
  try { if (storageKey) localStorage.removeItem(storageKey); sessionStorage.removeItem('santa-token') } catch {}
}
function saveSession(result) {
  token = result.token; refreshToken = result.refresh_token || ''; expires = result.expires
  write(storageKey, JSON.stringify({ token, refresh_token: refreshToken, expires }))
}
async function refreshSession() {
  if (!refreshing) refreshing = api('/auth/refresh', 'POST', { refresh_token: refreshToken }, false)
    .then(saveSession).finally(() => { refreshing = null })
  return refreshing
}
export async function api(path, method = 'GET', data, retry = true) {
  if (method !== 'GET') return request(path, method, data, retry)
  // No response cache: share only requests already in flight, scoped to the
  // account, current token and language. Other users' data can never be reused.
  const key = JSON.stringify([storageKey, token, getLanguage(), path, retry, data])
  if (pendingReads.has(key)) return pendingReads.get(key)
  const promise = request(path, method, data, retry).finally(() => {
    if (pendingReads.get(key) === promise) pendingReads.delete(key)
  })
  pendingReads.set(key, promise)
  return promise
}
async function request(path, method = 'GET', data, retry = true) {
  if (retry && refreshToken && expires * 1000 < Date.now() + 30000) await refreshSession()
  const base = normalizeApiBase(API_BASE)
  let response
  try {
    response = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', 'Accept-Language': getLanguage(), Authorization: 'Bearer ' + token }, body: data === undefined ? undefined : JSON.stringify(data) })
  } catch {
    throw failure(tr("Не удалось связаться с API. Проверьте соединение. Для администратора: проверьте VITE_API_BASE_URL и CORS_ORIGINS."), 'API_NETWORK_ERROR', 0, path)
  }
  if (response.status === 401 && retry && refreshToken) {
    await refreshSession()
    return api(path, method, data, false)
  }
  const result = await response.json().catch(() => {
    throw failure(tr("API {0}: HTTP {1}, ответ не в формате JSON. Проверьте адрес API; Render также может запускаться после сна.", [path, response.status]), 'API_RESPONSE_INVALID', response.status, path)
  })
  if (!response.ok) {
    const detail = result.detail
    const message = typeof detail === 'string' ? detail : detail?.message || (response.status >= 500 ? tr("Ошибка сервера. Повторите попытку позже.") : tr("Проверьте заполненные поля"))
    throw failure(message, detail?.code || 'REQUEST_FAILED', response.status, path)
  }
  return result
}
export async function login() {
  const init_data = window.Telegram?.WebApp?.initData || ''
  if (!init_data && !import.meta.env.DEV) {
    if (!window.Telegram?.WebApp) throw failure(tr("Telegram SDK недоступен: telegram-web-app.js не загрузился."), 'TELEGRAM_SDK_UNAVAILABLE')
    throw failure(tr("Telegram не передал initData. Запустите Mini App кнопкой вашего бота, а не как обычную ссылку."), 'TELEGRAM_INIT_DATA_MISSING')
  }
  const dev_id = new URLSearchParams(location.search).get('dev') || '1'
  // The untrusted Telegram ID is only a cache namespace. The server verifies identity.
  let id = window.Telegram?.WebApp?.initDataUnsafe?.user?.id
  try { if (!id && init_data) id = JSON.parse(new URLSearchParams(init_data).get('user')).id } catch {}
  storageKey = 'santa-session-v2:' + (init_data ? 'tg:' + (id || 'unknown') : 'dev:' + dev_id)
  let cached
  try { cached = JSON.parse(read(storageKey) || 'null') } catch {}
  if (cached?.token && (cached.refresh_token || cached.expires * 1000 > Date.now())) {
    token = cached.token; refreshToken = cached.refresh_token || ''; expires = cached.expires
    try {
      const resumed = await api('/auth/resume', 'POST', { init_data, dev_id })
      if (resumed.expires) expires = resumed.expires
      write(storageKey, JSON.stringify({ token, refresh_token: refreshToken, expires }))
      return
    } catch (e) {
      if (e.status !== 401) throw e
      clearLogin()
    }
  }
  const result = await api('/auth', 'POST', { init_data, dev_id })
  saveSession(result)
}
