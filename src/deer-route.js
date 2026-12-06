const clamp = value => Math.max(0, Math.min(1, value))

export function deerRoute(group, now = Date.now()) {
  // A server-confirmed announcement always completes the trip, including an
  // early announcement and exchanges without any purchase checkmarks.
  if (group.revealed) return { progress: 100, arrived: true }
  if (!group.drawn) return { progress: 0, arrived: false }
  const total = Number(group.progress?.total) || 0
  const purchases = total > 0 ? clamp((Number(group.progress?.bought) || 0) / total) : 0
  const start = Date.parse(group.drawn_at || group.draw_at)
  const end = Date.parse(group.gift_at)
  const elapsed = Number.isFinite(start) && Number.isFinite(end) && end > start
    ? clamp((now - start) / (end - start)) : 0
  // Purchases cover their share immediately; time advances the remaining share.
  // Keep the last stretch for the actual server announcement, never a client clock.
  return { progress: 90 * (purchases + (1 - purchases) * elapsed), arrived: false }
}
