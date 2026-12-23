import { assessPool, MIN_COMPLETENESS, worstLevel, type RiskAssessment } from './guardian'
import { computeMetrics } from './metrics'
import { PROTOCOL_LABELS, type HistoryPoint, type MarketPool, type PoolMetrics, type ProtocolFamily, type RiskLevel, type RiskProfile } from './types'

/** Scoring weights from the specification. Each row adds up to 1. */
export const PROFILE_WEIGHTS: Record<RiskProfile, { yield: number; stability: number; liquidity: number }> = {
  conservative: { yield: 0.25, stability: 0.4, liquidity: 0.35 },
  balanced: { yield: 0.45, stability: 0.3, liquidity: 0.25 },
  aggressive: { yield: 0.65, stability: 0.2, liquidity: 0.15 },
}

/** Higher power concentrates more capital in the best-scored pools. */
const SHARPNESS: Record<RiskProfile, number> = { conservative: 1, balanced: 2, aggressive: 3 }

/** APYs above this are treated as suspicious or extreme for plain USDC lending and excluded. */
export const MAX_ELIGIBLE_APY = 25
export const MIN_TVL_USD = 1_000_000
/** Holdings below this share are dropped, so every position is big enough to matter. */
const MIN_POSITION = 0.04
/** A strategy holds at most this many pools. Beyond it, extra positions add noise, not diversification. */
export const MAX_POSITIONS = 8
/** Per protocol family, at most this many of the best pools are considered before filling up to MAX_POSITIONS. */
const PER_FAMILY_SEED = 2

/** Risk levels that a profile refuses to hold at all. */
const BLOCKED_LEVELS: Record<RiskProfile, RiskLevel[]> = { conservative: ['High', 'Critical'], balanced: ['Critical'], aggressive: [] }

/** Picks the pools to allocate to: the best couple of each protocol first, then the best of the rest. */
export function selectPools<T extends { pool: MarketPool }>(sorted: T[], limit = MAX_POSITIONS): T[] {
  const picked: T[] = []
  const perFamily = new Map<ProtocolFamily, number>()
  for (const item of sorted) {
    const count = perFamily.get(item.pool.family) ?? 0
    if (picked.length < limit && count < PER_FAMILY_SEED) {
      picked.push(item)
      perFamily.set(item.pool.family, count + 1)
    }
  }
  for (const item of sorted) if (picked.length < limit && !picked.includes(item)) picked.push(item)
  return picked.sort((a, b) => sorted.indexOf(a) - sorted.indexOf(b))
}

export interface Candidate {
  pool: MarketPool
  history: HistoryPoint[]
}

export interface StrategyParams {
  /** Investment amount in USDC. */
  amount: number
  durationDays: number
  profile: RiskProfile
  /** Minimum USDC kept liquid, in percent. */
  reservePct: number
  /** Maximum share of the portfolio in one protocol, in percent. */
  maxPerProtocolPct: number
}

export const DEFAULT_PARAMS: StrategyParams = { amount: 10_000, durationDays: 90, profile: 'balanced', reservePct: 10, maxPerProtocolPct: 50 }

export interface ScoredPool {
  pool: MarketPool
  metrics: PoolMetrics
  expectedApy: number
  yieldScore: number
  stabilityScore: number
  liquidityScore: number
  score: number
  risk: RiskAssessment
}

export interface Allocation extends ScoredPool {
  /** Share of the whole portfolio, 0 to 1. */
  weight: number
}

export interface Exclusion {
  pool: MarketPool
  reasons: string[]
}

export interface StrategyResult {
  params: StrategyParams
  asOf: number
  allocations: Allocation[]
  /** Share held as USDC, 0 to 1. Allocations plus reserve always equal 1. */
  reserveWeight: number
  estimatedApy: number
  earningsOverDuration: number
  monthlyEarnings: number
  weightedVolatility: number | null
  weightedRewardDependency: number | null
  maxProtocolShare: number
  portfolioRisk: RiskLevel
  portfolioRiskReasons: string[]
  issues: string[]
  excluded: Exclusion[]
  eligibleCount: number
  explanation: string[]
  singleProtocol?: { pool: MarketPool; weight: number; estimatedApy: number; earningsOverDuration: number; volatility: number | null; risk: RiskLevel }
}

const compound = (apyPercent: number, days: number) => Math.pow(1 + apyPercent / 100, days / 365) - 1

