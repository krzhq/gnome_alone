import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const memory = new Map()
globalThis.localStorage = { getItem: k => memory.get(k), setItem: (k, v) => memory.set(k, v), removeItem: k => memory.delete(k) }
globalThis.sessionStorage = { removeItem() {} }
globalThis.location = { search: '' }
globalThis.window = {}
const base = '[https://render.example/api](https://render.example/api)'
const source = (await readFile(new URL('../src/api.js', import.meta.url), 'utf8'))
  .replace("'./i18n.js'", JSON.stringify(new URL('../src/i18n.js', import.meta.url).href))
  .replaceAll('import.meta.env', `({ DEV: false, VITE_API_BASE_URL: ${JSON.stringify(base)} })`)
const { login, api, clearLogin, authCaption, normalizeApiBase, FACTORY_ERROR } = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'))
assert.equal(normalizeApiBase(base), 'https://render.example/api')
assert.equal(normalizeApiBase(' https://render.example/api/ '), 'https://render.example/api')
assert.throws(() => normalizeApiBase('not-a-url'), e => e.code === 'API_URL_INVALID')
globalThis.fetch = () => { throw new Error('No network request expected outside Telegram') }
await assert.rejects(login(), e => e.code === 'TELEGRAM_SDK_UNAVAILABLE')
window.Telegram = { WebApp: { initData: '' } }
await assert.rejects(login(), e => e.code === 'TELEGRAM_INIT_DATA_MISSING')

const initData = 'user=%7B%22id%22%3A456%7D&auth_date=123&hash=test-signature'
window.Telegram.WebApp = { initData, initDataUnsafe: { user: { id: 456 } } }
globalThis.fetch = async (url, options) => {
  assert.equal(url, 'https://render.example/api/auth')
  assert.equal(JSON.parse(options.body).init_data, initData, 'forward original signed data unchanged')
  return { status: 401, ok: false, json: async () => ({ detail: { code: 'TELEGRAM_SIGNATURE_INVALID', message: 'Bot token mismatch' } }) }
}
await assert.rejects(login(), e => e.status === 401 && e.code === 'TELEGRAM_SIGNATURE_INVALID' && e.message === FACTORY_ERROR)
globalThis.fetch = async () => ({status: 409, ok: false, json: async () => ({detail: 'Please confirm the group action'})})
await assert.rejects(api('/groups/1'), e => e.status === 409 && e.message === 'Please confirm the group action' && !e.message.includes('HTTP'))
assert.ok(!authCaption('TELEGRAM_SIGNATURE_INVALID').includes('Откройте приложение через Telegram'))
assert.ok(authCaption('TELEGRAM_INIT_DATA_MISSING').includes('Откройте приложение через Telegram'))
globalThis.fetch = async () => ({ status: 503, ok: false, json: async () => ({ detail: { code: 'SUPABASE_KEYS_INVALID', message: 'Check server keys' } }) })
await assert.rejects(login(), e => e.code === 'SUPABASE_KEYS_INVALID' && e.status === 503 && e.message === FACTORY_ERROR)
globalThis.fetch = async () => ({ status: 500, ok: false, json: async () => { throw new Error('HTML instead of JSON') } })
await assert.rejects(login(), e => e.code === 'API_RESPONSE_INVALID' && e.status === 500 && e.message === FACTORY_ERROR)
globalThis.fetch = async () => { throw new TypeError('Failed to fetch') }
await assert.rejects(api('/me'), e => e.code === 'API_NETWORK_ERROR' && e.message === FACTORY_ERROR)
clearLogin()

let reads = 0, resolveRead
globalThis.fetch = () => { reads++; return new Promise(resolve => { resolveRead = resolve }) }
const firstRead = api('/groups/11'), secondRead = api('/groups/11')
assert.equal(reads, 1, 'concurrent reads share only the in-flight network request')
resolveRead({status: 200, ok: true, json: async () => ({id: 11})})
assert.deepEqual(await firstRead, {id: 11})
assert.deepEqual(await secondRead, {id: 11})
const freshRead = api('/groups/11')
assert.equal(reads, 2, 'there is no persistent response cache')
resolveRead({status: 200, ok: true, json: async () => ({id: 11, changed: true})})
assert.deepEqual(await freshRead, {id: 11, changed: true})

for (const [status, detail] of [[503, 'QueuePool limit reached'], [500, 'sqlalchemy.exc.TimeoutError'], [401, {code: 'SUPABASE_KEYS_INVALID', message: 'check service_role'}]]) {
  globalThis.fetch = async () => ({status, ok: false, json: async () => ({detail})})
  await assert.rejects(api('/me'), error => error.message === FACTORY_ERROR && !/HTTP|VITE_|CORS|sqlalchemy|QueuePool|service_role/.test(error.message))
}

const html = await readFile(new URL('../index.html', import.meta.url), 'utf8')
assert.ok(html.indexOf('telegram-web-app.js') < html.indexOf('type="module"'))
const main = await readFile(new URL('../src/main.jsx', import.meta.url), 'utf8')
assert.ok(main.includes('window.Telegram?.WebApp?.ready()'))
console.log('Login passed: Telegram context, unchanged initData, Markdown ENV URL, distinct API/Supabase errors, SDK order/ready.')
