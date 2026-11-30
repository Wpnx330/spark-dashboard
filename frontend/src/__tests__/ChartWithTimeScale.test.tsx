import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import {
  ChartWithTimeScale,
  insertGapMarkers,
  mergeSeedIntoLive,
  applySeedResults,
  type DataPoint,
} from '@/components/charts/ChartWithTimeScale'

// Capture the props handed to TimeSeriesChart while still rendering the real
// component, so tests can assert on the exact data array ChartWithTimeScale
// passes onward (point counts, trimming) without duplicating its logic.
const chartCapture = vi.hoisted(() => ({
  props: [] as Array<{ data?: Array<{ timestamp: number; value: number | null }> }>,
}))

vi.mock('@/components/charts/TimeSeriesChart', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/components/charts/TimeSeriesChart')>()
  const ChartCapture = (props: Parameters<typeof actual.TimeSeriesChart>[0]) => {
    chartCapture.props.push(props)
    return <actual.TimeSeriesChart {...props} />
  }
  return { ...actual, TimeSeriesChart: ChartCapture }
})

// --- Mock fetch ---
type FetchHandler = (url: string) => Promise<unknown>
let fetchHandler: FetchHandler = async () => ({ points: [] })

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      const body = await fetchHandler(url)
      // Handlers may return a full Response (to exercise the !ok / catch
      // paths) or a plain JSON body — pass Responses through untouched so
      // the component's real status handling runs.
      if (body instanceof Response) return body
      return {
        ok: true,
        status: 200,
        json: async () => body,
      }
    }),
  )
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  fetchHandler = async () => ({ points: [] })
})

const sampleData = [
  { timestamp: 1700000000000, value: 50 },
  { timestamp: 1700000001000, value: 55 },
  { timestamp: 1700000002000, value: 60 },
  { timestamp: 1700000003000, value: 58 },
  { timestamp: 1700000004000, value: 62 },
  { timestamp: 1700000005000, value: 65 },
  { timestamp: 1700000006000, value: 63 },
  { timestamp: 1700000007000, value: 67 },
  { timestamp: 1700000008000, value: 70 },
  { timestamp: 1700000009000, value: 68 },
  { timestamp: 1700000010000, value: 72 },
  { timestamp: 1700000011000, value: 75 },
  { timestamp: 1700000012000, value: 73 },
  { timestamp: 1700000013000, value: 78 },
  { timestamp: 1700000014000, value: 80 },
  { timestamp: 1700000015000, value: 82 },
  { timestamp: 1700000016000, value: 79 },
  { timestamp: 1700000017000, value: 85 },
  { timestamp: 1700000018000, value: 88 },
  { timestamp: 1700000019000, value: 90 },
  { timestamp: 1700000020000, value: 87 },
  { timestamp: 1700000021000, value: 92 },
  { timestamp: 1700000022000, value: 95 },
  { timestamp: 1700000023000, value: 93 },
  { timestamp: 1700000024000, value: 98 },
  { timestamp: 1700000025000, value: 100 },
  { timestamp: 1700000026000, value: 97 },
  { timestamp: 1700000027000, value: 94 },
  { timestamp: 1700000028000, value: 91 },
  { timestamp: 1700000029000, value: 89 },
  { timestamp: 1700000030000, value: 86 },
  { timestamp: 1700000031000, value: 83 },
  { timestamp: 1700000032000, value: 81 },
  { timestamp: 1700000033000, value: 78 },
  { timestamp: 1700000034000, value: 76 },
  { timestamp: 1700000035000, value: 74 },
  { timestamp: 1700000036000, value: 71 },
  { timestamp: 1700000037000, value: 69 },
  { timestamp: 1700000038000, value: 67 },
  { timestamp: 1700000039000, value: 65 },
  { timestamp: 1700000040000, value: 63 },
  { timestamp: 1700000041000, value: 61 },
  { timestamp: 1700000042000, value: 59 },
  { timestamp: 1700000043000, value: 57 },
  { timestamp: 1700000044000, value: 55 },
  { timestamp: 1700000045000, value: 53 },
  { timestamp: 1700000046000, value: 51 },
  { timestamp: 1700000047000, value: 49 },
  { timestamp: 1700000048000, value: 47 },
  { timestamp: 1700000049000, value: 45 },
  { timestamp: 1700000050000, value: 43 },
  { timestamp: 1700000051000, value: 41 },
  { timestamp: 1700000052000, value: 39 },
  { timestamp: 1700000053000, value: 37 },
  { timestamp: 1700000054000, value: 35 },
  { timestamp: 1700000055000, value: 33 },
  { timestamp: 1700000056000, value: 31 },
  { timestamp: 1700000057000, value: 29 },
  { timestamp: 1700000058000, value: 27 },
  { timestamp: 1700000059000, value: 25 },
  { timestamp: 1700000060000, value: 23 },
  { timestamp: 1700000061000, value: 21 },
  { timestamp: 1700000062000, value: 19 },
  { timestamp: 1700000063000, value: 17 },
  { timestamp: 1700000064000, value: 15 },
  { timestamp: 1700000065000, value: 13 },
  { timestamp: 1700000066000, value: 11 },
  { timestamp: 1700000067000, value: 9 },
  { timestamp: 1700000068000, value: 7 },
  { timestamp: 1700000069000, value: 5 },
]

