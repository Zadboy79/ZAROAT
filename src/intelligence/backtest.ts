import { dailyReturn, stdev } from './metrics'
import { buildStrategy, scorePools, type Candidate, type StrategyParams } from './optimizer'
import { DAY_MS, PROTOCOL_LABELS, type MarketPool, type ProtocolFamily, type RiskProfile } from './types'

export type Rebalance = 'daily' | 'weekly' | 'monthly'
export type RunId = 'ai' | 'aave' | 'compound' | 'morpho' | 'equal' | 'usdc'

export interface BacktestInput {
  candidates: Candidate[]
  initialCapital: number
  /** Start of the simulation, epoch milliseconds. */
  start: number
  /** End of the simulation, epoch milliseconds. */
  end: number
  profile: RiskProfile
  rebalance: Rebalance
  /** Cost of trading, in basis points of the value moved at each reallocation. */
  costBps: number
  reservePct?: number
  maxPerProtocolPct?: number
}

export interface StrategyRun {
  id: RunId
  label: string
  /** Which pool or rule the run used. */
  detail: string
  /** Portfolio value at the start of each simulated day, then at the end. Length is days + 1. */
  values: number[]
  final: number
  earnings: number
  cumulativeReturn: number
  annualizedReturn: number
  /** Annualised standard deviation of daily returns, in percent. */
  volatility: number
  /** Reallocations after the initial deployment. */
  rebalances: number
  costs: number
  /** Days a held pool had no observation (zero return was used, nothing was invented). */
  missingDays: number
}

export interface AllocationSnapshot {
  t: number
  reserve: number
  weights: { id: string; label: string; weight: number }[]
}

export type BacktestResult =
  | {
      ok: true
      dates: number[]
      runs: StrategyRun[]
      allocationHistory: AllocationSnapshot[]
      rebalanceDates: number[]
      requestedStart: number
      requestedEnd: number
      effectiveStart: number
      effectiveEnd: number
      warnings: string[]
      disclosures: string[]
    }
  | { ok: false; error: string }

export const BACKTEST_DISCLOSURES: readonly string[] = [
  'Hypothetical historical simulation. It is not a prediction and not a record of real trading.',
  'Survivorship bias: only pools that DeFiLlama lists today with at least $1M TVL are tested. Pools that shut down, were exploited or shrank are missing, which tends to flatter every strategy.',
  'Each day earns the APY DeFiLlama recorded for that day, including incentive rewards. Reward tokens may not be sellable at their quoted value.',
  'Costs are a flat share of the value moved at each reallocation. Real slippage, gas and deposit limits are not modelled.',
  'No historical data is invented: a held pool with no observation earns zero that day and is counted as a missing day.',
  'The strategy sees only data up to each rebalance date, after a 30-day warm-up. Benchmarks hold one fixed pool chosen for its long history.',
]

const REBALANCE_DAYS: Record<Rebalance, number> = { daily: 1, weekly: 7, monthly: 30 }
const WARMUP_DAYS = 30
const BENCH_FAMILIES: { id: RunId; family: ProtocolFamily }[] = [
  { id: 'aave', family: 'aave-v3' },
  { id: 'compound', family: 'compound-v3' },
  { id: 'morpho', family: 'morpho' },
]

const poolLabel = (pool: MarketPool) => `${PROTOCOL_LABELS[pool.family]} ${pool.symbol} (${pool.chain})`

type DayIndex = Map<string, Map<number, number>>

/** Newest APY observed on `t` or up to three days earlier. Never looks forward. */
function apyAt(index: DayIndex, id: string, t: number): number | null {
  const days = index.get(id)
  if (!days) return null
  for (let back = 0; back <= 3; back += 1) {
    const apy = days.get(t - back * DAY_MS)
    if (apy !== undefined) return apy
  }
  return null
}

interface Simulation {
  values: number[]
  rebalances: number
  costs: number
  missingDays: number
}

/**
 * Runs one portfolio through time. At each rebalance date `target` returns the portfolio weights per pool, using
 * only information available that day. Each day then earns the effective daily return of that day's APY.
 */
