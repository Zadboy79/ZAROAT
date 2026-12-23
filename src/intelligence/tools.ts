import { analyzePools } from './analysis'
import { assessArcPool, type ArcPoolSnapshot } from './arcGuardian'
import { runBacktest, type Rebalance } from './backtest'
import { AUTO_HISTORY_COUNT, ensureHistory, ensureTop, getCandidates, getMarketState, refreshPools } from './market'
import { buildStrategy, DEFAULT_PARAMS } from './optimizer'
import { runStress, type PoolState, type ScenarioId } from './stress'
import { DAY_MS, PROTOCOL_LABELS, type ChainName, type ProtocolFamily, type RiskProfile } from './types'

/** What the assistant knows about the connected wallet and the Arc Testnet pool right now. */
export interface ToolContext {
  address?: string
  arc?: ArcPoolSnapshot & { exchangeRate?: number; lockedRewards?: number; paused?: boolean }
  position?: { shares: number; stakedValue: number; principal?: number; earned?: number; claimable?: number }
}

/** A result card the chat shows under an answer. Cards carry numbers the tools returned, nothing else. */
export type ActionCard =
  | { kind: 'pools'; rows: { id: string; label: string; chain: string; apy: number; avg30: number | null; tvlUsd: number; risk: string }[] }
  | { kind: 'strategy'; amount: number; days: number; profile: string; estimatedApy: number; earnings: number; reservePct: number; risk: string; holdings: { label: string; weight: number }[]; issues: string[] }
  | { kind: 'stake'; amount?: number }
  | { kind: 'withdraw'; amount?: number }
  | { kind: 'navigate'; to: string; label: string }

export interface ToolResult {
  ok: boolean
  /** Sent back to the model, or used to build the rule-based answer. */
  data?: Record<string, unknown>
  error?: string
  cards?: ActionCard[]
}

const FAMILIES: ProtocolFamily[] = ['aave-v3', 'morpho', 'compound-v3', 'yearn', 'fluid']
const CHAINS: ChainName[] = ['Ethereum', 'Base', 'Arbitrum', 'Optimism', 'Polygon']
const PROFILES: RiskProfile[] = ['conservative', 'balanced', 'aggressive']
const SCENARIO_IDS: ScenarioId[] = ['withdraw30', 'withdraw50', 'usdcDepeg', 'apyDrop70', 'vaultFreeze', 'liquidityDrop80']

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : undefined)
const round = (v: number | null | undefined, digits = 2): number | null => (v === null || v === undefined || !Number.isFinite(v) ? null : Number(v.toFixed(digits)))

/** Loads the pool list and the first histories. Returns an error text when the market data is unavailable. */
export async function ensureMarket(): Promise<string | undefined> {
  if (!getMarketState().payload) await refreshPools()
  const state = getMarketState()
  if (!state.payload) return state.error ?? 'Market data is unavailable right now.'
  await ensureTop(AUTO_HISTORY_COUNT)
  return undefined
}

async function getMarketPools(args: Record<string, unknown>): Promise<ToolResult> {
  const error = await ensureMarket()
  if (error) return { ok: false, error }
  const state = getMarketState()
  const protocol = FAMILIES.find((f) => f === args.protocol)
  const chain = CHAINS.find((c) => c === args.chain)
  const sortBy = args.sortBy === 'apy' || args.sortBy === 'tvl' ? args.sortBy : 'sustainableApy'
  const limit = Math.min(15, Math.max(1, Math.round(num(args.limit) ?? 8)))
  const rows = analyzePools(state, state.receivedAt ?? 0)
    .filter((a) => (!protocol || a.pool.family === protocol) && (!chain || a.pool.chain === chain))
    // Pools that pass every check come first; the rest follow so nothing is hidden.
    .sort((a, b) => Number(b.eligible) - Number(a.eligible) || (sortBy === 'tvl' ? b.pool.tvlUsd - a.pool.tvlUsd : sortBy === 'apy' ? b.pool.apy - a.pool.apy : (b.metrics?.sustainableApy ?? -1) - (a.metrics?.sustainableApy ?? -1)))
    .slice(0, limit)
  const pools = rows.map((a) => ({
    id: a.pool.id,
    protocol: PROTOCOL_LABELS[a.pool.family],
    symbol: a.pool.symbol,
    chain: a.pool.chain,
    apyPercent: round(a.pool.apy),
    baseApyPercent: round(a.pool.apyBase),
    rewardApyPercent: round(a.pool.apyReward),
    avg7dPercent: round(a.metrics?.avg7),
    avg30dPercent: round(a.metrics?.avg30),
    sustainableApyPercent: round(a.metrics?.sustainableApy),
    volatility30dPp: round(a.metrics?.volatility30),
    tvlUsd: Math.round(a.pool.tvlUsd),
    risk: a.risk.level,
    eligibleForStrategies: a.eligible,
  }))
  return {
    ok: true,
    data: {
      network: 'Mainnet market data (DeFiLlama). Not Arc Testnet.',
      updatedAt: state.payload?.updatedAt ? new Date(state.payload.updatedAt).toISOString() : null,
      totalPools: state.payload?.pools.length ?? 0,
      pools,
      note: 'Risk levels use only yield, TVL and liquidity statistics; they are not safety claims.',
    },
    cards: [{ kind: 'pools', rows: rows.map((a) => ({ id: a.pool.id, label: `${PROTOCOL_LABELS[a.pool.family]} ${a.pool.symbol}`, chain: a.pool.chain, apy: a.pool.apy, avg30: a.metrics?.avg30 ?? null, tvlUsd: a.pool.tvlUsd, risk: a.risk.level })) }],
  }
}

