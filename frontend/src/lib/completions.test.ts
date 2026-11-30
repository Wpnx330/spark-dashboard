import { describe, it, expect } from 'vitest'
import { diffCumulative } from './completions'

describe('diffCumulative', () => {
  it('returns [] for empty input', () => {
    expect(diffCumulative([])).toEqual([])
  })

  it('seeds the first sample with 0 (no baseline yet)', () => {
    expect(diffCumulative([{ timestamp: 1000, value: 6 }])).toEqual([
      { timestamp: 1000, value: 0 },
    ])
  })

  it('emits per-tick differences at the later timestamp', () => {
    const out = diffCumulative([
      { timestamp: 1000, value: 6 },
      { timestamp: 2000, value: 7 },
      { timestamp: 3000, value: 7 },
      { timestamp: 4000, value: 9 },
    ])
    expect(out).toEqual([
      { timestamp: 1000, value: 0 },
      { timestamp: 2000, value: 1 },
      { timestamp: 3000, value: 0 },
      { timestamp: 4000, value: 2 },
    ])
  })

  it('records the full burst as one spike (incident shape: 6 → 179)', () => {
    const out = diffCumulative([
      { timestamp: 1000, value: 6 },
      { timestamp: 2000, value: 179 },
    ])
    expect(out).toEqual([
      { timestamp: 1000, value: 0 },
      { timestamp: 2000, value: 173 },
    ])
  })

  it('spans a missing sample across the gap (null-free client buffer)', () => {
    // The WS buffer simply lacks a point when a poll fails; the next
    // delta carries the movement that happened during the hole.
    const out = diffCumulative([
      { timestamp: 1000, value: 6 },
      { timestamp: 2000, value: 7 },
      { timestamp: 4000, value: 179 },
      { timestamp: 5000, value: 180 },
    ])
    expect(out.map((p) => p.value)).toEqual([0, 1, 172, 1])
  })

  it('clamps a counter reset to 0 instead of going negative', () => {
    const out = diffCumulative([
      { timestamp: 1000, value: 188 },
      { timestamp: 2000, value: 3 },
      { timestamp: 3000, value: 5 },
    ])
    expect(out).toEqual([
      { timestamp: 1000, value: 0 },
      { timestamp: 2000, value: 0 },
      { timestamp: 3000, value: 2 },
    ])
  })

  it('never emits a negative value for arbitrary jitter', () => {
    const out = diffCumulative([
      { timestamp: 1000, value: 50 },
      { timestamp: 2000, value: 49 },
      { timestamp: 3000, value: 51 },
      { timestamp: 4000, value: 50 },
    ])
    expect(out.every((p) => p.value >= 0)).toBe(true)
  })

  it('does not mutate its input', () => {
    const input = [
      { timestamp: 1000, value: 6 },
      { timestamp: 2000, value: 9 },
    ]
    const snapshot = input.map((p) => ({ ...p }))
    diffCumulative(input)
    expect(input).toEqual(snapshot)
  })
})
