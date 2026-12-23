import { getUsdc } from '../onchain-facts'
import type { ChainName, HistoryPayload, HistoryPoint, MarketPool, PoolsPayload, ProtocolFamily } from '../intelligence/types'
import { DAY_MS } from '../intelligence/types'

/**
 * Server-side proxy for the DeFiLlama Yield API. The browser never has to download the 12 MB pool list:
 * this module filters it, validates it, caches it and serves a small, typed payload.
 * It uses only Web-standard APIs, so the same code runs in the local API server and in Vercel functions.
 */

const POOLS_URL = 'https://yields.llama.fi/pools'
const CHART_URL = 'https://yields.llama.fi/chart/'
const POOLS_TTL_MS = 5 * 60_000
const CHART_TTL_MS = 30 * 60_000
const MIN_TVL_USD = 1_000_000
const HISTORY_DAYS = 430
const MAX_UPSTREAM = 4
const MAX_CACHED_CHARTS = 300

const CHAIN_IDS: Record<ChainName, number> = { Ethereum: 1, Base: 8453, Arbitrum: 42161, Optimism: 10, Polygon: 137 }
const FAMILIES: readonly ProtocolFamily[] = ['aave-v3', 'morpho', 'compound-v3', 'yearn', 'fluid']

/** Maps a DeFiLlama project slug to a supported family. The slugs themselves come from the API response. */
export function familyOf(project: string): ProtocolFamily | undefined {
  if (project === 'aave-v3') return 'aave-v3'
  if (project.startsWith('morpho')) return 'morpho'
  if (project === 'compound-v3') return 'compound-v3'
  if (project.startsWith('yearn')) return 'yearn'
  if (project === 'fluid-lending') return 'fluid'
  return undefined
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
const num = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null)
const str = (value: unknown): string | null => (typeof value === 'string' ? value : null)

const usdcByChain = new Map<ChainName, string>()
for (const [name, id] of Object.entries(CHAIN_IDS) as [ChainName, number][]) {
  const usdc = getUsdc(id)
  if (usdc) usdcByChain.set(name, usdc.address.toLowerCase())
}

/** Turns one raw DeFiLlama row into a market pool, or undefined when it is not an eligible USDC pool. */
export function toMarketPool(row: unknown): MarketPool | undefined {
  if (!isRecord(row)) return undefined
  const project = str(row.project)
  const chain = str(row.chain)
  const id = str(row.pool)
  if (!project || !chain || !id) return undefined
  const family = familyOf(project)
  if (!family || !(chain in CHAIN_IDS)) return undefined
  const chainName = chain as ChainName

  // Single-asset pools whose only underlying token is the chain's native USDC. This excludes LP pairs,
  // multi-asset and leveraged positions, and bridged USDC.e, without relying on symbol names.
  if (row.exposure !== 'single') return undefined
  const underlying = Array.isArray(row.underlyingTokens) ? row.underlyingTokens.map((t) => String(t).toLowerCase()) : []
  const usdc = usdcByChain.get(chainName)
  if (!usdc || underlying.length !== 1 || underlying[0] !== usdc) return undefined

  const tvlUsd = num(row.tvlUsd)
  const apy = num(row.apy)
  if (tvlUsd === null || apy === null || tvlUsd < MIN_TVL_USD || apy < 0 || apy > 1000) return undefined
  const symbol = str(row.symbol)
  if (!symbol) return undefined

  return {
    id,
    family,
    project,
    chain: chainName,
    symbol,
    poolMeta: str(row.poolMeta),
    tvlUsd,
    apy,
    apyBase: num(row.apyBase),
    apyReward: num(row.apyReward),
    apyMean30d: num(row.apyMean30d),
    sigma: num(row.sigma),
    count: num(row.count),
    outlier: row.outlier === true,
    ilRisk: str(row.ilRisk),
  }
}

/** Filters and validates a raw `/pools` response. Throws when the response does not have the expected shape. */
export function parsePools(body: unknown): { pools: MarketPool[]; projects: string[] } {
  if (!isRecord(body) || body.status !== 'success' || !Array.isArray(body.data)) {
    throw new Error('Unexpected DeFiLlama pools response')
  }
  const pools: MarketPool[] = []
  const projects = new Set<string>()
  for (const row of body.data as unknown[]) {
    if (isRecord(row)) {
      const project = str(row.project)
      if (project && familyOf(project)) projects.add(project)
    }
    const pool = toMarketPool(row)
    if (pool) pools.push(pool)
  }
  if (pools.length === 0) throw new Error('DeFiLlama returned no eligible USDC pools')
  pools.sort((a, b) => b.tvlUsd - a.tvlUsd)
  return { pools, projects: [...projects].sort() }
}

