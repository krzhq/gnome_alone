import assert from 'node:assert/strict'
import { deerRoute } from '../src/deer-route.js'

const start = Date.parse('2030-12-20T12:00:00Z'), end = Date.parse('2030-12-25T12:00:00Z')
const group = { id: 1, drawn: true, revealed: false, drawn_at: new Date(start).toISOString(),
  draw_at: new Date(start).toISOString(), gift_at: new Date(end).toISOString(), progress: { bought: 0, total: 6 } }
assert.equal(deerRoute({ ...group, drawn: false }, end).progress, 0)
assert.equal(deerRoute(group, start).progress, 0)
const middle = (start + end) / 2
const initial = deerRoute(group, middle).progress
const bought = deerRoute({ ...group, progress: { bought: 1, total: 6 } }, middle).progress
assert.ok(bought > initial, 'a purchase must advance the deer')
assert.ok(deerRoute(group, end - 1000).progress > initial, 'time advances the remaining route')
assert.ok(deerRoute({ ...group, gift_at: new Date(end + end - start).toISOString() }, middle).progress < initial, 'postponing the date recalculates the route')
assert.ok(deerRoute({ ...group, gift_at: new Date(middle).toISOString() }, middle).progress > initial, 'bringing the date forward recalculates the route')
assert.equal(deerRoute({ ...group, progress: { bought: 6, total: 6 } }, start).progress, 90)
assert.equal(deerRoute(group, end + 86400000).progress, 90, 'the client clock cannot announce gifts')
assert.deepEqual(deerRoute({ ...group, revealed: true }, start), { progress: 100, arrived: true }, 'early announcement reaches the factory even with zero purchases')
assert.equal(deerRoute({ ...group, revealed: true, gift_at: new Date(end + 86400000).toISOString() }, start).progress, 100, 'announcement wins over dates')
assert.equal(deerRoute({ ...group, drawn: false, revealed: false, progress: { bought: 0, total: 6 } }, middle).progress, 0, 'a reset draw starts a new trip')
console.log('Deer route passed: purchases, date changes, early/normal announcement, no checkmarks, redraw.')
