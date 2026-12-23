import { useAccount } from 'wagmi'
import { usePoolData } from '@/hooks/usePoolData'
import { useVaults } from '@/hooks/useVaults'
import { USDC_DECIMALS } from '@/lib/pool'
import type { ArcPoolSnapshot } from './arcGuardian'

const toUsdc = (raw: bigint | undefined): number => (raw === undefined ? 0 : Number(raw) / 10 ** USDC_DECIMALS)

/** The Arc Testnet pool's own numbers, read live on chain. Works without a wallet. */
export function useArcPool() {
  const { data, isLoading, isError } = usePoolData()
  const { vaults } = useVaults(data.vaultCount)
  const { address } = useAccount()
  const loaded = data.totalAssets !== undefined && data.idleAssets !== undefined
  const snapshot: ArcPoolSnapshot | undefined = loaded
    ? {
        tvl: toUsdc(data.totalAssets),
        idle: toUsdc(data.idleAssets),
        deployed: toUsdc(data.deployed),
        vaultAssets: vaults.map((v) => toUsdc(v.allocated)),
        bufferPct: data.bufferBps === undefined ? undefined : data.bufferBps / 100,
        streamApr: data.streamAprBps === undefined ? undefined : Number(data.streamAprBps) / 100,
        pendingYield: toUsdc(data.pendingYield),
      }
    : undefined
  return { data, snapshot, isLoading, isError, address }
}
