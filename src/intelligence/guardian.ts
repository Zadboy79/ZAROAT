import type { PoolMetrics, RiskLevel } from './types'

export interface RiskFactor {
  name: string
  /** 0 is calm and 3 is severe. */
  severity: 0 | 1 | 2 | 3
  value: string
  /** The rule that produced the severity, so every rating can be checked by hand. */
  rule: string
}

export interface RiskAssessment {
  level: RiskLevel
  factors: RiskFactor[]
  /** Plain reasons behind the level. */
  reasons: string[]
}

export const RISK_DISCLAIMER =
  'These indicators use only yield, TVL and liquidity statistics. They say nothing about smart contract, oracle, governance or custody risk, so a Low rating is not a claim that a protocol is safe.'

const pct = (value: number, digits = 1) => `${(value * 100).toFixed(digits)}%`
const money = (usd: number) =>
  usd >= 1e9 ? `$${(usd / 1e9).toFixed(2)}B` : usd >= 1e6 ? `$${(usd / 1e6).toFixed(1)}M` : `$${Math.round(usd).toLocaleString('en-US')}`

/** Minimum share of the last 90 days that must have data before a rating is given. */
export const MIN_COMPLETENESS = 0.6

/**
 * Rates a pool from its statistics. The rules are listed in each factor so nothing is hidden.
 * With too little history the answer is "Insufficient Data" and no level is guessed.
 */
export function assessPool(metrics: PoolMetrics | undefined): RiskAssessment {
  if (!metrics || metrics.completeness < MIN_COMPLETENESS || metrics.avg30 === null || metrics.volatility30 === null) {
    const have = metrics ? `${(metrics.completeness * 100).toFixed(0)}% of the last 90 days` : 'no recent data'
    return {
      level: 'Insufficient Data',
      factors: [],
      reasons: [`Needs at least ${MIN_COMPLETENESS * 100}% of the last 90 days and a full 30-day window. Available: ${have}.`],
    }
  }

  const factors: RiskFactor[] = []
  const add = (name: string, severity: 0 | 1 | 2 | 3, value: string, rule: string) => factors.push({ name, severity, value, rule })

  const vol = metrics.volatility30
  add('APY volatility', vol < 0.3 ? 0 : vol < 1 ? 1 : vol < 3 ? 2 : 3, `${vol.toFixed(2)} pp (30d)`, 'Std. deviation of daily APY: under 0.3 pp calm, under 1 pp moderate, under 3 pp high, otherwise severe')

  const dd = metrics.tvlDrawdown30 ?? 0
  add('TVL decline', dd < 0.05 ? 0 : dd < 0.15 ? 1 : dd < 0.3 ? 2 : 3, `${pct(dd)} peak-to-trough (30d)`, 'Largest TVL drop from a 30-day peak: under 5% calm, under 15% moderate, under 30% high, otherwise severe')

  const rd = metrics.rewardDependency ?? 0
  add('Reward dependency', rd < 0.2 ? 0 : rd < 0.5 ? 1 : rd < 0.75 ? 2 : 3, `${pct(rd, 0)} of APY from rewards`, 'Share of APY paid in incentive tokens: under 20% calm, under 50% moderate, under 75% high, otherwise severe')

  const tvl = metrics.tvlUsd
  add('Liquidity depth', tvl >= 1e8 ? 0 : tvl >= 2e7 ? 1 : tvl >= 5e6 ? 2 : 3, money(tvl), 'TVL: $100M or more deep, $20M or more moderate, $5M or more thin, otherwise very thin')

  const ratio = metrics.avg30 > 0 ? metrics.currentApy / metrics.avg30 : 1
  add(
    'Yield sustainability',
    ratio > 2.5 || ratio < 0.4 ? 3 : ratio > 1.5 || ratio < 0.6 ? 2 : ratio > 1.2 || ratio < 0.8 ? 1 : 0,
    `current is ${ratio.toFixed(2)}x the 30d average`,
    'Current APY against its 30-day mean: within 20% calm, within 50% moderate, within 2.5x high, otherwise severe',
  )

  const total = factors.reduce((sum, f) => sum + f.severity, 0)
  const severe = factors.filter((f) => f.severity === 3).length
  let level: RiskLevel = total <= 2 ? 'Low' : total <= 5 ? 'Moderate' : total <= 8 ? 'High' : 'Critical'
  if (severe >= 1 && (level === 'Low' || level === 'Moderate')) level = 'High'
  if (severe >= 2) level = 'Critical'

  const reasons = factors.filter((f) => f.severity >= 2).map((f) => `${f.name}: ${f.value}`)
  if (reasons.length === 0) reasons.push('No factor is above the moderate band.')
  return { level, factors, reasons }
}

export const RISK_ORDER: Record<RiskLevel, number> = { Low: 0, Moderate: 1, High: 2, Critical: 3, 'Insufficient Data': 4 }

/** Worst level among the given ones, ignoring "Insufficient Data" unless it is the only answer. */
export function worstLevel(levels: RiskLevel[]): RiskLevel {
  const rated = levels.filter((l) => l !== 'Insufficient Data')
  if (rated.length === 0) return 'Insufficient Data'
  return rated.reduce((a, b) => (RISK_ORDER[b] > RISK_ORDER[a] ? b : a))
}
