import { useState } from 'react'
import { History, Lightbulb, RotateCcw, Save, Sparkles, Trash2 } from 'lucide-react'
import { buildStrategy, DEFAULT_PARAMS, type StrategyParams, type StrategyResult } from '../optimizer'
import { deleteStrategy, loadStrategies, saveStrategy, type SavedStrategy } from '../storage'
import { PROTOCOL_LABELS, type RiskProfile } from '../types'
import { useAnalysis } from '../useAnalysis'
import { DonutChart, type Slice } from './charts'
import { DataStatus, MetricCard, Panel, RiskBadge, SourcePill, FAMILY_COLORS, money, pctText } from './shared'

const DURATIONS = [7, 30, 90, 180, 365] as const
const PROFILES: { id: RiskProfile; label: string; blurb: string }[] = [
  { id: 'conservative', label: 'Conservative', blurb: '25% yield, 40% stability, 35% liquidity' },
  { id: 'balanced', label: 'Balanced', blurb: '45% yield, 30% stability, 25% liquidity' },
  { id: 'aggressive', label: 'Aggressive', blurb: '65% yield, 20% stability, 15% liquidity' },
]
const SHADES = ['#c96ce8', '#ec5f8e', '#00d395', '#ffb020', '#8f9bff', '#ff6b81', '#4cc9f0', '#f4a261']

export interface StrategyInputs {
  amount: string
  duration: number
  profile: RiskProfile
  reserve: string
  maxPerProtocol: string
}

export const DEFAULT_INPUTS: StrategyInputs = {
  amount: String(DEFAULT_PARAMS.amount),
  duration: DEFAULT_PARAMS.durationDays,
  profile: DEFAULT_PARAMS.profile,
  reserve: String(DEFAULT_PARAMS.reservePct),
  maxPerProtocol: String(DEFAULT_PARAMS.maxPerProtocolPct),
}

export function inputsToParams(inputs: StrategyInputs): StrategyParams {
  return { amount: Number(inputs.amount), durationDays: inputs.duration, profile: inputs.profile, reservePct: Number(inputs.reserve), maxPerProtocolPct: Number(inputs.maxPerProtocol) }
}

const field = { background: 'var(--card-2)', color: 'var(--text)', border: '1px solid var(--border)' } as const

interface Props {
  inputs: StrategyInputs
  setInputs: (next: StrategyInputs) => void
  onRunBacktest: () => void
}

