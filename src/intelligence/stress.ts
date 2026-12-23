export type ScenarioId = 'withdraw30' | 'withdraw50' | 'usdcDepeg' | 'apyDrop70' | 'vaultFreeze' | 'liquidityDrop80'

export interface Scenario {
  id: ScenarioId
  title: string
  description: string
}

export const SCENARIOS: readonly Scenario[] = [
  { id: 'withdraw30', title: '30% of depositors withdraw', description: 'A run on the pool: 30% of the TVL is redeemed at once.' },
  { id: 'withdraw50', title: '50% of depositors withdraw', description: 'A severe run: half of the TVL is redeemed at once.' },
  { id: 'usdcDepeg', title: 'USDC falls to $0.97', description: 'The dollar value of every USDC held drops 3%.' },
  { id: 'apyDrop70', title: 'Vault APY decreases by 70%', description: 'The yield paid to stakers falls to 30% of today.' },
  { id: 'vaultFreeze', title: 'Vault withdrawals unavailable', description: 'Lent USDC cannot be recalled. Only idle USDC can pay withdrawals.' },
  { id: 'liquidityDrop80', title: 'Available liquidity falls 80%', description: 'Only 20% of the idle liquidity is usable.' },
]

export interface PoolState {
  /** Total value staked, in USDC. */
  tvl: number
  /** USDC held idle in the pool. */
  idle: number
  /** USDC lent to external vaults. */
  deployed: number
  /** Yield rate paid to stakers, in percent per year. */
  apy: number
  /** Whether the numbers are the live Arc Testnet pool or values the user typed in. */
  source: 'live' | 'hypothetical'
}

export interface StressResult {
  scenario: Scenario
  source: PoolState['source']
  /** USDC that holders try to withdraw in this scenario. */
  demand: number
  /** USDC that can actually pay withdrawals. */
  available: number
  shortfall: number
  /** Available liquidity divided by demand. Above 1 means fully covered; null when there is no demand. */
  coverageRatio: number | null
  /** Change in the dollar value of the pool, in USD. */
  valueImpact: number
  /** Change in yearly yield paid to stakers, in USD. */
  yieldImpactPerYear: number
  recommendedReservePct: number
  mitigations: string[]
  notes: string[]
}

const DEMAND_FOR_LIQUIDITY_SCENARIOS = 0.3

/** Runs one scenario on a pool state. Pure arithmetic: every number can be reproduced from the inputs. */
export function runStress(id: ScenarioId, state: PoolState): StressResult {
  const scenario = SCENARIOS.find((s) => s.id === id) ?? SCENARIOS[0]
  const { tvl, idle, deployed, apy } = state
  const notes: string[] = []
  if (tvl <= 0) notes.push('The pool has no value, so every ratio is empty. Enter hypothetical values to simulate.')

  let demandShare = 0
  let available = idle
  let valueImpact = 0
  let yieldImpact = 0

  switch (id) {
    case 'withdraw30':
      demandShare = 0.3
      break
    case 'withdraw50':
      demandShare = 0.5
      break
    case 'usdcDepeg':
      valueImpact = -tvl * 0.03
      notes.push('Redemptions still pay out the same number of USDC; the loss is in what each USDC is worth in dollars.')
      break
    case 'apyDrop70':
      yieldImpact = -((tvl * apy) / 100) * 0.7
      break
    case 'vaultFreeze':
      demandShare = DEMAND_FOR_LIQUIDITY_SCENARIOS
      available = idle
      notes.push(`Lent funds (${deployed.toFixed(2)} USDC) are treated as unavailable. Demand is the same 30% run used for the liquidity scenarios.`)
      break
    case 'liquidityDrop80':
      demandShare = DEMAND_FOR_LIQUIDITY_SCENARIOS
      available = idle * 0.2
      notes.push('Demand is a 30% run on the pool.')
      break
  }

  const demand = tvl * demandShare
  const shortfall = Math.max(0, demand - available)
  const coverageRatio = demand > 0 ? available / demand : null
  const mitigations: string[] = []
  if (demandShare > 0) {
    if (shortfall > 0) {
      mitigations.push(`Keep at least ${(demandShare * 100).toFixed(0)}% of TVL idle to cover this scenario from idle USDC alone.`)
      mitigations.push('Recall lent USDC in smaller steps before demand peaks, so withdrawals do not queue behind vault liquidity.')
      mitigations.push('Cap new deposits or lending when idle liquidity falls below the reserve target.')
    } else {
      mitigations.push('Idle liquidity covers this scenario. Keep the reserve at or above this level.')
    }
  }
  if (id === 'usdcDepeg') mitigations.push('Diversifying across stablecoins is not possible inside a USDC-only pool; size positions for a temporary dollar loss.')
  if (id === 'apyDrop70') mitigations.push('Do not rely on a single yield source; the reward rate is variable and can fall quickly.')
  if (shortfall > 0 && deployed > 0) notes.push(`If lent USDC could be recalled in time, ${(idle + deployed).toFixed(2)} USDC would be reachable. Whether the vaults can release it is not verified.`)

  return {
    scenario,
    source: state.source,
    demand,
    available,
    shortfall,
    coverageRatio,
    valueImpact,
    yieldImpactPerYear: yieldImpact,
    recommendedReservePct: demandShare > 0 ? demandShare * 100 : tvl > 0 ? (idle / tvl) * 100 : 0,
    mitigations,
    notes,
  }
}
