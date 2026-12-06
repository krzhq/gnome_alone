import assert from 'node:assert/strict'
import { startPolling, isTemporaryFailure } from '../src/polling.js'

const timers = new Map(), delays = [], errors = []
let serial = 0, calls = 0, finish
const poller = startPolling(() => {
  calls++
  return new Promise((resolve, reject) => { finish = { resolve, reject } })
}, { interval: 5000, onError: error => errors.push(error),
  setTimer: (callback, delay) => { const id = ++serial; timers.set(id, callback); delays.push(delay); return id },
  clearTimer: id => timers.delete(id),
})
await poller.trigger(); await poller.trigger()
assert.equal(calls, 1, 'focus and timer cannot duplicate an in-flight request')
finish.reject({ status: 503 }); await new Promise(resolve => setTimeout(resolve, 0))
assert.equal(delays.at(-1), 10000, 'first failure backs off')
timers.get(serial)(); finish.reject({ status: 503 }); await new Promise(resolve => setTimeout(resolve, 0))
assert.equal(delays.at(-1), 20000, 'repeated failures back off further')
timers.get(serial)(); finish.resolve(); await new Promise(resolve => setTimeout(resolve, 0))
assert.equal(delays.at(-1), 5000, 'successful recovery restores the normal interval')
poller.stop(); await poller.trigger()
assert.equal(calls, 3)
assert.equal(timers.size, 0)
assert.equal(isTemporaryFailure({ status: 503 }), true)
assert.equal(isTemporaryFailure({ code: 'API_NETWORK_ERROR' }), true)
assert.equal(isTemporaryFailure({ status: 403 }), false, 'authorization failures are not hidden')
console.log('Polling passed: one request in flight, backoff, recovery, stop, transient/error classification.')
