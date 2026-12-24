import { useEffect, useRef } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Sprout } from 'lucide-react'
import { useWriteContract } from 'wagmi'
import { CHAIN_ID, POOL_ADDRESS, USDC_DECIMALS, poolAbi } from '@/lib/pool'
import { formatFixed } from '@/lib/format'
import { useTxFlow } from '@/hooks/useTxFlow'
import type { PoolData } from '@/hooks/usePoolData'
import { TxButton } from './TxButton'

/**
 * Idle USDC is only lent to the vaults, and vault yield is only turned into rewards, when someone sends an
 * update. A keeper wallet can send it on a schedule (see src/server/keeper.ts); without one, this banner and
 * its button are how it gets done.
 */
/** Asks the server whether a keeper wallet is set up to update the pool on a schedule. */
function useKeeperEnabled(): boolean {
  const { data } = useQuery({
    queryKey: ['keeper-status'],
    retry: false,
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const response = await fetch('/api/keeper/status')
      if (!response.ok) return false
      const body = (await response.json()) as { enabled?: unknown; funded?: unknown }
      // Only promise automatic updates when the keeper can actually pay for them.
      return body.enabled === true && body.funded === true
    },
  })
  return data === true
}

export function UpdatePoolBanner({ data, refetch }: { data: PoolData; refetch: () => unknown }) {
  const { writeContractAsync } = useWriteContract()
  const flow = useTxFlow(refetch)
  const autoUpdate = useKeeperEnabled()

  const lendable = data.rebalanceAmount ?? 0n
  const pending = data.pendingYield ?? 0n
  const hasWork = lendable > 0n || pending > 0n

  // Whoever opens the page nudges the keeper once, so the pool is updated without a schedule. The server decides
  // whether anything is worth sending; the page then re-reads the pool.
  const refetchRef = useRef(refetch)
  const poked = useRef(false)
  useEffect(() => {
    refetchRef.current = refetch
  }, [refetch])
  useEffect(() => {
    if (!autoUpdate || !hasWork || poked.current) return
    poked.current = true
    void fetch('/api/keeper/poke', { method: 'POST' })
      .then(() => new Promise((resolve) => window.setTimeout(resolve, 8_000)))
      .then(() => void refetchRef.current())
      .catch(() => undefined)
  }, [autoUpdate, hasWork])
  if (lendable === 0n && pending === 0n) return null

  const usdc = (raw: bigint, digits = 2) => `${formatFixed(raw, USDC_DECIMALS, digits)} USDC`

  async function updatePool() {
    await flow.run('Pool updated. Idle USDC was lent out and vault yield was harvested.', () =>
      writeContractAsync({ address: POOL_ADDRESS, abi: poolAbi, chainId: CHAIN_ID, functionName: 'sync' }),
    )
  }

  return (
    <section
      className="card mb-6 flex flex-col gap-4 p-5 sm:flex-row sm:items-center"
      aria-label="Pool needs an update"
    >
      <span
        className="flex size-10 shrink-0 items-center justify-center rounded-full"
        style={{ background: 'var(--primary-soft)', color: 'var(--primary)' }}
      >
        <Sprout className="size-5" aria-hidden />
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-bold" style={{ color: 'var(--text)' }}>
          {lendable > 0n ? `${usdc(lendable)} is idle and not earning yet` : `${usdc(pending, 4)} of vault yield is waiting`}
        </p>
        <p className="mt-1 text-xs text-pretty" style={{ color: 'var(--text-2)' }}>
          {autoUpdate
            ? 'Auto-update is on: a keeper wallet updates the pool every few minutes, so this clears by itself. You can also update it now.'
            : 'Nothing updates the pool by itself. Anyone can send the update:'}{' '}
          {autoUpdate ? '' : 'it lends idle USDC to the vaults'}
          {!autoUpdate && pending > 0n ? ` and starts streaming ${usdc(pending, 4)} of waiting yield to stakers` : ''}
          {autoUpdate ? '' : '.'}
        </p>
      </div>
      <div className="sm:w-44">
        <TxButton
          label="Update pool"
          onClick={updatePool}
          phase={flow.phase}
          isConnected={flow.isConnected}
          wrongChain={flow.wrongChain}
          isSwitching={flow.isSwitching}
          onSwitch={flow.switchToArc}
        />
      </div>
    </section>
  )
}
