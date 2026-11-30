import { type ChartSeries } from '@/components/charts/TimeSeriesChart'
import { ChartWithTimeScale, type HistorySeriesConfig, type DerivedSeries } from '@/components/charts/ChartWithTimeScale'
import { formatTps, formatTtft, formatDurationMs, formatCompactTokens } from '@/lib/format'
import type { EngineSnapshot } from '@/types/metrics'
import type { InferenceRequest } from '@/types/events'
import {
  type ChartDataPoint,
  type Trend,
  MetricTile,
  LiveWithTotal,
  KvBar,
  TrendArrow,
  GoodputTile,
  SpecDecodeSection,
  computeTrend,
  fmtVal,
  fmtInt,
} from './EngineCardPrimitives'
import { AnimatedCounter } from './AnimatedCounter'
import { type LatencyMode, latencyModeLabel, pickLatencyValue } from './LatencyModeControl'
import { combinedGoodput, recomputeGoodputPct } from '@/lib/slo'
import { useSloSettings } from '@/hooks/useSloSettings'
import { SloSettingsControl } from './SloSettingsControl'
import { FlipCard } from '@/components/FlipCard'

/** Render an E2E threshold in seconds when it's a clean multiple of 1000ms,
 *  otherwise fall through to milliseconds. Keeps the default "5s" label
 *  intact while supporting user-tuned values like 2500ms ("2.5s") or 800ms.
 */
function formatE2eLabel(e2eMs: number): string {
  if (e2eMs >= 1000) {
    const seconds = e2eMs / 1000
    const formatted = Number.isInteger(seconds) ? seconds.toString() : seconds.toFixed(1)
    return `${formatted}s`
  }
  return `${e2eMs}ms`
}

function decodeTokenSeries(chartData: {
  tps: ChartDataPoint[]
  avgTps: ChartDataPoint[]
  perReqTps: ChartDataPoint[]
}): ChartSeries[] {
  return [
    { data: chartData.tps, label: 'Live', color: '#76B900' },
    { data: chartData.avgTps, label: 'Avg', color: '#3b82f6' },
    { data: chartData.perReqTps, label: 'Per-req', color: '#a855f7' },
  ]
}

function prefillTokenSeries(chartData: {
  promptTps: ChartDataPoint[]
  avgPromptTps: ChartDataPoint[]
  perReqPromptTps: ChartDataPoint[]
}): ChartSeries[] {
  return [
    { data: chartData.promptTps, label: 'Live', color: '#76B900' },
    { data: chartData.avgPromptTps, label: 'Avg', color: '#3b82f6' },
    { data: chartData.perReqPromptTps, label: 'Per-req', color: '#a855f7' },
  ]
}

// ── Derived series configs for history mode (1h / 24h) ──
// These compute the same "Avg" and "Per-req" lines from DB-stored metrics,
// so all three series show at every time scale.

/** Rolling average of a metric (window = all returned points). */
function deriveAvg(metric: string): DerivedSeries {
  return {
    sourceMetrics: [metric],
    compute: (sources) => {
      const data = sources[metric]
      if (!data || data.length === 0) return []
      const sum = data.reduce((acc, p) => acc + (p.value ?? 0), 0)
      const avg = sum / data.length
      return data.map((p) => ({ timestamp: p.timestamp, value: avg }))
    },
  }
}

/** Per-request throughput = throughput / active_requests. */
function derivePerReq(tpsMetric: string): DerivedSeries {
  return {
    sourceMetrics: [tpsMetric, 'active_requests'],
    compute: (sources) => {
      const tps = sources[tpsMetric]
      const reqs = sources['active_requests']
      if (!tps || tps.length === 0) return []
      // If no active_requests data, return zeros (avoid div-by-zero)
      if (!reqs || reqs.length === 0) return tps.map((p) => ({ timestamp: p.timestamp, value: 0 }))
      // Align by timestamp (nearest match within 5s tolerance)
      const reqMap = new Map(reqs.map((r) => [r.timestamp, r.value]))
      return tps.map((p) => {
        // Try exact match, then nearest within 5s
        let reqVal = reqMap.get(p.timestamp)
        if (reqVal === undefined) {
          const nearest = reqs.reduce((best, r) =>
            Math.abs(r.timestamp - p.timestamp) < Math.abs(best.timestamp - p.timestamp) ? r : best
          )
          reqVal = nearest.value
        }
        const matched = reqVal ?? 0
        return { timestamp: p.timestamp, value: matched > 0 ? (p.value ?? 0) / matched : 0 }
      })
    },
  }
}

