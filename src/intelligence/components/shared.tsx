import { useState, type ReactNode } from 'react'
import { AlertTriangle, Loader2, RefreshCw } from 'lucide-react'
import { NetworkArbitrumOne, NetworkBase, NetworkEthereum, NetworkOptimism, NetworkPolygon } from '@web3icons/react'
import { isStale, retryFailed, refreshPools, type MarketState } from '../market'
import { PROTOCOL_LABELS, type ChainName, type MarketPool, type ProtocolFamily, type RiskLevel } from '../types'

export const FAMILY_COLORS: Record<ProtocolFamily, string> = {
  'aave-v3': '#ec5f8e',
  morpho: '#2470ff',
  'compound-v3': '#00d395',
  yearn: '#ffb020',
  fluid: '#8f9bff',
}
export const AI_COLOR = '#c96ce8'
export const OTHER_COLOR = '#9a9cab'

export const usd = (n: number, digits = 1): string =>
  n >= 1e9 ? `$${(n / 1e9).toFixed(2)}B` : n >= 1e6 ? `$${(n / 1e6).toFixed(digits)}M` : n >= 1e3 ? `$${(n / 1e3).toFixed(1)}K` : `$${n.toFixed(0)}`
export const money = (n: number, digits = 2): string => `${n < 0 ? '-' : ''}$${Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })}`
export const pctText = (n: number | null | undefined, digits = 2): string => (n === null || n === undefined || !Number.isFinite(n) ? '--' : `${n.toFixed(digits)}%`)

export function ChainIcon({ chain, size = 20 }: { chain: ChainName; size?: number }) {
  const props = { variant: 'branded', size } as const
  switch (chain) {
    case 'Ethereum':
      return <NetworkEthereum {...props} />
    case 'Base':
      return <NetworkBase {...props} />
    case 'Arbitrum':
      return <NetworkArbitrumOne {...props} />
    case 'Optimism':
      return <NetworkOptimism {...props} />
    case 'Polygon':
      return <NetworkPolygon {...props} />
  }
}

const LOGO_FILE: Record<ProtocolFamily, string> = { 'aave-v3': 'aave-v3.png', morpho: 'morpho.png', 'compound-v3': 'compound-v3.png', yearn: 'yearn-finance.jpg', fluid: 'fluid-lending.png' }

/** Protocol logo from DeFiLlama's icon set, with a coloured initial if the image cannot load. */
export function ProtocolLogo({ family, size = 28 }: { family: ProtocolFamily; size?: number }) {
  const [failed, setFailed] = useState(false)
  if (failed) {
    return (
      <span
        aria-hidden="true"
        className="flex shrink-0 items-center justify-center rounded-full font-extrabold text-white"
        style={{ width: size, height: size, background: FAMILY_COLORS[family], fontSize: size * 0.45 }}
      >
        {PROTOCOL_LABELS[family].charAt(0)}
      </span>
    )
  }
  return (
    <img
      src={`https://icons.llama.fi/${LOGO_FILE[family]}`}
      alt=""
      width={size}
      height={size}
      loading="lazy"
      onError={() => setFailed(true)}
      className="shrink-0 rounded-full"
      style={{ background: 'var(--card-2)' }}
    />
  )
}

const RISK_STYLE: Record<RiskLevel, { bg: string; fg: string }> = {
  Low: { bg: 'rgba(83,186,149,0.16)', fg: 'var(--success)' },
  Moderate: { bg: 'rgba(255,176,32,0.16)', fg: '#ffb020' },
  High: { bg: 'rgba(255,128,64,0.16)', fg: '#ff8040' },
  Critical: { bg: 'rgba(255,107,129,0.18)', fg: 'var(--danger)' },
  'Insufficient Data': { bg: 'rgba(154,156,171,0.16)', fg: 'var(--muted)' },
}

export function RiskBadge({ level }: { level: RiskLevel }) {
  const style = RISK_STYLE[level]
  return (
    <span className="inline-flex items-center rounded-md px-2 py-0.5 text-[11px] font-extrabold uppercase tracking-wide" style={{ background: style.bg, color: style.fg }}>
      {level}
    </span>
  )
}

