import { useMemo } from 'react'
import { analyzePools, summarizeMarket } from './analysis'
import { generateInsights } from './insights'
import { useMarket } from './market'
import { buildStrategy, DEFAULT_PARAMS, type Candidate } from './optimizer'

/** Market state plus everything derived from it. Recomputed only when new data arrives. */
export function useAnalysis() {
  const market = useMarket()
  return useMemo(() => {
    // Anchored to when the data arrived, not to the clock, so the same data always gives the same answer.
    const now = market.receivedAt ?? market.payload?.updatedAt ?? 0
    const analyses = analyzePools(market, now)
    const summary = summarizeMarket(analyses)
    const candidates: Candidate[] = analyses.filter((a) => a.historyStatus === 'ready' && a.history.length > 0).map((a) => ({ pool: a.pool, history: a.history }))
    const insights = generateInsights(analyses)
    const defaultStrategy = candidates.length >= 2 ? buildStrategy(candidates, DEFAULT_PARAMS, now) : undefined
    return { market, analyses, summary, candidates, insights, defaultStrategy, now }
    // market.version changes on every update to the store.
  }, [market])
}
