import { useCallback, useState } from 'react'
import type { Hash } from 'viem'
import { useAccount, usePublicClient, useSwitchChain } from 'wagmi'
import { toast } from 'sonner'
import { CHAIN_ID } from '@/lib/pool'
import { parseOnchainError } from '@/lib/format'

const sleep = (ms: number) => new Promise((resolve) => window.setTimeout(resolve, ms))

/**
 * Waits for a transaction receipt. A busy or rate-limited RPC is expected on a public endpoint, so a failed
 * lookup is retried instead of reported as a failed transaction: the transaction itself is already sent.
 */
async function waitForReceipt(client: NonNullable<ReturnType<typeof usePublicClient>>, hash: Hash) {
  const deadline = Date.now() + 120_000
  let delay = 1_500
  while (Date.now() < deadline) {
    try {
      const receipt = await client.getTransactionReceipt({ hash })
      if (receipt) return receipt
    } catch {
      // Not mined yet, or the RPC is busy. Try again below.
    }
    await sleep(delay)
    delay = Math.min(delay + 500, 4_000)
  }
  throw new Error('receipt-timeout')
}

export type TxPhase = 'idle' | 'wallet' | 'confirming' | 'processing'

/**
 * Runs one wallet transaction at a time and waits for its real receipt.
 * `submit` sends the transaction and returns its hash.
 */
export function useTxFlow(onConfirmed: () => void) {
  const { isConnected, chainId } = useAccount()
  const { switchChainAsync, isPending: isSwitching } = useSwitchChain()
  const publicClient = usePublicClient({ chainId: CHAIN_ID })
  const [phase, setPhase] = useState<TxPhase>('idle')
  const [lastHash, setLastHash] = useState<Hash>()

  const wrongChain = isConnected && chainId !== CHAIN_ID

  const switchToArc = useCallback(async () => {
    try {
      await switchChainAsync({ chainId: CHAIN_ID })
    } catch (error) {
      const message = parseOnchainError(error)
      if (message) toast.error(message)
    }
  }, [switchChainAsync])

  const run = useCallback(
    async (successMessage: string, submit: () => Promise<Hash>): Promise<boolean> => {
      if (!publicClient) return false
      try {
        setPhase('wallet')
        const hash = await submit()
        setLastHash(hash)
        setPhase('confirming')
        const receipt = await waitForReceipt(publicClient, hash)
        if (receipt.status !== 'success') throw new Error('Transaction reverted')
        toast.success(successMessage)
        onConfirmed()
        return true
      } catch (error) {
        console.error('Transaction failed', error)
        const message = parseOnchainError(error)
        if (message) toast.error(message)
        return false
      } finally {
        setPhase('idle')
      }
    },
    [publicClient, onConfirmed],
  )

  return { phase, run, lastHash, wrongChain, switchToArc, isSwitching, isConnected }
}