const sampleSeries = [
  { data: sampleData, label: 'Live', color: '#76B900' },
  { data: sampleData.slice(0, 5), label: 'Avg', color: '#3b82f6' },
  { data: sampleData.slice(0, 3), label: 'Per-req', color: '#a855f7' },
]

describe('ChartWithTimeScale', () => {
  it('renders TimeSeriesChart with buffer data in 5m mode (default)', () => {
    const { container } = render(
      <ChartWithTimeScale
        bufferData={sampleData}
        engineEndpoint="http://localhost:8000"
        historyMetrics={['gpu_util']}
        unit="%"
      />,
    )
    const chart = container.querySelector('[data-slot="chart"]')
    expect(chart).not.toBeNull()
  })

  it('shows TimeScaleButton with default 5m label', () => {
    render(
      <ChartWithTimeScale
        bufferData={sampleData}
        engineEndpoint="http://localhost:8000"
        historyMetrics={['gpu_util']}
        unit="%"
      />,
    )
    expect(screen.getByText('5m')).toBeInTheDocument()
  })

  it('hides TimeScaleButton when engineEndpoint is null', () => {
    render(
      <ChartWithTimeScale
        bufferData={sampleData}
        engineEndpoint={null}
        historyMetrics={['gpu_util']}
        unit="%"
      />,
    )
    expect(screen.queryByText('5m')).not.toBeInTheDocument()
  })

  it('hides TimeScaleButton when historyMetrics is undefined', () => {
    render(
      <ChartWithTimeScale
        bufferData={sampleData}
        engineEndpoint="http://localhost:8000"
        unit="%"
      />,
    )
    expect(screen.queryByText('5m')).not.toBeInTheDocument()
  })

  it('cycles through scales on button click', () => {
    render(
      <ChartWithTimeScale
        bufferData={sampleData}
        engineEndpoint="http://localhost:8000"
        historyMetrics={['gpu_util']}
        unit="%"
      />,
    )
    // Default: 5m
    expect(screen.getByText('5m')).toBeInTheDocument()
    // Click → 1h
    fireEvent.click(screen.getByRole('button'))
    // 1h triggers fetch, so we need to look for 1h label
    expect(screen.getByText('1h')).toBeInTheDocument()
  })

  it('renders multi-series chart in buffer mode', () => {
    const { container } = render(
      <ChartWithTimeScale
        bufferSeries={sampleSeries}
        engineEndpoint="http://localhost:8000"
        historyMetrics={['prompt_tps', undefined, undefined]}
        unit="tok/s"
      />,
    )
    const chart = container.querySelector('[data-slot="chart"]')
    expect(chart).not.toBeNull()
    expect(screen.getByText('Live')).toBeInTheDocument()
    expect(screen.getByText('Avg')).toBeInTheDocument()
  })

  it('fetches from API when switching to 1h', async () => {
    fetchHandler = async (url: string) => {
      expect(url).toContain('/api/history/timeseries')
      expect(url).toContain('metric=gpu_util')
      return {
        points: [
          { timestamp_ms: 1700000000000, value: 50 },
          { timestamp_ms: 1700000001000, value: 55 },
        ],
      }
    }

    const { container } = render(
      <ChartWithTimeScale
        bufferData={sampleData}
        engineEndpoint="http://localhost:8000"
        historyMetrics={['gpu_util']}
        unit="%"
      />,
    )

    // Switch to 1h
    fireEvent.click(screen.getByRole('button'))

    await waitFor(() => {
      expect(fetch).toHaveBeenCalledWith(
        expect.stringContaining('/api/history/timeseries'),
      )
    })

    // After fetch, chart should render with historical data
    await waitFor(() => {
      const chart = container.querySelector('[data-slot="chart"]')
      expect(chart).not.toBeNull()
    })
  })

  it('shows "No historical data" when API returns empty', async () => {
    fetchHandler = async () => ({ points: [] })

    render(
      <ChartWithTimeScale
        bufferData={sampleData}
        engineEndpoint="http://localhost:8000"
        historyMetrics={['gpu_util']}
        unit="%"
      />,
    )

    // Switch to 1h
    fireEvent.click(screen.getByRole('button'))

    await waitFor(() => {
      expect(screen.getByText('No historical data for this range')).toBeInTheDocument()
    })
  })

  it('shows derived series in 1h mode when source metrics are fetched', async () => {
    // Throughput chart: Live (direct), Avg (derived from prompt_tps), Per-req (derived from prompt_tps + active_requests)
    fetchHandler = async (url: string) => {
      if (url.includes('metric=prompt_tps')) {
        return {
          points: [
            { timestamp_ms: 1700000000000, value: 100 },
            { timestamp_ms: 1700000001000, value: 110 },
          ],
        }
      }
      if (url.includes('metric=active_requests')) {
        return {
          points: [
            { timestamp_ms: 1700000000000, value: 2 },
            { timestamp_ms: 1700000001000, value: 2 },
          ],
        }
      }
      return { points: [] }
    }

    render(
      <ChartWithTimeScale
        bufferSeries={sampleSeries}
        engineEndpoint="http://localhost:8000"
        historyMetrics={[
          'prompt_tps',
          { sourceMetrics: ['prompt_tps'], compute: (src) => {
            const d = src['prompt_tps']
            if (!d || d.length === 0) return []
            const avg = d.reduce((a, p) => a + (p.value ?? 0), 0) / d.length
            return d.map((p) => ({ timestamp: p.timestamp, value: avg }))
          }},
          { sourceMetrics: ['prompt_tps', 'active_requests'], compute: (src) => {
            const tps = src['prompt_tps']
            const reqs = src['active_requests']
            if (!tps || tps.length === 0) return []
            if (!reqs || reqs.length === 0) return tps.map((p) => ({ timestamp: p.timestamp, value: 0 }))
            return tps.map((p, i) => {
              const rv = reqs[Math.min(i, reqs.length - 1)].value ?? 0
              return { timestamp: p.timestamp, value: rv > 0 ? (p.value ?? 0) / rv : 0 }
            })
          }},
        ]}
        unit="tok/s"
      />,
    )

    // Switch to 1h
    fireEvent.click(screen.getByRole('button'))

    // Wait for fetch — all 3 metrics should be fetched
    await waitFor(() => {
      expect(fetch).toHaveBeenCalledWith(
        expect.stringContaining('metric=prompt_tps'),
      )
    })
    await waitFor(() => {
      expect(fetch).toHaveBeenCalledWith(
        expect.stringContaining('metric=active_requests'),
      )
    })
  })

  it('series without historyMetric are hidden in 1h/24h mode', async () => {
    // Only the first series has a history metric; others are undefined → hidden
    fetchHandler = async (url: string) => {
      if (url.includes('metric=prompt_tps')) {
        return {
          points: [
            { timestamp_ms: 1700000000000, value: 100 },
            { timestamp_ms: 1700000001000, value: 110 },
          ],
        }
      }
      return { points: [] }
    }

    render(
      <ChartWithTimeScale
        bufferSeries={sampleSeries}
        engineEndpoint="http://localhost:8000"
        historyMetrics={['prompt_tps', undefined, undefined]}
        unit="tok/s"
      />,
    )

    // Switch to 1h
    fireEvent.click(screen.getByRole('button'))

    await waitFor(() => {
      expect(fetch).toHaveBeenCalled()
    })

    // Verify no crash and scale switched
    await waitFor(() => {
      expect(screen.queryByText('5m')).not.toBeInTheDocument()
    })
  })
})

