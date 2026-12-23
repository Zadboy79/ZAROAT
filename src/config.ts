/**
 * wagmi configuration
 * Built with Arc Studio — https://studio.arc.io
 */

import { http, createConfig } from 'wagmi'
import { mainnet } from 'wagmi/chains'
import {
  arbitrumSepolia,
  arcTestnet,
  avalancheFuji,
  baseSepolia,
  optimismSepolia,
  polygonAmoy,
  sepolia,
} from 'viem/chains'
import { injected } from 'wagmi/connectors'
import { registerChain } from './tracing'

// Pre-register chain RPC URLs so trace events show correct chain names immediately
registerChain(arcTestnet.id, arcTestnet.rpcUrls.default.http[0])

export const config = createConfig({
  // Arc first, then the testnets the Bridge page can send from, then mainnet for ENS resolution.
  chains: [arcTestnet, sepolia, baseSepolia, arbitrumSepolia, optimismSepolia, avalancheFuji, polygonAmoy, mainnet],
  connectors: [injected()],
  transports: {
    // Batch concurrent reads into one request and retry gently: the public RPC rate limits bursts.
    [arcTestnet.id]: http(undefined, { batch: { wait: 30 }, retryCount: 2, retryDelay: 1_500 }),
    // Source chains of the Bridge page: balances are read here, on the chain's public RPC.
    [sepolia.id]: http(undefined, { retryCount: 1 }),
    [baseSepolia.id]: http(undefined, { retryCount: 1 }),
    [arbitrumSepolia.id]: http(undefined, { retryCount: 1 }),
    [optimismSepolia.id]: http(undefined, { retryCount: 1 }),
    [avalancheFuji.id]: http(undefined, { retryCount: 1 }),
    [polygonAmoy.id]: http(undefined, { retryCount: 1 }),
    [mainnet.id]: http(undefined, { retryCount: 1 }), // ENS resolution uses mainnet
  },
})
