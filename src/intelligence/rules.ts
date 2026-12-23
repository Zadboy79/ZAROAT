import { analyzePools } from './analysis'
import { describeArcRisk, ensureMarket, executeTool, type ActionCard, type ToolContext } from './tools'
import { getMarketState } from './market'
import { PROTOCOL_LABELS, type ProtocolFamily, type RiskProfile } from './types'

export const SUGGESTIONS = [
  'Where can I earn yield on USDC?',
  'Generate a strategy for 1,000 USDC.',
  'Compare Aave and Morpho.',
  'What is my current staking balance?',
  'How much have I earned?',
  'Explain how rUSDC works.',
  'Analyze my portfolio risk.',
  'Simulate investing 10,000 USDC for 90 days.',
  'What happens if 50% of users withdraw?',
] as const

export interface Answer {
  content: string
  cards: ActionCard[]
}

const usd = (n: unknown, digits = 2) => (typeof n === 'number' ? `$${n.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })}` : 'n/a')
const pct = (n: unknown, digits = 2) => (typeof n === 'number' ? `${n.toFixed(digits)}%` : 'n/a')
const numberIn = (text: string): number | undefined => {
  const m = text.replace(/,/g, '').match(/(\d+(?:\.\d+)?)\s*(k\b)?/i)
  if (!m) return undefined
  const value = Number(m[1]) * (m[2] ? 1000 : 1)
  return Number.isFinite(value) ? value : undefined
}
const daysIn = (text: string): number | undefined => {
  const m = text.match(/(\d+)\s*(day|days|d)\b/i)
  if (m) return Number(m[1])
  const months = text.match(/(\d+)\s*(month|months)\b/i)
  return months ? Number(months[1]) * 30 : undefined
}
const profileIn = (text: string): RiskProfile | undefined =>
  /conservative|safe|low risk/i.test(text) ? 'conservative' : /aggressive|high risk|max yield/i.test(text) ? 'aggressive' : /balanced/i.test(text) ? 'balanced' : undefined
const familyIn = (text: string): ProtocolFamily[] => {
  const found: ProtocolFamily[] = []
  const checks: [ProtocolFamily, RegExp][] = [
    ['aave-v3', /aave/i],
    ['morpho', /morpho/i],
    ['compound-v3', /compound/i],
    ['yearn', /yearn/i],
    ['fluid', /fluid/i],
  ]
  for (const [family, re] of checks) if (re.test(text)) found.push(family)
  return found
}

function failure(error: string | undefined): Answer {
  return { content: `I could not get that: ${(error ?? 'the data is unavailable').replace(/\.+$/, '')}.`, cards: [] }
}

const HELP = `I can answer these without an AI model:
- **Yield**: "Where can I earn yield on USDC?"
- **Strategy**: "Generate a strategy for 1,000 USDC for 90 days" (add conservative, balanced or aggressive)
- **Compare**: "Compare Aave and Morpho"
- **Your stake**: "What is my staking balance?" and "How much have I earned?"
- **Backtest**: "Simulate investing 10,000 USDC for 90 days"
- **Stress test**: "What happens if 50% of users withdraw?"
- **Explain**: "Explain how rUSDC works"
- **Act**: "Stake 100 USDC" or "Withdraw"`

/**
 * The rule-based assistant: a fixed set of commands answered from tool results. It does not understand free text
 * beyond these patterns and says so. Every number it prints comes from a tool.
 */