describe('mergeSeedIntoLive', () => {
  const makeSeed = (from: number, to: number, value = 10) => {
    const pts: Array<{ timestamp: number; value: number }> = []
    for (let t = from; t <= to; t += 1000) pts.push({ timestamp: t, value })
    return pts
  }

  it('returns live data untouched when the buffer is dense', () => {
    const live = makeSeed(1_700_000_000_000, 1_700_000_000_000 + 50_000) // 51 pts
    const s = makeSeed(1_700_000_000_000 - 60_000, 1_700_000_000_000)
    expect(mergeSeedIntoLive(live, s, { denseThreshold: 45 })).toBe(live)
  })

  it('returns live untouched when seed is empty or missing', () => {
    const live = [{ timestamp: 1000, value: 1 }]
    expect(mergeSeedIntoLive(live, null, { denseThreshold: 45 })).toEqual(live)
    expect(mergeSeedIntoLive(live, [], { denseThreshold: 45 })).toEqual(live)
  })

  it('fills the whole window from seed when live is empty (page refresh)', () => {
    const s = [
      { timestamp: 1000, value: 5 },
      { timestamp: 2000, value: 6 },
    ]
    expect(mergeSeedIntoLive([], s, { denseThreshold: 45 })).toEqual(s)
  })

  it('applies valueMap to seed points when live is empty', () => {
    const s = [{ timestamp: 1000, value: 5000 }]
    const out = mergeSeedIntoLive([], s, {
      denseThreshold: 45,
      valueMap: (v) => v / 1000,
    })
    expect(out).toEqual([{ timestamp: 1000, value: 5 }])
  })

  it('merges seed by timestamp: live wins collisions, seed fills everything else', () => {
    const live = [
      { timestamp: 50_000, value: 1 },
      { timestamp: 51_000, value: 2 },
    ]
    const s = makeSeed(10_000, 52_000, 9)
    const out = mergeSeedIntoLive(live, s, { denseThreshold: 45 })
    // Strictly increasing timestamps, no duplicates at the seam.
    expect(
      out.every((p, i) => i === 0 || p.timestamp > out[i - 1].timestamp),
    ).toBe(true)
    // Live points win their own timestamps.
    expect(out.filter((p) => p.timestamp === 50_000 || p.timestamp === 51_000)).toEqual(live)
    // Old seed prefix is present.
    expect(out.some((p) => p.timestamp === 10_000)).toBe(true)
    // Seed points newer than the newest live sample survive (WS-down case).
    expect(out[out.length - 1].timestamp).toBe(52_000)
  })

  it('fills gaps BETWEEN live samples from seed (background-tab throttling)', () => {
    // Live has scattered points with a hole between 30s and 50s.
    const live = [
      { timestamp: 30_000, value: 3 },
      { timestamp: 50_000, value: 1 },
    ]
    const s = makeSeed(10_000, 52_000, 9)
    const out = mergeSeedIntoLive(live, s, { denseThreshold: 45 })
    // The hole is filled: seed points 31k..49k are present between the
    // live samples, and live points win their own timestamps.
    expect(out.some((p) => p.timestamp === 40_000 && p.value === 9)).toBe(true)
    expect(out.filter((p) => p.timestamp === 30_000 || p.timestamp === 50_000)).toEqual(live)
    expect(
      out.every((p, i) => i === 0 || p.timestamp > out[i - 1].timestamp),
    ).toBe(true)
  })

  it('sorts unsorted seed arrays before merging', () => {
    const live = [{ timestamp: 50_000, value: 1 }]
    const s = [
      { timestamp: 52_000, value: 9 },
      { timestamp: 10_000, value: 9 },
      { timestamp: 30_000, value: 9 },
    ]
    const out = mergeSeedIntoLive(live, s, { denseThreshold: 45 })
    expect(
      out.every((p, i) => i === 0 || p.timestamp > out[i - 1].timestamp),
    ).toBe(true)
    expect(out[out.length - 1].timestamp).toBe(52_000)
  })

  it('fills before the live point and hands collisions to live', () => {
    const live = [{ timestamp: 50_000, value: 1 }]
    const s = [
      { timestamp: 49_500, value: 9 },
      { timestamp: 50_500, value: 8 },
    ]
    // 49_500 fills before the live point; 50_500 is newer than live[0], so
    // it is kept after it (WS-down tail rule).
    expect(mergeSeedIntoLive(live, s, { denseThreshold: 45 })).toEqual([
      { timestamp: 49_500, value: 9 },
      { timestamp: 50_000, value: 1 },
      { timestamp: 50_500, value: 8 },
    ])
  })
})

