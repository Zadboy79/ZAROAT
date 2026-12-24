import { describe, expect, test } from 'bun:test'
import { amountOutText } from '../src/lib/swapPlan'
import type { SwapToken } from '../src/lib/tokens'
import { runBacktest } from '../src/intelligence/backtest'
import { assessArcPool } from '../src/intelligence/arcGuardian'
import { assessPool } from '../src/intelligence/guardian'
import { computeMetrics, dailyReturn } from '../src/intelligence/metrics'
import { allocateWithCaps, buildStrategy, DEFAULT_PARAMS, type Candidate } from '../src/intelligence/optimizer'
import { runStress } from '../src/intelligence/stress'
import { DAY_MS, type HistoryPoint, type MarketPool, type ProtocolFamily } from '../src/intelligence/types'

const END = Date.UTC(2026, 11, 1)

function makePool(id: string, family: ProtocolFamily, tvlUsd = 50_000_000): MarketPool {
  return { id, family, project: family, chain: 'Ethereum', symbol: 'USDC', poolMeta: null, tvlUsd, apy: 4, apyBase: 4, apyReward: 0, apyMean30d: 4, sigma: 0.1, count: 400, outlier: false, ilRisk: 'no' }
}

/** A deterministic history ending at END. `apyFn` receives the day offset from the start. */
function makeHistory(days: number, apyFn: (day: number) => number, tvl = 50_000_000, reward = 0): HistoryPoint[] {
  return Array.from({ length: days }, (_, i) => {
    const apy = apyFn(i)
    return { t: END - (days - 1 - i) * DAY_MS, apy, apyBase: apy - reward, apyReward: reward, tvlUsd: tvl }
  })
}

const wobble = (base: number, amp: number) => (i: number) => base + Math.sin(i / 3) * amp

function market(): Candidate[] {
  return [
    { pool: makePool('a', 'aave-v3'), history: makeHistory(300, wobble(3.5, 0.1)) },
    { pool: makePool('b', 'morpho'), history: makeHistory(300, wobble(5, 0.8)) },
    { pool: makePool('c', 'compound-v3'), history: makeHistory(300, wobble(2.8, 0.05)) },
    { pool: makePool('d', 'fluid'), history: makeHistory(300, wobble(4.2, 0.3)) },
    { pool: makePool('e', 'yearn'), history: makeHistory(300, wobble(4.8, 1.2), 8_000_000) },
  ]
}

describe('APY conversion', () => {
  test('daily return compounds back to the annual APY', () => {
    const r = dailyReturn(5)
    expect(Math.pow(1 + r, 365) - 1).toBeCloseTo(0.05, 10)
    expect(dailyReturn(0)).toBe(0)
  })
})

describe('metrics', () => {
  test('uses only data at or before the as-of date', () => {
    const history = makeHistory(200, (i) => (i < 150 ? 4 : 40))
    const asOf = history[149].t
    const m = computeMetrics(history, asOf)
    expect(m?.currentApy).toBe(4)
    expect(m?.avg30).toBeCloseTo(4, 10)
  })
  test('too little history yields no 30-day statistics and an Insufficient Data rating', () => {
    const m = computeMetrics(makeHistory(10, () => 4), END)
    expect(m?.avg30).toBeNull()
    expect(assessPool(m).level).toBe('Insufficient Data')
  })
})

