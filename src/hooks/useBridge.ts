import { useCallback, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { erc20Abi, zeroAddress, type EIP1193Provider } from 'viem'
import { useAccount, useReadContract, useSwitchChain } from 'wagmi'
import { toast } from 'sonner'
import type { BridgeEstimateResult, BridgeResult } from '@circle-fin/app-kit'
import { parseOnchainError } from '@/lib/format'
import { getKit } from '@/lib/kit'
import { SUPPORTED_VIEM_CHAINS, type BridgeChain } from '@/lib/bridgeChains'
import { withAddChainFallback } from '@/lib/walletProvider'
import { useDebounced } from './useDebounced'

/** USDC balance of the connected wallet on one bridge chain. */
export function useBridgeBalance(chain: BridgeChain) {
  const { address } = useAccount()
  return useReadContract({
    address: chain.usdc,
    abi: erc20Abi,
    chainId: chain.viem.id,
    functionName: 'balanceOf',
    args: [address ?? zeroAddress],
    query: { enabled: address !== undefined, refetchInterval: 20_000 },
  })
}

function useAdapter() {
  const { connector } = useAccount()
  return useCallback(async () => {
    if (!connector) throw new Error('Wallet not connected')
    const provider = (await connector.getProvider()) as EIP1193Provider
    const { createViemAdapterFromProvider } = await import('@circle-fin/adapter-viem-v2')
    // A wallet that has never seen the destination chain would fail after the burn, so unknown chains are added.
    return createViemAdapterFromProvider({ provider: withAddChainFallback(provider, SUPPORTED_VIEM_CHAINS) })
  }, [connector])
}

interface EstimateArgs {
  from: BridgeChain
  to: BridgeChain
  amount: string
  enabled: boolean
}

/** Fee quote for a transfer. Circle's forwarding service mints on the destination, so no gas is needed there. */
export function useBridgeEstimate({ from, to, amount, enabled }: EstimateArgs) {
  const { address } = useAccount()
  const getAdapter = useAdapter()
  const settled = useDebounced(amount, 600)
  const active = enabled && address !== undefined && Number(settled) > 0

  const query = useQuery<BridgeEstimateResult>({
    queryKey: ['bridge-estimate', from.key, to.key, settled, address],
    enabled: active,
    retry: false,
    staleTime: 15_000,
    queryFn: async () => {
      if (!address) throw new Error('Wallet not connected')
      const [kit, adapter] = await Promise.all([getKit(), getAdapter()])
      return kit.estimateBridge({
        from: { adapter, chain: from.key },
        to: { recipientAddress: address, chain: to.key, useForwarder: true },
        amount: settled,
      })
    },
  })

  return {
    estimate: active ? query.data : undefined,
    isFetching: active && (query.isFetching || settled !== amount),
    error: active && query.isError ? query.error : undefined,
    reviewedAmount: settled,
  }
}

export const STEP_ORDER = ['approve', 'burn', 'fetchAttestation', 'mint'] as const
export type StepName = (typeof STEP_ORDER)[number]
export type StepState = 'waiting' | 'running' | 'success' | 'error'
export interface StepView {
  name: StepName
  state: StepState
  txHash?: string
  explorerUrl?: string
}

const freshSteps = (): StepView[] => STEP_ORDER.map((name) => ({ name, state: 'waiting' }))

function stepName(value: string): StepName | undefined {
  return STEP_ORDER.find((name) => name.toLowerCase() === value.toLowerCase())
}

/** Runs a bridge transfer from the user's click and reports each step as it completes. */
export function useBridgeExecute(onDone: () => void) {
  const { connector, chainId } = useAccount()
  const { switchChainAsync } = useSwitchChain()
  const getAdapter = useAdapter()
  const [status, setStatus] = useState<'idle' | 'running' | 'success' | 'error'>('idle')
  const [steps, setSteps] = useState<StepView[]>(freshSteps)
  const [message, setMessage] = useState<string>()
  const lastResult = useRef<BridgeResult | undefined>(undefined)
  const [resumable, setResumable] = useState(false)

  const applyResult = useCallback((result: BridgeResult) => {
    setSteps((current) =>
      current.map((view) => {
        const found = result.steps.find((step) => stepName(step.name) === view.name)
        if (!found) return view
        const state: StepState = found.state === 'success' || found.state === 'noop' ? 'success' : found.state === 'error' ? 'error' : view.state
        return { name: view.name, state, txHash: found.txHash ?? view.txHash, explorerUrl: found.explorerUrl ?? view.explorerUrl }
      }),
    )
  }, [])

  const finish = useCallback(
    (result: BridgeResult) => {
      lastResult.current = result
      setResumable(true)
      applyResult(result)
      if (result.state === 'success') {
        setStatus('success')
        toast.success('Bridge complete. Your USDC has arrived.')
        onDone()
      } else {
        setStatus('error')
        const failed = result.steps.find((step) => step.state === 'error')
        setMessage(
          failed ? `The ${failed.name} step failed. Your funds are safe; press Retry to continue from that step.` : 'The transfer did not finish. Press Retry to continue.',
        )
      }
    },
    [applyResult, onDone],
  )

  const bridge = useCallback(
    async (from: BridgeChain, to: BridgeChain, amount: string, recipient: string) => {
      if (!connector) return
      setStatus('running')
      setMessage(undefined)
      setSteps(freshSteps().map((s, i) => (i === 0 ? { ...s, state: 'running' } : s)))
      lastResult.current = undefined
      setResumable(false)

      const kit = await getKit()
      // Each event fires when a step completes: mark it done and the next one as running.
      const onEvent = (payload: unknown) => {
        const event = payload as { method?: unknown; values?: { txHash?: unknown } }
        if (typeof event.method !== 'string' || !event.method.startsWith('bridge.')) return
        const done = stepName(event.method.slice('bridge.'.length))
        if (!done) return
        const txHash = typeof event.values?.txHash === 'string' ? event.values.txHash : undefined
        setSteps((current) => {
          const index = current.findIndex((s) => s.name === done)
          return current.map((s, i) =>
            i === index ? { ...s, state: 'success', txHash: txHash ?? s.txHash } : i === index + 1 && s.state === 'waiting' ? { ...s, state: 'running' } : s,
          )
        })
      }
      kit.on('*', onEvent)
      try {
        // The wallet must be on the source chain for the burn.
        if (chainId !== from.viem.id) await switchChainAsync({ chainId: from.viem.id })
        const adapter = await getAdapter()
        const result = await kit.bridge({
          from: { adapter, chain: from.key },
          to: { recipientAddress: recipient, chain: to.key, useForwarder: true },
          amount,
        })
        finish(result)
      } catch (error) {
        console.error('Bridge failed', error)
        setStatus('error')
        setSteps((current) => current.map((s) => (s.state === 'running' ? { ...s, state: 'error' } : s)))
        const text = parseOnchainError(error)
        setMessage(text ?? 'The transfer was cancelled in your wallet.')
        if (text) toast.error(text)
      } finally {
        kit.off('*', onEvent)
      }
    },
    [chainId, connector, finish, getAdapter, switchChainAsync],
  )

  /** Resumes a transfer that stopped part way, from the step that failed. Never starts a second transfer. */
  const retry = useCallback(async () => {
    const result = lastResult.current
    if (!result) return
    setStatus('running')
    setMessage(undefined)
    const kit = await getKit()
    try {
      const adapter = await getAdapter()
      finish(await kit.retryBridge(result, { from: adapter, to: adapter }))
    } catch (error) {
      console.error('Bridge retry failed', error)
      setStatus('error')
      const text = parseOnchainError(error)
      setMessage(text ?? 'The retry did not finish. Try again in a moment.')
    }
  }, [finish, getAdapter])

  const reset = useCallback(() => {
    setStatus('idle')
    setSteps(freshSteps())
    setMessage(undefined)
    lastResult.current = undefined
    setResumable(false)
  }, [])

  return { bridge, retry, reset, status, steps, message, canRetry: status === 'error' && resumable }
}