async function getPoolHistory(args: Record<string, unknown>): Promise<ToolResult> {
  const id = typeof args.poolId === 'string' ? args.poolId : ''
  const error = await ensureMarket()
  if (error) return { ok: false, error }
  const state = getMarketState()
  const pool = state.payload?.pools.find((p) => p.id === id)
  if (!pool) return { ok: false, error: 'Unknown pool id. Call getMarketPools first and use one of its ids.' }
  await ensureHistory(id)
  const analysis = analyzePools(getMarketState(), getMarketState().receivedAt ?? 0).find((a) => a.pool.id === id)
  if (!analysis || analysis.historyStatus !== 'ready') return { ok: false, error: 'The history for this pool could not be loaded.' }
  const m = analysis.metrics
  return {
    ok: true,
    data: {
      pool: `${PROTOCOL_LABELS[pool.family]} ${pool.symbol} on ${pool.chain}`,
      observations: analysis.history.length,
      firstObservation: analysis.history.length ? new Date(analysis.history[0].t).toISOString().slice(0, 10) : null,
      metrics: m
        ? {
            currentApyPercent: round(m.currentApy),
            avg7dPercent: round(m.avg7),
            avg30dPercent: round(m.avg30),
            avg90dPercent: round(m.avg90),
            volatility30dPp: round(m.volatility30),
            tvlChange30d: round(m.tvlChange30, 3),
            tvlDrawdown30d: round(m.tvlDrawdown30, 3),
            rewardDependency: round(m.rewardDependency, 3),
            completeness90d: round(m.completeness, 2),
          }
        : null,
      risk: { level: analysis.risk.level, reasons: analysis.risk.reasons },
      eligibleForStrategies: analysis.eligible,
      exclusions: analysis.exclusions,
    },
  }
}

function getArcPoolStats(ctx: ToolContext): ToolResult {
  const a = ctx.arc
  if (!a) return { ok: false, error: 'The Arc Testnet pool could not be read right now.' }
  return {
    ok: true,
    data: {
      network: 'Arc Testnet (test funds)',
      totalStakedUsdc: round(a.tvl, 4),
      idleUsdc: round(a.idle, 4),
      lentToVaultsUsdc: round(a.deployed, 4),
      pendingVaultYieldUsdc: round(a.pendingYield, 6),
      rewardStreamAprPercent: round(a.streamApr),
      usdcPerRusdc: round(a.exchangeRate, 6),
      rewardsStillVestingUsdc: round(a.lockedRewards, 6),
      idleReserveTargetPercent: a.bufferPct ?? null,
      depositsPaused: a.paused ?? null,
      note: a.tvl <= 0 ? 'The pool has no deposits yet.' : undefined,
    },
    cards: [{ kind: 'navigate', to: '/', label: 'Open Stake' }],
  }
}

function getUserPortfolio(args: Record<string, unknown>, ctx: ToolContext): ToolResult {
  const wanted = typeof args.address === 'string' && args.address ? args.address.toLowerCase() : undefined
  if (!ctx.address) return { ok: false, error: 'No wallet is connected. Connect a wallet to see a staking balance.' }
  if (wanted && wanted !== ctx.address.toLowerCase()) return { ok: false, error: 'Only the connected wallet can be read here.' }
  const p = ctx.position
  if (!p) return { ok: false, error: 'The position is still loading. Try again in a moment.' }
  return {
    ok: true,
    data: {
      network: 'Arc Testnet (test funds)',
      address: ctx.address,
      rusdcBalance: round(p.shares, 6),
      stakedValueUsdc: round(p.stakedValue, 6),
      originalStakeUsdc: round(p.principal, 6),
      rewardsEarnedUsdc: round(p.earned, 6),
      readyToClaimUsdc: round(p.claimable, 6),
      note: 'Earnings are estimated from this wallet\'s deposits and withdrawals in the pool; rUSDC received by transfer is not counted.',
    },
    cards: [{ kind: 'navigate', to: '/rewards', label: 'Open Rewards' }],
  }
}

