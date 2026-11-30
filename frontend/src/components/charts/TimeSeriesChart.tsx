import React from 'react'
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  ReferenceLine,
  ReferenceArea,
} from 'recharts'
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
} from '@/components/ui/chart'
import { NVIDIA_THEME } from '@/lib/theme'

export interface DataPoint {
  timestamp: number
  /**
   * `null` only on gap-marker points inserted by `insertGapMarkers`
   * (ChartWithTimeScale, history mode) — real samples always carry a number.
   * Rendered with `connectNulls={false}`, a marker breaks the line so data
   * holes show as gaps instead of being bridged.
   */
  value: number | null
}

export interface ChartSeries {
  data: DataPoint[]
  label: string
  color: string
  /**
   * Axis to plot the series against. Defaults to "left". Set "right" on
   * series with a different magnitude (e.g. ITL ~10ms vs TTFT ~300ms) so
   * each line gets its own y-scale and small variations stay visible.
   */
  axis?: 'left' | 'right'
  /** Render the line dashed (e.g. a derived rate beside its cumulative source). */
  dash?: boolean
}

/** Exactly 3 ticks — start, mid, end (Chris's preference: dense time axes
 * are unreadable). End == "now" when callers pass now-anchored domains.
 * Ranges >= 4h round to the hour (history); shorter ranges stay exact
 * (seconds) so live chart end/ start labels match wall-clock. */
function generateTicks(min: number, max: number): number[] {
  const range = max - min
  const HOUR = 3_600_000
  const round = range >= 4 * HOUR
  return [0, 0.5, 1].map((f) => {
    const raw = min + range * f
    return round ? Math.round(raw / HOUR) * HOUR : Math.round(raw / 1000) * 1000
  })
}

interface TimeSeriesChartProps {
  /** Single-line mode (backward compat) */
  data?: DataPoint[]
  color?: string
  /** Multi-line mode — when provided, `data` and `color` are ignored */
  series?: ChartSeries[]
  events?: Array<{ timestamp: number; type: string; detail: string }>
  requests?: Array<{ start: number; end: number; tps: number; ttft: number }>
  yDomain?: [number, number]
  unit?: string
  /** Pixel number, or any CSS length (`"clamp(80px, 13vh, 120px)"`, etc.). */
  height?: number | string
  title?: string
  /**
   * Explicit tooltip header text. When omitted, the tooltip falls back to
   * Recharts' default behavior (the first series' label).
   */
  tooltipLabel?: string
  /**
   * Hide the tooltip header row entirely. Use when the series labels alone
   * carry enough meaning and a header would just be noise.
   */
  hideTooltipLabel?: boolean
  /**
   * Series label for single-line mode (the tooltip row name). Defaults to
   * `unit`. Multi-line mode uses each series' own `label` instead.
   */
  seriesLabel?: string
  /** Extra classes applied to the outer wrapper (e.g. grid column placement). */
  className?: string
  /**
   * Compact mode for embeds that supply their own title/legend (e.g. FlipCard
   * backs). Suppresses the chart's header band so the plot area can fill the
   * available height. Multi-series legends are also dropped since the host
   * renders its own label row.
   */
  compact?: boolean
  /**
   * Maximum data points to render. Data exceeding this is evenly
   * downsampled across the full time range. Defaults to 60 (buffer mode).
   * Set higher for history views (e.g. 360 for 1h at 10s resolution).
   */
  maxPoints?: number
  /**
   /**
    * Explicit x-axis domain as [min, max] timestamps in ms. When provided,
    * the chart x-axis spans exactly this range regardless of data point
    * distribution. Used in history mode so all charts share the same time
    * range (e.g. 24h: [now-86400000, now]).
    */
   timeDomain?: [number, number]
   /** Pad data to maxPoints for smooth CSS path transitions (buffer mode).
   * When false (history mode), data is rendered as-is (only downsampled if
   * exceeding maxPoints). Defaults to true for backward compatibility.
   */
  pad?: boolean
}

function formatTime(timestamp: number): string {
  const d = new Date(timestamp)
  // Determine if we're showing a wide range (>1h) by checking if the
  // timestamp is at a round hour (our history ticks are hour-rounded).
  // For live buffer mode, ticks have seconds — show them.
  const hasSeconds = d.getSeconds() !== 0
  if (hasSeconds) {
    return d.toLocaleTimeString('en-GB', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    })
  }
  return d.toLocaleTimeString('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
}

function eventStrokeColor(type: string): string {
  if (type === 'thermal' || type === 'xid') return NVIDIA_THEME.critical
  return NVIDIA_THEME.warning
}

