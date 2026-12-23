import { useEffect, useSyncExternalStore } from 'react'
import type { Candidate } from './optimizer'
import type { HistoryPayload, HistoryPoint, MarketPool, PoolsPayload } from './types'

/**
 * Client cache for mainnet market data. It talks only to our own /api proxy, limits itself to a few requests at a
 * time, validates every response, and never replaces a failed request with made-up data.
 */

export type HistoryStatus = 'loading' | 'ready' | 'error'
export interface HistoryEntry {
  status: HistoryStatus
  points: HistoryPoint[]
  error?: string
  updatedAt?: number
  stale?: boolean
}

export interface MarketState {
  status: 'idle' | 'loading' | 'ready' | 'error'
  refreshing: boolean
  error?: string
  payload?: PoolsPayload
  /** When the browser last received pools successfully. */
  receivedAt?: number
  histories: Record<string, HistoryEntry>
  version: number
}

const REFRESH_MS = 5 * 60_000
/** A payload older than this is flagged as stale even if the server says it is fresh. */
export const STALE_AFTER_MS = 10 * 60_000
const HISTORY_CONCURRENCY = 4
/** Histories loaded automatically after the pool list, largest TVL first. */
export const AUTO_HISTORY_COUNT = 36

let state: MarketState = { status: 'idle', refreshing: false, histories: {}, version: 0 }
const listeners = new Set<() => void>()

function set(next: Partial<MarketState>) {
  state = { ...state, ...next, version: state.version + 1 }
  listeners.forEach((fn) => fn())
}