// History configs for each chart — stable references per chart type.
const THROUGHPUT_PREFILL_HISTORY: HistorySeriesConfig[] = ['prompt_tps', deriveAvg('prompt_tps'), derivePerReq('prompt_tps')]
const THROUGHPUT_DECODE_HISTORY: HistorySeriesConfig[] = ['decode_tps', deriveAvg('decode_tps'), derivePerReq('decode_tps')]
const LATENCY_HISTORY: HistorySeriesConfig[] = ['ttft_ms', 'queue_time_ms', 'itl_ms', 'tpot_ms']
const E2E_HISTORY: HistorySeriesConfig[] = ['e2e_ms']
// History configs for each chart — stable references per chart type.
// The history `total_requests` column stores per-second DELTAS (what the
// recorder diffed), so it feeds both the "Total" series and the
// "Completions" series (live = differenced cumulative counter, history =
// the delta column directly).
const REQUESTS_HISTORY: HistorySeriesConfig[] = [
  'active_requests',
  'queued_requests',
  'total_requests',
  'total_requests',
]
const CACHE_HISTORY: HistorySeriesConfig[] = ['kv_cache_pct', 'prefix_cache_hit', 'spec_decode_acceptance_rate']

interface EngineCardProps {
  engine: EngineSnapshot
  tpsHistory?: number[]
  ttftHistory?: number[]
  kvHistory?: number[]
  showCharts?: boolean
  collapseCharts?: boolean
  chartData?: {
    tps: ChartDataPoint[]
    avgTps: ChartDataPoint[]
    perReqTps: ChartDataPoint[]
    ttft: ChartDataPoint[]
    kv: ChartDataPoint[]
    prefixCacheHit: ChartDataPoint[]
    e2eLatency: ChartDataPoint[]
    promptTps: ChartDataPoint[]
    avgPromptTps: ChartDataPoint[]
    perReqPromptTps: ChartDataPoint[]
    queueTime: ChartDataPoint[]
    interTokenLatency: ChartDataPoint[]
    batchSize: ChartDataPoint[]
    ttftP50: ChartDataPoint[]
    ttftP95: ChartDataPoint[]
    ttftP99: ChartDataPoint[]
    itlP50: ChartDataPoint[]
    itlP95: ChartDataPoint[]
    itlP99: ChartDataPoint[]
    e2eP50: ChartDataPoint[]
    e2eP95: ChartDataPoint[]
    e2eP99: ChartDataPoint[]
    tpot: ChartDataPoint[]
    tpotP50: ChartDataPoint[]
    tpotP95: ChartDataPoint[]
    tpotP99: ChartDataPoint[]
    activeRequests: ChartDataPoint[]
    queuedRequests: ChartDataPoint[]
    totalRequests: ChartDataPoint[]
    completions: ChartDataPoint[]
    tar: ChartDataPoint[]
  }
  requests?: InferenceRequest[]
  latencyMode?: LatencyMode
}

