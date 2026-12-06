import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const storage = new Map()
const key = 'santa-session-v2:dev:1'
storage.set(key, JSON.stringify({ token: 'expired', refresh_token: 'refresh-1', expires: 1 }))
globalThis.localStorage = { getItem: k => storage.get(k), setItem: (k, v) => storage.set(k, v), removeItem: k => storage.delete(k) }
globalThis.sessionStorage = { removeItem() {} }
globalThis.window = {}
globalThis.location = { search: '' }
let refreshes = 0, requests = []
globalThis.fetch = async (url, options) => {
  requests.push(url)
  assert.ok(url.startsWith('https://render.example/api/'))
  const path = url.slice('https://render.example/api'.length)
  let result
  if (path === '/auth/refresh') {
    refreshes++
    assert.equal(JSON.parse(options.body).refresh_token, 'refresh-' + refreshes)
    result = { token: 'access-' + refreshes, refresh_token: 'refresh-' + (refreshes + 1), expires: Math.floor(Date.now() / 1000) + (refreshes === 1 ? 5 : 3600) }
  } else if (path === '/auth/resume') {
    assert.equal(options.headers.Authorization, 'Bearer access-1')
    result = { ok: true } // Supabase resume must not erase the existing expiry.
  } else {
    assert.equal(options.headers.Authorization, 'Bearer access-2')
    result = { id: 1 }
  }
  return { ok: true, status: 200, json: async () => result }
}
const source = (await readFile(new URL('../src/api.js', import.meta.url), 'utf8'))
  .replace("'./i18n.js'", JSON.stringify(new URL('../src/i18n.js', import.meta.url).href))
  .replaceAll('import.meta.env', '({ DEV: true, VITE_API_BASE_URL: "https://render.example/api/" })')
const { login, api, clearLogin } = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'))
await login()
let cached = JSON.parse(storage.get(key))
assert.ok(cached.expires > Date.now() / 1000)
assert.equal(cached.refresh_token, 'refresh-2')
await Promise.all([api('/me'), api('/groups')])
assert.equal(refreshes, 2, 'concurrent requests share a single refresh')
assert.equal(JSON.parse(storage.get(key)).refresh_token, 'refresh-3')
assert.ok(!requests.some(url => url.endsWith('/auth')), 'cached refresh avoids registration')
clearLogin()
assert.equal(storage.has(key), false)
console.log('Session passed: Render API URL, expired-token restore, rotation, resume persistence, concurrent refresh, logout.')
