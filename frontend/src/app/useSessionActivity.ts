import { useEffect } from 'react'

const activityEvents = ['pointerdown', 'keydown', 'wheel', 'touchmove'] as const
const activityIntervalMs = 60_000
const activityTimeoutMs = 10_000

export function useSessionActivity(
  enabled: boolean,
  record: (signal: AbortSignal) => Promise<void>,
  isUnauthorized: (error: unknown) => boolean,
  expire: () => void,
) {
  useEffect(() => {
    if (!enabled) return

    const controller = new AbortController()
    let nextActivityAt = 0
    const onActivity = (event: Event) => {
      if (!event.isTrusted || document.visibilityState !== 'visible') return
      const now = performance.now()
      if (now < nextActivityAt) return
      nextActivityAt = now + activityIntervalMs

      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(activityTimeoutMs)])
      void record(signal).catch((error: unknown) => {
        if (!signal.aborted && isUnauthorized(error)) expire()
      })
    }

    for (const type of activityEvents) {
      document.addEventListener(type, onActivity, { capture: true, passive: true })
    }
    return () => {
      controller.abort()
      for (const type of activityEvents) {
        document.removeEventListener(type, onActivity, true)
      }
    }
  }, [enabled, record, isUnauthorized, expire])
}