export function EngineCard({
  engine,
  showCharts = false,
  collapseCharts = false,
  chartData,
  requests,
  latencyMode = 'avg',
}: EngineCardProps) {
  const noModel = engine.model === null
  const isWaitingForMetrics = engine.metrics === null
    && (engine.status.type === 'Running' || engine.status.type === 'Loading')
    && !noModel

  const m = engine.metrics
  const v = (key: keyof NonNullable<typeof m>) => noModel ? null : (m?.[key] ?? null) as number | null

  const tps = v('tokens_per_sec')
  const avgTps = v('avg_tokens_per_sec')
  const perReqTps = v('per_request_tps')
  const promptTps = v('prompt_tokens_per_sec')
  const avgPromptTps = v('avg_prompt_tokens_per_sec')
  const perReqPromptTps = v('per_request_prompt_tps')
  const totalPromptTokens = v('total_prompt_tokens')
  const totalGenerationTokens = v('total_generation_tokens')
  const ttft = v('ttft_ms')
  const e2eLatency = v('e2e_latency_ms')
  const queueTime = v('queue_time_ms')
  const interTokenLatency = v('inter_token_latency_ms')
  const batchSize = v('avg_batch_size')
  const activeReqs = v('active_requests')
  const queuedReqs = v('queued_requests')
  const totalReqs = v('total_requests')
  const swappedReqs = v('swapped_requests')
  const kvPercent = v('kv_cache_percent')
  const prefixCacheHit = v('prefix_cache_hit_rate')
  const prefixCacheQueries = v('prefix_cache_queries_total')
  const preemptions = v('preemptions_total')
  // Speculative decoding — present only when the served model has it enabled.
  const specDraftTokens = v('spec_decode_draft_tokens_total')
  const specAcceptedTokens = v('spec_decode_accepted_tokens_total')
  const specAcceptanceRate = v('spec_decode_acceptance_rate')
  const specAcceptanceRateLive = v('spec_decode_acceptance_rate_live')
  const specMeanAcceptanceLength = v('spec_decode_mean_acceptance_length')
  // Show the section only once the engine has actually drafted tokens. The
  // counter is present (non-null) whenever spec decoding is configured, but it
  // sits at 0 on a freshly-started idle engine — gating on >0 keeps the card
  // from showing an all-dashes section until the metrics carry real values.
  const hasSpecDecode = specDraftTokens !== null && specDraftTokens > 0
  const engineKey = `${engine.engine_type}-${engine.endpoint}`
  const modelName = engine.model?.name ?? null
  const { thresholds: slo, setThresholds: setSlo, reset: resetSlo, isCustomized: sloCustomized } =
    useSloSettings(engineKey, modelName)

  // Recompute goodput from histogram buckets so user-customized SLO
  // thresholds actually move the displayed percentages. Falls back to the
  // backend-default `*_goodput_pct` when buckets are absent (warmup, no
  // traffic) so the tile still renders something useful.
  const ttftBuckets = noModel ? null : (m?.ttft_buckets ?? null)
  const itlBuckets = noModel ? null : (m?.itl_buckets ?? null)
  const e2eBuckets = noModel ? null : (m?.e2e_buckets ?? null)
  const tpotBuckets = noModel ? null : (m?.tpot_buckets ?? null)
  const ttftGoodput = recomputeGoodputPct(ttftBuckets, slo.ttftMs) ?? v('ttft_goodput_pct')
  const itlGoodput = recomputeGoodputPct(itlBuckets, slo.itlMs) ?? v('itl_goodput_pct')
  const e2eGoodput = recomputeGoodputPct(e2eBuckets, slo.e2eMs) ?? v('e2e_goodput_pct')
  const tpotGoodput = recomputeGoodputPct(tpotBuckets, slo.tpotMs) ?? v('tpot_goodput_pct')
  const overallGoodput = combinedGoodput(ttftGoodput, itlGoodput, e2eGoodput)

  // Resolve latency tile values according to the global mode setting
  // (avg / p50 / p95 / p99). Avg falls back to the histogram-derived
  // sum/count means; percentile modes pull from the histograms struct.
  const ttftPctl = noModel ? null : (m?.ttft_percentiles ?? null)
  const itlPctl = noModel ? null : (m?.itl_percentiles ?? null)
  const e2ePctl = noModel ? null : (m?.e2e_percentiles ?? null)
  const tpotPctl = noModel ? null : (m?.tpot_percentiles ?? null)
  const tpot = v('tpot_ms')
  const ttftDisplay = pickLatencyValue(latencyMode, ttft, ttftPctl)
  const itlDisplay = pickLatencyValue(latencyMode, interTokenLatency, itlPctl)
  const e2eDisplay = pickLatencyValue(latencyMode, e2eLatency, e2ePctl)
  const tpotDisplay = pickLatencyValue(latencyMode, tpot, tpotPctl)
  const e2eFmt = formatDurationMs(e2eDisplay)
  const latencyHeading = `Latency · ${latencyModeLabel(latencyMode)}`

  // Compute trends from chart data
  const tpsTrend: Trend = chartData ? computeTrend(chartData.tps) : 'stable'
  const avgTpsTrend: Trend = chartData ? computeTrend(chartData.avgTps) : 'stable'
  const perReqTpsTrend: Trend = chartData ? computeTrend(chartData.perReqTps) : 'stable'
  const promptTpsTrend: Trend = chartData ? computeTrend(chartData.promptTps) : 'stable'
  const avgPromptTpsTrend: Trend = chartData ? computeTrend(chartData.avgPromptTps) : 'stable'
  const perReqPromptTpsTrend: Trend = chartData ? computeTrend(chartData.perReqPromptTps) : 'stable'
  const ttftSeries = chartData
    ? (latencyMode === 'p50' ? chartData.ttftP50
       : latencyMode === 'p95' ? chartData.ttftP95
       : latencyMode === 'p99' ? chartData.ttftP99
       : chartData.ttft)
    : []
  const itlSeries = chartData
    ? (latencyMode === 'p50' ? chartData.itlP50
       : latencyMode === 'p95' ? chartData.itlP95
       : latencyMode === 'p99' ? chartData.itlP99
       : chartData.interTokenLatency)
    : []
  const e2eSeries = chartData
    ? (latencyMode === 'p50' ? chartData.e2eP50
       : latencyMode === 'p95' ? chartData.e2eP95
       : latencyMode === 'p99' ? chartData.e2eP99
       : chartData.e2eLatency)
    : []
  const tpotSeries = chartData
    ? (latencyMode === 'p50' ? chartData.tpotP50
       : latencyMode === 'p95' ? chartData.tpotP95
       : latencyMode === 'p99' ? chartData.tpotP99
       : chartData.tpot)
    : []
  const ttftTrend: Trend = chartData ? computeTrend(ttftSeries) : 'stable'
  const e2eTrend: Trend = chartData ? computeTrend(e2eSeries) : 'stable'
  const queueTrend: Trend = chartData ? computeTrend(chartData.queueTime) : 'stable'
  const itlTrend: Trend = chartData ? computeTrend(itlSeries) : 'stable'
  const tpotTrend: Trend = chartData ? computeTrend(tpotSeries) : 'stable'
  const batchTrend: Trend = chartData ? computeTrend(chartData.batchSize) : 'stable'
  const kvTrend: Trend = chartData ? computeTrend(chartData.kv) : 'stable'

  const requestSpans = requests?.map(r => ({
    start: r.start_ms, end: r.end_ms, tps: r.tps, ttft: r.ttft_ms,
  }))

  return (
    <div className="flex flex-col">
      {isWaitingForMetrics ? (
        <p className="text-sm text-zinc-500">Waiting for metrics...</p>
      ) : (
        <>
          {/* ── Grouped metrics with trend arrows — 6 categories ── */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 py-1">
            {/* Prefill Throughput */}
            <FlipCard
              className="bg-white/[0.02] rounded-md min-w-0"
              front={
                <div className="px-3 py-2.5 2xl:px-4 2xl:py-3">
                  <div className="text-[11px] 2xl:text-xs min-[1920px]:text-sm font-semibold text-zinc-300 tracking-tight mb-1.5 truncate">Prompt Processing / Prefill Throughput</div>
                  <div className="grid grid-cols-1 gap-1.5">
                    <LiveWithTotal liveValue={fmtVal(promptTps, formatTps)} liveUnit="tok/s" trend={promptTpsTrend} totalLabel="Processed" total={totalPromptTokens} />
                    <MetricTile label="Avg" value={fmtVal(avgPromptTps, formatTps)} unit="tok/s" trend={avgPromptTpsTrend} />
                    <MetricTile label="Per-Req Avg" value={fmtVal(perReqPromptTps, formatTps)} unit="tok/s" trend={perReqPromptTpsTrend} />
                  </div>
                </div>
              }
              back={
                <div className="w-full h-full flex flex-col p-1.5">
                  <div className="text-[10px] font-semibold text-zinc-400 tracking-tight mb-1 shrink-0">Prompt Processing / Prefill Throughput (tok/s)</div>
                  {chartData ? (
                    <div className="flex-1 min-h-0">
                      <ChartWithTimeScale
                        compact
                        hideTooltipLabel
                        bufferSeries={prefillTokenSeries(chartData)}
                        engineEndpoint={engine.endpoint}
                        historyMetrics={THROUGHPUT_PREFILL_HISTORY}
                        unit="tok/s"
                        height="100%"
                      />
                    </div>
                  ) : (
                    <span className="text-zinc-500 text-xs">No data</span>
                  )}
                </div>
              }
            />

            {/* Decode Throughput */}
            <FlipCard
              className="bg-white/[0.02] rounded-md min-w-0"
              front={
                <div className="px-3 py-2.5 2xl:px-4 2xl:py-3">
                  <div className="text-[11px] 2xl:text-xs min-[1920px]:text-sm font-semibold text-zinc-300 tracking-tight mb-1.5 truncate">Token Generation / Decode Throughput</div>
                  <div className="grid grid-cols-1 gap-1.5">
                    <LiveWithTotal liveValue={fmtVal(tps, formatTps)} liveUnit="tok/s" trend={tpsTrend} totalLabel="Generated" total={totalGenerationTokens} />
                    <MetricTile label="Avg" value={fmtVal(avgTps, formatTps)} unit="tok/s" trend={avgTpsTrend} />
                    <MetricTile label="Per-Req Avg" value={fmtVal(perReqTps, formatTps)} unit="tok/s" trend={perReqTpsTrend} />
                  </div>
                </div>
              }
              back={
                <div className="w-full h-full flex flex-col p-1.5">
                  <div className="text-[10px] font-semibold text-zinc-400 tracking-tight mb-1 shrink-0">Token Generation / Decode Throughput (tok/s)</div>
                  {chartData ? (
                    <div className="flex-1 min-h-0">
                      <ChartWithTimeScale
                        compact
                        hideTooltipLabel
                        bufferSeries={decodeTokenSeries(chartData)}
                        engineEndpoint={engine.endpoint}
                        historyMetrics={THROUGHPUT_DECODE_HISTORY}
                        unit="tok/s"
                        height="100%"
                      />
                    </div>
                  ) : (
                    <span className="text-zinc-500 text-xs">No data</span>
                  )}
                </div>
              }
            />

            {/* Latency */}
            <FlipCard
              className="bg-white/[0.02] rounded-md min-w-0"
              front={
                <div className="px-3 py-2.5 2xl:px-4 2xl:py-3">
                  <div className="text-[11px] 2xl:text-xs min-[1920px]:text-sm font-semibold text-zinc-300 tracking-tight mb-1.5 truncate">{latencyHeading}</div>
                  <div className="grid grid-cols-2 gap-1.5">
                    <MetricTile label="TTFT" value={fmtVal(ttftDisplay, formatTtft)} unit="ms" trend={ttftTrend} invertTrend />
                    <MetricTile label="E2E" value={e2eFmt.value} unit={e2eFmt.unit} trend={e2eTrend} invertTrend />
                    <MetricTile label="Queue" value={fmtVal(queueTime, formatTtft)} unit="ms" trend={queueTrend} invertTrend />
                    <MetricTile label="ITL" value={fmtVal(itlDisplay, formatTtft)} unit="ms" trend={itlTrend} invertTrend />
                    <MetricTile label="TPOT" value={fmtVal(tpotDisplay, formatTtft)} unit="ms" trend={tpotTrend} invertTrend />
                    <MetricTile label="Batch" value={batchSize !== null ? batchSize.toFixed(1) : '--'} unit="/step" trend={batchTrend} />
                  </div>
                </div>
              }
              back={
                <div className="w-full h-full flex flex-col p-1.5">
                  <div className="text-[10px] font-semibold text-zinc-400 tracking-tight mb-1 shrink-0">{latencyHeading} (ms)</div>
                  {chartData ? (
                    <div className="flex-1 min-h-0">
                      <ChartWithTimeScale
                        compact
                        hideTooltipLabel
                        bufferSeries={[
                          { data: ttftSeries, label: 'TTFT', color: '#f59e0b', axis: 'left' },
                          { data: chartData.queueTime, label: 'Queue', color: '#8b5cf6', axis: 'right' },
                          { data: itlSeries, label: 'ITL', color: '#14b8a6', axis: 'right' },
                          { data: tpotSeries, label: 'TPOT', color: '#ec4899', axis: 'right' },
                        ]}
                        engineEndpoint={engine.endpoint}
                        historyMetrics={LATENCY_HISTORY}
                        unit="ms"
                        height="100%"
                      />
                    </div>
                  ) : (
                    <span className="text-zinc-500 text-xs">No data</span>
                  )}
                </div>
              }
            />

            {/* SLO Goodput */}
            <FlipCard
              className="bg-white/[0.02] rounded-md min-w-0"
              front={
                <div className="px-3 py-2.5 2xl:px-4 2xl:py-3">
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <div className="text-[11px] 2xl:text-xs min-[1920px]:text-sm font-semibold text-zinc-300 tracking-tight truncate">SLO Goodput</div>
                    <SloSettingsControl
                      thresholds={slo}
                      isCustomized={sloCustomized}
                      disabled={modelName === null}
                      onChange={setSlo}
                      onReset={resetSlo}
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    <div className="col-span-2"><GoodputTile label="Combined" pct={overallGoodput} emphasize /></div>
                    <GoodputTile label={`TTFT ≤ ${slo.ttftMs}ms`} pct={ttftGoodput} />
                    <GoodputTile label={`ITL ≤ ${slo.itlMs}ms`} pct={itlGoodput} />
                    <GoodputTile label={`TPOT ≤ ${slo.tpotMs}ms`} pct={tpotGoodput} />
                    <GoodputTile label={`E2E ≤ ${formatE2eLabel(slo.e2eMs)}`} pct={e2eGoodput} />
                  </div>
                </div>
              }
              back={
                <div className="w-full h-full flex flex-col p-1.5">
                  <div className="text-[10px] font-semibold text-zinc-400 tracking-tight mb-1 shrink-0">E2E Latency (s)</div>
                  {chartData ? (
                    <div className="flex-1 min-h-0">
                      <ChartWithTimeScale
                        compact
                        hideTooltipLabel
                        seriesLabel="E2E Latency"
                        bufferData={e2eSeries.map(p => ({ ...p, value: p.value / 1000 }))}
                        engineEndpoint={engine.endpoint}
                        historyMetrics={E2E_HISTORY}
                        seedValueMap={(v) => v / 1000}
                        unit="s"
                        height="100%"
                      />
                    </div>
                  ) : (
                    <span className="text-zinc-500 text-xs">No data</span>
                  )}
                </div>
              }
            />

            {/* Requests */}
            <FlipCard
              className="bg-white/[0.02] rounded-md min-w-0"
              front={
                <div className="px-3 py-2.5 2xl:px-4 2xl:py-3">
                  <div className="text-[11px] 2xl:text-xs min-[1920px]:text-sm font-semibold text-zinc-300 tracking-tight mb-1.5 truncate">Requests</div>
                  <div className="grid grid-cols-2 gap-1.5">
                    <MetricTile label="Active" value={fmtInt(activeReqs)} />
                    <MetricTile label="Queued" value={fmtInt(queuedReqs)} />
                    <MetricTile label="Total" value={fmtInt(totalReqs)} />
                    {swappedReqs !== null && swappedReqs > 0 && (
                      <MetricTile label="Swapped" value={fmtInt(swappedReqs)} warn />
                    )}
                    {preemptions !== null && preemptions > 0 && (
                      <MetricTile label="Preempt" value={fmtInt(preemptions)} warn />
                    )}
                  </div>
                </div>
              }
              back={
                <div className="w-full h-full flex flex-col p-1.5">
                  <div className="text-[10px] font-semibold text-zinc-400 tracking-tight mb-1 shrink-0">Requests</div>
                  {chartData ? (
                    <div className="flex-1 min-h-0">
                      <ChartWithTimeScale
                        compact
                        hideTooltipLabel
                        bufferSeries={[
                          { data: chartData.activeRequests, label: 'Active', color: '#76B900', axis: 'left' },
                          { data: chartData.queuedRequests, label: 'Queued', color: '#f59e0b', axis: 'left' },
                          { data: chartData.totalRequests, label: 'Total', color: '#3b82f6', axis: 'right' },
                          // Completions: per-second requests finished. LIVE =
                          // differenced cumulative counter (negatives clamped to
                          // 0); HISTORY = the total_requests delta column, mapped
                          // directly via REQUESTS_HISTORY.
                          { data: chartData.completions, label: 'Completions', color: '#a78bfa', axis: 'right', dash: true },
                        ]}
                        engineEndpoint={engine.endpoint}
                        historyMetrics={REQUESTS_HISTORY}
                        unit=""
                        height="100%"
                      />
                    </div>
                  ) : (
                    <span className="text-zinc-500 text-xs">No data</span>
                  )}
                </div>
              }
            />

            {/* Cache & Speculative Decoding */}
            <FlipCard
              className="bg-white/[0.02] rounded-md min-w-0"
              front={
                <div className="px-3 py-2.5 2xl:px-4 2xl:py-3">
                  <div className="text-[11px] 2xl:text-xs min-[1920px]:text-sm font-semibold text-zinc-300 tracking-tight mb-1.5 truncate">Cache & Speculative Decoding</div>
                  <div className="grid grid-cols-2 gap-1.5">
                    <div className="flex flex-col gap-0.5 min-w-0">
                      <span className="text-[10px] font-medium text-zinc-400 uppercase tracking-wider truncate">KV Cache</span>
                      <div className="flex items-baseline">
                        <span className="text-lg xl:text-xl 2xl:text-2xl min-[1920px]:text-3xl min-[2560px]:text-4xl font-bold text-zinc-100 font-mono tabular-nums leading-none">
                          {kvPercent !== null ? Math.round(kvPercent) : '--'}
                        </span>
                        <span className="text-xs text-zinc-500 ml-1">%</span>
                        <TrendArrow trend={kvTrend} invertColor />
                      </div>
                      {kvPercent !== null && <KvBar percent={kvPercent} />}
                    </div>
                    <MetricTile label="Prefix Hit" value={prefixCacheHit !== null ? `${Math.round(prefixCacheHit)}` : '--'} unit="%" />
                  </div>
                  <div className="flex flex-col gap-0.5 mt-2 pt-2 border-t border-white/[0.04] min-w-0">
                    <span className="text-[10px] 2xl:text-xs min-[1920px]:text-sm font-medium text-zinc-400 uppercase tracking-wider truncate">
                      Prefix Queries
                    </span>
                    <AnimatedCounter
                      value={prefixCacheQueries}
                      format={formatCompactTokens}
                      className="text-lg xl:text-xl 2xl:text-2xl min-[1920px]:text-3xl min-[2560px]:text-4xl font-bold text-zinc-100 font-mono tabular-nums leading-none"
                    />
                  </div>
                  {hasSpecDecode && (
                    <SpecDecodeSection
                      acceptanceRate={specAcceptanceRate}
                      acceptanceRateLive={specAcceptanceRateLive}
                      meanAcceptanceLength={specMeanAcceptanceLength}
                      acceptedTokens={specAcceptedTokens}
                      draftTokens={specDraftTokens}
                    />
                  )}
                </div>
              }
              back={
                <div className="w-full h-full flex flex-col p-1.5">
                  <div className="text-[10px] font-semibold text-zinc-400 tracking-tight mb-1 shrink-0">Cache (%)</div>
                  {chartData ? (
                    <div className="flex-1 min-h-0">
                      <ChartWithTimeScale
                        compact
                        hideTooltipLabel
                        bufferSeries={[
                          { data: chartData.kv, label: 'KV Cache', color: '#76B900' },
                          { data: chartData.prefixCacheHit, label: 'Prefix Hit', color: '#3b82f6' },
                          { data: chartData.tar, label: 'TAR', color: '#eab308' },
                        ]}
                        engineEndpoint={engine.endpoint}
                        historyMetrics={CACHE_HISTORY}
                        yDomain={[0, 100]}
                        unit="%"
                        height="100%"
                      />
                    </div>
                  ) : (
                    <span className="text-zinc-500 text-xs">No data</span>
                  )}
                </div>
              }
            />
          </div>

          {/* ── Charts sit directly under the metric grid, aligned to the same 6-col layout ── */}
          {/* Chart columns mirror metric-card columns:
           *   1 Prefill · 2 Decode · 3 Latency · 4 SLO Goodput · 5 Requests · 6 Cache
           * E2E sits under SLO Goodput (col 4); Requests under col 5; KV under Cache (col 6). */}
          {showCharts && !collapseCharts && chartData && (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 pt-1">
              <ChartWithTimeScale
                title="Prefill Throughput (tok/s)"
                hideTooltipLabel
                bufferSeries={prefillTokenSeries(chartData)}
                engineEndpoint={engine.endpoint}
                historyMetrics={THROUGHPUT_PREFILL_HISTORY}
                unit="tok/s"
                height="clamp(72px, 13vh, 200px)"
                requests={requestSpans}
              />
              <ChartWithTimeScale
                title="Decode Throughput (tok/s)"
                hideTooltipLabel
                bufferSeries={decodeTokenSeries(chartData)}
                engineEndpoint={engine.endpoint}
                historyMetrics={THROUGHPUT_DECODE_HISTORY}
                unit="tok/s"
                height="clamp(72px, 13vh, 200px)"
                requests={requestSpans}
              />
              <ChartWithTimeScale
                title={`Latency (ms) · ${latencyModeLabel(latencyMode)}`}
                hideTooltipLabel
                bufferSeries={[
                  { data: ttftSeries, label: 'TTFT', color: '#f59e0b', axis: 'left' },
                  { data: chartData.queueTime, label: 'Queue', color: '#8b5cf6', axis: 'right' },
                  { data: itlSeries, label: 'ITL', color: '#14b8a6', axis: 'right' },
                  { data: tpotSeries, label: 'TPOT', color: '#ec4899', axis: 'right' },
                ]}
                engineEndpoint={engine.endpoint}
                historyMetrics={LATENCY_HISTORY}
                unit="ms"
                height="clamp(72px, 13vh, 200px)"
                requests={requestSpans}
              />
              <ChartWithTimeScale
                title={`E2E Latency (s) · ${latencyModeLabel(latencyMode)}`}
                hideTooltipLabel
                seriesLabel="E2E Latency"
                bufferData={e2eSeries.map(p => ({ ...p, value: p.value / 1000 }))}
                engineEndpoint={engine.endpoint}
                historyMetrics={E2E_HISTORY}
                seedValueMap={(v) => v / 1000}
                unit="s"
                height="clamp(72px, 13vh, 200px)"
                requests={requestSpans}
              />
              <ChartWithTimeScale
                title="Requests"
                hideTooltipLabel
                bufferSeries={[
                  { data: chartData.activeRequests, label: 'Active', color: '#76B900', axis: 'left' },
                  { data: chartData.queuedRequests, label: 'Queued', color: '#f59e0b', axis: 'left' },
                  { data: chartData.totalRequests, label: 'Total', color: '#3b82f6', axis: 'right' },
                ]}
                engineEndpoint={engine.endpoint}
                historyMetrics={REQUESTS_HISTORY}
                unit=""
                height="clamp(72px, 13vh, 200px)"
                requests={requestSpans}
              />
              <ChartWithTimeScale
                title="Cache (%)"
                hideTooltipLabel
                bufferSeries={[
                  { data: chartData.kv, label: 'KV Cache', color: '#76B900' },
                  { data: chartData.prefixCacheHit, label: 'Prefix Hit', color: '#3b82f6' },
                  { data: chartData.tar, label: 'TAR', color: '#eab308' },
                ]}
                engineEndpoint={engine.endpoint}
                historyMetrics={CACHE_HISTORY}
                yDomain={[0, 100]}
                unit="%"
                height="clamp(72px, 13vh, 200px)"
              />
            </div>
          )}
        </>
      )}
    </div>
  )
}
