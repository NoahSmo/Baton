import type { UsageWindow } from './types'

/** Whether a reading still holds: once its window has reset, it no longer does. */
export function isCurrent(reading: { resetsAt?: number }, now = Date.now()): boolean {
  return !reading.resetsAt || reading.resetsAt * 1000 > now
}

/**
 * One reading per window, from what the account says and what agents reported. Usage only grows until
 * a window resets, so of two current readings the higher is the fresher. A report without a reset time
 * could be of any age: it only fills in for a missing one.
 */
export function mergeWindows(polled: UsageWindow[], reported: UsageWindow[], now = Date.now()): UsageWindow[] {
  const merged = new Map(polled.filter((w) => isCurrent(w, now)).map((w) => [w.limitType, w]))
  for (const w of reported) {
    if (!isCurrent(w, now)) continue
    const known = merged.get(w.limitType)
    if (!known || (w.resetsAt && w.utilization > known.utilization)) merged.set(w.limitType, w)
  }
  return [...merged.values()]
}

/**
 * Runs at once, then at most once per interval: the calls made meanwhile share one run at its end,
 * so the last of them is always followed by one.
 */
export function throttled(run: () => void, ms: number): () => void {
  let cooling = false
  let again = false
  const call = (): void => {
    if (cooling) {
      again = true
      return
    }
    cooling = true
    setTimeout(() => {
      cooling = false
      if (!again) return
      again = false
      call()
    }, ms)
    run()
  }
  return call
}
