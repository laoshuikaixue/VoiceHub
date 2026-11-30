export const BROADCAST_LEASE_MS = 12_000
export const BROADCAST_POLL_MS = 1_500
export const BROADCAST_PROGRESS_BATCH = 64
const CLOCK_DISCONNECT_MS = 6_000
const CLOCK_RECOVERY_SAMPLES = 3

export function createBroadcastClockMonitor(startedAt: number) {
  let lastSample = startedAt
  let sampled = false
  let recovering = false
  let consecutiveSamples = 0

  function status(now: number) {
    if (now - lastSample >= CLOCK_DISCONNECT_MS) {
      recovering = true
      consecutiveSamples = 0
    }
    return recovering ? 'disconnected' : sampled ? 'connected' : 'connecting'
  }

  function confirm(now: number) {
    status(now)
    lastSample = now
    sampled = true
    if (recovering && ++consecutiveSamples >= CLOCK_RECOVERY_SAMPLES) recovering = false
    return status(now)
  }

  return {
    status,
    confirm,
    fail() { consecutiveSamples = 0 }
  }
}

export function broadcastDeadline(now: number, roundTrip: number, serverTimestamp: number, expiresAt: number) {
  return now + Math.max(0, expiresAt - serverTimestamp - Math.max(0, roundTrip))
}

export function isTransientBroadcastError(status?: number) {
  return !status || status === 408 || status === 429 || status >= 500
}