async function generateStrategyTool(args: Record<string, unknown>): Promise<ToolResult> {
  const amount = num(args.amount)
  if (amount === undefined || amount <= 0) return { ok: false, error: 'An investment amount above zero is required.' }
  const error = await ensureMarket()
  if (error) return { ok: false, error }
  const profile = PROFILES.find((p) => p === args.riskProfile) ?? DEFAULT_PARAMS.profile
  const params = {
    amount,
    durationDays: Math.max(1, Math.round(num(args.durationDays) ?? 90)),
    profile,
    reservePct: num(args.reservePercent) ?? DEFAULT_PARAMS.reservePct,
    maxPerProtocolPct: num(args.maxPerProtocolPercent) ?? DEFAULT_PARAMS.maxPerProtocolPct,
  }
  const candidates = getCandidates()
  if (candidates.length < 2) return { ok: false, error: 'Fewer than two pools have loaded history yet, so no strategy can be built. Try again shortly.' }
  const r = buildStrategy(candidates, params, getMarketState().receivedAt ?? 0)
  const holdings = r.allocations.map((a) => ({ label: `${PROTOCOL_LABELS[a.pool.family]} ${a.pool.symbol} (${a.pool.chain})`, weight: a.weight }))
  return {
    ok: true,
    data: {
      note: 'Simulated allocation on mainnet market data. Estimates only. ZAROAT DEFI does not deposit into these protocols.',
      params,
      estimatedApyPercent: round(r.estimatedApy),
      estimatedEarningsUsdc: round(r.earningsOverDuration),
      estimatedMonthlyEarningsUsdc: round(r.monthlyEarnings),
      reservePercent: round(r.reserveWeight * 100, 1),
      portfolioRisk: r.portfolioRisk,
      holdings: holdings.map((h) => ({ ...h, weightPercent: round(h.weight * 100, 1) })),
      issues: r.issues,
      eligiblePools: r.eligibleCount,
    },
    cards: [
      { kind: 'strategy', amount, days: params.durationDays, profile, estimatedApy: r.estimatedApy, earnings: r.earningsOverDuration, reservePct: r.reserveWeight * 100, risk: r.portfolioRisk, holdings, issues: r.issues },
      { kind: 'navigate', to: `/intelligence?tab=strategy&amount=${amount}&days=${params.durationDays}&profile=${profile}`, label: 'Open in AI Strategy' },
    ],
  }
}

async function runBacktestTool(args: Record<string, unknown>): Promise<ToolResult> {
  const amount = num(args.amount)
  if (amount === undefined || amount <= 0) return { ok: false, error: 'An initial capital above zero is required.' }
  const error = await ensureMarket()
  if (error) return { ok: false, error }
  const candidates = getCandidates()
  if (candidates.length < 2) return { ok: false, error: 'Not enough pool history has loaded to backtest yet.' }
  const days = Math.min(365, Math.max(14, Math.round(num(args.days) ?? 90)))
  const latest = Math.max(...candidates.map((c) => c.history[c.history.length - 1].t))
  const rebalance: Rebalance = args.rebalance === 'daily' || args.rebalance === 'monthly' ? args.rebalance : 'weekly'
  const result = runBacktest({
    candidates,
    initialCapital: amount,
    start: latest - days * DAY_MS,
    end: latest,
    profile: PROFILES.find((p) => p === args.riskProfile) ?? 'balanced',
    rebalance,
    costBps: num(args.costBps) ?? 5,
  })
  if (!result.ok) return { ok: false, error: result.error }
  return {
    ok: true,
    data: {
      note: 'Hypothetical historical simulation, not a prediction. Survivorship bias applies.',
      from: new Date(result.effectiveStart).toISOString().slice(0, 10),
      to: new Date(result.effectiveEnd).toISOString().slice(0, 10),
      runs: result.runs.map((r) => ({ strategy: r.label, finalUsdc: round(r.final), earningsUsdc: round(r.earnings), annualizedPercent: round(r.annualizedReturn * 100), volatilityPercent: round(r.volatility), rebalances: r.rebalances, costsUsdc: round(r.costs) })),
      warnings: result.warnings,
    },
    cards: [{ kind: 'navigate', to: '/intelligence?tab=backtest', label: 'Open Backtesting' }],
  }
}

