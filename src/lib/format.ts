import { formatUnitsFixed } from '@/onchain-money'

export function shortAddress(address: string): string {
  return `${address.slice(0, 6)}...${address.slice(-4)}`
}

function withCommas(whole: string): string {
  return whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')
}

/** Truncating fixed-point format with thousands separators. Never rounds up. */
export function formatFixed(raw: bigint, decimals: number, fractionDigits = 2): string {
  const fixed = formatUnitsFixed(raw, decimals, fractionDigits)
  const [whole, fraction] = fixed.split('.')
  const sign = whole.startsWith('-') ? '-' : ''
  const digits = sign ? whole.slice(1) : whole
  return `${sign}${withCommas(digits)}${fraction ? `.${fraction}` : ''}`
}

export function formatDuration(totalSeconds: number): string {
  if (totalSeconds <= 0) return 'now'
  const days = Math.floor(totalSeconds / 86_400)
  const hours = Math.floor((totalSeconds % 86_400) / 3_600)
  const minutes = Math.floor((totalSeconds % 3_600) / 60)
  if (days > 0 && hours === 0 && minutes === 0) return days === 1 ? '24 hours' : `${days} days`
  if (days > 0) return `${days}d ${hours}h`
  if (hours > 0) return `${hours}h ${minutes}m`
  if (minutes > 0) return `${minutes}m`
  return 'under 1m'
}

/** Numeric `code` values anywhere in an error and its causes (wallets and RPC nodes put them in different places). */
function errorCodes(error: unknown): number[] {
  const codes: number[] = []
  let current: unknown = error
  for (let depth = 0; depth < 6 && typeof current === 'object' && current !== null; depth += 1) {
    const code = (current as { code?: unknown }).code
    if (typeof code === 'number') codes.push(code)
    current = (current as { cause?: unknown }).cause
  }
  return codes
}

export function parseOnchainError(error: unknown): string | null {
  const message = (error instanceof Error ? error.message : String(error)).toLowerCase()
  const codes = errorCodes(error)
  if (message.includes('user rejected') || message.includes('user denied') || codes.includes(4001)) return null
  // -32002: the wallet already has a request open (often a hidden pop-up) and will not take another.
  if (codes.includes(-32002) || message.includes('requested resource') || message.includes('already pending') || message.includes('request already')) {
    return 'Your wallet already has a request waiting. Open the wallet, confirm or reject it, then try again.'
  }
  if (codes.includes(4900) || codes.includes(4901) || message.includes('chain disconnected') || message.includes('provider is disconnected')) {
    return 'Your wallet lost its connection to the network. Reconnect it and try again.'
  }
  if (message.includes('nonce too low') || message.includes('replacement transaction underpriced') || message.includes('already known')) {
    return 'An earlier transaction from your wallet is still pending. Wait for it to finish or speed it up in the wallet, then try again.'
  }
  if (message.includes('receipt-timeout')) {
    return 'Your transaction was sent but is not confirmed yet. Check your wallet or the explorer before trying again.'
  }
  if (message.includes('rate limit') || message.includes('429') || message.includes('too many requests')) {
    return 'The network is busy right now. Wait a few seconds and try again.'
  }
  if (message.includes('insufficient funds') || message.includes('exceeds balance')) {
    return 'Insufficient balance. Add funds and try again.'
  }
  if (message.includes('exceededmaxdeposit')) return 'Deposits are paused or the pool is at its cap.'
  if (message.includes('insufficientliquidity')) {
    return 'The vaults cannot release enough USDC right now. Try a smaller amount.'
  }
  if (message.includes('nostakers')) return 'Rewards can be added once someone has staked.'
  if (message.includes('reverted')) return 'The transaction was reverted. Please try again.'
  if (message.includes('network') || message.includes('timeout')) {
    return 'Network issue. Check your connection and retry.'
  }
  // Unknown error: say what the library reported (first line, shortened) so it can be told apart and reported.
  const raw = error instanceof Error ? (('shortMessage' in error && typeof error.shortMessage === 'string' ? error.shortMessage : error.message)) : ''
  const detail = raw.split('\n')[0].trim().slice(0, 140)
  return detail ? `Something went wrong: ${detail}` : 'Something went wrong. Please try again.'
}

/** APR from basis points. Very small pools annualise to huge numbers, so the display is capped. */
export function formatApr(bps: bigint): string {
  const pct = Number(bps) / 100
  if (pct >= 1000) return '1,000%+'
  return `${pct.toFixed(2)}%`
}
