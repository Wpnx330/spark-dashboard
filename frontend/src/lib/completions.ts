/**
 * One per-tick completions point derived from a cumulative request counter.
 */
export interface CompletionPoint {
  timestamp: number
  value: number
}

/**
 * Difference a cumulative counter series (the live `totalRequests` buffer)
 * into per-interval completion counts — the client-side mirror of the
 * backend recorder's `compute_delta` contract.
 *
 * Semantics (mirrors `src/metrics/mod.rs`):
 * - The first sample seeds the baseline and emits 0 (no delta known yet).
 * - The delta is assigned to the LATER timestamp of each pair, matching
 *   when the movement was observed.
 * - A sample that is missing (failed poll) simply extends the next delta,
 *   so the movement during the hole is carried in full.
 * - A counter regression (engine restart) clamps to 0 — never negative.
 *
 * Input must be ascending by timestamp (the WS buffer appends in order).
 * Pure — returns fresh point objects and never mutates the input.
 */
export function diffCumulative(
  points: readonly CompletionPoint[],
): CompletionPoint[] {
  const out: CompletionPoint[] = []
  let prev: number | null = null
  for (const p of points) {
    const value = prev === null ? 0 : Math.max(p.value - prev, 0)
    out.push({ timestamp: p.timestamp, value })
    prev = p.value
  }
  return out
}