describe('applySeedResults', () => {
  const needed = (keys: string[]) => new Set(keys)

  it('overwrites metrics with fresh points and keeps failed metrics unchanged', () => {
    const prev = new Map<string, Array<{ timestamp: number; value: number }>>([
      ['gpu_util', [{ timestamp: 1000, value: 42 }]],
      ['kv_cache_pct', [{ timestamp: 1000, value: 7 }]],
    ])
    const out = applySeedResults(
      prev,
      [
        ['gpu_util', [{ timestamp: 2000, value: 50 }]], // fresh data
        null, // fetch failed this round → previous seed kept
        ['mem_used_pct', []], // ok but empty → never seeds
      ],
      needed(['gpu_util', 'kv_cache_pct', 'mem_used_pct']),
    )
    expect(out.get('gpu_util')).toEqual([{ timestamp: 2000, value: 50 }])
    expect(out.get('kv_cache_pct')).toEqual([{ timestamp: 1000, value: 7 }])
    expect(out.has('mem_used_pct')).toBe(false)
    expect(out).not.toBe(prev)
  })

  it('evicts metrics no longer needed; returns prev itself when nothing changed', () => {
    const prev = new Map<string, Array<{ timestamp: number; value: number }>>([
      ['gpu_util', [{ timestamp: 1000, value: 42 }]],
      ['stale_metric', [{ timestamp: 1000, value: 1 }]],
    ])
    // All fetches fail and configs still need both metrics → no change.
    const unchanged = applySeedResults(prev, [null], needed(['gpu_util', 'stale_metric']))
    expect(unchanged).toBe(prev)

    // Configs dropped stale_metric → evicted even though its fetch failed.
    const out = applySeedResults(prev, [null], needed(['gpu_util']))
    expect(out.has('stale_metric')).toBe(false)
    expect(out.get('gpu_util')).toEqual([{ timestamp: 1000, value: 42 }])
  })
})