/** Why a pool cannot be used, or an empty list when it is eligible. */
export function exclusionReasons(pool: MarketPool, metrics: PoolMetrics | undefined, useFlags: boolean): string[] {
  const reasons: string[] = []
  if (!metrics) return ['No recent history']
  if (metrics.completeness < MIN_COMPLETENESS) reasons.push(`History covers only ${(metrics.completeness * 100).toFixed(0)}% of the last 90 days`)
  if (metrics.avg30 === null || metrics.volatility30 === null || metrics.tvlStability === null) reasons.push('Fewer than 18 observations in the last 30 days')
  if (metrics.tvlUsd < MIN_TVL_USD) reasons.push('TVL below $1M')
  if (metrics.currentApy > MAX_ELIGIBLE_APY) reasons.push(`APY above ${MAX_ELIGIBLE_APY}% looks extreme`)
  if (useFlags && pool.outlier) reasons.push('Flagged as an outlier by DeFiLlama')
  return reasons
}

function minMax(values: number[]): (v: number) => number {
  const lo = Math.min(...values)
  const hi = Math.max(...values)
  return (v) => (hi - lo < 1e-9 ? 0.5 : (v - lo) / (hi - lo))
}

/** Scores every eligible pool as of `asOf`. Only observations up to that date are used. */
export function scorePools(candidates: Candidate[], params: StrategyParams, asOf: number, useFlags = true): { scored: ScoredPool[]; excluded: Exclusion[] } {
  const rows: { pool: MarketPool; metrics: PoolMetrics; history: HistoryPoint[] }[] = []
  const excluded: Exclusion[] = []
  for (const { pool, history } of candidates) {
    const metrics = computeMetrics(history, asOf)
    const reasons = exclusionReasons(pool, metrics, useFlags)
    if (reasons.length > 0 || !metrics) excluded.push({ pool, reasons })
    else rows.push({ pool, metrics, history })
  }
  if (rows.length === 0) return { scored: [], excluded }

  // Short horizons lean on today's yield; long horizons lean on the 30-day average.
  const currentWeight = params.durationDays <= 14 ? 0.5 : params.durationDays <= 45 ? 0.3 : 0.15
  const expected = rows.map((r) => currentWeight * r.metrics.sustainableApy + (1 - currentWeight) * (r.metrics.sustainableAvg30 ?? r.metrics.sustainableApy))
  const yieldNorm = minMax(expected)
  const volNorm = minMax(rows.map((r) => r.metrics.volatility30 ?? 0))
  const w = PROFILE_WEIGHTS[params.profile]

  const scored = rows.map((r, i): ScoredPool => {
    const yieldScore = yieldNorm(expected[i])
    const stabilityScore = 0.5 * (1 - volNorm(r.metrics.volatility30 ?? 0)) + 0.3 * (r.metrics.tvlStability ?? 0) + 0.2 * (1 - (r.metrics.rewardDependency ?? 0))
    const liquidityScore = r.metrics.liquidityScore
    // Thin history pulls the score down a little, so well-documented pools win ties.
    const base = w.yield * yieldScore + w.stability * stabilityScore + w.liquidity * liquidityScore
    const score = base * (0.7 + 0.3 * r.metrics.completeness)
    return { pool: r.pool, metrics: r.metrics, expectedApy: expected[i], yieldScore, stabilityScore, liquidityScore, score, risk: assessPool(r.metrics) }
  })
  scored.sort((a, b) => b.score - a.score)
  return { scored, excluded }
}

interface Item {
  id: string
  family: ProtocolFamily
  raw: number
}

/**
 * Splits `budget` across the items in proportion to `raw`, without letting any protocol family exceed `cap`.
 * Returns the weights and whatever could not be placed because every family is full.
 */
export function allocateWithCaps(items: Item[], budget: number, cap: number): { weights: Map<string, number>; leftover: number } {
  const weights = new Map<string, number>()
  const familyUsed = new Map<ProtocolFamily, number>()
  let active = [...items]
  let remaining = budget

  for (let guard = 0; guard < items.length * 2 + 2 && remaining > 1e-9 && active.length > 0; guard += 1) {
    const totalRaw = active.reduce((sum, i) => sum + i.raw, 0)
    const share = (item: Item) => (totalRaw > 0 ? (remaining * item.raw) / totalRaw : remaining / active.length)
    const proposed = new Map(active.map((i) => [i.id, share(i)]))
    const familyTotals = new Map<ProtocolFamily, number>()
    for (const i of active) familyTotals.set(i.family, (familyTotals.get(i.family) ?? 0) + (proposed.get(i.id) ?? 0))

    const over = [...familyTotals].find(([family, total]) => (familyUsed.get(family) ?? 0) + total > cap + 1e-9)
    if (!over) {
      for (const i of active) weights.set(i.id, (weights.get(i.id) ?? 0) + (proposed.get(i.id) ?? 0))
      remaining = 0
      active = []
      break
    }
    // Fill the first over-full family exactly to its cap, then share the rest among the others.
    const [family, total] = over
    const room = Math.max(0, cap - (familyUsed.get(family) ?? 0))
    const scale = total > 0 ? room / total : 0
    for (const i of active.filter((a) => a.family === family)) {
      const value = (proposed.get(i.id) ?? 0) * scale
      weights.set(i.id, (weights.get(i.id) ?? 0) + value)
      remaining -= value
    }
    familyUsed.set(family, (familyUsed.get(family) ?? 0) + room)
    active = active.filter((a) => a.family !== family)
  }
  return { weights, leftover: Math.max(0, remaining) }
}