export async function answerWithRules(text: string, ctx: ToolContext): Promise<Answer> {
  const t = text.trim()
  const lower = t.toLowerCase()

  if (/^(stake|deposit)\b/.test(lower) && !/balance|how much/.test(lower)) {
    const amount = numberIn(lower)
    return { content: amount ? `Opening the stake form with **${amount} USDC**. Review it and confirm in your wallet. This stakes on Arc Testnet with test funds.` : 'Opening the stake form on Arc Testnet.', cards: [{ kind: 'stake', amount }] }
  }
  if (/^(withdraw|unstake)\b/.test(lower)) {
    const amount = numberIn(lower)
    return { content: amount ? `Opening the withdrawal form with **${amount} rUSDC**. Withdrawals take rUSDC, not USDC.` : 'Opening the withdrawal form.', cards: [{ kind: 'withdraw', amount }] }
  }

  if (/explain|what is rusdc|how does rusdc|how rusdc/.test(lower)) {
    return {
      content: `**rUSDC** is the receipt you get for staking USDC in the Arc Testnet pool.
- Each rUSDC is worth a growing amount of USDC. Rewards raise that value; they are not paid out separately.
- Rewards come from yield earned by the vaults the pool lends to, and from USDC that anyone adds. They stream in over about a day.
- You can withdraw whenever the pool has the USDC. Idle liquidity pays first; lent funds depend on the vaults.
- This is **Arc Testnet** with test funds. It is separate from the mainnet market data on the Intelligence page.`,
      cards: [{ kind: 'navigate', to: '/docs/how-it-works', label: 'Read how it works' }],
    }
  }

  if (/50\s*%|30\s*%|run on|withdraw.*(users|depositors)|(users|depositors).*withdraw|stress/.test(lower)) {
    const scenario = /30\s*%/.test(lower) ? 'withdraw30' : /depeg|0\.97/.test(lower) ? 'usdcDepeg' : /freeze|unavailable/.test(lower) ? 'vaultFreeze' : 'withdraw50'
    const result = await executeTool('runStressTest', { scenario }, ctx)
    if (!result.ok || !result.data) return failure(result.error)
    const d = result.data
    return {
      content: `**${String(d.scenario)}** (${String(d.basis)})
- Pool value: ${usd(d.poolTvlUsdc)}, idle ${usd(d.idleUsdc)}
- Withdrawal demand: ${usd(d.withdrawalDemandUsdc)}; available liquidity ${usd(d.availableLiquidityUsdc)}
- Coverage: ${typeof d.coverageRatio === 'number' ? `${(d.coverageRatio * 100).toFixed(0)}%` : 'n/a'}; shortfall ${usd(d.shortfallUsdc)}
- Recommended idle reserve: ${pct(d.recommendedIdleReservePercent, 0)}

_${String(d.caveat)}_`,
      cards: result.cards ?? [],
    }
  }

  if (/simulate|backtest/.test(lower) || (/invest/.test(lower) && /\d+\s*days?/.test(lower))) {
    const amount = numberIn(lower) ?? 1000
    const days = daysIn(lower) ?? 90
    const profile = profileIn(lower)
    const strategy = await executeTool('generateStrategy', { amount, durationDays: days, riskProfile: profile }, ctx)
    if (!strategy.ok || !strategy.data) return failure(strategy.error)
    const back = await executeTool('runBacktest', { amount, days, riskProfile: profile }, ctx)
    const s = strategy.data
    let text2 = `**Simulating ${usd(amount, 0)} for ${days} days** (mainnet market data, estimates only)
- Estimated yield: **${pct(s.estimatedApyPercent)}** → about **${usd(s.estimatedEarningsUsdc)}** over ${days} days
- Reserve kept in USDC: ${pct(s.reservePercent, 1)}; portfolio risk: ${String(s.portfolioRisk)}`
    if (back.ok && back.data) {
      const runs = back.data.runs as { strategy: string; finalUsdc: number; annualizedPercent: number }[]
      text2 += `\n\n**Hypothetical backtest of the last ${days} days** (${String(back.data.from)} to ${String(back.data.to)}):\n${runs.map((r) => `- ${r.strategy}: ${usd(r.finalUsdc)} (${pct(r.annualizedPercent)} annualized)`).join('\n')}`
    } else {
      text2 += `\n\nBacktest not run: ${back.error ?? 'unavailable'}.`
    }
    return { content: text2, cards: [...(strategy.cards ?? []), ...(back.cards ?? [])] }
  }

  if (/strategy|allocat|portfolio for|split/.test(lower) && !/risk/.test(lower)) {
    const amount = numberIn(lower) ?? 1000
    const result = await executeTool('generateStrategy', { amount, durationDays: daysIn(lower) ?? 90, riskProfile: profileIn(lower) }, ctx)
    if (!result.ok || !result.data) return failure(result.error)
    const d = result.data
    const holdings = d.holdings as { label: string; weightPercent: number }[]
    return {
      content: `**Simulated strategy for ${usd(amount, 0)}** (${String((d.params as { profile: string }).profile)}, ${String((d.params as { durationDays: number }).durationDays)} days) — estimates only
- Estimated yield: **${pct(d.estimatedApyPercent)}**, about ${usd(d.estimatedEarningsUsdc)} over the period
- Reserve in USDC: ${pct(d.reservePercent, 1)}; portfolio risk: ${String(d.portfolioRisk)}
${holdings.map((h) => `- ${h.label}: ${h.weightPercent}%`).join('\n')}
${(d.issues as string[]).map((i) => `\n> ${i}`).join('')}

_ZAROAT DEFI does not deposit into these protocols. Staking happens in the Arc Testnet pool._`,
      cards: result.cards ?? [],
    }
  }

  const families = familyIn(lower)
  if (/compare|versus|\bvs\b/.test(lower) && families.length >= 2) {
    const error = await ensureMarket()
    if (error) return failure(error)
    const state = getMarketState()
    const analyses = analyzePools(state, state.receivedAt ?? 0).filter((a) => a.eligible && a.metrics)
    const lines = families.slice(0, 3).map((f) => {
      const list = analyses.filter((a) => a.pool.family === f)
      if (list.length === 0) return `- **${PROTOCOL_LABELS[f]}**: no eligible pool with enough history`
      const tvl = list.reduce((s, a) => s + a.pool.tvlUsd, 0)
      const w = (pick: (a: (typeof list)[number]) => number) => list.reduce((s, a) => s + pick(a) * a.pool.tvlUsd, 0) / tvl
      return `- **${PROTOCOL_LABELS[f]}** (${list.length} pools, ${usd(tvl / 1e6, 1)}M TVL): 30d avg ${pct(w((a) => a.metrics?.avg30 ?? 0))}, current ${pct(w((a) => a.pool.apy))}, volatility ${w((a) => a.metrics?.volatility30 ?? 0).toFixed(2)} pp, reward share ${(w((a) => a.metrics?.rewardDependency ?? 0) * 100).toFixed(0)}%`
    })
    return { content: `**${families.slice(0, 3).map((f) => PROTOCOL_LABELS[f]).join(' vs ')}** on mainnet USDC pools (TVL-weighted, eligible pools only):\n${lines.join('\n')}\n\n_Risk indicators use yield and liquidity statistics only, not security reviews._`, cards: [{ kind: 'navigate', to: '/intelligence?tab=market', label: 'Open Market Explorer' }] }
  }

  if (/portfolio risk|risk.*(portfolio|position|stake)|analy[sz]e.*risk/.test(lower)) {
    const pool = await executeTool('getArcPoolStats', {}, ctx)
    const mine = await executeTool('getUserPortfolio', {}, ctx)
    const risk = describeArcRisk(ctx)
    return {
      content: `**Risk reading of the Arc Testnet pool**
- ${risk ?? 'The pool could not be read.'}
${pool.ok && pool.data ? `- Staked ${usd(pool.data.totalStakedUsdc)}, idle ${usd(pool.data.idleUsdc)}, lent to vaults ${usd(pool.data.lentToVaultsUsdc)}` : ''}
${mine.ok && mine.data ? `- Your position: ${usd(mine.data.stakedValueUsdc)} staked` : `- Your position: ${mine.error ?? 'unavailable'}`}

_Coverage counts idle USDC only. This is not a safety rating._`,
      cards: [{ kind: 'navigate', to: '/intelligence?tab=overview', label: 'Open AI Guardian' }],
    }
  }

  if (/earned|earning|rewards? (have|did)|how much.*(earn|reward)|my rewards/.test(lower)) {
    const r = await executeTool('getUserPortfolio', {}, ctx)
    if (!r.ok || !r.data) return failure(r.error)
    return { content: `On Arc Testnet you have earned an estimated **${usd(r.data.rewardsEarnedUsdc, 6)}** in rewards, of which **${usd(r.data.readyToClaimUsdc, 6)}** is still inside your position and can be claimed.\n\n_${String(r.data.note)}_`, cards: r.cards ?? [] }
  }

  if (/balance|how much.*(stake|have|rusdc)|my (stake|position)/.test(lower)) {
    const r = await executeTool('getUserPortfolio', {}, ctx)
    if (!r.ok || !r.data) return failure(r.error)
    return { content: `On Arc Testnet you hold **${String(r.data.rusdcBalance)} rUSDC**, worth **${usd(r.data.stakedValueUsdc, 6)}** USDC.`, cards: [{ kind: 'navigate', to: '/', label: 'Open Stake' }, { kind: 'withdraw' }] }
  }

  if (/yield|apy|earn|where.*(put|invest)|best/.test(lower)) {
    const r = await executeTool('getMarketPools', { limit: 6 }, ctx)
    if (!r.ok || !r.data) return failure(r.error)
    const pools = r.data.pools as { protocol: string; symbol: string; chain: string; apyPercent: number; sustainableApyPercent: number; tvlUsd: number; risk: string }[]
    return {
      content: `Top mainnet USDC pools by sustainable APY (DeFiLlama, TVL above $1M):\n${pools.map((p) => `- **${p.protocol} ${p.symbol}** on ${p.chain}: ${pct(p.apyPercent)} now, ${pct(p.sustainableApyPercent)} sustainable, ${usd(p.tvlUsd / 1e6, 1)}M TVL, risk ${p.risk}`).join('\n')}\n\n_This is market data. ZAROAT DEFI itself stakes on Arc Testnet; it does not deposit into these pools._`,
      cards: r.cards ?? [],
    }
  }

  return { content: `I did not recognise that. ${HELP}`, cards: [] }
}