describe('ChartWithTimeScale buffer seeding', () => {
  it('fetches seed data from the history API on mount in buffer mode', async () => {
    fetchHandler = async (url: string) => {
      expect(url).toContain('/api/history/timeseries')
      expect(url).toContain('metric=gpu_util')
      return { points: [{ timestamp_ms: Date.now() - 5000, value: 42 }] }
    }
    render(
      <ChartWithTimeScale
        bufferData={[]}
        engineEndpoint="http://localhost:8000"
        historyMetrics={['gpu_util']}
        unit="%"
      />,
    )
    await waitFor(() => {
      expect(fetch).toHaveBeenCalledWith(
        expect.stringContaining('metric=gpu_util'),
      )
    })
  })

  it('refetches seed when the tab becomes visible again', async () => {
    let calls = 0
    fetchHandler = async () => {
      calls++
      return { points: [{ timestamp_ms: Date.now() - 1000, value: 1 }] }
    }
    const { unmount } = render(
      <ChartWithTimeScale
        bufferData={[]}
        engineEndpoint="http://localhost:8000"
        historyMetrics={['gpu_util']}
        unit="%"
      />,
    )
    await waitFor(() => expect(calls).toBeGreaterThanOrEqual(1))

    // pretendToBeVisual already reports 'visible'; just fire the event.
    document.dispatchEvent(new Event('visibilitychange'))
    await waitFor(() => expect(calls).toBeGreaterThanOrEqual(2))

    // The visibilitychange listener is removed on unmount: a second event
    // after unmount must not trigger another fetch round.
    const before = calls
    unmount()
    document.dispatchEvent(new Event('visibilitychange'))
    await new Promise((r) => setTimeout(r, 20))
    expect(calls).toBe(before)
  })

  it('tolerates failed seed fetch rounds (!ok and network throw) on re-visibility', async () => {
    const okBody = {
      points: [{ timestamp_ms: Date.now() - 5000, value: 42 }],
    }
    let round = 0
    fetchHandler = async () => {
      round++
      if (round === 1) return okBody
      if (round === 2) return new Response('server error', { status: 500 })
      return Promise.reject(new TypeError('network unreachable'))
    }
    render(
      <ChartWithTimeScale
        bufferData={[]}
        engineEndpoint="http://localhost:8000"
        historyMetrics={['gpu_util']}
        unit="%"
      />,
    )
    // Round 1 seeds the metric on mount; round 2 fails with a real !ok
    // response and round 3 with a rejected promise (the component's
    // catch path) — the component must keep its prior seed state
    // (retention semantics asserted directly in the applySeedResults
    // unit tests above) and not crash.
    await waitFor(() => expect(round).toBe(1))
    document.dispatchEvent(new Event('visibilitychange'))
    await waitFor(() => expect(round).toBe(2))
    document.dispatchEvent(new Event('visibilitychange'))
    await waitFor(() => expect(round).toBe(3))
  })

  it('keeps seeding other metrics when one metric fetch fails', async () => {
    const called: string[] = []
    fetchHandler = async (url: string) => {
      if (url.includes('metric=gpu_util')) {
        called.push('gpu_util')
        return { points: [{ timestamp_ms: Date.now() - 5000, value: 42 }] }
      }
      called.push('kv_cache_pct')
      return new Response('server error', { status: 500 })
    }
    render(
      <ChartWithTimeScale
        bufferData={[]}
        engineEndpoint="http://localhost:8000"
        historyMetrics={['gpu_util', 'kv_cache_pct']}
        unit="%"
      />,
    )
    // Both metrics are attempted; the failing one does not abort seeding.
    await waitFor(() => expect(called).toContain('kv_cache_pct'))
    expect(called).toContain('gpu_util')
  })

  it('does not fetch seed when engineEndpoint is null', async () => {
    fetchHandler = async () => ({ points: [] })
    render(
      <ChartWithTimeScale bufferData={[]} engineEndpoint={null} unit="%" />,
    )
    // Give effects a tick; no fetch calls should have happened.
    await new Promise((r) => setTimeout(r, 20))
    expect(fetch).not.toHaveBeenCalled()
  })
})