/** Marks which world a number comes from. Mainnet market data, Arc Testnet balances and simulations never share a label. */
export function SourcePill({ kind }: { kind: 'mainnet' | 'testnet' | 'simulated' }) {
  const map = {
    mainnet: { text: 'Mainnet data', color: 'var(--success)' },
    testnet: { text: 'Arc Testnet', color: 'var(--primary)' },
    simulated: { text: 'Simulated', color: '#ffb020' },
  } as const
  const { text, color } = map[kind]
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-bold" style={{ background: 'var(--card-2)', color: 'var(--text-2)', border: '1px solid var(--border)' }}>
      <span className="size-1.5 rounded-full" style={{ background: color }} />
      {text}
    </span>
  )
}

export function Skeleton({ className = '' }: { className?: string }) {
  return <span className={`block animate-pulse rounded-md ${className}`} style={{ background: 'var(--card-2)' }} aria-hidden="true" />
}

export function Panel({ title, action, children, className = '' }: { title?: ReactNode; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`card p-5 sm:p-6 ${className}`}>
      {title || action ? (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          {title ? <h2 className="text-base font-extrabold" style={{ color: 'var(--text)' }}>{title}</h2> : <span />}
          {action}
        </div>
      ) : null}
      {children}
    </section>
  )
}

export function MetricCard({ label, value, hint, loading }: { label: string; value: string; hint?: ReactNode; loading?: boolean }) {
  return (
    <div className="card p-4 sm:p-5">
      <p className="text-xs font-semibold" style={{ color: 'var(--muted)' }}>{label}</p>
      {loading ? <Skeleton className="mt-2 h-7 w-24" /> : <p className="mt-1 text-2xl font-extrabold tabular-nums" style={{ color: 'var(--text)' }}>{value}</p>}
      {hint ? <div className="mt-1 text-xs" style={{ color: 'var(--text-2)' }}>{hint}</div> : null}
    </div>
  )
}

export function poolName(pool: MarketPool): string {
  return `${PROTOCOL_LABELS[pool.family]} ${pool.symbol}${pool.poolMeta ? ` (${pool.poolMeta})` : ''}`
}

/** Last-updated line with stale warning, error message and a retry button. Errors are never hidden. */
export function DataStatus({ market }: { market: MarketState }) {
  const stale = isStale(market)
  const updated = market.payload ? new Date(market.payload.updatedAt).toLocaleTimeString() : undefined
  const failedHistories = Object.values(market.histories).filter((h) => h.status === 'error').length
  const loadingHistories = Object.values(market.histories).filter((h) => h.status === 'loading').length
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs" style={{ color: 'var(--text-2)' }} role="status">
      {market.status === 'loading' ? (
        <span className="flex items-center gap-1.5"><Loader2 className="size-3.5 animate-spin" /> Loading mainnet market data...</span>
      ) : updated ? (
        <span>Updated {updated}{market.refreshing ? ' · refreshing...' : ''}</span>
      ) : null}
      {stale ? (
        <span className="flex items-center gap-1 font-bold" style={{ color: '#ffb020' }}>
          <AlertTriangle className="size-3.5" /> Stale data
        </span>
      ) : null}
      {loadingHistories > 0 ? <span>Loading {loadingHistories} price histories...</span> : null}
      {market.error ? (
        <span className="flex items-center gap-1 font-semibold" style={{ color: 'var(--danger)' }}>
          <AlertTriangle className="size-3.5" /> {market.error}
        </span>
      ) : null}
      {failedHistories > 0 ? <span style={{ color: 'var(--danger)' }}>{failedHistories} histories failed</span> : null}
      <button type="button" onClick={() => void (market.error || failedHistories > 0 ? retryFailed() : refreshPools())} className="link flex items-center gap-1 font-bold">
        <RefreshCw className={`size-3.5 ${market.refreshing ? 'animate-spin' : ''}`} /> {market.error || failedHistories > 0 ? 'Retry' : 'Refresh'}
      </button>
    </div>
  )
}