// Pad data to a fixed number of points so the SVG path always has the same
// number of commands, enabling smooth CSS `d` transitions between frames.
const CHART_POINTS = 60

export function padData(data: DataPoint[], maxPoints = CHART_POINTS, pad = true): DataPoint[] {
  if (data.length === 0) return []

  // Downsample when exceeding maxPoints (always useful)
  if (data.length > maxPoints) {
    const stride = Math.ceil(data.length / maxPoints)
    const sampled: DataPoint[] = []
    for (let i = 0; i < data.length; i += stride) {
      sampled.push(data[i])
    }
    if (sampled[sampled.length - 1] !== data[data.length - 1]) {
      sampled.push(data[data.length - 1])
    }
    // Stride sampling can skip gap-marker nulls; a dropped marker would put
    // the samples on both sides of a hole adjacent again and re-bridge the
    // very gap the marker exists to break. Re-add every skipped null —
    // buffer-mode data never contains nulls, so live charts are unaffected.
    if (data.some((p) => p.value === null)) {
      const picked = new Set(sampled)
      for (const p of data) {
        if (p.value === null && !picked.has(p)) sampled.push(p)
      }
      sampled.sort((a, b) => a.timestamp - b.timestamp)
    }
    return sampled
  }

  // Pad only in buffer mode (live streaming needs fixed point count for
  // smooth CSS path transitions). In history mode, render data as-is so
  // the x-axis reflects the actual time range, not padded with fake points.
  if (pad && data.length < maxPoints) {
    const first = data[0]
    const interval = data.length > 1 ? data[1].timestamp - data[0].timestamp : 1000
    const padding = Array.from(
      { length: maxPoints - data.length },
      (_, i) => ({
        timestamp: first.timestamp - (maxPoints - data.length - i) * interval,
        value: first.value,
      }),
    )
    return [...padding, ...data]
  }

  return data
}

/**
 * Merge multiple series into a single array keyed by timestamp.
 * Each entry has `timestamp` plus one field per series index: `s0`, `s1`, ...
 */
/** One merged chart row: a timestamp plus one value per series (`s0`, `s1`, …). */
type MergedRow = { timestamp: number } & Record<string, number | null>

export function mergeSeries(
  seriesList: ChartSeries[],
  maxPoints = CHART_POINTS,
  pad = true,
): MergedRow[] {
  // Pad each series individually
  const paddedAll = seriesList.map((s) => padData(s.data, maxPoints, pad))

  // Build a map of timestamp → merged row
  const map = new Map<number, MergedRow>()
  for (let si = 0; si < paddedAll.length; si++) {
    for (const pt of paddedAll[si]) {
      let row = map.get(pt.timestamp)
      if (!row) {
        row = { timestamp: pt.timestamp }
        map.set(pt.timestamp, row)
      }
      // Real values win over gap markers at the same timestamp (markers are
      // inserted at a real point's timestamp and must never blank it out).
      if (pt.value !== null || row[`s${si}`] === undefined) {
        row[`s${si}`] = pt.value
      }
    }
  }

  return Array.from(map.values()).sort((a, b) => a.timestamp - b.timestamp)
}

