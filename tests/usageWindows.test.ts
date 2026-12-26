import { describe, expect, it, vi } from 'vitest'
import { isCurrent, mergeWindows, throttled } from '../src/shared/usageWindows'

const now = 1_000_000_000
const later = now / 1000 + 3600
const past = now / 1000 - 3600
const session = (utilization: number, resetsAt?: number) => ({ limitType: 'five_hour', utilization, resetsAt })

describe('isCurrent', () => {
  it('holds until the reset', () => {
    expect(isCurrent({ resetsAt: later }, now)).toBe(true)
    expect(isCurrent({ resetsAt: now / 1000 }, now)).toBe(false)
    expect(isCurrent({}, now)).toBe(true)
  })
})

describe('mergeWindows', () => {
  it('does not let a report from a window that has reset hide the new one', () => {
    expect(mergeWindows([session(0.1, later)], [session(0.9, past)], now)).toEqual([session(0.1, later)])
  })

  it('drops readings that have all reset', () => {
    expect(mergeWindows([session(0.5, past)], [session(0.9, past)], now)).toEqual([])
  })

  it('keeps the higher of two current readings, whichever side it comes from', () => {
    expect(mergeWindows([session(0.6, later)], [session(0.4, later)], now)).toEqual([session(0.6, later)])
    expect(mergeWindows([session(0.4, later)], [session(0.6, later)], now)).toEqual([session(0.6, later)])
  })

  it('uses a report without a reset time only when nothing else is known', () => {
    expect(mergeWindows([session(0.1, later)], [session(0.9)], now)).toEqual([session(0.1, later)])
    expect(mergeWindows([], [session(0.9)], now)).toEqual([session(0.9)])
  })
})

describe('throttled', () => {
  it('runs at once, then once more for all the calls made meanwhile', () => {
    vi.useFakeTimers()
    const run = vi.fn()
    const call = throttled(run, 1000)
    call()
    call()
    call()
    expect(run).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(1000)
    expect(run).toHaveBeenCalledTimes(2)
    vi.advanceTimersByTime(5000)
    expect(run).toHaveBeenCalledTimes(2)
    vi.useRealTimers()
  })
})