// Regression tests for the 1m/5m chart "blink": the data array handed to
// TimeSeriesChart must never exceed maxPoints (BUFFER_SLICE). This prevents
// stride-1/stride-2 alternation at the maxPoints boundary (chart blink) in
// padData — a merged/live array oscillating 300 ↔ 301 around the threshold
// used to flip between full-density and half-density rendering every tick.
describe('ChartWithTimeScale buffer slice trim', () => {
  const T0 = 1_700_000_000_000

  beforeEach(() => {
    // Isolate the shared prop recorder: lastChartProps() must only ever see
    // renders from the current test.
    chartCapture.props.length = 0
  })

  /** Pin Date.now (the buffer window and seed fetch derive from it). */
  const pinNow = (ms: number) => {
    let now = ms
    return {
      advance: (next: number) => {
        now = next
      },
      spy: vi.spyOn(Date, 'now').mockImplementation(() => now),
    }
  }

  const makePoints = (fromMs: number, count: number, stepMs = 1000, value = 50) =>
    Array.from({ length: count }, (_, i) => ({
      timestamp: fromMs + i * stepMs,
      value,
    }))

  const lastChartProps = () => {
    expect(chartCapture.props.length).toBeGreaterThan(0)
    return chartCapture.props[chartCapture.props.length - 1]
  }

  const toRaw = (pts: Array<{ timestamp: number; value: number }>) =>
    pts.map((p) => ({ timestamp_ms: p.timestamp, value: p.value }))

  it('trims a 301-point merged array to 300 and keeps it at 300 across a simulated second tick', async () => {
    const { advance } = pinNow(T0)
    // Seed covers [T0 − 300s, T0] inclusive at 1s → 301 points. The single
    // live point collides with the seed point at T0, so the merge yields
    // exactly 301 points — one past the 5m maxPoints boundary.
    fetchHandler = async () => ({
      points: toRaw(makePoints(T0 - 300_000, 301)),
    })

    const { rerender } = render(
      <ChartWithTimeScale
        bufferData={[{ timestamp: T0, value: 99 }]}
        engineEndpoint="http://localhost:8000"
        historyMetrics={['gpu_util']}
        unit="%"
      />,
    )

    // Without the trim, padData would see 301 > 300 points and downsample
    // with stride 2 (~151 rendered points) on this tick and full density on
    // the next — the blink. The handed-onward array must be exactly 300.
    await waitFor(() => expect(lastChartProps().data).toHaveLength(300))

    // Simulated second tick: one more live sample arrives, the window slides
    // 1s forward (the oldest seed point ages out of [T0 − 299s, T0 + 1s]).
    // The merged array is 301 again; the trim must keep the handed-onward
    // length pinned at 300 (same density as the previous tick).
    advance(T0 + 1000)
    rerender(
      <ChartWithTimeScale
        bufferData={[
          { timestamp: T0, value: 99 },
          { timestamp: T0 + 1000, value: 100 },
        ]}
        engineEndpoint="http://localhost:8000"
        historyMetrics={['gpu_util']}
        unit="%"
      />,
    )
    const after = lastChartProps().data ?? []
    expect(after).toHaveLength(300)
    // Trim keeps the NEWEST end: the fresh live sample survives.
    expect(after[after.length - 1]).toEqual({ timestamp: T0 + 1000, value: 100 })
  })

  it('trims a 601-point dense live array to 300 (5m)', async () => {
    pinNow(T0)
    // 601 in-window samples at 500ms spacing → dense path (≥ denseThreshold
    // 225), returned by reference from mergeSeedIntoLive, then trimmed.
    fetchHandler = async () => ({ points: [] })
    render(
      <ChartWithTimeScale
        bufferData={makePoints(T0 - 300_000, 601, 500)}
        engineEndpoint="http://localhost:8000"
        historyMetrics={['gpu_util']}
        unit="%"
      />,
    )
    const data = lastChartProps().data ?? []
    expect(data).toHaveLength(300)
    // Newest end preserved.
    expect(data[data.length - 1]).toEqual({ timestamp: T0, value: 50 })
  })

  it('passes arrays at or below the slice count through unchanged (5m, 100 points)', async () => {
    pinNow(T0)
    fetchHandler = async () => ({ points: [] })
    const live = makePoints(T0 - 99_000, 100)
    render(
      <ChartWithTimeScale
        bufferData={live}
        engineEndpoint="http://localhost:8000"
        historyMetrics={['gpu_util']}
        unit="%"
      />,
    )
    // Under the limit: no trim, all points intact (identity is fine — the
    // time filter may already have copied the array).
    expect(lastChartProps().data).toEqual(live)
  })

  it('trims a 61-point dense live array to 60 (1m)', async () => {
    pinNow(T0)
    fetchHandler = async () => ({ points: [] })
    // 61 points spanning exactly the 1m window ([T0 − 60s, T0] at 1s).
    render(
      <ChartWithTimeScale
        bufferData={makePoints(T0 - 60_000, 61)}
        engineEndpoint="http://localhost:8000"
        historyMetrics={['gpu_util']}
        unit="%"
      />,
    )
    // Cycle 5m → 1h → 24h → 1m.
    fireEvent.click(screen.getByRole('button'))
    fireEvent.click(screen.getByRole('button'))
    fireEvent.click(screen.getByRole('button'))
    expect(screen.getByText('1m')).toBeInTheDocument()
    // 61 > 60 would flip padData to stride 2 (the 1m blink); the trim pins
    // the handed-onward array at exactly 60.
    expect(lastChartProps().data).toHaveLength(60)
  })
})