function simulate(
  dates: number[],
  index: DayIndex,
  target: (t: number) => Map<string, number>,
  everyDays: number,
  capital: number,
  costBps: number,
): Simulation {
  let positions = new Map<string, number>()
  let cash = capital
  const values = [capital]
  let rebalances = 0
  let costs = 0
  let missingDays = 0

  for (let d = 0; d < dates.length - 1; d += 1) {
    const t = dates[d]
    if (d === 0 || d % everyDays === 0) {
      const weights = target(t)
      const total = cash + [...positions.values()].reduce((s, v) => s + v, 0)
      let traded = 0
      const ids = new Set([...positions.keys(), ...weights.keys()])
      for (const id of ids) traded += Math.abs((weights.get(id) ?? 0) * total - (positions.get(id) ?? 0))
      const cost = (traded * costBps) / 10_000
      const net = total - cost
      positions = new Map([...weights].map(([id, w]) => [id, w * net]))
      cash = net - [...positions.values()].reduce((s, v) => s + v, 0)
      costs += cost
      if (d > 0 && traded > 1e-9) rebalances += 1
    }
    for (const [id, value] of positions) {
      const apy = apyAt(index, id, t)
      if (apy === null) missingDays += 1
      else positions.set(id, value * (1 + dailyReturn(apy)))
    }
    values.push(cash + [...positions.values()].reduce((s, v) => s + v, 0))
  }
  return { values, rebalances, costs, missingDays }
}

function summarize(id: RunId, label: string, detail: string, sim: Simulation, capital: number): StrategyRun {
  const final = sim.values[sim.values.length - 1]
  const days = sim.values.length - 1
  const returns = sim.values.slice(1).map((v, i) => v / sim.values[i] - 1)
  const sd = stdev(returns)
  return {
    id,
    label,
    detail,
    values: sim.values,
    final,
    earnings: final - capital,
    cumulativeReturn: final / capital - 1,
    annualizedReturn: Math.pow(final / capital, 365 / days) - 1,
    volatility: sd === null ? 0 : sd * Math.sqrt(365) * 100,
    rebalances: sim.rebalances,
    costs: sim.costs,
    missingDays: sim.missingDays,
  }
}

/** Longest-history pool of a family among its five largest. Longer history gives a wider comparable window. */
function benchmarkPool(candidates: Candidate[], family: ProtocolFamily): Candidate | undefined {
  const top = candidates.filter((c) => c.pool.family === family && c.history.length > 0).sort((a, b) => b.pool.tvlUsd - a.pool.tvlUsd).slice(0, 5)
  return top.sort((a, b) => a.history[0].t - b.history[0].t || b.pool.tvlUsd - a.pool.tvlUsd)[0]
}

