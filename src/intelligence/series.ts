import type { PoolAnalysis } from './analysis'
import type { Allocation } from './optimizer'
import { DAY_MS, type ProtocolFamily } from './types'

export interface DailyPoint {
  t: number
  v: number
}

export const RANGES = [
  { id: '7D', days: 7 },
  { id: '30D', days: 30 },
  { id: '90D', days: 90 },
  { id: '180D', days: 180 },
  { id: '1Y', days: 365 },
] as const

/** TVL-weighted mean APY per day over the pools that have an observation that day. Days with no pool are skipped. */
export function weightedApySeries(pools: PoolAnalysis[], days: number, now = Date.now()): DailyPoint[] {
  const from = now - days * DAY_MS
  const sums = new Map<number, { apyTvl: number; tvl: number }>()
  for (const a of pools) {
    for (const p of a.history) {
      if (p.t < from || p.tvlUsd <= 0) continue
      const cell = sums.get(p.t) ?? { apyTvl: 0, tvl: 0 }
      cell.apyTvl += p.apy * p.tvlUsd
      cell.tvl += p.tvlUsd
      sums.set(p.t, cell)
    }
  }
  return [...sums].sort((a, b) => a[0] - b[0]).map(([t, c]) => ({ t, v: c.apyTvl / c.tvl }))
}

export function familySeries(analyses: PoolAnalysis[], families: ProtocolFamily[], days: number): DailyPoint[] {
  return weightedApySeries(analyses.filter((a) => a.eligible && families.includes(a.pool.family)), days)
}

/**
 * Today's strategy allocation applied to each past day's APY. It shows how the allocation would have yielded,
 * it is not a backtest: the allocation itself uses today's information.
 */
export function strategySeries(analyses: PoolAnalysis[], allocations: Allocation[], days: number, now = Date.now()): DailyPoint[] {
  const from = now - days * DAY_MS
  const byId = new Map(analyses.map((a) => [a.pool.id, a]))
  const sums = new Map<number, { apy: number; weight: number }>()
  for (const alloc of allocations) {
    const a = byId.get(alloc.pool.id)
    if (!a) continue
    for (const p of a.history) {
      if (p.t < from) continue
      const cell = sums.get(p.t) ?? { apy: 0, weight: 0 }
      cell.apy += alloc.weight * p.apy
      cell.weight += alloc.weight
      sums.set(p.t, cell)
    }
  }
  const totalWeight = allocations.reduce((s, a) => s + a.weight, 0)
  // Only days on which every holding has an observation, so the line is not dragged down by missing data.
  return [...sums].filter(([, c]) => c.weight >= totalWeight - 1e-9).sort((a, b) => a[0] - b[0]).map(([t, c]) => ({ t, v: c.apy }))
}