export function AiStrategy({ inputs, setInputs, onRunBacktest }: Props) {
  const { market, candidates, now } = useAnalysis()
  const [result, setResult] = useState<StrategyResult>()
  const [showWhy, setShowWhy] = useState(false)
  const [saved, setSaved] = useState<SavedStrategy[]>(loadStrategies)
  const [notice, setNotice] = useState<string>()

  const ready = candidates.length >= 2
  const set = (patch: Partial<StrategyInputs>) => setInputs({ ...inputs, ...patch })
  const numeric = (value: string) => value.replace(/[^0-9.]/g, '')

  function generate(next = inputs) {
    setNotice(undefined)
    setResult(buildStrategy(candidates, inputsToParams(next), now))
  }

  function save() {
    if (!result || result.allocations.length === 0) return
    const entry: SavedStrategy = {
      id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      savedAt: Date.now(),
      params: result.params,
      summary: {
        estimatedApy: result.estimatedApy,
        reserveWeight: result.reserveWeight,
        holdings: result.allocations.map((a) => ({ label: `${PROTOCOL_LABELS[a.pool.family]} ${a.pool.chain}`, weight: a.weight })),
      },
    }
    setSaved(saveStrategy(entry))
    setNotice('Strategy saved in this browser.')
  }

  function load(s: SavedStrategy) {
    const next: StrategyInputs = { amount: String(s.params.amount), duration: s.params.durationDays, profile: s.params.profile, reserve: String(s.params.reservePct), maxPerProtocol: String(s.params.maxPerProtocolPct) }
    setInputs(next)
    if (ready) generate(next)
    else setNotice('Inputs restored. Generate again once market data has loaded.')
  }

  const slices: Slice[] = result
    ? [
        ...result.allocations.map((a, i) => ({ id: a.pool.id, label: `${PROTOCOL_LABELS[a.pool.family]} ${a.pool.symbol} · ${a.pool.chain}`, value: a.weight, color: SHADES[i % SHADES.length] })),
        ...(result.reserveWeight > 1e-6 ? [{ id: 'reserve', label: 'USDC reserve', value: result.reserveWeight, color: '#6b7280' }] : []),
      ]
    : []
  const amount = result?.params.amount ?? 0

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <DataStatus market={market} />
        <div className="flex gap-2"><SourcePill kind="mainnet" /><SourcePill kind="simulated" /></div>
      </div>

      <div className="rounded-xl p-3 text-xs" style={{ background: 'var(--primary-soft)', color: 'var(--text-2)' }}>
        These are simulated allocations with estimated yields. ZAROAT DEFI does not deposit funds into these mainnet protocols: staking happens only in the Arc Testnet pool.
      </div>

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)]">
        <Panel title="Strategy inputs">
          <div className="space-y-4">
            <label className="block text-xs font-semibold" style={{ color: 'var(--text-2)' }}>
              Investment amount (USDC)
              <input inputMode="decimal" value={inputs.amount} onChange={(e) => set({ amount: numeric(e.target.value) })} className="mt-1 w-full rounded-lg px-3 py-2.5 text-base font-bold tabular-nums outline-none" style={field} />
            </label>

            <div>
              <p className="text-xs font-semibold" style={{ color: 'var(--text-2)' }}>Investment duration</p>
              <div className="mt-1 flex flex-wrap gap-1.5" role="radiogroup" aria-label="Duration">
                {DURATIONS.map((d) => (
                  <button key={d} type="button" role="radio" aria-checked={inputs.duration === d} onClick={() => set({ duration: d })} className="min-h-9 rounded-lg px-3 text-xs font-bold" style={{ background: inputs.duration === d ? 'var(--primary)' : 'var(--card-2)', color: inputs.duration === d ? '#fff' : 'var(--text-2)' }}>
                    {d} days
                  </button>
                ))}
              </div>
            </div>

            <div>
              <p className="text-xs font-semibold" style={{ color: 'var(--text-2)' }}>Risk preference</p>
              <div className="mt-1 grid gap-1.5" role="radiogroup" aria-label="Risk profile">
                {PROFILES.map((p) => (
                  <button key={p.id} type="button" role="radio" aria-checked={inputs.profile === p.id} onClick={() => set({ profile: p.id })} className="rounded-lg px-3 py-2 text-left" style={{ background: inputs.profile === p.id ? 'var(--primary-soft)' : 'var(--card-2)', border: `1px solid ${inputs.profile === p.id ? 'var(--primary)' : 'var(--border)'}` }}>
                    <span className="block text-sm font-bold" style={{ color: 'var(--text)' }}>{p.label}</span>
                    <span className="block text-[11px]" style={{ color: 'var(--text-2)' }}>{p.blurb}</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <label className="block text-xs font-semibold" style={{ color: 'var(--text-2)' }}>
                Minimum liquidity reserve (%)
                <input inputMode="decimal" value={inputs.reserve} onChange={(e) => set({ reserve: numeric(e.target.value) })} className="mt-1 w-full rounded-lg px-3 py-2.5 text-base font-bold tabular-nums outline-none" style={field} />
              </label>
              <label className="block text-xs font-semibold" style={{ color: 'var(--text-2)' }}>
                Max per protocol (%)
                <input inputMode="decimal" value={inputs.maxPerProtocol} onChange={(e) => set({ maxPerProtocol: numeric(e.target.value) })} className="mt-1 w-full rounded-lg px-3 py-2.5 text-base font-bold tabular-nums outline-none" style={field} />
              </label>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <button type="button" className="btn-primary col-span-2" disabled={!ready} onClick={() => generate()}>
                <Sparkles className="size-4" /> Generate Strategy
              </button>
              <button type="button" disabled={!result} onClick={() => setShowWhy((v) => !v)} className="flex min-h-11 items-center justify-center gap-2 rounded-xl text-sm font-bold disabled:opacity-40" style={{ background: 'var(--card-2)', color: 'var(--text)' }}>
                <Lightbulb className="size-4" /> Explain Strategy
              </button>
              <button type="button" disabled={!result || result.allocations.length === 0} onClick={onRunBacktest} className="flex min-h-11 items-center justify-center gap-2 rounded-xl text-sm font-bold disabled:opacity-40" style={{ background: 'var(--card-2)', color: 'var(--text)' }}>
                <History className="size-4" /> Run Backtest
              </button>
              <button type="button" disabled={!result || result.allocations.length === 0} onClick={save} className="flex min-h-11 items-center justify-center gap-2 rounded-xl text-sm font-bold disabled:opacity-40" style={{ background: 'var(--card-2)', color: 'var(--text)' }}>
                <Save className="size-4" /> Save Strategy
              </button>
              <button type="button" onClick={() => { setInputs(DEFAULT_INPUTS); setResult(undefined); setShowWhy(false); setNotice(undefined) }} className="flex min-h-11 items-center justify-center gap-2 rounded-xl text-sm font-bold" style={{ background: 'var(--card-2)', color: 'var(--text)' }}>
                <RotateCcw className="size-4" /> Reset
              </button>
            </div>
            {!ready ? <p className="text-xs" style={{ color: 'var(--muted)' }}>{market.error ? 'Market data is unavailable, so a strategy cannot be generated. Use Retry above.' : 'Loading pool histories. Generate becomes available when at least two pools have data.'}</p> : null}
            {notice ? <p className="text-xs font-semibold" style={{ color: 'var(--success)' }} role="status">{notice}</p> : null}
          </div>
        </Panel>

        <div className="space-y-4">
          {!result ? (
            <Panel>
              <p className="text-sm" style={{ color: 'var(--text-2)' }}>Choose your inputs and press <strong>Generate Strategy</strong>. The optimizer scores every eligible mainnet USDC pool on yield, stability and liquidity, then allocates within your limits.</p>
            </Panel>
          ) : (
            <>
              {result.issues.length > 0 ? (
                <div className="rounded-xl p-3 text-sm" style={{ background: 'rgba(255,176,32,0.12)', color: 'var(--text)' }} role="alert">
                  <p className="font-bold">Constraints need attention</p>
                  <ul className="mt-1 list-disc pl-4 text-xs" style={{ color: 'var(--text-2)' }}>{result.issues.map((i) => <li key={i}>{i}</li>)}</ul>
                </div>
              ) : null}

              {result.allocations.length > 0 ? (
                <>
                  <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                    <MetricCard label="Estimated annual yield" value={pctText(result.estimatedApy)} hint="Estimate" />
                    <MetricCard label={`Earnings over ${result.params.durationDays}d`} value={money(result.earningsOverDuration)} hint="Estimate, compounded" />
                    <MetricCard label="Estimated monthly" value={money(result.monthlyEarnings)} hint="Estimate" />
                    <MetricCard label="Liquidity reserve" value={`${(result.reserveWeight * 100).toFixed(1)}%`} hint={money(amount * result.reserveWeight)} />
                  </div>

                  <Panel title="Allocation" action={<span className="flex items-center gap-2 text-xs" style={{ color: 'var(--text-2)' }}>Portfolio risk <RiskBadge level={result.portfolioRisk} /></span>}>
                    <div className="flex flex-col items-center gap-5 sm:flex-row sm:items-start">
                      <DonutChart slices={slices} center={{ title: money(amount, 0), subtitle: 'simulated' }} />
                      <ul className="w-full space-y-2">
                        {result.allocations.map((a, i) => (
                          <li key={a.pool.id} className="rounded-xl p-3" style={{ background: 'var(--card-2)' }}>
                            <div className="flex items-center justify-between gap-2">
                              <span className="flex min-w-0 items-center gap-2 text-sm font-bold" style={{ color: 'var(--text)' }}>
                                <span className="size-2.5 shrink-0 rounded-full" style={{ background: SHADES[i % SHADES.length] }} />
                                <span className="truncate">{PROTOCOL_LABELS[a.pool.family]} {a.pool.symbol} · {a.pool.chain}</span>
                              </span>
                              <span className="font-extrabold tabular-nums" style={{ color: 'var(--text)' }}>{(a.weight * 100).toFixed(1)}%</span>
                            </div>
                            <div className="mt-1 flex flex-wrap items-center justify-between gap-2 text-xs" style={{ color: 'var(--text-2)' }}>
                              <span className="tabular-nums">{money(amount * a.weight)} · est. {pctText(a.expectedApy)} APY · vol {a.metrics.volatility30?.toFixed(2)} pp</span>
                              <RiskBadge level={a.risk.level} />
                            </div>
                          </li>
                        ))}
                        {result.reserveWeight > 1e-6 ? (
                          <li className="flex items-center justify-between rounded-xl p-3 text-sm" style={{ background: 'var(--card-2)', color: 'var(--text)' }}>
                            <span className="flex items-center gap-2 font-bold"><span className="size-2.5 rounded-full" style={{ background: '#6b7280' }} />USDC reserve</span>
                            <span className="font-extrabold tabular-nums">{(result.reserveWeight * 100).toFixed(1)}% · {money(amount * result.reserveWeight)}</span>
                          </li>
                        ) : null}
                      </ul>
                    </div>
                    <ul className="mt-3 list-disc pl-4 text-xs" style={{ color: 'var(--text-2)' }}>
                      {result.portfolioRiskReasons.map((r) => <li key={r}>{r}</li>)}
                      {result.weightedVolatility !== null ? <li>Weighted 30-day APY volatility: {result.weightedVolatility.toFixed(2)} pp (assumes holdings move together). Largest protocol share: {(result.maxProtocolShare * 100).toFixed(0)}%.</li> : null}
                    </ul>
                  </Panel>

                  {result.singleProtocol ? (
                    <Panel title="Compared with a single pool">
                      <div className="grid gap-3 sm:grid-cols-2">
                        <div className="well p-3">
                          <p className="text-xs" style={{ color: 'var(--muted)' }}>Diversified strategy</p>
                          <p className="text-lg font-extrabold tabular-nums" style={{ color: 'var(--text)' }}>{pctText(result.estimatedApy)} · {money(result.earningsOverDuration)}</p>
                          <p className="text-xs" style={{ color: 'var(--text-2)' }}>{result.allocations.length} pools · volatility {result.weightedVolatility?.toFixed(2) ?? '--'} pp · {result.portfolioRisk}</p>
                        </div>
                        <div className="well p-3">
                          <p className="text-xs" style={{ color: 'var(--muted)' }}>Top-scored pool only: {PROTOCOL_LABELS[result.singleProtocol.pool.family]} {result.singleProtocol.pool.symbol} · {result.singleProtocol.pool.chain}</p>
                          <p className="text-lg font-extrabold tabular-nums" style={{ color: 'var(--text)' }}>{pctText(result.singleProtocol.estimatedApy)} · {money(result.singleProtocol.earningsOverDuration)}</p>
                          <p className="text-xs" style={{ color: 'var(--text-2)' }}>1 pool · volatility {result.singleProtocol.volatility?.toFixed(2) ?? '--'} pp · {result.singleProtocol.risk}</p>
                        </div>
                      </div>
                      <p className="mt-2 text-xs" style={{ color: 'var(--muted)' }}>Both use the same reserve. A single pool can earn more or less; the point is how much of the result depends on one protocol.</p>
                    </Panel>
                  ) : null}
                </>
              ) : null}

              {showWhy ? (
                <Panel title="How this strategy was built">
                  <ol className="list-decimal space-y-2 pl-4 text-sm" style={{ color: 'var(--text-2)' }}>
                    {result.explanation.map((line) => <li key={line}>{line}</li>)}
                  </ol>
                  {result.excluded.length > 0 ? (
                    <details className="mt-3 text-xs" style={{ color: 'var(--text-2)' }}>
                      <summary className="cursor-pointer font-bold" style={{ color: 'var(--text)' }}>{result.excluded.length} excluded pools</summary>
                      <ul className="mt-2 space-y-1">
                        {result.excluded.slice(0, 40).map((e) => (
                          <li key={e.pool.id}><span style={{ color: FAMILY_COLORS[e.pool.family] }}>{PROTOCOL_LABELS[e.pool.family]}</span> {e.pool.symbol} · {e.pool.chain}: {e.reasons.join('; ')}</li>
                        ))}
                      </ul>
                    </details>
                  ) : null}
                </Panel>
              ) : null}
              <p className="text-[11px]" style={{ color: 'var(--muted)' }}>All figures are estimates from historical statistics, not promises. Past yields do not predict future yields.</p>
            </>
          )}

          {saved.length > 0 ? (
            <Panel title="Saved strategies">
              <ul className="space-y-2">
                {saved.map((s) => (
                  <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl p-3 text-xs" style={{ background: 'var(--card-2)', color: 'var(--text-2)' }}>
                    <span>
                      <strong style={{ color: 'var(--text)' }}>{money(s.params.amount, 0)} · {s.params.profile} · {s.params.durationDays}d</strong>
                      <br />
                      Estimate {pctText(s.summary.estimatedApy)} at {new Date(s.savedAt).toLocaleDateString()} · {s.summary.holdings.map((h) => `${h.label} ${(h.weight * 100).toFixed(0)}%`).join(', ')}
                    </span>
                    <span className="flex gap-2">
                      <button type="button" onClick={() => load(s)} className="link font-bold">Load</button>
                      <button type="button" aria-label="Delete saved strategy" onClick={() => setSaved(deleteStrategy(s.id))} style={{ color: 'var(--danger)' }}><Trash2 className="size-4" /></button>
                    </span>
                  </li>
                ))}
              </ul>
            </Panel>
          ) : null}
        </div>
      </div>
    </div>
  )
}
