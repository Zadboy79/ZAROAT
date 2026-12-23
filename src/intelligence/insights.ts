import type { PoolAnalysis } from './analysis'
import { mean } from './metrics'
import { PROTOCOL_LABELS, type ProtocolFamily } from './types'

export interface Insight {
  id: string
  tone: 'positive' | 'watch' | 'info'
  title: string
  detail: string
  /** The numbers behind the statement, so it can be checked. */
  evidence: string[]
}

const label = (a: PoolAnalysis) => `${PROTOCOL_LABELS[a.pool.family]} ${a.pool.symbol} on ${a.pool.chain}`
const usd = (n: number) => (n >= 1e9 ? `$${(n / 1e9).toFixed(2)}B` : `$${(n / 1e6).toFixed(1)}M`)

function weightedMean(values: { v: number; w: number }[]): number {
  const total = values.reduce((s, x) => s + x.w, 0)
  return total > 0 ? values.reduce((s, x) => s + x.v * x.w, 0) / total : 0
}

/**
 * Turns the fetched numbers into observations. Every insight is produced by a rule that checks the data first;
 * if a rule's condition is not met, nothing is said about it.
 */
export function generateInsights(analyses: PoolAnalysis[]): Insight[] {
  const out: Insight[] = []
  const usable = analyses.filter((a) => a.eligible && a.metrics && a.metrics.avg30 !== null && a.metrics.volatility30 !== null)
  if (usable.length === 0) return out

  // 1. Compare protocol families on yield and volatility, weighted by TVL.
  const byFamily = new Map<ProtocolFamily, PoolAnalysis[]>()
  for (const a of usable) byFamily.set(a.pool.family, [...(byFamily.get(a.pool.family) ?? []), a])
  const stats = [...byFamily].map(([family, list]) => ({
    family,
    n: list.length,
    apy: weightedMean(list.map((a) => ({ v: a.metrics?.avg30 ?? 0, w: a.pool.tvlUsd }))),
    vol: weightedMean(list.map((a) => ({ v: a.metrics?.volatility30 ?? 0, w: a.pool.tvlUsd }))),
    tvl: list.reduce((s, a) => s + a.pool.tvlUsd, 0),
  }))
  const aave = stats.find((s) => s.family === 'aave-v3')
  const morpho = stats.find((s) => s.family === 'morpho')
  if (aave && morpho) {
    const higher = morpho.apy > aave.apy ? morpho : aave
    const lower = higher === morpho ? aave : morpho
    const moreVolatile = higher.vol > lower.vol * 1.25 && higher.vol - lower.vol > 0.05
    const evidence = [
      `${PROTOCOL_LABELS[higher.family]}: ${higher.apy.toFixed(2)}% 30d APY, ${higher.vol.toFixed(2)} pp volatility (${higher.n} pools)`,
      `${PROTOCOL_LABELS[lower.family]}: ${lower.apy.toFixed(2)}% 30d APY, ${lower.vol.toFixed(2)} pp volatility (${lower.n} pools)`,
    ]
    if (Math.abs(morpho.apy - aave.apy) >= 0.15) {
      out.push({
        id: 'aave-vs-morpho',
        tone: moreVolatile ? 'watch' : 'info',
        title: `${PROTOCOL_LABELS[higher.family]} yields more than ${PROTOCOL_LABELS[lower.family]} on a 30-day average`,
        detail: moreVolatile
          ? `${PROTOCOL_LABELS[higher.family]} pays a higher USDC yield, but its 30-day APY volatility is also higher. Splitting capital across both can reduce exposure to yield swings.`
          : `${PROTOCOL_LABELS[higher.family]} pays more without a clearly higher 30-day APY volatility in this data.`,
        evidence,
      })
    }
  }

  // 2. Reward-driven yields.
  const rewardHeavy = usable.filter((a) => (a.metrics?.rewardDependency ?? 0) >= 0.5).sort((a, b) => b.pool.tvlUsd - a.pool.tvlUsd)
  if (rewardHeavy.length > 0) {
    out.push({
      id: 'reward-dependency',
      tone: 'watch',
      title: `${rewardHeavy.length} pool${rewardHeavy.length === 1 ? ' earns' : 's earn'} at least half of ${rewardHeavy.length === 1 ? 'its' : 'their'} APY from incentive rewards`,
      detail: 'Reward APY depends on token incentives that can end. The optimizer counts only half of reward APY as sustainable.',
      evidence: rewardHeavy.slice(0, 3).map((a) => `${label(a)}: ${((a.metrics?.rewardDependency ?? 0) * 100).toFixed(0)}% from rewards, ${a.pool.apy.toFixed(2)}% APY`),
    })
  }

  // 3. TVL leaving large pools.
  const shrinking = usable.filter((a) => (a.metrics?.tvlChange30 ?? 0) <= -0.1 && a.pool.tvlUsd >= 5e6).sort((a, b) => (a.metrics?.tvlChange30 ?? 0) - (b.metrics?.tvlChange30 ?? 0))
  if (shrinking.length > 0) {
    out.push({
      id: 'tvl-decline',
      tone: 'watch',
      title: `TVL fell 10% or more in 30 days in ${shrinking.length} large pool${shrinking.length === 1 ? '' : 's'}`,
      detail: 'Falling TVL can mean depositors are leaving, which may reduce liquidity for withdrawals.',
      evidence: shrinking.slice(0, 3).map((a) => `${label(a)}: ${((a.metrics?.tvlChange30 ?? 0) * 100).toFixed(1)}% in 30 days, now ${usd(a.pool.tvlUsd)}`),
    })
  }

  // 4. Liquidity concentration across protocols.
  const totalTvl = stats.reduce((s, x) => s + x.tvl, 0)
  const top = [...stats].sort((a, b) => b.tvl - a.tvl)[0]
  if (top && totalTvl > 0 && top.tvl / totalTvl >= 0.5) {
    out.push({
      id: 'concentration',
      tone: 'info',
      title: `${PROTOCOL_LABELS[top.family]} holds ${((top.tvl / totalTvl) * 100).toFixed(0)}% of the tracked eligible liquidity`,
      detail: 'Most of the liquidity in this data sits with one protocol family. A strategy that follows liquidity alone would inherit that concentration.',
      evidence: stats.sort((a, b) => b.tvl - a.tvl).map((s) => `${PROTOCOL_LABELS[s.family]}: ${usd(s.tvl)} in ${s.n} pools`),
    })
  }

  // 5. Unusual yield moves: today's APY far from the 30-day mean.
  const unusual = usable
    .filter((a) => {
      const m = a.metrics
      if (!m || m.avg30 === null || m.volatility30 === null) return false
      return Math.abs(m.currentApy - m.avg30) > Math.max(3 * m.volatility30, 0.5)
    })
    .sort((a, b) => b.pool.tvlUsd - a.pool.tvlUsd)
  if (unusual.length > 0) {
    out.push({
      id: 'unusual-moves',
      tone: 'watch',
      title: `${unusual.length} pool${unusual.length === 1 ? ' pays' : 's pay'} an APY far from ${unusual.length === 1 ? 'its' : 'their'} 30-day average`,
      detail: 'A current APY more than three standard deviations (and at least 0.5 pp) from its 30-day mean often does not last.',
      evidence: unusual.slice(0, 3).map((a) => `${label(a)}: ${a.metrics?.currentApy.toFixed(2)}% now vs ${a.metrics?.avg30?.toFixed(2)}% average`),
    })
  }

  // 6. Direction of the market: median 7-day mean against 30-day mean.
  const diffs = usable.flatMap((a) => (a.metrics && a.metrics.avg7 !== null && a.metrics.avg30 !== null ? [a.metrics.avg7 - a.metrics.avg30] : []))
  if (diffs.length >= 5) {
    const sorted = [...diffs].sort((a, b) => a - b)
    const median = sorted[Math.floor(sorted.length / 2)]
    if (Math.abs(median) >= 0.15) {
      out.push({
        id: 'trend',
        tone: median > 0 ? 'positive' : 'watch',
        title: `USDC yields are ${median > 0 ? 'rising' : 'falling'}: the 7-day average is ${Math.abs(median).toFixed(2)} pp ${median > 0 ? 'above' : 'below'} the 30-day average`,
        detail: `This is the median across ${diffs.length} eligible pools and describes the recent direction, not a forecast.`,
        evidence: [`Median 7d minus 30d APY: ${median.toFixed(2)} pp`, `Mean difference: ${mean(diffs).toFixed(2)} pp`],
      })
    }
  }

  // 7. Best opportunities among deep pools.
  const deep = usable.filter((a) => a.pool.tvlUsd >= 2e7 && a.risk.level !== 'Critical').sort((a, b) => (b.metrics?.sustainableApy ?? 0) - (a.metrics?.sustainableApy ?? 0)).slice(0, 3)
  if (deep.length > 0) {
    out.push({
      id: 'opportunities',
      tone: 'positive',
      title: 'Highest sustainable yields among pools with at least $20M TVL',
      detail: 'Sustainable APY is base APY plus half of the reward APY. Ratings use yield, TVL and liquidity statistics only.',
      evidence: deep.map((a) => `${label(a)}: ${a.metrics?.sustainableApy.toFixed(2)}% sustainable, ${usd(a.pool.tvlUsd)} TVL, risk ${a.risk.level}`),
    })
  }

  return out
}
