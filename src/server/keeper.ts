import { createPublicClient, createWalletClient, defineChain, getAddress, http, isHex, parseAbi } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { requireChain } from '../onchain-facts'

/**
 * Pool keeper: sends the pool's public `sync()` when there is idle USDC to lend or vault yield to harvest.
 * `sync()` can be called by anyone and moves no funds to the keeper; the keeper wallet only pays gas, so it holds
 * nothing but testnet gas. The key is read from the server environment and never leaves it.
 */

type Env = Record<string, string | undefined>

/** Pool address baked in at build time from .env.production (see scripts/build-api.ts). */
declare const __DEFAULT_POOL_ADDRESS__: string | undefined

const ARC_TESTNET_ID = 5042002
/** Native balance (18 decimals) the keeper needs before it sends a transaction. */
const MIN_GAS = 10n ** 16n

const POOL_ABI = parseAbi([
  'function rebalanceAmount() view returns (uint256)',
  'function pendingYield() view returns (uint256)',
  'function sync() returns (uint256 gain, uint256 moved)',
])

const serverEnv = (): Env => (globalThis as { process?: { env?: Env } }).process?.env ?? {}

export type KeeperResult =
  | { status: 'disabled'; reason: string }
  | { status: 'idle'; rebalanceAmount: string; pendingYield: string }
  | { status: 'unfunded'; keeper: string; message: string }
  | { status: 'updated'; txHash: string; rebalanceAmount: string; pendingYield: string }
  | { status: 'error'; message: string }

function config(env: Env) {
  const key = env.KEEPER_PRIVATE_KEY?.trim()
  if (!key) return { error: 'KEEPER_PRIVATE_KEY is not set' } as const
  const normalized = key.startsWith('0x') ? key : `0x${key}`
  if (!isHex(normalized) || normalized.length !== 66) return { error: 'KEEPER_PRIVATE_KEY is not a valid private key' } as const
  const poolRaw = env.VITE_ARC_POOL_ADDRESS || (typeof __DEFAULT_POOL_ADDRESS__ === 'string' ? __DEFAULT_POOL_ADDRESS__ : undefined)
  if (!poolRaw) return { error: 'The pool address is not configured' } as const
  const fact = requireChain(ARC_TESTNET_ID)
  const rpcUrl = env.RPC_URL_Arc_Testnet || fact.rpcUrls[0]
  if (!rpcUrl) return { error: 'No RPC URL is available for Arc Testnet' } as const
  const chain = defineChain({
    id: ARC_TESTNET_ID,
    name: fact.name,
    nativeCurrency: { name: 'USDC', symbol: 'USDC', decimals: fact.nativeCurrency.decimals },
    rpcUrls: { default: { http: [rpcUrl] } },
  })
  const minUsdc = Number(env.KEEPER_MIN_USDC ?? '0.5')
  return {
    account: privateKeyToAccount(normalized),
    pool: getAddress(poolRaw),
    chain,
    rpcUrl,
    // USDC has 6 decimals on its token interface.
    minRaw: BigInt(Math.round((Number.isFinite(minUsdc) && minUsdc >= 0 ? minUsdc : 0.5) * 1_000_000)),
  } as const
}

/** Whether a keeper is configured and its address. Never the key. */
export function keeperIdentity(env: Env = serverEnv()): { enabled: boolean; address?: string } {
  const c = config(env)
  return 'error' in c ? { enabled: false } : { enabled: true, address: c.account.address }
}

/** Public status for the page. `funded` is false when the keeper has no gas, so the page never promises updates it cannot make. */
export async function keeperStatus(env: Env = serverEnv()): Promise<{ enabled: boolean; address?: string; funded: boolean }> {
  const c = config(env)
  if ('error' in c) return { enabled: false, funded: false }
  try {
    const client = createPublicClient({ chain: c.chain, transport: http(c.rpcUrl) })
    const gas = await client.getBalance({ address: c.account.address })
    return { enabled: true, address: c.account.address, funded: gas >= MIN_GAS }
  } catch {
    return { enabled: true, address: c.account.address, funded: false }
  }
}

let running: Promise<KeeperResult> | undefined

/** Runs one keeper pass. Overlapping calls share one pass, so a double trigger cannot send two transactions. */
export function runKeeper(env: Env = serverEnv()): Promise<KeeperResult> {
  running ??= pass(env).finally(() => {
    running = undefined
  })
  return running
}

async function pass(env: Env): Promise<KeeperResult> {
  const c = config(env)
  if ('error' in c) return { status: 'disabled', reason: String(c.error) }
  try {
    const transport = http(c.rpcUrl)
    const publicClient = createPublicClient({ chain: c.chain, transport })
    const [rebalance, pending] = await Promise.all([
      publicClient.readContract({ address: c.pool, abi: POOL_ABI, functionName: 'rebalanceAmount' }),
      publicClient.readContract({ address: c.pool, abi: POOL_ABI, functionName: 'pendingYield' }),
    ])
    const summary = { rebalanceAmount: rebalance.toString(), pendingYield: pending.toString() }
    // Skip when there is little to do, so the keeper does not burn gas for dust.
    if (rebalance < c.minRaw && pending < c.minRaw) return { status: 'idle', ...summary }

    const gas = await publicClient.getBalance({ address: c.account.address })
    if (gas < MIN_GAS) {
      return { status: 'unfunded', keeper: c.account.address, message: 'The keeper wallet needs a little testnet USDC for gas.' }
    }
    const { request } = await publicClient.simulateContract({ account: c.account, address: c.pool, abi: POOL_ABI, functionName: 'sync' })
    const wallet = createWalletClient({ account: c.account, chain: c.chain, transport })
    const txHash = await wallet.writeContract(request)
    await publicClient.waitForTransactionReceipt({ hash: txHash, timeout: 45_000 })
    return { status: 'updated', txHash, ...summary }
  } catch (error) {
    // Only the first line of the message, so nothing sensitive from a provider error is echoed back.
    const message = error instanceof Error ? (('shortMessage' in error && typeof error.shortMessage === 'string' ? error.shortMessage : error.message).split('\n')[0] ?? 'failed').slice(0, 200) : 'failed'
    return { status: 'error', message }
  }
}