describe('optimizer', () => {
  test('allocations plus reserve total 100%, respect caps and the reserve', () => {
    const result = buildStrategy(market(), DEFAULT_PARAMS, END)
    const invested = result.allocations.reduce((s, a) => s + a.weight, 0)
    expect(invested + result.reserveWeight).toBeCloseTo(1, 9)
    expect(result.reserveWeight).toBeGreaterThanOrEqual(0.1 - 1e-9)
    expect(result.allocations.every((a) => a.weight > 0)).toBe(true)
    const byFamily = new Map<string, number>()
    for (const a of result.allocations) byFamily.set(a.pool.family, (byFamily.get(a.pool.family) ?? 0) + a.weight)
    for (const share of byFamily.values()) expect(share).toBeLessThanOrEqual(0.5 + 1e-9)
    expect(result.issues).toEqual([])
  })

  test('reports infeasible caps instead of ignoring them', () => {
    const result = buildStrategy(market(), { ...DEFAULT_PARAMS, maxPerProtocolPct: 10 }, END)
    expect(result.issues.length).toBeGreaterThan(0)
    const invested = result.allocations.reduce((s, a) => s + a.weight, 0)
    expect(invested + result.reserveWeight).toBeCloseTo(1, 9)
    expect(result.reserveWeight).toBeGreaterThan(0.1)
  })

  test('excludes pools without enough history and pools below $1M', () => {
    const candidates = [...market(), { pool: makePool('f', 'aave-v3'), history: makeHistory(12, () => 4) }, { pool: makePool('g', 'morpho', 400_000), history: makeHistory(300, () => 4, 400_000) }]
    const result = buildStrategy(candidates, DEFAULT_PARAMS, END)
    const excluded = result.excluded.map((e) => e.pool.id)
    expect(excluded).toContain('f')
    expect(excluded).toContain('g')
    expect(result.allocations.find((a) => a.pool.id === 'f')).toBeUndefined()
  })

  test('profiles shift capital toward yield or stability', () => {
    const aggressive = buildStrategy(market(), { ...DEFAULT_PARAMS, profile: 'aggressive', maxPerProtocolPct: 100 }, END)
    const conservative = buildStrategy(market(), { ...DEFAULT_PARAMS, profile: 'conservative', maxPerProtocolPct: 100 }, END)
    expect(aggressive.estimatedApy).toBeGreaterThan(conservative.estimatedApy)
  })

  test('rejects invalid input', () => {
    expect(buildStrategy(market(), { ...DEFAULT_PARAMS, amount: -5 }, END).issues.length).toBeGreaterThan(0)
    expect(buildStrategy(market(), { ...DEFAULT_PARAMS, reservePct: 120 }, END).allocations).toEqual([])
  })

  test('no eligible pools leaves everything in reserve', () => {
    const result = buildStrategy([], DEFAULT_PARAMS, END)
    expect(result.reserveWeight).toBe(1)
    expect(result.issues.length).toBeGreaterThan(0)
  })

  test('water-filling never gives a family more than its cap', () => {
    const { weights, leftover } = allocateWithCaps(
      [
        { id: '1', family: 'aave-v3', raw: 10 },
        { id: '2', family: 'morpho', raw: 1 },
        { id: '3', family: 'morpho', raw: 1 },
      ],
      0.9,
      0.5,
    )
    expect(weights.get('1')).toBeCloseTo(0.5, 9)
    expect((weights.get('2') ?? 0) + (weights.get('3') ?? 0)).toBeCloseTo(0.4, 9)
    expect(leftover).toBeCloseTo(0, 9)
  })
})

describe('backtest', () => {
  const start = END - 150 * DAY_MS
  const base = { initialCapital: 10_000, start, end: END, profile: 'balanced' as const, rebalance: 'weekly' as const, costBps: 5 }

  test('produces every strategy over one compatible range', () => {
    const result = runBacktest({ ...base, candidates: market() })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.runs.map((r) => r.id).sort()).toEqual(['aave', 'ai', 'compound', 'equal', 'morpho', 'usdc'])
    for (const run of result.runs) expect(run.values.length).toBe(result.dates.length)
    const hold = result.runs.find((r) => r.id === 'usdc')
    expect(hold?.final).toBe(10_000)
    expect(result.disclosures.length).toBeGreaterThan(0)
  })

  test('a single-pool benchmark equals the compounded daily returns of that pool', () => {
    const history = makeHistory(300, () => 5)
    const candidates = [
      { pool: makePool('a', 'aave-v3'), history },
      { pool: makePool('b', 'morpho'), history: makeHistory(300, () => 5) },
      { pool: makePool('c', 'compound-v3'), history: makeHistory(300, () => 5) },
    ]
    const result = runBacktest({ ...base, candidates, costBps: 0 })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    const days = result.dates.length - 1
    const aave = result.runs.find((r) => r.id === 'aave')
    expect(aave?.final).toBeCloseTo(10_000 * Math.pow(1 + dailyReturn(5), days), 4)
  })

  test('costs reduce the final value', () => {
    const free = runBacktest({ ...base, candidates: market(), costBps: 0 })
    const costly = runBacktest({ ...base, candidates: market(), costBps: 50 })
    if (!free.ok || !costly.ok) throw new Error('backtest failed')
    const ai = (r: typeof free) => r.runs.find((x) => x.id === 'ai')?.final ?? 0
    expect(ai(costly)).toBeLessThan(ai(free))
  })

  test('has no look-ahead: changing data after a date does not change earlier allocations', () => {
    const original = market()
    const cutoff = END - 60 * DAY_MS
    const tampered = original.map((c) => ({
      pool: c.pool,
      history: c.history.map((p) => (p.t > cutoff ? { ...p, apy: p.apy * 5 + 20, apyBase: p.apy * 5 + 20 } : p)),
    }))
    const a = runBacktest({ ...base, candidates: original })
    const b = runBacktest({ ...base, candidates: tampered })
    if (!a.ok || !b.ok) throw new Error('backtest failed')
    const before = (r: typeof a) => r.allocationHistory.filter((h) => h.t <= cutoff).map((h) => ({ t: h.t, w: h.weights.map((w) => `${w.id}:${w.weight.toFixed(9)}`) }))
    expect(before(b)).toEqual(before(a))
    const valueAt = (r: typeof a) => r.runs.find((x) => x.id === 'ai')?.values[r.dates.indexOf(cutoff)] ?? 0
    expect(valueAt(b)).toBeCloseTo(valueAt(a), 6)
  })

  test('rejects an impossible window instead of inventing data', () => {
    const result = runBacktest({ ...base, candidates: market(), start: END + DAY_MS, end: END + 30 * DAY_MS })
    expect(result.ok).toBe(false)
  })
})

