import { useQuery } from '@tanstack/react-query'
import { decodeEventLog, parseAbi, toEventSelector, type Address, type Hash, type Hex } from 'viem'
import { usePublicClient } from 'wagmi'
import { requireChain } from '@/onchain-facts'
import { CHAIN_ID, DEPLOY_BLOCK, POOL_ADDRESS } from '@/lib/pool'

const eventsAbi = parseAbi([
  'event Deposit(address indexed sender, address indexed owner, uint256 assets, uint256 shares)',
  'event Withdraw(address indexed sender, address indexed receiver, address indexed owner, uint256 assets, uint256 shares)',
  'event RewardsAdded(address indexed funder, uint256 amount, uint256 commissionAssets)',
  'event Harvested(address indexed caller, uint256 gain)',
])

/** Blocks queried per request while catching up. The Arc RPC rejects ranges of 10,000 blocks or more. */
const SCAN_STEP = 9_000n
/** Pause between requests so a long catch-up does not trip the RPC rate limit. */
const SCAN_PAUSE_MS = 150
/** Tries per request when the RPC says to slow down. */
const MAX_TRIES = 4
const STORAGE_KEY = `arcpool-events-v2:${POOL_ADDRESS.toLowerCase()}`
/** If the explorer is down, only this many of the newest blocks are read straight from the RPC. */
const FALLBACK_LOOKBACK = 90_000n
/** The explorer can trail the RPC by a little, so each refresh re-reads this many blocks and de-duplicates. */
const EXPLORER_OVERLAP = 300n
/** Newest events that get a timestamp lookup. */
const TIMESTAMPED = 40

interface Base {
  block: bigint
  logIndex: number
  txHash: Hash
}
export type PoolEvent =
  | (Base & { kind: 'deposit'; owner: Address; assets: bigint; shares: bigint })
  | (Base & { kind: 'withdraw'; owner: Address; assets: bigint; shares: bigint })
  | (Base & { kind: 'reward'; funder: Address; amount: bigint; commission: bigint })
  | (Base & { kind: 'harvest'; caller: Address; gain: bigint })

interface EventsState {
  scanned: bigint
  head: bigint
  events: PoolEvent[]
  times: Record<string, number>
}

const KEY = ['pool-events', POOL_ADDRESS] as const

// Progress lives outside React so a failed or interrupted scan resumes where it stopped,
// and a reload resumes from the browser's saved copy instead of starting from the deployment block.
let memory: EventsState | undefined

function reviveBigInt(_key: string, value: unknown): unknown {
  return typeof value === 'string' && /^\d+n$/.test(value) ? BigInt(value.slice(0, -1)) : value
}

function replaceBigInt(_key: string, value: unknown): unknown {
  return typeof value === 'bigint' ? `${value}n` : value
}

function loadSaved(): EventsState | undefined {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) return undefined
    const parsed = JSON.parse(raw, reviveBigInt) as EventsState
    return typeof parsed.scanned === 'bigint' && Array.isArray(parsed.events) ? parsed : undefined
  } catch {
    return undefined
  }
}

function save(state: EventsState) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state, replaceBigInt))
  } catch {
    // Storage can be full or blocked; the scan still works without it.
  }
}

const sleep = (ms: number) => new Promise((resolve) => window.setTimeout(resolve, ms))

function isRateLimited(error: unknown): boolean {
  const text = error instanceof Error ? `${error.message} ${'details' in error ? String(error.details) : ''}` : ''
  return /429|too many|rate limit/i.test(text)
}

type EventName = 'Deposit' | 'Withdraw' | 'RewardsAdded' | 'Harvested'

/** Turns a decoded log into a pool event, or undefined when a field is missing. */
function toPoolEvent(eventName: string, args: Record<string, unknown>, base: Base): PoolEvent | undefined {
  if (eventName === 'Deposit' || eventName === 'Withdraw') {
    const { owner, assets, shares } = args as { owner?: Address; assets?: bigint; shares?: bigint }
    if (owner === undefined || assets === undefined || shares === undefined) return undefined
    return { ...base, kind: eventName === 'Deposit' ? 'deposit' : 'withdraw', owner, assets, shares }
  }
  if (eventName === 'Harvested') {
    const { caller, gain } = args as { caller?: Address; gain?: bigint }
    return caller === undefined || gain === undefined ? undefined : { ...base, kind: 'harvest', caller, gain }
  }
  if (eventName === 'RewardsAdded') {
    const { funder, amount, commissionAssets } = args as { funder?: Address; amount?: bigint; commissionAssets?: bigint }
    if (funder === undefined || amount === undefined || commissionAssets === undefined) return undefined
    return { ...base, kind: 'reward', funder, amount, commission: commissionAssets }
  }
  return undefined
}

const EVENT_NAMES: readonly EventName[] = ['Deposit', 'Withdraw', 'RewardsAdded', 'Harvested']

interface ExplorerLog {
  blockNumber: string
  timeStamp: string
  logIndex: string
  transactionHash: Hash
  topics: (string | null)[]
  data: Hex
}

/**
 * Reads pool logs from the block explorer's log API. One request covers any block range, so a long
 * history costs a handful of calls instead of hundreds of 9,000-block RPC reads.
 */