/** Validates a raw `/chart/{id}` response and keeps the last year and a bit, one point per day. */
export function parseChart(body: unknown, now = Date.now()): HistoryPoint[] {
  if (!isRecord(body) || body.status !== 'success' || !Array.isArray(body.data)) {
    throw new Error('Unexpected DeFiLlama chart response')
  }
  const since = now - HISTORY_DAYS * DAY_MS
  const byDay = new Map<number, { stamp: number; point: HistoryPoint }>()
  for (const row of body.data as unknown[]) {
    if (!isRecord(row)) continue
    const stamp = typeof row.timestamp === 'string' ? Date.parse(row.timestamp) : NaN
    const apy = num(row.apy)
    const tvlUsd = num(row.tvlUsd)
    if (!Number.isFinite(stamp) || apy === null || tvlUsd === null || stamp < since || apy < 0) continue
    const day = Math.floor(stamp / DAY_MS) * DAY_MS
    // Keep the newest observation of each day, whatever order the rows arrive in.
    const known = byDay.get(day)
    if (!known || stamp >= known.stamp) byDay.set(day, { stamp, point: { t: day, apy, apyBase: num(row.apyBase), apyReward: num(row.apyReward), tvlUsd } })
  }
  return [...byDay.values()].map((v) => v.point).sort((a, b) => a.t - b.t)
}

// ---- caching and request limits -------------------------------------------------------------

interface Cached<T> {
  value: T
  at: number
}

let poolsCache: Cached<{ pools: MarketPool[]; projects: string[] }> | undefined
let poolsInFlight: Promise<Cached<{ pools: MarketPool[]; projects: string[] }>> | undefined
const chartCache = new Map<string, Cached<HistoryPoint[]>>()
const chartInFlight = new Map<string, Promise<Cached<HistoryPoint[]>>>()

let running = 0
const waiting: (() => void)[] = []
/** Runs upstream requests with at most MAX_UPSTREAM in flight, so a page of charts cannot flood DeFiLlama. */
async function limited<T>(task: () => Promise<T>): Promise<T> {
  if (running >= MAX_UPSTREAM) await new Promise<void>((resolve) => waiting.push(resolve))
  running += 1
  try {
    return await task()
  } finally {
    running -= 1
    waiting.shift()?.()
  }
}

async function fetchJson(url: string): Promise<unknown> {
  const response = await fetch(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(45_000) })
  if (!response.ok) throw new Error(`DeFiLlama answered ${response.status}`)
  return (await response.json()) as unknown
}

const json = (body: unknown, status = 200, maxAge = 300): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json',
      // Lets a CDN keep the answer for the same time as the server cache.
      'cache-control': status === 200 ? `public, s-maxage=${maxAge}, stale-while-revalidate=${maxAge * 2}` : 'no-store',
    },
  })

export async function poolsResponse(): Promise<Response> {
  const now = Date.now()
  try {
    if (!poolsCache || now - poolsCache.at > POOLS_TTL_MS) {
      poolsInFlight ??= limited(async () => ({ value: parsePools(await fetchJson(POOLS_URL)), at: Date.now() })).finally(() => {
        poolsInFlight = undefined
      })
      poolsCache = await poolsInFlight
    }
    return json(buildPoolsPayload(poolsCache, false))
  } catch (error) {
    // A failed refresh serves the last good copy, flagged as stale. It never invents data.
    if (poolsCache) return json(buildPoolsPayload(poolsCache, true), 200, 30)
    return json({ error: error instanceof Error ? error.message : 'DeFiLlama is unavailable' }, 502)
  }
}

function buildPoolsPayload(cache: Cached<{ pools: MarketPool[]; projects: string[] }>, stale: boolean): PoolsPayload {
  const present = new Set(cache.value.pools.map((p) => p.family))
  const discovered = new Set(cache.value.projects.map((p) => familyOf(p)))
  return {
    pools: cache.value.pools,
    updatedAt: cache.at,
    stale,
    projects: cache.value.projects,
    missingFamilies: FAMILIES.filter((f) => !present.has(f) && !discovered.has(f)),
    source: 'DefiLlama',
  }
}

const POOL_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function chartResponse(id: string | null): Promise<Response> {
  if (!id || !POOL_ID.test(id)) return json({ error: 'A valid pool id is required' }, 400)
  const now = Date.now()
  const cached = chartCache.get(id)
  try {
    if (!cached || now - cached.at > CHART_TTL_MS) {
      let pending = chartInFlight.get(id)
      if (!pending) {
        pending = limited(async () => ({ value: parseChart(await fetchJson(CHART_URL + id)), at: Date.now() })).finally(() => {
          chartInFlight.delete(id)
        })
        chartInFlight.set(id, pending)
      }
      const fresh = await pending
      chartCache.set(id, fresh)
      if (chartCache.size > MAX_CACHED_CHARTS) chartCache.delete(chartCache.keys().next().value as string)
      return json(historyPayload(id, fresh, false), 200, 1800)
    }
    return json(historyPayload(id, cached, false), 200, 1800)
  } catch (error) {
    if (cached) return json(historyPayload(id, cached, true), 200, 30)
    return json({ error: error instanceof Error ? error.message : 'DeFiLlama is unavailable' }, 502)
  }
}

function historyPayload(id: string, cache: Cached<HistoryPoint[]>, stale: boolean): HistoryPayload {
  return { id, points: cache.value, updatedAt: cache.at, stale }
}
