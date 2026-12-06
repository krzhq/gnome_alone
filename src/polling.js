export const isTemporaryFailure = error => error?.status >= 500 || ['API_NETWORK_ERROR', 'API_RESPONSE_INVALID', 'DATABASE_BUSY'].includes(error?.code)

// One in-flight poll per component, including focus/visibility events. A slow
// request never accumulates interval callbacks; failures back off quietly.
export function startPolling(load, { interval = 5000, maxInterval = 60000, enabled = () => true, onError = () => {}, setTimer = setTimeout, clearTimer = clearTimeout } = {}) {
  let active = true, running = false, failures = 0, timer
  const schedule = () => {
    if (active) timer = setTimer(trigger, Math.min(maxInterval, interval * 2 ** failures))
  }
  async function trigger() {
    if (!active || running) return
    clearTimer(timer)
    if (!enabled()) { schedule(); return }
    running = true
    try { await load(); failures = 0 }
    catch (error) { failures = Math.min(failures + 1, 6); if (active) onError(error) }
    finally { running = false; schedule() }
  }
  const onResume = () => trigger()
  if (typeof window !== 'undefined') window.addEventListener('focus', onResume)
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onResume)
  trigger()
  return {
    trigger,
    stop() {
      active = false; clearTimer(timer)
      if (typeof window !== 'undefined') window.removeEventListener('focus', onResume)
      if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onResume)
    },
  }
}