export const getMarketState = (): MarketState => state
const subscribe = (fn: () => void) => {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const FAMILIES = ['aave-v3', 'morpho', 'compound-v3', 'yearn', 'fluid']
const CHAINS = ['Ethereum', 'Base', 'Arbitrum', 'Optimism', 'Polygon']

/** Rejects anything that does not look like the proxy's pools payload. */
export function parsePoolsPayload(body: unknown): PoolsPayload {
  if (!isRecord(body) || !Array.isArray(body.pools) || typeof body.updatedAt !== 'number') throw new Error('The market data response had an unexpected shape')
  const pools: MarketPool[] = []
  for (const row of body.pools as unknown[]) {
    if (
      isRecord(row) &&
      typeof row.id === 'string' &&
      typeof row.family === 'string' &&
      FAMILIES.includes(row.family) &&
      typeof row.chain === 'string' &&
      CHAINS.includes(row.chain) &&
      typeof row.symbol === 'string' &&
      typeof row.tvlUsd === 'number' &&
      Number.isFinite(row.tvlUsd) &&
      typeof row.apy === 'number' &&
      Number.isFinite(row.apy)
    ) {
      pools.push(row as unknown as MarketPool)
    }
  }
  if (pools.length === 0) throw new Error('The market data response contained no valid pools')
  return {
    pools,
    updatedAt: body.updatedAt,
    stale: body.stale === true,
    projects: Array.isArray(body.projects) ? (body.projects as unknown[]).filter((p): p is string => typeof p === 'string') : [],
    missingFamilies: Array.isArray(body.missingFamilies) ? (body.missingFamilies as PoolsPayload['missingFamilies']) : [],
    source: 'DefiLlama',
  }
}

export function parseHistoryPayload(body: unknown): HistoryPayload {
  if (!isRecord(body) || !Array.isArray(body.points) || typeof body.id !== 'string') throw new Error('The history response had an unexpected shape')
  const points: HistoryPoint[] = []
  for (const row of body.points as unknown[]) {
    if (isRecord(row) && typeof row.t === 'number' && typeof row.apy === 'number' && typeof row.tvlUsd === 'number' && Number.isFinite(row.apy) && Number.isFinite(row.tvlUsd)) {
      points.push({
        t: row.t,
        apy: row.apy,
        tvlUsd: row.tvlUsd,
        apyBase: typeof row.apyBase === 'number' ? row.apyBase : null,
        apyReward: typeof row.apyReward === 'number' ? row.apyReward : null,
      })
    }
  }
  return { id: body.id, points, updatedAt: typeof body.updatedAt === 'number' ? body.updatedAt : Date.now(), stale: body.stale === true }
}

async function getJson(url: string): Promise<unknown> {
  const response = await fetch(url, { headers: { accept: 'application/json' } })
  if (!response.ok) {
    let detail = ''
    try {
      const body = (await response.json()) as unknown
      if (isRecord(body) && typeof body.error === 'string') detail = `: ${body.error}`
    } catch {
      // The error body was not JSON.
    }
    throw new Error(`Market data request failed (${response.status})${detail}`)
  }
  return (await response.json()) as unknown
}

let poolsPromise: Promise<void> | undefined

/** Loads the pool list. Failures keep the previous data and report the error; they never substitute other data. */
export function refreshPools(): Promise<void> {
  poolsPromise ??= (async () => {
    set(state.payload ? { refreshing: true } : { status: 'loading', refreshing: true })
    try {
      const payload = parsePoolsPayload(await getJson('/api/llama/pools'))
      set({ status: 'ready', refreshing: false, error: undefined, payload, receivedAt: Date.now() })
      void ensureTop(AUTO_HISTORY_COUNT)
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Market data is unavailable'
      set({ status: state.payload ? 'ready' : 'error', refreshing: false, error: message })
    }
  })().finally(() => {
    poolsPromise = undefined
  })
  return poolsPromise
}

// ---- histories, loaded a few at a time ---------------------------------------------------------

let running = 0
const queue: (() => void)[] = []
const pending = new Map<string, Promise<void>>()

async function withSlot<T>(task: () => Promise<T>): Promise<T> {
  if (running >= HISTORY_CONCURRENCY) await new Promise<void>((resolve) => queue.push(resolve))
  running += 1
  try {
    return await task()
  } finally {
    running -= 1
    queue.shift()?.()
  }
}

function setHistory(id: string, entry: HistoryEntry) {
  set({ histories: { ...state.histories, [id]: entry } })
}

export function ensureHistory(id: string, force = false): Promise<void> {
  const current = state.histories[id]
  if (!force && current && (current.status === 'ready' || current.status === 'loading')) return pending.get(id) ?? Promise.resolve()
  const existing = pending.get(id)
  if (existing) return existing
  setHistory(id, { status: 'loading', points: current?.points ?? [] })
  const job = withSlot(async () => {
    try {
      const payload = parseHistoryPayload(await getJson(`/api/llama/chart?id=${encodeURIComponent(id)}`))
      setHistory(id, { status: 'ready', points: payload.points, updatedAt: payload.updatedAt, stale: payload.stale })
    } catch (error) {
      setHistory(id, { status: 'error', points: current?.points ?? [], error: error instanceof Error ? error.message : 'History unavailable' })
    }
  }).finally(() => pending.delete(id))
  pending.set(id, job)
  return job
}

export async function ensureHistories(ids: string[]): Promise<void> {
  await Promise.all(ids.map((id) => ensureHistory(id)))
}

export function ensureTop(count: number): Promise<void> {
  const pools = state.payload?.pools ?? []
  return ensureHistories(pools.slice(0, count).map((p) => p.id))
}

export function retryFailed(): Promise<void> {
  const failed = Object.entries(state.histories).filter(([, h]) => h.status === 'error').map(([id]) => id)
  return Promise.all([state.status === 'error' || state.error ? refreshPools() : Promise.resolve(), ...failed.map((id) => ensureHistory(id, true))]).then(() => undefined)
}

/** Pools whose history has loaded, ready for the engines. */
export function getCandidates(): Candidate[] {
  const pools = state.payload?.pools ?? []
  return pools.flatMap((pool) => {
    const entry = state.histories[pool.id]
    return entry && entry.status === 'ready' && entry.points.length > 0 ? [{ pool, history: entry.points }] : []
  })
}

export function isStale(s: MarketState = state): boolean {
  if (!s.payload) return false
  return s.payload.stale || Date.now() - s.payload.updatedAt > STALE_AFTER_MS
}

let users = 0
let timer: number | undefined

/** Starts loading and the five-minute refresh while at least one component uses market data. */
export function useMarket(): MarketState {
  const snapshot = useSyncExternalStore(subscribe, getMarketState, getMarketState)
  useEffect(() => {
    users += 1
    if (users === 1) {
      if (state.status === 'idle' || Date.now() - (state.receivedAt ?? 0) > REFRESH_MS) void refreshPools()
      timer = window.setInterval(() => {
        if (document.visibilityState === 'visible') void refreshPools()
      }, REFRESH_MS)
    }
    return () => {
      users -= 1
      if (users === 0 && timer !== undefined) window.clearInterval(timer)
    }
  }, [])
  return snapshot
}
