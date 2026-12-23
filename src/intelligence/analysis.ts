import { assessPool, type RiskAssessment } from './guardian'
import type { MarketState } from './market'
import { computeMetrics } from './metrics'
import { exclusionReasons, MAX_ELIGIBLE_APY } from './optimizer'
import type { HistoryPoint, MarketPool, PoolMetrics } from './types'

export interface PoolAnalysis {
  pool: MarketPool
  history: HistoryPoint[]
  historyStatus: 'loading' | 'ready' | 'error' | 'none'
  metrics?: PoolMetrics
  risk: RiskAssessment
  /** Empty when the pool passes every check; otherwise the reasons it is excluded. */
  exclusions: string[]
  eligible: boolean
}

/** Metrics and risk for every pool, using the history that has loaded so far. */
export function analyzePools(state: MarketState, asOf = Date.now()): PoolAnalysis[] {
  const pools = state.payload?.pools ?? []
  return pools.map((pool) => {
    const entry = state.histories[pool.id]
    const history = entry?.status === 'ready' ? entry.points : []
    const metrics = history.length > 0 ? computeMetrics(history, asOf) : undefined
    const exclusions = entry?.status === 'ready' ? exclusionReasons(pool, metrics, true) : ['History not loaded']
    return {
      pool,
      history,
      historyStatus: entry ? entry.status : 'none',
      metrics,
      risk: assessPool(metrics),
      exclusions,
      eligible: exclusions.length === 0,
    }
  })
}

export interface MarketSummary {
  totalTvl: number
  /** TVL-weighted mean of the current APY over pools below the extreme-APY limit. */
  averageApy: number | null
  /** Pool counted in the average. */
  averageCount: number
  /** Best sustainable APY among pools that pass every check, or null while histories load. */
  bestEligible: PoolAnalysis | null
  eligibleCount: number
  loadedHistories: number
  totalPools: number
}

export function summarizeMarket(analyses: PoolAnalysis[]): MarketSummary {
  const totalTvl = analyses.reduce((sum, a) => sum + a.pool.tvlUsd, 0)
  const counted = analyses.filter((a) => a.pool.apy <= MAX_ELIGIBLE_APY && !a.pool.outlier)
  const countedTvl = counted.reduce((sum, a) => sum + a.pool.tvlUsd, 0)
  const averageApy = countedTvl > 0 ? counted.reduce((sum, a) => sum + a.pool.apy * a.pool.tvlUsd, 0) / countedTvl : null
  const eligible = analyses.filter((a) => a.eligible && a.metrics)
  const bestEligible = eligible.length ? eligible.reduce((a, b) => ((b.metrics?.sustainableApy ?? 0) > (a.metrics?.sustainableApy ?? 0) ? b : a)) : null
  return {
    totalTvl,
    averageApy,
    averageCount: counted.length,
    bestEligible,
    eligibleCount: eligible.length,
    loadedHistories: analyses.filter((a) => a.historyStatus === 'ready').length,
    totalPools: analyses.length,
  }
}
