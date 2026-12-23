import { useEffect, useMemo, useState } from 'react'
import { ArrowDown, ArrowUp, Search } from 'lucide-react'
import type { PoolAnalysis } from '../analysis'
import { ensureHistory } from '../market'
import { RISK_ORDER } from '../guardian'
import { MAX_ELIGIBLE_APY } from '../optimizer'
import { PROTOCOL_LABELS, type ChainName, type ProtocolFamily, type RiskLevel } from '../types'
import { useAnalysis } from '../useAnalysis'
import { PoolDetails } from './PoolDetails'
import { Sparkline } from './charts'
import { ChainIcon, DataStatus, Panel, ProtocolLogo, RiskBadge, Skeleton, SourcePill, FAMILY_COLORS, pctText, poolName, usd } from './shared'

type SortKey = 'protocol' | 'chain' | 'apy' | 'base' | 'reward' | 'avg7' | 'avg30' | 'tvl' | 'vol' | 'risk'
const PAGE_SIZE = 10

function sortValue(a: PoolAnalysis, key: SortKey): number | string | null {
  switch (key) {
    case 'protocol':
      return PROTOCOL_LABELS[a.pool.family]
    case 'chain':
      return a.pool.chain
    case 'apy':
      return a.pool.apy
    case 'base':
      return a.pool.apyBase
    case 'reward':
      return a.pool.apyReward
    case 'avg7':
      return a.metrics?.avg7 ?? null
    case 'avg30':
      return a.metrics?.avg30 ?? null
    case 'tvl':
      return a.pool.tvlUsd
    case 'vol':
      return a.metrics?.volatility30 ?? null
    case 'risk':
      return RISK_ORDER[a.risk.level]
  }
}

const select = 'min-h-10 rounded-lg px-3 text-sm font-semibold outline-none'
const selectStyle = { background: 'var(--card-2)', color: 'var(--text)', border: '1px solid var(--border)' } as const

/** Sparkline of the last 30 daily APYs, or a skeleton while the history loads. */
function Trend({ a }: { a: PoolAnalysis }) {
  if (a.historyStatus === 'loading' || a.historyStatus === 'none') return <Skeleton className="h-6 w-24" />
  if (a.historyStatus === 'error') return <span className="text-xs" style={{ color: 'var(--danger)' }}>failed</span>
  return <Sparkline values={a.history.slice(-30).map((p) => p.apy)} color={FAMILY_COLORS[a.pool.family]} />
}