// Regression for the "fake exponential decay" readout: backend history rows
// can vanish outright (engine removed, dashboard restart, retention pruning),
// and a plain line chart bridges the resulting hole with a straight segment
// that reads as real data. insertGapMarkers must null-mark such holes so
// TimeSeriesChart (connectNulls={false}) breaks the line there.
describe('insertGapMarkers', () => {
  const T0 = 1_700_000_000_000

  const pt = (offsetMs: number, value: number | null): DataPoint => ({
    timestamp: T0 + offsetMs,
    value,
  })

  it('marks a hole > 3× the median interval with nulls at both boundaries', () => {
    // Spec case: a 60s median cadence with a 9-minute hole. Intervals are
    // [60s, 9min, 10s] → median 60s → threshold 180s → the 540s spacing is a
    // gap; the 10s and 60s spacings are not.
    const out = insertGapMarkers([
      pt(0, 1.0),
      pt(60_000, 1.0),
      pt(600_000, 0.0),
      pt(610_000, 0.0),
    ])

    expect(out).toEqual([
      pt(0, 1.0),
      pt(60_000, 1.0),
      pt(60_000, null), // gap-start marker (after the last real point)
      pt(600_000, null), // gap-end marker: the null at the +10min−ε boundary
      pt(600_000, 0.0),
      pt(610_000, 0.0),
    ])

    // The real +60s point must not be render-adjacent to the real +10min
    // point: at least one null marker sits between them in render order, so
    // the segment 60s→10min is not drawn as one continuous line.
    const idxStart = out.findIndex((p) => p.timestamp === T0 + 60_000 && p.value === 1.0)
    const idxEnd = out.findIndex((p) => p.timestamp === T0 + 600_000 && p.value === 0.0)
    expect(idxStart).toBeGreaterThan(-1)
    expect(idxEnd).toBeGreaterThan(-1)
    expect(out.slice(idxStart + 1, idxEnd).some((p) => p.value === null)).toBe(true)
  })

  it('leaves a uniformly spaced series untouched', () => {
    const series = [pt(0, 1), pt(10_000, 2), pt(20_000, 3), pt(30_000, 4)]
    expect(insertGapMarkers(series)).toEqual(series)
  })

  it('tolerates a few outlier spacings via the median (no false gaps)', () => {
    // One 30s spacing inside an otherwise 10s cadence: the median stays 10s,
    // and only STRICTLY greater than 3× median spacings are gaps — a single
    // jittered sample must not split the line.
    const series: DataPoint[] = []
    for (let i = 0; i < 10; i++) series.push(pt(i * 10_000, 1))
    series.push(pt(120_000, 2)) // 30s spacing = 3× median 10s
    series.push(pt(140_000, 3)) // 10s spacing
    expect(insertGapMarkers(series)).toEqual(series)
  })

  it('handles empty and single-point series', () => {
    expect(insertGapMarkers([])).toEqual([])
    expect(insertGapMarkers([pt(0, 1)])).toEqual([pt(0, 1)])
  })

  it('degenerate zero median does not mark everything as a gap', () => {
    // Duplicate timestamps → median interval 0 → guard must bail out.
    const series = [pt(0, 1), pt(0, 2), pt(1000, 3)]
    expect(insertGapMarkers(series)).toEqual(series)
  })
})

