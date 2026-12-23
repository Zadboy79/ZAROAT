import { useEffect, useState } from 'react'
import { X } from 'lucide-react'
import type { PoolAnalysis } from '../analysis'
import { PROTOCOL_LABELS } from '../types'
import { ensureHistory } from '../market'
import { RISK_DISCLAIMER } from '../guardian'
import { LineChart, type Series } from './charts'
import { ChainIcon, ProtocolLogo, RiskBadge, Skeleton, pctText, poolName, usd } from './shared'

const RANGES = [30, 90, 180, 365] as const

/** Everything known about one mainnet pool: yield history, TVL history, indicators and why it is rated as it is. */
export function PoolDetails({ analysis, onClose }: { analysis: PoolAnalysis; onClose: () => void }) {
  const [days, setDays] = useState<(typeof RANGES)[number]>(90)
  const { pool, metrics, risk, history } = analysis

  const needsHistory = analysis.historyStatus === 'none'
  useEffect(() => {
    if (needsHistory) void ensureHistory(pool.id)
  }, [needsHistory, pool.id])
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && onClose()
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])

  const last = history.length ? history[history.length - 1].t : 0
  const visible = history.filter((p) => p.t > last - days * 86_400_000)
  const apySeries: Series[] = [
    { id: 'apy', label: 'Total APY', color: 'var(--primary)', data: visible.map((p) => ({ t: p.t, v: p.apy })) },
    { id: 'base', label: 'Base APY', color: '#00d395', data: visible.flatMap((p) => (p.apyBase === null ? [] : [{ t: p.t, v: p.apyBase }])) },
    { id: 'reward', label: 'Reward APY', color: '#ffb020', data: visible.flatMap((p) => (p.apyReward === null ? [] : [{ t: p.t, v: p.apyReward }])) },
  ]
  const tvlSeries: Series[] = [{ id: 'tvl', label: 'TVL', color: '#8f9bff', data: visible.map((p) => ({ t: p.t, v: p.tvlUsd })) }]

  const stat = (label: string, value: string) => (
    <div className="well p-3">
      <p className="text-xs" style={{ color: 'var(--muted)' }}>{label}</p>
      <p className="mt-0.5 text-base font-extrabold tabular-nums" style={{ color: 'var(--text)' }}>{value}</p>
    </div>
  )

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center" role="dialog" aria-modal="true" aria-label={`${poolName(pool)} details`}>
      <button type="button" aria-label="Close details" className="absolute inset-0 bg-black/60" onClick={onClose} />
      <div className="card relative max-h-[92dvh] w-full max-w-3xl overflow-y-auto rounded-t-3xl p-5 sm:rounded-3xl sm:p-6">
        <div className="mb-4 flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <ProtocolLogo family={pool.family} size={36} />
            <div>
              <h3 className="text-lg font-extrabold" style={{ color: 'var(--text)' }}>{poolName(pool)}</h3>
              <p className="flex items-center gap-1.5 text-xs" style={{ color: 'var(--text-2)' }}>
                <ChainIcon chain={pool.chain} size={14} /> {pool.chain} · {PROTOCOL_LABELS[pool.family]} · {pool.project}
              </p>
            </div>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="flex size-9 shrink-0 items-center justify-center rounded-lg" style={{ background: 'var(--card-2)', color: 'var(--text)' }}>
            <X className="size-4" />
          </button>
        </div>

        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {stat('Current APY', pctText(pool.apy))}
          {stat('Base / reward APY', `${pctText(pool.apyBase, 1)} / ${pctText(pool.apyReward, 1)}`)}
          {stat('TVL', usd(pool.tvlUsd))}
          {stat('7d / 30d average', metrics ? `${pctText(metrics.avg7, 2)} / ${pctText(metrics.avg30, 2)}` : '--')}
          {stat('Volatility (30d)', metrics?.volatility30 == null ? '--' : `${metrics.volatility30.toFixed(2)} pp`)}
          {stat('TVL change (30d)', metrics?.tvlChange30 == null ? '--' : `${(metrics.tvlChange30 * 100).toFixed(1)}%`)}
          {stat('Reward dependency', metrics?.rewardDependency == null ? '--' : `${(metrics.rewardDependency * 100).toFixed(0)}%`)}
          {stat('Data completeness', metrics ? `${(metrics.completeness * 100).toFixed(0)}%` : '--')}
        </div>

        <div className="mt-4 flex items-center gap-1" role="radiogroup" aria-label="History range">
          {RANGES.map((r) => (
            <button key={r} type="button" role="radio" aria-checked={days === r} onClick={() => setDays(r)} className="min-h-8 rounded-lg px-2.5 text-xs font-bold" style={{ background: days === r ? 'var(--primary)' : 'var(--card-2)', color: days === r ? '#fff' : 'var(--text-2)' }}>
              {r === 365 ? '1Y' : `${r}D`}
            </button>
          ))}
        </div>

        <div className="mt-3">
          {analysis.historyStatus === 'loading' ? (
            <Skeleton className="h-60 w-full" />
          ) : analysis.historyStatus === 'error' ? (
            <p className="text-sm" style={{ color: 'var(--danger)' }}>The history could not be loaded. Close this window and press Retry.</p>
          ) : (
            <>
              <LineChart series={apySeries} height={220} formatY={(v) => `${v.toFixed(2)}%`} />
              <div className="mt-4"><LineChart series={tvlSeries} height={180} formatY={(v) => usd(v)} /></div>
            </>
          )}
        </div>

        <div className="mt-4 rounded-xl p-4" style={{ background: 'var(--card-2)' }}>
          <div className="flex items-center gap-2">
            <span className="text-sm font-extrabold" style={{ color: 'var(--text)' }}>Risk indicator</span>
            <RiskBadge level={risk.level} />
          </div>
          <ul className="mt-2 list-disc pl-4 text-xs" style={{ color: 'var(--text-2)' }}>
            {risk.reasons.map((r) => <li key={r}>{r}</li>)}
          </ul>
          {risk.factors.length > 0 ? (
            <ul className="mt-3 space-y-1.5">
              {risk.factors.map((f) => (
                <li key={f.name} className="text-xs" style={{ color: 'var(--text-2)' }}>
                  <span className="font-bold" style={{ color: 'var(--text)' }}>{f.name}</span>: {f.value} <span style={{ color: 'var(--muted)' }}>({f.rule})</span>
                </li>
              ))}
            </ul>
          ) : null}
          {analysis.exclusions.length > 0 && analysis.historyStatus === 'ready' ? (
            <p className="mt-3 text-xs" style={{ color: '#ffb020' }}>Not used by the strategy: {analysis.exclusions.join('; ')}.</p>
          ) : null}
          <p className="mt-3 text-[11px]" style={{ color: 'var(--muted)' }}>{RISK_DISCLAIMER}</p>
        </div>
      </div>
    </div>
  )
}