function runStressTool(args: Record<string, unknown>, ctx: ToolContext): ToolResult {
  const scenario = SCENARIO_IDS.find((s) => s === args.scenario)
  if (!scenario) return { ok: false, error: `Unknown scenario. Use one of: ${SCENARIO_IDS.join(', ')}.` }
  const live = ctx.arc && ctx.arc.tvl > 0
  let state: PoolState
  if (live && ctx.arc) {
    state = { tvl: ctx.arc.tvl, idle: ctx.arc.idle, deployed: ctx.arc.deployed, apy: ctx.arc.streamApr ?? 0, source: 'live' }
  } else {
    const tvl = num(args.poolTvl) ?? 100_000
    const idlePct = Math.min(100, Math.max(0, num(args.idlePercent) ?? 10))
    if (tvl <= 0) return { ok: false, error: 'The hypothetical pool TVL must be above zero.' }
    state = { tvl, idle: (tvl * idlePct) / 100, deployed: tvl * (1 - idlePct / 100), apy: 4, source: 'hypothetical' }
  }
  const r = runStress(scenario, state)
  return {
    ok: true,
    data: {
      scenario: r.scenario.title,
      basis: state.source === 'live' ? 'Live Arc Testnet pool numbers with a simulated event' : 'Hypothetical pool values (the live pool has no deposits)',
      poolTvlUsdc: round(state.tvl, 2),
      idleUsdc: round(state.idle, 2),
      withdrawalDemandUsdc: round(r.demand, 2),
      availableLiquidityUsdc: round(r.available, 2),
      shortfallUsdc: round(r.shortfall, 2),
      coverageRatio: round(r.coverageRatio, 3),
      valueImpactUsd: round(r.valueImpact, 2),
      yieldChangePerYearUsd: round(r.yieldImpactPerYear, 2),
      recommendedIdleReservePercent: round(r.recommendedReservePct, 1),
      mitigations: r.mitigations,
      notes: r.notes,
      caveat: 'Simulation. Coverage counts idle USDC only; vault liquidity is not verified.',
    },
    cards: [{ kind: 'navigate', to: '/intelligence?tab=overview', label: 'Open AI Guardian' }],
  }
}

function estimateStakingEarnings(args: Record<string, unknown>, ctx: ToolContext): ToolResult {
  const amount = num(args.amount)
  const days = num(args.days)
  if (amount === undefined || amount <= 0 || days === undefined || days <= 0) return { ok: false, error: 'An amount and a number of days above zero are required.' }
  const apr = ctx.arc?.streamApr
  if (apr === undefined) return { ok: false, error: 'The pool reward rate could not be read right now.' }
  const earnings = amount * (Math.pow(1 + apr / 100, days / 365) - 1)
  return {
    ok: true,
    data: {
      network: 'Arc Testnet (test funds)',
      assumption: `The current reward stream of ${apr.toFixed(2)}% APR continues unchanged. It does not: the stream vests over a day and then depends on new vault yield or added rewards.`,
      stakedUsdc: amount,
      days,
      estimatedEarningsUsdc: round(earnings, 4),
      note: apr <= 0 ? 'No rewards are streaming right now, so the estimate is zero.' : 'Estimate only, not a promise.',
    },
    cards: [{ kind: 'stake', amount }],
  }
}

/** Runs one tool by name. Unknown names and bad arguments return an error result; nothing throws. */
export async function executeTool(name: string, rawArgs: unknown, ctx: ToolContext): Promise<ToolResult> {
  const args = isRecord(rawArgs) ? rawArgs : {}
  try {
    switch (name) {
      case 'getMarketPools':
        return await getMarketPools(args)
      case 'getPoolHistory':
        return await getPoolHistory(args)
      case 'getArcPoolStats':
        return getArcPoolStats(ctx)
      case 'getUserPortfolio':
        return getUserPortfolio(args, ctx)
      case 'generateStrategy':
        return await generateStrategyTool(args)
      case 'runBacktest':
        return await runBacktestTool(args)
      case 'runStressTest':
        return runStressTool(args, ctx)
      case 'estimateStakingEarnings':
        return estimateStakingEarnings(args, ctx)
      default:
        return { ok: false, error: `Unknown tool ${name}.` }
    }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'The tool failed.' }
  }
}

/** Plain-language Arc pool reading used by the rule-based assistant. */
export function describeArcRisk(ctx: ToolContext): string | undefined {
  if (!ctx.arc) return undefined
  const a = assessArcPool(ctx.arc)
  return `${a.level}: ${a.reasons[0]}`
}