export function MarketExplorer() {
  const { market, analyses } = useAnalysis()
  const [protocol, setProtocol] = useState<ProtocolFamily | 'all'>('all')
  const [chain, setChain] = useState<ChainName | 'all'>('all')
  const [risk, setRisk] = useState<RiskLevel | 'all'>('all')
  const [query, setQuery] = useState('')
  const [hideFlagged, setHideFlagged] = useState(false)
  const [sort, setSort] = useState<{ key: SortKey; dir: 'asc' | 'desc' }>({ key: 'tvl', dir: 'desc' })
  const [page, setPage] = useState(0)
  const [openId, setOpenId] = useState<string>()

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase()
    const filtered = analyses.filter((a) => {
      if (protocol !== 'all' && a.pool.family !== protocol) return false
      if (chain !== 'all' && a.pool.chain !== chain) return false
      if (risk !== 'all' && a.risk.level !== risk) return false
      if (hideFlagged && (a.pool.outlier || a.pool.apy > MAX_ELIGIBLE_APY)) return false
      if (q && !`${poolName(a.pool)} ${a.pool.chain} ${a.pool.project}`.toLowerCase().includes(q)) return false
      return true
    })
    const dir = sort.dir === 'asc' ? 1 : -1
    return [...filtered].sort((x, y) => {
      const a = sortValue(x, sort.key)
      const b = sortValue(y, sort.key)
      if (a === null && b === null) return 0
      if (a === null) return 1
      if (b === null) return -1
      return (typeof a === 'string' ? a.localeCompare(String(b)) : a - Number(b)) * dir
    })
  }, [analyses, protocol, chain, risk, query, hideFlagged, sort])

  const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE))
  const current = Math.min(page, pages - 1)
  const visible = rows.slice(current * PAGE_SIZE, (current + 1) * PAGE_SIZE)

  // Make sure the histories of the rows on screen are loading, whatever page the user is on.
  const pending = visible.filter((a) => a.historyStatus === 'none').map((a) => a.pool.id).join(',')
  useEffect(() => {
    // Only pools never requested are started; a failed one waits for the Retry button instead of looping.
    for (const id of pending.split(',').filter(Boolean)) void ensureHistory(id)
  }, [pending])

  const opened = analyses.find((a) => a.pool.id === openId)
  const header = (key: SortKey, label: string, align: 'left' | 'right' = 'right') => (
    <th scope="col" className={`whitespace-nowrap px-3 py-2 font-bold ${align === 'right' ? 'text-right' : 'text-left'}`} aria-sort={sort.key === key ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}>
      <button
        type="button"
        onClick={() => { setSort((s) => (s.key === key ? { key, dir: s.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: 'desc' })); setPage(0) }}
        className="inline-flex items-center gap-1 text-xs uppercase tracking-wide"
        style={{ color: sort.key === key ? 'var(--text)' : 'var(--muted)' }}
      >
        {label}
        {sort.key === key ? sort.dir === 'asc' ? <ArrowUp className="size-3" /> : <ArrowDown className="size-3" /> : null}
      </button>
    </th>
  )

  const loadingPools = market.status === 'loading' || market.status === 'idle'
  const missing = market.payload?.missingFamilies ?? []

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <DataStatus market={market} />
        <SourcePill kind="mainnet" />
      </div>

      <Panel>
        <div className="flex flex-wrap items-center gap-2">
          <label className="relative min-w-[12rem] flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2" style={{ color: 'var(--muted)' }} />
            <input
              value={query}
              onChange={(e) => { setQuery(e.target.value); setPage(0) }}
              placeholder="Search protocol, vault or chain"
              aria-label="Search pools"
              className={`${select} w-full pl-9`}
              style={selectStyle}
            />
          </label>
          <select aria-label="Protocol" value={protocol} onChange={(e) => { setProtocol(e.target.value as ProtocolFamily | 'all'); setPage(0) }} className={select} style={selectStyle}>
            <option value="all">All protocols</option>
            {(Object.keys(PROTOCOL_LABELS) as ProtocolFamily[]).map((f) => <option key={f} value={f}>{PROTOCOL_LABELS[f]}</option>)}
          </select>
          <select aria-label="Chain" value={chain} onChange={(e) => { setChain(e.target.value as ChainName | 'all'); setPage(0) }} className={select} style={selectStyle}>
            <option value="all">All chains</option>
            {(['Ethereum', 'Base', 'Arbitrum', 'Optimism', 'Polygon'] as ChainName[]).map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
          <select aria-label="Risk" value={risk} onChange={(e) => { setRisk(e.target.value as RiskLevel | 'all'); setPage(0) }} className={select} style={selectStyle}>
            <option value="all">Any risk</option>
            {(['Low', 'Moderate', 'High', 'Critical', 'Insufficient Data'] as RiskLevel[]).map((r) => <option key={r} value={r}>{r}</option>)}
          </select>
          <label className="flex min-h-10 cursor-pointer items-center gap-2 text-sm font-semibold" style={{ color: 'var(--text-2)' }}>
            <input type="checkbox" checked={hideFlagged} onChange={(e) => { setHideFlagged(e.target.checked); setPage(0) }} className="size-4 accent-[var(--primary)]" />
            Hide extreme APY
          </label>
        </div>

        {missing.length > 0 ? (
          <p className="mt-3 text-xs" style={{ color: '#ffb020' }}>No pools found in the API for: {missing.map((f) => PROTOCOL_LABELS[f]).join(', ')}.</p>
        ) : null}

        <div className="-mx-2 mt-4 overflow-x-auto px-2">
          <table className="w-full min-w-[980px] text-sm">
            <thead>
              <tr style={{ borderBottom: '1px solid var(--border)' }}>
                {header('protocol', 'Protocol', 'left')}
                {header('chain', 'Chain', 'left')}
                {header('apy', 'APY')}
                {header('base', 'Base')}
                {header('reward', 'Reward')}
                {header('avg7', '7d avg')}
                {header('avg30', '30d avg')}
                {header('tvl', 'TVL')}
                {header('vol', 'Volatility')}
                {header('risk', 'Risk', 'left')}
                <th scope="col" className="px-3 py-2 text-left text-xs font-bold uppercase tracking-wide" style={{ color: 'var(--muted)' }}>Trend</th>
                <th scope="col" className="px-3 py-2"><span className="sr-only">Details</span></th>
              </tr>
            </thead>
            <tbody>
              {loadingPools
                ? Array.from({ length: 6 }, (_, i) => (
                    <tr key={i}><td colSpan={12} className="px-3 py-3"><Skeleton className="h-6 w-full" /></td></tr>
                  ))
                : visible.map((a) => (
                    <tr key={a.pool.id} className="transition-colors hover:bg-[var(--card-2)]" style={{ borderBottom: '1px solid var(--border)' }}>
                      <td className="px-3 py-3">
                        <div className="flex items-center gap-2">
                          <ProtocolLogo family={a.pool.family} />
                          <div className="min-w-0">
                            <p className="truncate font-bold" style={{ color: 'var(--text)' }}>{PROTOCOL_LABELS[a.pool.family]}</p>
                            <p className="truncate text-xs" style={{ color: 'var(--muted)' }}>{a.pool.symbol}{a.pool.poolMeta ? ` · ${a.pool.poolMeta}` : ''}</p>
                          </div>
                        </div>
                      </td>
                      <td className="px-3 py-3"><span className="flex items-center gap-1.5" style={{ color: 'var(--text)' }}><ChainIcon chain={a.pool.chain} />{a.pool.chain}</span></td>
                      <td className="px-3 py-3 text-right font-bold tabular-nums" style={{ color: 'var(--text)' }}>
                        {pctText(a.pool.apy)}
                        {a.pool.outlier || a.pool.apy > MAX_ELIGIBLE_APY ? <span title="Flagged as an outlier or an extreme APY" className="ml-1" style={{ color: '#ffb020' }}>!</span> : null}
                      </td>
                      <td className="px-3 py-3 text-right tabular-nums" style={{ color: 'var(--text-2)' }}>{pctText(a.pool.apyBase)}</td>
                      <td className="px-3 py-3 text-right tabular-nums" style={{ color: 'var(--text-2)' }}>{pctText(a.pool.apyReward)}</td>
                      <td className="px-3 py-3 text-right tabular-nums" style={{ color: 'var(--text-2)' }}>{a.historyStatus === 'ready' ? pctText(a.metrics?.avg7) : <Skeleton className="ml-auto h-4 w-12" />}</td>
                      <td className="px-3 py-3 text-right tabular-nums" style={{ color: 'var(--text-2)' }}>{a.historyStatus === 'ready' ? pctText(a.metrics?.avg30) : <Skeleton className="ml-auto h-4 w-12" />}</td>
                      <td className="px-3 py-3 text-right tabular-nums" style={{ color: 'var(--text)' }}>{usd(a.pool.tvlUsd)}</td>
                      <td className="px-3 py-3 text-right tabular-nums" style={{ color: 'var(--text-2)' }}>{a.historyStatus === 'ready' ? (a.metrics?.volatility30 == null ? '--' : `${a.metrics.volatility30.toFixed(2)} pp`) : <Skeleton className="ml-auto h-4 w-12" />}</td>
                      <td className="px-3 py-3">{a.historyStatus === 'ready' || a.historyStatus === 'error' ? <RiskBadge level={a.risk.level} /> : <Skeleton className="h-5 w-16" />}</td>
                      <td className="px-3 py-3"><Trend a={a} /></td>
                      <td className="px-3 py-3 text-right"><button type="button" onClick={() => setOpenId(a.pool.id)} className="link whitespace-nowrap text-xs font-bold">View details</button></td>
                    </tr>
                  ))}
              {!loadingPools && visible.length === 0 ? (
                <tr><td colSpan={12} className="px-3 py-8 text-center text-sm" style={{ color: 'var(--text-2)' }}>{market.error && analyses.length === 0 ? 'Market data could not be loaded. Press Retry above.' : 'No pools match these filters.'}</td></tr>
              ) : null}
            </tbody>
          </table>
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs" style={{ color: 'var(--text-2)' }}>
          <span>{rows.length} pools · APY includes rewards; base and reward are shown separately · volatility is the 30-day standard deviation of daily APY</span>
          <div className="flex items-center gap-2">
            <button type="button" disabled={current === 0} onClick={() => setPage(current - 1)} className="min-h-9 rounded-lg px-3 font-bold disabled:opacity-40" style={{ background: 'var(--card-2)', color: 'var(--text)' }}>Previous</button>
            <span className="tabular-nums">Page {current + 1} of {pages}</span>
            <button type="button" disabled={current >= pages - 1} onClick={() => setPage(current + 1)} className="min-h-9 rounded-lg px-3 font-bold disabled:opacity-40" style={{ background: 'var(--card-2)', color: 'var(--text)' }}>Next</button>
          </div>
        </div>
      </Panel>

      {opened ? <PoolDetails analysis={opened} onClose={() => setOpenId(undefined)} /> : null}
    </div>
  )
}
