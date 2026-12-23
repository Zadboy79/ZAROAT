import { useState } from 'react'
import { Sparkles } from 'lucide-react'
import { familySeries, RANGES, strategySeries } from '../series'
import { PROTOCOL_LABELS } from '../types'
import { useAnalysis } from '../useAnalysis'
import { LineChart, type Series } from './charts'
import { Guardian } from './Guardian'
import { AI_COLOR, DataStatus, FAMILY_COLORS, MetricCard, OTHER_COLOR, Panel, SourcePill, Skeleton, pctText, poolName, usd } from './shared'

const TONE_COLOR = { positive: 'var(--success)', watch: '#ffb020', info: 'var(--primary)' } as const

export function Overview({ onOpenStrategy }: { onOpenStrategy: () => void }) {
  const { market, analyses, summary, insights, defaultStrategy, now } = useAnalysis()
  const [range, setRange] = useState<(typeof RANGES)[number]['id']>('90D')
  const days = RANGES.find((r) => r.id === range)?.days ?? 90
  const loadingPools = market.status === 'loading' || market.status === 'idle'
  const loadingHistory = summary.loadedHistories < Math.min(summary.totalPools, 36) && !market.error

  const series: Series[] = [
    { id: 'aave-v3', label: PROTOCOL_LABELS['aave-v3'], color: FAMILY_COLORS['aave-v3'], data: familySeries(analyses, ['aave-v3'], days) },
    { id: 'morpho', label: PROTOCOL_LABELS.morpho, color: FAMILY_COLORS.morpho, data: familySeries(analyses, ['morpho'], days) },
    { id: 'compound-v3', label: PROTOCOL_LABELS['compound-v3'], color: FAMILY_COLORS['compound-v3'], data: familySeries(analyses, ['compound-v3'], days) },
    { id: 'other', label: 'Other eligible (Yearn, Fluid)', color: OTHER_COLOR, data: familySeries(analyses, ['yearn', 'fluid'], days) },
    {
      id: 'ai',
      label: 'Simulated AI strategy',
      color: AI_COLOR,
      dashed: true,
      data: defaultStrategy ? strategySeries(analyses, defaultStrategy.allocations, days, now) : [],
    },
  ].filter((s) => s.data.length > 0 || s.id === 'ai')

  const best = summary.bestEligible

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <DataStatus market={market} />
        <div className="flex gap-2"><SourcePill kind="mainnet" /><SourcePill kind="simulated" /></div>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <MetricCard
          label="Average USDC market APY"
          value={pctText(summary.averageApy)}
          loading={loadingPools}
          hint={summary.averageCount ? `TVL-weighted, ${summary.averageCount} mainnet pools` : undefined}
        />
        <MetricCard
          label="Highest eligible APY"
          value={best?.metrics ? pctText(best.metrics.sustainableApy) : '--'}
          loading={loadingPools}
          hint={best ? <span className="line-clamp-2">{poolName(best.pool)} on {best.pool.chain}</span> : loadingHistory ? 'Checking histories...' : 'No pool passes every check yet'}
        />
        <MetricCard label="Total tracked liquidity" value={summary.totalPools ? usd(summary.totalPools ? summary.totalTvl : 0) : '--'} loading={loadingPools} hint={`${summary.totalPools} USDC pools above $1M TVL`} />
        <MetricCard
          label="AI strategy estimated APY"
          value={defaultStrategy && defaultStrategy.allocations.length ? pctText(defaultStrategy.estimatedApy) : '--'}
          loading={loadingPools}
          hint={defaultStrategy ? 'Estimate · balanced · 10% reserve · simulated' : loadingHistory ? 'Waiting for histories...' : undefined}
        />
      </div>

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <Panel
          title="Historical USDC yield"
          action={
            <div className="flex gap-1" role="radiogroup" aria-label="Time range">
              {RANGES.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  role="radio"
                  aria-checked={range === r.id}
                  onClick={() => setRange(r.id)}
                  className="min-h-8 rounded-lg px-2.5 text-xs font-bold"
                  style={{ background: range === r.id ? 'var(--primary)' : 'var(--card-2)', color: range === r.id ? '#fff' : 'var(--text-2)' }}
                >
                  {r.id}
                </button>
              ))}
            </div>
          }
        >
          {loadingPools ? (
            <Skeleton className="h-64 w-full" />
          ) : (
            <LineChart series={series} formatY={(v) => `${v.toFixed(2)}%`} emptyText={loadingHistory ? 'Loading pool histories...' : 'No pool history is available for this range.'} />
          )}
          <p className="mt-3 text-xs" style={{ color: 'var(--muted)' }}>
            Mainnet TVL-weighted APY of eligible pools. The dashed line applies today&apos;s simulated allocation to past APYs; it is an illustration, not a track record.
          </p>
        </Panel>

        <Panel title={<span className="flex items-center gap-2"><Sparkles className="size-4" style={{ color: 'var(--primary)' }} /> AI market insights</span>}>
          {loadingPools || (loadingHistory && insights.length === 0) ? (
            <div className="space-y-3"><Skeleton className="h-14 w-full" /><Skeleton className="h-14 w-full" /><Skeleton className="h-14 w-full" /></div>
          ) : insights.length === 0 ? (
            <p className="text-sm" style={{ color: 'var(--text-2)' }}>{market.error ? 'Insights need market data, which could not be loaded.' : 'No notable signals in the data fetched so far.'}</p>
          ) : (
            <ul className="space-y-3 lg:max-h-[440px] lg:overflow-y-auto lg:pr-1">
              {insights.map((i) => (
                <li key={i.id} className="rounded-xl p-3" style={{ background: 'var(--card-2)', borderLeft: `3px solid ${TONE_COLOR[i.tone]}` }}>
                  <p className="text-sm font-bold" style={{ color: 'var(--text)' }}>{i.title}</p>
                  <p className="mt-1 text-xs" style={{ color: 'var(--text-2)' }}>{i.detail}</p>
                  <ul className="mt-1.5 space-y-0.5 text-[11px] tabular-nums" style={{ color: 'var(--muted)' }}>
                    {i.evidence.map((e) => <li key={e}>{e}</li>)}
                  </ul>
                </li>
              ))}
            </ul>
          )}
          <button type="button" onClick={onOpenStrategy} className="btn-primary mt-4">Generate strategy</button>
        </Panel>
      </div>

      <Guardian analyses={analyses} />
    </div>
  )
}
