import type { RiskFactor } from './guardian'
import type { RiskLevel } from './types'

export interface ArcPoolSnapshot {
  /** Total staked, in USDC. */
  tvl: number
  idle: number
  deployed: number
  /** Per-vault USDC, in the pool's own order. */
  vaultAssets: number[]
  /** Share of the reserve target, in percent, or undefined when unknown. */
  bufferPct?: number
  /** Current reward stream rate in percent, or undefined when unknown. */
  streamApr?: number
  /** Yield waiting to be harvested, in USDC. */
  pendingYield?: number
}

export interface ArcAssessment {
  level: RiskLevel
  factors: RiskFactor[]
  reasons: string[]
  /** Idle USDC divided by what a 30% / 50% run would withdraw. Null with no deposits. */
  coverage30: number | null
  coverage50: number | null
}

/**
 * Risk reading of the Arc Testnet pool from its own on-chain numbers. Withdrawal coverage uses idle USDC only,
 * because vault liquidity cannot be verified from the app.
 */
export function assessArcPool(s: ArcPoolSnapshot): ArcAssessment {
  if (s.tvl <= 0) {
    return { level: 'Insufficient Data', factors: [], reasons: ['The pool has no deposits yet, so there is nothing to assess. Use the stress test with hypothetical values.'], coverage30: null, coverage50: null }
  }
  const coverage30 = s.idle / (s.tvl * 0.3)
  const coverage50 = s.idle / (s.tvl * 0.5)
  const factors: RiskFactor[] = []
  const add = (name: string, severity: 0 | 1 | 2 | 3, value: string, rule: string) => factors.push({ name, severity, value, rule })

  add('Withdrawal coverage', coverage30 >= 1 ? 0 : coverage30 >= 0.5 ? 1 : coverage30 >= 0.25 ? 2 : 3, `${(coverage30 * 100).toFixed(0)}% of a 30% run covered by idle USDC`, 'Idle USDC against a 30% withdrawal: fully covered calm, at least half moderate, at least a quarter high, otherwise severe')

  const lentShare = s.deployed / s.tvl
  add('Lent to vaults', lentShare < 0.5 ? 0 : lentShare < 0.8 ? 1 : lentShare < 0.95 ? 2 : 3, `${(lentShare * 100).toFixed(0)}% of TVL`, 'Share of TVL lent out and so dependent on vault liquidity: under 50% calm, under 80% moderate, under 95% high, otherwise severe')

  if (s.vaultAssets.length > 0 && s.deployed > 0) {
    const top = Math.max(...s.vaultAssets) / s.deployed
    add('Vault concentration', s.vaultAssets.length === 1 ? 2 : top < 0.6 ? 0 : top < 0.8 ? 1 : 2, `largest vault holds ${(top * 100).toFixed(0)}% of lent USDC (${s.vaultAssets.length} vault${s.vaultAssets.length === 1 ? '' : 's'})`, 'Largest vault share of lent USDC: under 60% calm, under 80% moderate, otherwise high; a single vault is high')
  }

  if (s.streamApr !== undefined) {
    add('Reward stream', s.streamApr > 0 ? 0 : 1, s.streamApr > 0 ? `${s.streamApr.toFixed(2)}% APR streaming` : 'no rewards streaming', 'A zero reward stream is not a loss of principal but means stakers earn nothing right now')
  }

  const total = factors.reduce((sum, f) => sum + f.severity, 0)
  const severe = factors.filter((f) => f.severity === 3).length
  let level: RiskLevel = total <= 1 ? 'Low' : total <= 3 ? 'Moderate' : total <= 6 ? 'High' : 'Critical'
  if (severe >= 1 && (level === 'Low' || level === 'Moderate')) level = 'High'
  const reasons = factors.filter((f) => f.severity >= 2).map((f) => `${f.name}: ${f.value}`)
  if (reasons.length === 0) reasons.push('No factor is above the moderate band.')
  return { level, factors, reasons, coverage30, coverage50 }
}