export function runBacktest(input: BacktestInput): BacktestResult {
  const { candidates, initialCapital, profile, rebalance, costBps } = input
  const reservePct = input.reservePct ?? 10
  const maxPerProtocolPct = input.maxPerProtocolPct ?? 50
  if (!Number.isFinite(initialCapital) || initialCapital <= 0) return { ok: false, error: 'Initial capital must be greater than zero.' }
  if (!Number.isFinite(costBps) || costBps < 0 || costBps > 1000) return { ok: false, error: 'Transaction cost must be between 0 and 1000 basis points.' }
  if (!(input.end > input.start)) return { ok: false, error: 'The end date must be after the start date.' }
  const usable = candidates.filter((c) => c.history.length > 0)
  if (usable.length === 0) return { ok: false, error: 'No pool history has loaded yet.' }

  const index: DayIndex = new Map(usable.map((c) => [c.pool.id, new Map(c.history.map((p) => [p.t, p.apy]))]))
  const lastData = Math.max(...usable.map((c) => c.history[c.history.length - 1].t))
  const warnings: string[] = []
  const baseParams: StrategyParams = { amount: initialCapital, durationDays: 30, profile, reservePct, maxPerProtocolPct }

  // Benchmarks and the window they all cover.
  const benchmarks = BENCH_FAMILIES.flatMap(({ id, family }) => {
    const found = benchmarkPool(usable, family)
    if (!found) {
      warnings.push(`${PROTOCOL_LABELS[family]} only: no history available, so this benchmark is left out.`)
      return []
    }
    return [{ id, candidate: found }]
  })

  let start = Math.floor(input.start / DAY_MS) * DAY_MS
  let end = Math.min(Math.floor(input.end / DAY_MS) * DAY_MS, lastData)
  for (const b of benchmarks) {
    const first = b.candidate.history[0].t
    const last = b.candidate.history[b.candidate.history.length - 1].t
    if (first > start) {
      warnings.push(`${PROTOCOL_LABELS[b.candidate.pool.family]} history starts ${new Date(first).toISOString().slice(0, 10)}, so the window starts there.`)
      start = first
    }
    end = Math.min(end, last)
  }

  // The strategy needs at least two eligible pools after its 30-day warm-up.
  const aiReady = (t: number) => scorePools(usable, baseParams, t, false).scored.length >= 2
  let aiAvailable = false
  for (let t = start; t <= end - 14 * DAY_MS; t += 7 * DAY_MS) {
    if (aiReady(t)) {
      if (t > start) warnings.push(`The strategy needs ${WARMUP_DAYS} days of history for at least two pools, so it starts ${new Date(t).toISOString().slice(0, 10)}.`)
      start = t
      aiAvailable = true
      break
    }
  }
  if (!aiAvailable) return { ok: false, error: 'No window in this date range has two pools with enough history for the strategy. Choose a later start date or load more pools.' }
  if (end - start < 14 * DAY_MS) return { ok: false, error: 'The compatible date range is shorter than 14 days. Choose a wider range.' }

  const dates: number[] = []
  for (let t = start; t <= end; t += DAY_MS) dates.push(t)
  const every = REBALANCE_DAYS[rebalance]
  const runs: StrategyRun[] = []
  const history: AllocationSnapshot[] = []
  const rebalanceDates: number[] = []

  // AI strategy: the optimizer at each rebalance date, with only data up to that date.
  const aiSim = simulate(
    dates,
    index,
    (t) => {
      const strategy = buildStrategy(usable, baseParams, t, false)
      rebalanceDates.push(t)
      history.push({
        t,
        reserve: strategy.reserveWeight,
        weights: strategy.allocations.map((a) => ({ id: a.pool.id, label: poolLabel(a.pool), weight: a.weight })),
      })
      return new Map(strategy.allocations.map((a) => [a.pool.id, a.weight]))
    },
    every,
    initialCapital,
    costBps,
  )
  runs.push(summarize('ai', 'AI strategy', `${profile}, ${reservePct}% reserve, max ${maxPerProtocolPct}% per protocol, rebalanced ${rebalance}`, aiSim, initialCapital))

  for (const b of benchmarks) {
    const sim = simulate(dates, index, () => new Map([[b.candidate.pool.id, 1]]), every, initialCapital, costBps)
    runs.push(summarize(b.id, `${PROTOCOL_LABELS[b.candidate.pool.family]} only`, poolLabel(b.candidate.pool), sim, initialCapital))
  }

  const equalSim = simulate(
    dates,
    index,
    (t) => {
      const eligible = scorePools(usable, baseParams, t, false).scored
      return new Map(eligible.map((s) => [s.pool.id, 1 / eligible.length]))
    },
    every,
    initialCapital,
    costBps,
  )
  runs.push(summarize('equal', 'Equal weight', 'Every eligible pool with the same share', equalSim, initialCapital))

  const holdSim = simulate(dates, index, () => new Map(), every, initialCapital, costBps)
  runs.push(summarize('usdc', 'Hold USDC', 'Idle USDC earning nothing', holdSim, initialCapital))

  for (const run of runs) {
    if (run.missingDays > 0) warnings.push(`${run.label}: ${run.missingDays} held pool-days had no observation and earned zero.`)
  }

  return {
    ok: true,
    dates,
    runs,
    allocationHistory: history,
    rebalanceDates,
    requestedStart: input.start,
    requestedEnd: input.end,
    effectiveStart: start,
    effectiveEnd: end,
    warnings,
    disclosures: [...BACKTEST_DISCLOSURES],
  }
}