async function fetchFromExplorer(fromBlock: bigint): Promise<{ events: PoolEvent[]; times: Record<string, number> }> {
  const base = requireChain(CHAIN_ID).explorerBase
  const events: PoolEvent[] = []
  const times: Record<string, number> = {}

  for (const name of EVENT_NAMES) {
    const definition = eventsAbi.find((item) => item.type === 'event' && item.name === name)
    if (!definition) continue
    const topic0 = toEventSelector(definition)
    let from = fromBlock
    for (let page = 0; page < 50; page += 1) {
      const url = `${base}/api?module=logs&action=getLogs&fromBlock=${from}&toBlock=latest&address=${POOL_ADDRESS}&topic0=${topic0}`
      const response = await fetch(url)
      if (!response.ok) throw new Error(`Explorer answered ${response.status}`)
      const body = (await response.json()) as { result?: unknown }
      const rows = Array.isArray(body.result) ? (body.result as ExplorerLog[]) : []
      for (const row of rows) {
        const topics = row.topics.filter((topic): topic is Hex => typeof topic === 'string')
        const decoded = decodeEventLog({ abi: eventsAbi, topics: topics as [Hex, ...Hex[]], data: row.data })
        const block = BigInt(row.blockNumber)
        const event = toPoolEvent(decoded.eventName, decoded.args, {
          block,
          logIndex: Number(BigInt(row.logIndex)),
          txHash: row.transactionHash,
        })
        if (event) events.push(event)
        times[block.toString()] = Number(BigInt(row.timeStamp))
      }
      // The API returns everything it has for the range. A very large answer is read again from the last block.
      if (rows.length < 1000) break
      from = BigInt(rows[rows.length - 1].blockNumber) + 1n
    }
  }
  return { events, times }
}

function mergeEvents(known: PoolEvent[], incoming: PoolEvent[]): PoolEvent[] {
  const seen = new Set(known.map((e) => `${e.txHash}-${e.logIndex}`))
  const merged = [...known]
  for (const event of incoming) {
    const key = `${event.txHash}-${event.logIndex}`
    if (!seen.has(key)) {
      seen.add(key)
      merged.push(event)
    }
  }
  return merged.sort((a, b) => (a.block === b.block ? a.logIndex - b.logIndex : a.block < b.block ? -1 : 1))
}

/**
 * Pool history read straight from chain logs. It starts at the block the pool was
 * deployed in and only fetches new blocks on each refresh.
 */
export function usePoolEvents(options: { enabled?: boolean } = {}) {
  const { enabled = true } = options
  const client = usePublicClient({ chainId: CHAIN_ID })

  return useQuery({
    queryKey: KEY,
    enabled: enabled && client !== undefined,
    refetchInterval: 30_000,
    retry: 2,
    retryDelay: (attempt) => 3_000 * (attempt + 1),
    queryFn: async (): Promise<EventsState> => {
      if (!client) throw new Error('No client')
      memory ??= loadSaved()
      let state: EventsState = memory ?? { scanned: DEPLOY_BLOCK - 1n, head: DEPLOY_BLOCK, events: [], times: {} }
      const head = await client.getBlockNumber()
      // Browser data from a different chain state (for example a reset testnet) is dropped.
      if (state.scanned > head) state = { scanned: DEPLOY_BLOCK - 1n, head, events: [], times: {} }

      let from = state.scanned + 1n

      try {
        const found = await fetchFromExplorer(from)
        state = {
          ...state,
          // The explorer can lag the RPC slightly, so keep a margin and let the next refresh re-read it.
          scanned: head > EXPLORER_OVERLAP ? head - EXPLORER_OVERLAP : head,
          head,
          events: mergeEvents(state.events, found.events),
          times: { ...state.times, ...found.times },
        }
        memory = state
        save(state)
        from = head + 1n
      } catch {
        // The explorer is unreachable: fall back to reading recent blocks straight from the RPC.
        const floor = head > FALLBACK_LOOKBACK ? head - FALLBACK_LOOKBACK : 0n
        if (from < floor) from = floor
      }

      while (from <= head) {
        const to = from + SCAN_STEP - 1n > head ? head : from + SCAN_STEP - 1n
        let logs: Awaited<ReturnType<typeof client.getLogs<undefined, typeof eventsAbi>>> | undefined
        for (let attempt = 1; attempt <= MAX_TRIES && logs === undefined; attempt += 1) {
          try {
            logs = await client.getLogs({ address: POOL_ADDRESS, events: eventsAbi, fromBlock: from, toBlock: to })
          } catch (error) {
            if (!isRateLimited(error) || attempt === MAX_TRIES) throw error
            await sleep(1_500 * attempt)
          }
        }
        const found: PoolEvent[] = []
        for (const log of logs ?? []) {
          const event = toPoolEvent(log.eventName, log.args, {
            block: log.blockNumber,
            logIndex: log.logIndex,
            txHash: log.transactionHash,
          })
          if (event) found.push(event)
        }
        // Keep progress after every request so a later failure never restarts the scan.
        state = { ...state, scanned: to, head, events: mergeEvents(state.events, found) }
        memory = state
        save(state)
        from = to + 1n
        if (from <= head) await sleep(SCAN_PAUSE_MS)
      }

      const times = { ...state.times }
      const recent = state.events.slice(-TIMESTAMPED)
      const missing = [...new Set(recent.map((e) => e.block))].filter((b) => times[b.toString()] === undefined)
      await Promise.all(
        missing.map(async (blockNumber) => {
          const block = await client.getBlock({ blockNumber })
          times[blockNumber.toString()] = Number(block.timestamp)
        }),
      )

      state = { ...state, head, times }
      memory = state
      save(state)
      return state
    },
  })
}

export function formatEventTime(times: Record<string, number>, block: bigint): string {
  const stamp = times[block.toString()]
  if (stamp === undefined) return `Block ${block.toString()}`
  return new Date(stamp * 1000).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
}
