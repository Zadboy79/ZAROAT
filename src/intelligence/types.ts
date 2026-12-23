/** Shared types for the Intelligence features. Everything here describes mainnet market data from DeFiLlama. */

export type ProtocolFamily = 'aave-v3' | 'morpho' | 'compound-v3' | 'yearn' | 'fluid'
export type ChainName = 'Ethereum' | 'Base' | 'Arbitrum' | 'Optimism' | 'Polygon'
export type RiskProfile = 'conservative' | 'balanced' | 'aggressive'
export type RiskLevel = 'Low' | 'Moderate' | 'High' | 'Critical' | 'Insufficient Data'

export const PROTOCOL_LABELS: Record<ProtocolFamily, string> = {
  'aave-v3': 'Aave V3',
  morpho: 'Morpho',
  'compound-v3': 'Compound V3',
  yearn: 'Yearn Finance',
  fluid: 'Fluid',
}

/** One single-asset USDC pool on a mainnet, as returned by the pools proxy. */
export interface MarketPool {
  /** DeFiLlama pool id, also the id for the history endpoint. */
  id: string
  family: ProtocolFamily
  /** DeFiLlama project slug, for example `morpho-blue`. Discovered from the API, never assumed. */
  project: string
  chain: ChainName
  /** Pool symbol as listed, for example `USDC` or a Morpho vault token such as `STEAKUSDC`. */
  symbol: string
  poolMeta: string | null
  tvlUsd: number
  apy: number
  apyBase: number | null
  apyReward: number | null
  /** 30-day mean APY reported by DeFiLlama, when available. */
  apyMean30d: number | null
  /** Standard deviation of APY reported by DeFiLlama, when available. */
  sigma: number | null
  /** Number of history points DeFiLlama holds for the pool. */
  count: number | null
  outlier: boolean
  ilRisk: string | null
}

export interface PoolsPayload {
  pools: MarketPool[]
  /** Epoch milliseconds when the server last refreshed from DeFiLlama. */
  updatedAt: number
  /** True when the server could not refresh and is serving older data. */
  stale: boolean
  /** Project slugs that matched a supported protocol family in the API response. */
  projects: string[]
  /** Supported families with no matching project in the API response. */
  missingFamilies: ProtocolFamily[]
  source: 'DefiLlama'
}

/** One daily observation of a pool. `t` is epoch milliseconds. */
export interface HistoryPoint {
  t: number
  apy: number
  apyBase: number | null
  apyReward: number | null
  tvlUsd: number
}

export interface HistoryPayload {
  id: string
  points: HistoryPoint[]
  updatedAt: number
  stale: boolean
}

export const DAY_MS = 86_400_000

export interface PoolMetrics {
  /** Observations used, within the lookback window. */
  points: number
  /** Share of the last 90 days that have an observation, 0 to 1. */
  completeness: number
  currentApy: number
  currentBase: number
  avg7: number | null
  avg30: number | null
  avg90: number | null
  /** Standard deviation of daily APY over the last 30 days, in percentage points. */
  volatility30: number | null
  /** TVL change over 30 days, as a fraction. Negative is a decline. */
  tvlChange30: number | null
  /** Largest peak-to-trough TVL decline in the last 30 days, as a fraction between 0 and 1. */
  tvlDrawdown30: number | null
  /** TVL stability, 0 (unstable) to 1 (stable). */
  tvlStability: number | null
  /** Share of the 30-day APY that comes from incentive rewards, 0 to 1. */
  rewardDependency: number | null
  /** Liquidity score from TVL on a log scale: about $1M gives 0 and $1B gives 1. */
  liquidityScore: number
  /** APY the optimizer treats as repeatable today: base APY plus half of the reward APY. */
  sustainableApy: number
  /** Mean of the daily sustainable APY over 30 days. */
  sustainableAvg30: number | null
  /** Latest TVL in USD as of the date the metrics were computed. */
  tvlUsd: number
  /** Date of the newest observation used, epoch milliseconds. */
  asOf: number
}

export interface PoolWithHistory {
  pool: MarketPool
  history: HistoryPoint[]
}