function validate(params: StrategyParams): string[] {
  const problems: string[] = []
  if (!Number.isFinite(params.amount) || params.amount <= 0) problems.push('Investment amount must be greater than zero.')
  if (!Number.isFinite(params.durationDays) || params.durationDays < 1) problems.push('Duration must be at least one day.')
  if (!Number.isFinite(params.reservePct) || params.reservePct < 0 || params.reservePct > 100) problems.push('Liquidity reserve must be between 0% and 100%.')
  if (!Number.isFinite(params.maxPerProtocolPct) || params.maxPerProtocolPct <= 0 || params.maxPerProtocolPct > 100) problems.push('Maximum per protocol must be between 1% and 100%.')
  return problems
}

/** Builds the allocation. All constraint problems are returned in `issues`; none is silently ignored. */
export function buildStrategy(candidates: Candidate[], params: StrategyParams, asOf: number, useFlags = true): StrategyResult {
  const issues = validate(params)
  const empty = (extra: string[]): StrategyResult => ({
    params,
    asOf,
    allocations: [],
    reserveWeight: 1,
    estimatedApy: 0,
    earningsOverDuration: 0,
    monthlyEarnings: 0,
    weightedVolatility: null,
    weightedRewardDependency: null,
    maxProtocolShare: 0,
    portfolioRisk: 'Insufficient Data',
    portfolioRiskReasons: [],
    issues: [...issues, ...extra],
    excluded: [],
    eligibleCount: 0,
    explanation: [],
  })
  if (issues.length > 0) return empty([])

  const { scored: allScored, excluded } = scorePools(candidates, params, asOf, useFlags)
  // A profile can refuse risky holdings outright. Refused pools are listed with their reason, never dropped silently.
  const blocked = BLOCKED_LEVELS[params.profile]
  const scored = allScored.filter((s) => !blocked.includes(s.risk.level))
  for (const s of allScored) if (blocked.includes(s.risk.level)) excluded.push({ pool: s.pool, reasons: [`Rated ${s.risk.level}, which the ${params.profile} profile does not hold`] })
  if (scored.length === 0) return { ...empty(['No eligible pools: every pool failed the data, liquidity or risk checks, so the whole amount stays in USDC.']), excluded }

  const reserve = params.reservePct / 100
  const cap = params.maxPerProtocolPct / 100
  const investable = 1 - reserve
  const power = SHARPNESS[params.profile]

  // Drop positions that would be dust, then split again among the rest.
  let pool = selectPools(scored)
  let weights = new Map<string, number>()
  let leftover = investable
  for (let round = 0; round < MAX_POSITIONS + 2; round += 1) {
    const result = allocateWithCaps(pool.map((p) => ({ id: p.pool.id, family: p.pool.family, raw: Math.pow(Math.max(p.score, 1e-6), power) })), investable, cap)
    weights = result.weights
    leftover = result.leftover
    const dust = pool.filter((p) => (weights.get(p.pool.id) ?? 0) < MIN_POSITION && pool.length > 1)
    if (dust.length === 0) break
    // Drop only the smallest position per round, then re-split, so one round cannot empty the portfolio.
    const smallest = dust.reduce((a, b) => ((weights.get(b.pool.id) ?? 0) < (weights.get(a.pool.id) ?? 0) ? b : a))
    pool = pool.filter((p) => p !== smallest)
  }

  const allocations: Allocation[] = pool
    .map((p) => ({ ...p, weight: Math.max(0, weights.get(p.pool.id) ?? 0) }))
    .filter((a) => a.weight > 1e-6)
    .sort((a, b) => b.weight - a.weight)

  const families = new Set(allocations.map((a) => a.pool.family))
  if (leftover > 1e-6) {
    issues.push(
      `The ${params.maxPerProtocolPct}% cap per protocol cannot place ${(leftover * 100).toFixed(1)}% of the portfolio: only ${families.size} protocol${families.size === 1 ? '' : 's'} qualified. That share is held as USDC reserve. Raise the cap or lower the reserve to invest it.`,
    )
  }
  const invested = allocations.reduce((sum, a) => sum + a.weight, 0)
  const reserveWeight = Math.max(0, 1 - invested)

  const estimatedApy = allocations.reduce((sum, a) => sum + a.weight * a.expectedApy, 0)
  const vols = allocations.filter((a) => a.metrics.volatility30 !== null)
  const weightedVolatility = vols.length ? vols.reduce((sum, a) => sum + a.weight * (a.metrics.volatility30 ?? 0), 0) : null
  const weightedRewardDependency = allocations.length
    ? allocations.reduce((sum, a) => sum + a.weight * (a.metrics.rewardDependency ?? 0), 0) / Math.max(invested, 1e-9)
    : null
  const familyShare = new Map<ProtocolFamily, number>()
  for (const a of allocations) familyShare.set(a.pool.family, (familyShare.get(a.pool.family) ?? 0) + a.weight)
  const maxProtocolShare = Math.max(0, ...familyShare.values())

  // Portfolio risk: the worst rating among holdings of 5% or more, raised one step by heavy concentration.
  const material = allocations.filter((a) => a.weight >= 0.05)
  let portfolioRisk = worstLevel((material.length ? material : allocations).map((a) => a.risk.level))
  const portfolioRiskReasons: string[] = []
  for (const a of material) if (a.risk.level === 'High' || a.risk.level === 'Critical') portfolioRiskReasons.push(`${PROTOCOL_LABELS[a.pool.family]} ${a.pool.chain}: ${a.risk.level} (${a.risk.reasons[0] ?? ''})`)
  if (maxProtocolShare >= 0.6 && portfolioRisk === 'Low') {
    portfolioRisk = 'Moderate'
    portfolioRiskReasons.push(`Concentration: ${(maxProtocolShare * 100).toFixed(0)}% sits in one protocol`)
  }
  if (portfolioRiskReasons.length === 0 && portfolioRisk !== 'Insufficient Data') portfolioRiskReasons.push('No holding of 5% or more is rated above Moderate on the available statistics.')

  const best = scored[0]
  const singleWeight = investable
  const single = {
    pool: best.pool,
    weight: singleWeight,
    estimatedApy: singleWeight * best.expectedApy,
    earningsOverDuration: params.amount * compound(singleWeight * best.expectedApy, params.durationDays),
    volatility: best.metrics.volatility30 === null ? null : singleWeight * best.metrics.volatility30,
    risk: best.risk.level,
  }

  const w = PROFILE_WEIGHTS[params.profile]
  const explanation: string[] = [
    `The ${params.profile} profile scores each pool ${(w.yield * 100).toFixed(0)}% on yield, ${(w.stability * 100).toFixed(0)}% on stability and ${(w.liquidity * 100).toFixed(0)}% on liquidity. Yield is the sustainable APY (base APY plus half of any reward APY), blended with its 30-day average for a ${params.durationDays}-day horizon.`,
    `${scored.length} of ${candidates.length} pools passed the data, liquidity and risk checks; ${excluded.length} were excluded${excluded.length ? ' (thin history, low TVL, extreme APY or a risk rating this profile will not hold)' : ''}. The strategy holds the best ${Math.min(MAX_POSITIONS, scored.length)}, with at most two seeds from each protocol before filling up.`,
  ]
  if (allocations[0]) {
    const top = allocations[0]
    explanation.push(
      `Largest holding: ${PROTOCOL_LABELS[top.pool.family]} ${top.pool.symbol} on ${top.pool.chain} at ${(top.weight * 100).toFixed(1)}%, score ${top.score.toFixed(2)}, estimated ${top.expectedApy.toFixed(2)}% APY, 30-day volatility ${(top.metrics.volatility30 ?? 0).toFixed(2)} pp.`,
    )
  }
  explanation.push(`${(reserveWeight * 100).toFixed(1)}% stays in USDC for liquidity and earns nothing in this model. No protocol exceeds ${params.maxPerProtocolPct}%.`)

  return {
    params,
    asOf,
    allocations,
    reserveWeight,
    estimatedApy,
    earningsOverDuration: params.amount * compound(estimatedApy, params.durationDays),
    monthlyEarnings: params.amount * compound(estimatedApy, 30),
    weightedVolatility,
    weightedRewardDependency,
    maxProtocolShare,
    portfolioRisk,
    portfolioRiskReasons,
    issues,
    excluded,
    eligibleCount: scored.length,
    explanation,
    singleProtocol: single,
  }
}