describe('stress tests', () => {
  const state = { tvl: 100_000, idle: 10_000, deployed: 90_000, apy: 4, source: 'hypothetical' as const }

  test('a 30% run against 10% idle liquidity leaves a shortfall', () => {
    const r = runStress('withdraw30', state)
    expect(r.demand).toBe(30_000)
    expect(r.shortfall).toBe(20_000)
    expect(r.coverageRatio).toBeCloseTo(10_000 / 30_000, 10)
    expect(r.recommendedReservePct).toBe(30)
  })

  test('depeg and APY scenarios compute their impact', () => {
    expect(runStress('usdcDepeg', state).valueImpact).toBeCloseTo(-3_000, 6)
    expect(runStress('apyDrop70', state).yieldImpactPerYear).toBeCloseTo(-2_800, 6)
  })

  test('an empty pool is reported, not faked', () => {
    const r = runStress('withdraw50', { tvl: 0, idle: 0, deployed: 0, apy: 0, source: 'live' })
    expect(r.coverageRatio).toBeNull()
    expect(r.notes.length).toBeGreaterThan(0)
  })
})

describe('Arc pool guardian and pool selection', () => {
  test('an empty pool is Insufficient Data, never a fake score', () => {
    const a = assessArcPool({ tvl: 0, idle: 0, deployed: 0, vaultAssets: [] })
    expect(a.level).toBe('Insufficient Data')
    expect(a.coverage30).toBeNull()
  })
  test('coverage is idle USDC against the withdrawal demand', () => {
    const a = assessArcPool({ tvl: 1000, idle: 100, deployed: 900, vaultAssets: [450, 450] })
    expect(a.coverage30).toBeCloseTo(100 / 300, 10)
    expect(a.coverage50).toBeCloseTo(100 / 500, 10)
  })
  test('a strategy holds at most eight pools and never a refused risk level', () => {
    const many: Candidate[] = Array.from({ length: 20 }, (_, i) => ({
      pool: makePool(`m${i}`, i < 12 ? 'morpho' : i < 16 ? 'aave-v3' : 'fluid'),
      history: makeHistory(300, wobble(3 + (i % 5) * 0.4, 0.1 + (i % 3) * 0.2)),
    }))
    const result = buildStrategy(many, DEFAULT_PARAMS, END)
    expect(result.allocations.length).toBeLessThanOrEqual(8)
    expect(result.allocations.every((a) => a.risk.level !== 'Critical')).toBe(true)
    const invested = result.allocations.reduce((s, a) => s + a.weight, 0)
    expect(invested + result.reserveWeight).toBeCloseTo(1, 9)
  })
})

describe('swap result amounts', () => {
  const eurc = { symbol: 'EURC', decimals: 6 } as SwapToken
  test('reads both a decimal and base units, and never throws', () => {
    expect(amountOutText('2.027943', eurc)).toBe('2.027943')
    expect(amountOutText('99500000', eurc)).toBe('99.5')
    expect(amountOutText('3', eurc, '2.9')).toBe('3')
    expect(amountOutText(undefined, eurc)).toBeUndefined()
    expect(amountOutText('abc', eurc)).toBeUndefined()
    expect(amountOutText('1.1234567891', eurc)).toBeUndefined()
  })
})
