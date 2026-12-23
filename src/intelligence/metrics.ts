import { DAY_MS, type HistoryPoint, type PoolMetrics } from './types'

export function mean(values: number[]): number {
  return values.reduce((sum, v) => sum + v, 0) / values.length
}

/** Sample standard deviation, or null with fewer than two values. */
export function stdev(values: number[]): number | null {
  if (values.length < 2) return null
  const m = mean(values)
  return Math.sqrt(values.reduce((sum, v) => sum + (v - m) ** 2, 0) / (values.length - 1))
}

export const clamp01 = (value: number): number => Math.min(1, Math.max(0, value))

/** Index of the last point with `t <= asOf`, or -1. The history must be sorted by time. */
export function lastIndexAtOrBefore(history: readonly HistoryPoint[], asOf: number): number {
  let low = 0
  let high = history.length - 1
  let found = -1
  while (low <= high) {
    const mid = (low + high) >> 1
    if (history[mid].t <= asOf) {
      found = mid
      low = mid + 1
    } else {
      high = mid - 1
    }
  }
  return found
}

/** Points in the window `(asOf - days, asOf]`. Only information available at `asOf` is used. */
function windowEndingAt(history: readonly HistoryPoint[], end: number, asOf: number, days: number): HistoryPoint[] {
  const out: HistoryPoint[] = []
  const from = asOf - days * DAY_MS
  for (let i = end; i >= 0 && history[i].t > from; i -= 1) out.push(history[i])
  return out.reverse()
}

const sustainable = (p: HistoryPoint): number => {
  const reward = p.apyReward ?? 0
  const base = p.apyBase ?? Math.max(0, p.apy - reward)
  return base + 0.5 * reward
}

/** Log-scale liquidity score: $1M gives 0 and $1B gives 1. */
export const liquidityFromTvl = (tvlUsd: number): number => clamp01((Math.log10(Math.max(tvlUsd, 1)) - 6) / 3)

/**
 * Computes every indicator from the observations at or before `asOf`. Nothing after `asOf` is read, so the same
 * function serves the live dashboard and the backtest without look-ahead bias.
 * Returns undefined when the pool has no observation at or before `asOf` in the last 7 days.
 */
export function computeMetrics(history: readonly HistoryPoint[], asOf: number): PoolMetrics | undefined {
  const end = lastIndexAtOrBefore(history, asOf)
  if (end < 0) return undefined
  const latest = history[end]
  if (asOf - latest.t > 7 * DAY_MS) return undefined

  const w7 = windowEndingAt(history, end, asOf, 7)
  const w30 = windowEndingAt(history, end, asOf, 30)
  const w90 = windowEndingAt(history, end, asOf, 90)

  const avgOf = (points: HistoryPoint[], minCount: number): number | null =>
    points.length >= minCount ? mean(points.map((p) => p.apy)) : null

  let tvlChange30: number | null = null
  let tvlDrawdown30: number | null = null
  let tvlStability: number | null = null
  let rewardDependency: number | null = null
  let volatility30: number | null = null
  let sustainableAvg30: number | null = null

  if (w30.length >= 18) {
    volatility30 = stdev(w30.map((p) => p.apy))
    sustainableAvg30 = mean(w30.map(sustainable))
    const tvls = w30.map((p) => p.tvlUsd)
    const first = tvls[0]
    tvlChange30 = first > 0 ? tvls[tvls.length - 1] / first - 1 : null
    let peak = tvls[0]
    let drawdown = 0
    for (const tvl of tvls) {
      peak = Math.max(peak, tvl)
      if (peak > 0) drawdown = Math.max(drawdown, (peak - tvl) / peak)
    }
    tvlDrawdown30 = drawdown
    const sd = stdev(tvls)
    const cv = sd !== null && mean(tvls) > 0 ? sd / mean(tvls) : 0
    // Instability is the worse of "fell 40% from its peak" and "varied by 50% around its mean".
    tvlStability = 1 - clamp01(Math.max(drawdown / 0.4, cv / 0.5))
    const totalApy = w30.reduce((sum, p) => sum + p.apy, 0)
    const totalReward = w30.reduce((sum, p) => sum + (p.apyReward ?? 0), 0)
    rewardDependency = totalApy > 0 ? clamp01(totalReward / totalApy) : 0
  }

  const days90 = new Set(w90.map((p) => p.t)).size
  return {
    points: w90.length,
    completeness: Math.min(1, days90 / 90),
    currentApy: latest.apy,
    currentBase: latest.apyBase ?? Math.max(0, latest.apy - (latest.apyReward ?? 0)),
    avg7: avgOf(w7, 4),
    avg30: avgOf(w30, 18),
    avg90: avgOf(w90, 54),
    volatility30,
    tvlChange30,
    tvlDrawdown30,
    tvlStability,
    rewardDependency,
    liquidityScore: liquidityFromTvl(latest.tvlUsd),
    sustainableApy: sustainable(latest),
    sustainableAvg30,
    tvlUsd: latest.tvlUsd,
    asOf: latest.t,
  }
}

/** Effective daily return for an annual APY in percent. */
export const dailyReturn = (apyPercent: number): number => Math.pow(1 + apyPercent / 100, 1 / 365) - 1