describe('ChartWithTimeScale history gap markers', () => {
  const T0 = 1_700_000_000_000

  beforeEach(() => {
    chartCapture.props.length = 0
  })

  it('hands null gap markers to the chart in 1h mode', async () => {
    // 60s median cadence with a 9-minute hole — markers must reach the
    // TimeSeriesChart data (where connectNulls={false} breaks the line).
    fetchHandler = async () => ({
      points: [
        { timestamp_ms: T0, value: 6 },
        { timestamp_ms: T0 + 60_000, value: 6 },
        { timestamp_ms: T0 + 600_000, value: 0 },
        { timestamp_ms: T0 + 610_000, value: 0 },
      ],
    })
    render(
      <ChartWithTimeScale
        bufferData={[]}
        engineEndpoint="http://localhost:8000"
        historyMetrics={['active_requests']}
      />,
    )
    fireEvent.click(screen.getByRole('button')) // 5m → 1h

    await waitFor(() => {
      const data = chartCapture.props.at(-1)?.data ?? []
      expect(data.filter((p) => p.value === null)).toHaveLength(2)
    })
    const data = chartCapture.props.at(-1)?.data ?? []
    // The live buffer branch (1m/5m) is untouched: markers exist only in
    // history mode, so the real points still outnumber the markers 2:1 here.
    expect(data.filter((p) => p.value !== null)).toHaveLength(4)
  })

  it('never inserts markers in buffer mode (1m/5m unchanged)', async () => {
    // Pin the buffer window ([now − 60s, now]) around the live samples.
    vi.spyOn(Date, 'now').mockReturnValue(T0)
    fetchHandler = async () => ({ points: [] })
    const live = [
      { timestamp: T0 - 20_000, value: 1 },
      { timestamp: T0 - 10_000, value: 2 },
      { timestamp: T0, value: 3 },
    ]
    render(
      <ChartWithTimeScale
        bufferData={live}
        engineEndpoint="http://localhost:8000"
        historyMetrics={['active_requests']}
        unit=""
      />,
    )
    const data = chartCapture.props.at(-1)?.data ?? []
    expect(data).toHaveLength(3)
    expect(data.every((p) => p.value !== null)).toBe(true)
  })
})
