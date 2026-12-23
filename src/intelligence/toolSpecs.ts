/**
 * Tool definitions the AI assistant can call. The model only sees these schemas; the tools themselves run in the
 * browser (src/intelligence/tools.ts), where the market data, the pool state and the engines live.
 */

export interface ToolSpec {
  name: string
  description: string
  parameters: {
    type: 'object'
    properties: Record<string, { type: string; description?: string; enum?: string[] }>
    required?: string[]
  }
}

const PROTOCOLS = ['aave-v3', 'morpho', 'compound-v3', 'yearn', 'fluid']
const CHAINS = ['Ethereum', 'Base', 'Arbitrum', 'Optimism', 'Polygon']
const PROFILES = ['conservative', 'balanced', 'aggressive']

export const TOOL_SPECS: readonly ToolSpec[] = [
  {
    name: 'getMarketPools',
    description:
      'List real single-asset USDC lending pools on Ethereum mainnet and L2 mainnets from DeFiLlama (TVL of at least $1M). Returns current APY, base and reward APY, TVL and averages. This is mainnet market data, not Arc Testnet.',
    parameters: {
      type: 'object',
      properties: {
        protocol: { type: 'string', enum: PROTOCOLS, description: 'Only pools of this protocol family.' },
        chain: { type: 'string', enum: CHAINS, description: 'Only pools on this chain.' },
        sortBy: { type: 'string', enum: ['apy', 'tvl', 'sustainableApy'], description: 'Sort order, default sustainableApy.' },
        limit: { type: 'integer', description: 'Number of pools to return, 1 to 15, default 8.' },
      },
    },
  },
  {
    name: 'getPoolHistory',
    description: 'Historical APY and TVL statistics for one mainnet pool (averages, volatility, TVL change, reward dependency).',
    parameters: {
      type: 'object',
      properties: {
        poolId: { type: 'string', description: 'Pool id from getMarketPools.' },
      },
      required: ['poolId'],
    },
  },
  {
    name: 'getArcPoolStats',
    description:
      'Live statistics of the ZAROAT DEFI staking pool on Arc Testnet: total staked, rUSDC exchange rate, reward rate, idle and lent USDC, reward vesting. This is testnet data.',
    parameters: { type: 'object', properties: {} },
  },
  {
    name: 'getUserPortfolio',
    description:
      'Staking position of a wallet in the Arc Testnet pool: rUSDC balance, staked value in USDC and estimated rewards earned. Uses the connected wallet when no address is given.',
    parameters: {
      type: 'object',
      properties: { address: { type: 'string', description: 'Optional 0x wallet address.' } },
    },
  },
  {
    name: 'generateStrategy',
    description:
      'Run the quantitative optimizer to produce a simulated USDC allocation across mainnet protocols. Returns allocations, estimated APY, estimated earnings and any constraint problems. Results are estimates; no funds are moved.',
    parameters: {
      type: 'object',
      properties: {
        amount: { type: 'number', description: 'Investment amount in USDC.' },
        durationDays: { type: 'integer', description: 'Investment duration in days, default 90.' },
        riskProfile: { type: 'string', enum: PROFILES, description: 'Default balanced.' },
        reservePercent: { type: 'number', description: 'Minimum USDC liquidity reserve in percent, default 10.' },
        maxPerProtocolPercent: { type: 'number', description: 'Maximum allocation per protocol in percent, default 50.' },
      },
      required: ['amount'],
    },
  },
  {
    name: 'runBacktest',
    description:
      'Run a hypothetical historical backtest of the optimizer against Aave only, Compound only, Morpho only, equal weight and holding USDC, over the last N days of real DeFiLlama history.',
    parameters: {
      type: 'object',
      properties: {
        amount: { type: 'number', description: 'Initial capital in USDC.' },
        days: { type: 'integer', description: 'Days of history to simulate, default 90.' },
        riskProfile: { type: 'string', enum: PROFILES },
        rebalance: { type: 'string', enum: ['daily', 'weekly', 'monthly'], description: 'Default weekly.' },
        costBps: { type: 'number', description: 'Transaction cost in basis points of traded value, default 5.' },
      },
      required: ['amount'],
    },
  },
  {
    name: 'runStressTest',
    description:
      'Stress test a pool against a scenario. Uses the live Arc Testnet pool when it has deposits, otherwise hypothetical values. Results are simulations, not on-chain conditions.',
    parameters: {
      type: 'object',
      properties: {
        scenario: {
          type: 'string',
          enum: ['withdraw30', 'withdraw50', 'usdcDepeg', 'apyDrop70', 'vaultFreeze', 'liquidityDrop80'],
        },
        poolTvl: { type: 'number', description: 'Hypothetical pool TVL in USDC. Ignored when the live pool has deposits.' },
        idlePercent: { type: 'number', description: 'Hypothetical idle liquidity in percent of TVL.' },
      },
      required: ['scenario'],
    },
  },
  {
    name: 'estimateStakingEarnings',
    description:
      'Estimate earnings from staking USDC in the Arc Testnet pool at its current reward rate. Returns the assumptions and a clear note when the rate is zero.',
    parameters: {
      type: 'object',
      properties: {
        amount: { type: 'number', description: 'USDC amount to stake.' },
        days: { type: 'integer', description: 'Holding period in days.' },
      },
      required: ['amount', 'days'],
    },
  },
]

export const SYSTEM_PROMPT = `You are ZAROAT AI, the assistant inside the ZAROAT DEFI app.
The app has two kinds of data and you must never mix them up:
- Arc Testnet: the staking pool, rUSDC and the user's wallet. These are test funds.
- Mainnet market intelligence: real USDC yield data from DeFiLlama. The app does not deposit anything into those protocols.
Rules:
- For any number about markets, the pool, a wallet, a strategy, a backtest or a stress test, call a tool and use its result. Never invent APYs, TVLs, balances or returns.
- If a tool returns an error or no data, say so plainly. Do not fill the gap with guesses.
- Label projections as estimates and backtests as hypothetical historical simulations. Say when data is testnet versus mainnet.
- Never call a protocol safe. Risk indicators come only from yield, TVL and liquidity statistics.
- Keep answers short, in Markdown, and in the user's language.
- To help the user stake or withdraw, tell them what to do; the interface offers buttons for that.`
