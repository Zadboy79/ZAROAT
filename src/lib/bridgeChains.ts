import type { Address, Chain } from 'viem'
import {
  arbitrumSepolia,
  arcTestnet,
  avalancheFuji,
  baseSepolia,
  optimismSepolia,
  polygonAmoy,
  sepolia,
} from 'viem/chains'
import { getUsdc, requireChain } from '@/onchain-facts'

export type BridgeChainName =
  | 'Arc_Testnet'
  | 'Ethereum_Sepolia'
  | 'Base_Sepolia'
  | 'Arbitrum_Sepolia'
  | 'Optimism_Sepolia'
  | 'Avalanche_Fuji'
  | 'Polygon_Amoy_Testnet'

export interface BridgeChain {
  /** Name Circle App Kit uses for the chain. */
  key: BridgeChainName
  viem: Chain
  label: string
  usdc: Address
  usdcDecimals: number
  /** Token that pays gas on this chain. On Arc this is USDC itself. */
  gasSymbol: string
  explorerBase: string
  /** Badge colour for the chain pill. */
  color: string
}

function build(key: BridgeChainName, viem: Chain, color: string): BridgeChain {
  const usdc = getUsdc(viem.id)
  if (!usdc) throw new Error(`USDC is not registered for ${viem.name}`)
  const facts = requireChain(viem.id)
  return {
    key,
    viem,
    label: facts.name,
    usdc: usdc.address as Address,
    usdcDecimals: usdc.decimals,
    gasSymbol: facts.nativeCurrency.symbol,
    explorerBase: facts.explorerBase,
    color,
  }
}

/** Testnets the Bridge page offers. Arc comes first because it is the home chain of the app. */
export const BRIDGE_CHAINS: readonly BridgeChain[] = [
  build('Arc_Testnet', arcTestnet, '#c96ce8'),
  build('Ethereum_Sepolia', sepolia, '#627eea'),
  build('Base_Sepolia', baseSepolia, '#0052ff'),
  build('Arbitrum_Sepolia', arbitrumSepolia, '#28a0f0'),
  build('Optimism_Sepolia', optimismSepolia, '#ff0420'),
  build('Avalanche_Fuji', avalancheFuji, '#e84142'),
  build('Polygon_Amoy_Testnet', polygonAmoy, '#8247e5'),
]

export function bridgeChainByKey(key: BridgeChainName): BridgeChain {
  const chain = BRIDGE_CHAINS.find((c) => c.key === key)
  if (!chain) throw new Error(`Unknown bridge chain ${key}`)
  return chain
}

export const SUPPORTED_VIEM_CHAINS: readonly Chain[] = BRIDGE_CHAINS.map((c) => c.viem)