export const TimeSeriesChart = React.memo(function TimeSeriesChart({
  data,
  series,
  events,
  requests,
  color,
  yDomain,
  unit,
  height = 160,
  title,
  tooltipLabel,
  hideTooltipLabel = false,
  seriesLabel,
  className,
  compact = false,
  maxPoints = CHART_POINTS,
  pad = true,
  timeDomain,
}: TimeSeriesChartProps) {
  const isMulti = series && series.length > 0

  // Build chart config and data depending on mode
  let chartData: MergedRow[]
  let chartConfig: Record<string, { label: string; color: string }>
  let lineKeys: Array<{ key: string; color: string; axis: 'left' | 'right'; dash: boolean }>

  if (isMulti) {
    chartData = mergeSeries(series, maxPoints, pad)
    chartConfig = {}
    lineKeys = []
    for (let i = 0; i < series.length; i++) {
      const key = `s${i}`
      chartConfig[key] = { label: series[i].label, color: series[i].color }
      lineKeys.push({ key, color: series[i].color, axis: series[i].axis ?? 'left', dash: series[i].dash ?? false })
    }
  } else {
    const lineColor = color ?? NVIDIA_THEME.chartLine
    const paddedData = padData(data ?? [], maxPoints, pad)
    chartData = paddedData.map((d) => ({ timestamp: d.timestamp, value: d.value }))
    chartConfig = { value: { label: seriesLabel ?? unit ?? '', color: lineColor } }
    lineKeys = [{ key: 'value', color: lineColor, axis: 'left', dash: false }]
  }
  const hasRightAxis = lineKeys.some((l) => l.axis === 'right')
  // Tight y-axis width so the plot area sits close to the card's left
  // edge — keeps chart lines roughly aligned with the title/legend above.
  const Y_AXIS_WIDTH = 32

  return (
    <div className={className}>
      {/* Reserve a fixed header band so charts with wrapping multi-series
          legends (Prefill / Decode / Latency) line up with single-title
          charts (KV / E2E) along the bottom. Legend always sits on its own
          line below the title for consistent layout across charts.
          Dropped entirely in `compact` mode (FlipCard backs supply their own
          header/legend), so the plot area fills the available height. */}
      {!compact && (
        <div className="flex flex-col gap-1 mb-1 min-h-[2.25rem]">
          {title && (
            <h3 className="text-xs font-medium text-zinc-500">{title}</h3>
          )}
          {isMulti && (
            <div className="flex items-center gap-3 flex-wrap">
              {series.map((s, i) => (
                <div key={i} className="flex items-center gap-1.5">
                  <span
                    className="inline-block w-2.5 h-[2px] rounded-full"
                    style={
                      s.dash
                        ? {
                            // Dashed swatch: hollow dash on transparent bg.
                            width: '12px',
                            height: 0,
                            borderRadius: 0,
                            borderTop: `2px dashed ${s.color}`,
                            backgroundColor: 'transparent',
                          }
                        : undefined
                    }
                  />
                  <span className="text-[11px] text-zinc-500">{s.label}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
      <ChartContainer
        config={chartConfig}
        style={{ height: typeof height === 'number' ? `${height}px` : height }}
        className="w-full"
      >
        <LineChart data={chartData}>
          <CartesianGrid
            stroke={NVIDIA_THEME.chartGrid}
            strokeDasharray="3 3"
            vertical={false}
          />
          <XAxis
            dataKey="timestamp"
            type="number"
            scale="time"
            domain={timeDomain ?? ['dataMin', 'dataMax']}
            stroke={NVIDIA_THEME.chartAxis}
            fontSize={11}
            tickLine={false}
            axisLine={false}
            tickFormatter={formatTime}
            ticks={timeDomain ? generateTicks(timeDomain[0], timeDomain[1]) : undefined}
            minTickGap={5}
          />
          <YAxis
            yAxisId="left"
            width={Y_AXIS_WIDTH}
            stroke={NVIDIA_THEME.chartAxis}
            fontSize={11}
            tickLine={false}
            axisLine={false}
            domain={yDomain}
          />
          {hasRightAxis && (
            <YAxis
              yAxisId="right"
              width={Y_AXIS_WIDTH}
              orientation="right"
              stroke={NVIDIA_THEME.chartAxis}
              fontSize={11}
              tickLine={false}
              axisLine={false}
            />
          )}
          <ChartTooltip
            content={
              <ChartTooltipContent
                hideLabel={hideTooltipLabel}
                labelFormatter={tooltipLabel ? () => tooltipLabel : undefined}
              />
            }
          />
          {requests?.map((req, i) => (
            <ReferenceArea
              key={`req-${i}`}
              yAxisId="left"
              x1={req.start}
              x2={req.end}
              fill={NVIDIA_THEME.accent}
              fillOpacity={0.15}
            />
          ))}
          {events?.map((evt, i) => (
            <ReferenceLine
              key={`evt-${i}`}
              yAxisId="left"
              x={evt.timestamp}
              stroke={eventStrokeColor(evt.type)}
              strokeDasharray="4 4"
              strokeWidth={2}
              label={{
                value: evt.type.charAt(0).toUpperCase(),
                position: 'top',
                fill: '#fafafa',
                fontSize: 10,
              }}
            />
          ))}
          {lineKeys.map(({ key, color: c, axis, dash: dashed }) => (
            <Line
              key={key}
              yAxisId={axis}
              type="monotone"
              dataKey={key}
              stroke={c}
              strokeWidth={1.5}
              strokeDasharray={dashed ? '4 4' : undefined}
              dot={false}
              isAnimationActive={false}
              // Break the line at null gap markers (history-mode data holes)
              // instead of bridging them. Buffer-mode data has no nulls, so
              // live charts are unaffected.
              connectNulls={false}
            />
          ))}
        </LineChart>
      </ChartContainer>
    </div>
  )
})
