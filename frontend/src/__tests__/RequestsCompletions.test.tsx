import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react'
import { EngineSection } from '../components/engines/EngineSection'
import type { EngineMetrics, EngineSnapshot } from '../types/metrics'
import type { ChartSeries } from '../components/charts/TimeSeriesChart'

// Capture the props handed to TimeSeriesChart while still rendering the real
// component, so tests can assert on the exact series arrays ChartWithTimeScale
// passes onward — including the fourth "Completions" series.
const chartCapture = vi.hoisted(() => ({
  props: [] as Array<{ series?: ChartSeries[] }>,
}))

vi.mock('../components/charts/TimeSeriesChart', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../components/charts/TimeSeriesChart')>()
  const Capture = (props: Parameters<typeof actual.TimeSeriesChart>[0]) => {
    chartCapture.props.push(props)
    return <actual.TimeSeriesChart {...props} />
  }
  return { ...actual, TimeSeriesChart: Capture }
})

// --- Mock fetch (history API for 1h/24h mode + buffer seeding) ---
type FetchHandler = (url: string) => unknown
let fetchHandler: FetchHandler = () => ({ points: [] })

beforeEach(() => {
  window.localStorage.clear()
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      const body = fetchHandler(url)
      return { ok: true, status: 200, json: async () => body }
    }),
  )
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  fetchHandler = () => ({ points: [] })
})

/** Minimal but complete EngineMetrics (spec-decode/percentile fields null). */
function metrics(): EngineMetrics {
  return {
    tokens_per_sec: 100,
    avg_tokens_per_sec: 80,
    per_request_tps: 50,
    ttft_ms: 120,
    active_requests: 1,
    queued_requests: 0,
    kv_cache_percent: 40,
    kv_cache_is_estimated: false,
    total_requests: 183,
    e2e_latency_ms: 500,
    prompt_tokens_per_sec: 200,
    avg_prompt_tokens_per_sec: 180,
    per_request_prompt_tps: 70,
    swapped_requests: 0,
    prefix_cache_hit_rate: 30,
    queue_time_ms: 50,
    inter_token_latency_ms: 25,
    preemptions_total: 0,
    total_prompt_tokens: 1000,
    total_generation_tokens: 2000,
    prefix_cache_queries_total: 5000,
    avg_batch_size: 4,
    ttft_percentiles: null,
    itl_percentiles: null,
    e2e_percentiles: null,
    ttft_goodput_pct: null,
    itl_goodput_pct: null,
    e2e_goodput_pct: null,
    ttft_buckets: null,
    itl_buckets: null,
    e2e_buckets: null,
    tpot_ms: 28,
    tpot_percentiles: null,
    tpot_goodput_pct: null,
    tpot_buckets: null,
    spec_decode_draft_tokens_total: null,
    spec_decode_accepted_tokens_total: null,
    spec_decode_drafts_total: null,
    spec_decode_acceptance_rate: null,
    spec_decode_acceptance_rate_live: null,
    spec_decode_mean_acceptance_length: null,
  }
}

function engine(): EngineSnapshot {
  return {
    engine_type: 'Vllm',
    endpoint: 'http://localhost:8000',
    status: { type: 'Running' },
    model: {
      name: 'test/model',
      parameter_size: null,
      quantization: null,
      precision: null,
      tensor_type: null,
      model_type: null,
      pipeline_tag: null,
    },
    metrics: metrics(),
    recent_requests: [],
    deployment_mode: 'Docker',
  }
}

/** Cumulative total_requests buffer as the WS hook would produce it. */
const cumulative: Array<{ timestamp: number; value: number }> = [
  { timestamp: Date.now() - 3000, value: 10 },
  { timestamp: Date.now() - 2000, value: 10 },
  { timestamp: Date.now() - 1000, value: 183 },
]

function renderEngineTab() {
  render(
    <EngineSection
      engines={[engine()]}
      showCharts
      getChartData={(metric: string) =>
        metric.endsWith(':totalRequests') ? cumulative : []
      }
    />,
  )

  // The default tab is the global overview — switch to the engine tab.
  fireEvent.click(screen.getByRole('tab', { name: /vLLM/i }))

  // The Requests chart lives on the FlipCard BACK face — flip the Requests
  // card (its front face carries the "Requests" header) to mount the chart.
  const requestsHeader = screen.getAllByText('Requests')[0]
  const card = requestsHeader.closest('[role="button"]')
  expect(card).not.toBeNull()
  fireEvent.click(card!)
}

/** Latest captured props of the Requests chart (the one with Completions). */
function requestsChartProps(): { series: ChartSeries[] } | undefined {
  for (let i = chartCapture.props.length - 1; i >= 0; i--) {
    const p = chartCapture.props[i]
    if (p.series?.some((s) => s.label === 'Completions')) {
      return p as { series: ChartSeries[] }
    }
  }
  return undefined
}

describe('Requests card Completions series', () => {
  it('renders four series in LIVE mode with the differenced cumulative counter', () => {
    renderEngineTab()

    const props = requestsChartProps()
    expect(props).toBeDefined()
    const series = props!.series
    expect(series.map((s) => s.label)).toEqual([
      'Active',
      'Queued',
      'Total',
      'Completions',
    ])

    const completions = series[3]
    expect(completions.color).toBe('#a78bfa')
    expect(completions.axis).toBe('right')
    expect(completions.dash).toBe(true)
    // The cumulative buffer [10, 10, 183] differenced into per-tick
    // completions — the burst (173) surfaces as a spike, not a smear.
    expect(completions.data.map((p) => p.value)).toEqual([0, 0, 173])
    expect(completions.data.map((p) => p.timestamp)).toEqual(
      cumulative.map((p) => p.timestamp),
    )
  })

  it('maps the total_requests delta column directly in HISTORY mode and keeps the dash', async () => {
    const deltas = [
      { timestamp_ms: 1700000000000, value: 2 },
      { timestamp_ms: 1700000001000, value: 173 },
    ]
    fetchHandler = (url: string) => {
      if (url.includes('metric=total_requests')) return { points: deltas }
      return { points: [] }
    }

    renderEngineTab()

    // Cycle the Requests chart's own scale button (5m → 1h). Only real
    // <button> elements — clicking the FlipCard wrapper (a div with
    // role="button") would flip the card back to its front face.
    const props = requestsChartProps()
    expect(props).toBeDefined()
    const chartContainer = screen
      .getAllByText('Requests')
      .map((el) => el.closest<HTMLElement>('[role="button"]'))
      .find((el) => el?.querySelector('button'))
    expect(chartContainer).not.toBeNull()
    for (const btn of within(chartContainer!).getAllByRole('button')) {
      if (btn instanceof HTMLButtonElement) fireEvent.click(btn)
    }

    await waitFor(() => {
      const latest = requestsChartProps()
      expect(latest?.series[3]?.data).toHaveLength(2)
    })

    const completions = requestsChartProps()!.series[3]
    expect(completions.label).toBe('Completions')
    expect(completions.dash).toBe(true)
    expect(completions.axis).toBe('right')
    expect(completions.color).toBe('#a78bfa')
    // History total_requests is already per-second deltas — mapped as-is.
    expect(completions.data).toEqual([
      { timestamp: 1700000000000, value: 2 },
      { timestamp: 1700000001000, value: 173 },
    ])
  })
})
