import { useEffect, useRef, useState } from 'react'
import { Loader2, Play } from 'lucide-react'
import { runBacktest, type BacktestResult, type Rebalance, type RunId } from '../backtest'
import { DAY_MS, type RiskProfile } from '../types'
import { useAnalysis } from '../useAnalysis'
import { LineChart, type Series } from './charts'
import { DataStatus, MetricCard, Panel, SourcePill, money, pctText } from './shared'

const RUN_COLORS: Record<RunId, string> = { ai: '#c96ce8', aave: '#ec5f8e', compound: '#00d395', morpho: '#4f7cff', equal: '#ffb020', usdc: '#9a9cab' }
const field = { background: 'var(--card-2)', color: 'var(--text)', border: '1px solid var(--border)' } as const
const iso = (t: number) => new Date(t).toISOString().slice(0, 10)

interface Props {
  profile: RiskProfile
  setProfile: (p: RiskProfile) => void
  capital: string
  setCapital: (v: string) => void
  /** Increments each time the Strategy tab asks for a run. */
  autoRun: number
}

export function Backtesting({ profile, setProfile, capital, setCapital, autoRun }: Props) {
  const { market, candidates } = useAnalysis()
  const [start, setStart] = useState('')
  const [end, setEnd] = useState('')
  const [rebalance, setRebalance] = useState<Rebalance>('weekly')
  const [costBps, setCostBps] = useState('5')
  const [running, setRunning] = useState(false)
  const [result, setResult] = useState<BacktestResult>()
  const lastAuto = useRef(0)

  const latest = candidates.length ? Math.max(...candidates.map((c) => c.history[c.history.length - 1].t)) : undefined
  const earliest = candidates.length ? Math.min(...candidates.map((c) => c.history[0].t)) : undefined
  const ready = candidates.length >= 2 && latest !== undefined

  function run() {
    if (!ready || latest === undefined) return
    const endT = end ? Date.parse(`${end}T00:00:00Z`) : latest
    const startT = start ? Date.parse(`${start}T00:00:00Z`) : endT - 180 * DAY_MS
    setRunning(true)
    // Let the button paint its busy state before the computation blocks the thread.
    window.setTimeout(() => {
      setResult(runBacktest({ candidates, initialCapital: Number(capital), start: startT, end: endT, profile, rebalance, costBps: Number(costBps) }))
      setRunning(false)
    }, 30)
  }

  // "Run Backtest" on the strategy tab starts a run as soon as data is ready.
  useEffect(() => {
    if (autoRun > lastAuto.current && ready) {
      lastAuto.current = autoRun
      run()
    }
    // run depends on current inputs on purpose; it only fires when autoRun changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoRun, ready])

  const ok = result && result.ok ? result : undefined
  const ai = ok?.runs.find((r) => r.id === 'ai')
  const benchmarks = ok?.runs.filter((r) => r.id !== 'ai') ?? []
  const series: Series[] = ok
    ? ok.runs.map((r) => ({ id: r.id, label: r.label, color: RUN_COLORS[r.id], dashed: r.id === 'usdc', data: r.values.map((v, i) => ({ t: ok.dates[i], v })) }))
    : []
  const changes = ok ? ok.allocationHistory.filter((h, i, all) => i === 0 || h.weights.map((w) => `${w.id}:${w.weight.toFixed(2)}`).join() !== all[i - 1].weights.map((w) => `${w.id}:${w.weight.toFixed(2)}`).join()) : []

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <DataStatus market={market} />
        <div className="flex gap-2"><SourcePill kind="mainnet" /><SourcePill kind="simulated" /></div>
      </div>
      <div className="rounded-xl p-3 text-xs" style={{ background: 'var(--primary-soft)', color: 'var(--text-2)' }}>
        Hypothetical historical simulation using DeFiLlama history. It is not a prediction and not real trading. At each rebalance the strategy sees only data up to that date.
      </div>

      <Panel title="Backtest inputs">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <label className="block text-xs font-semibold" style={{ color: 'var(--text-2)' }}>
            Initial capital (USDC)
            <input inputMode="decimal" value={capital} onChange={(e) => setCapital(e.target.value.replace(/[^0-9.]/g, ''))} className="mt-1 w-full rounded-lg px-3 py-2.5 text-base font-bold tabular-nums outline-none" style={field} />
          </label>
          <label className="block text-xs font-semibold" style={{ color: 'var(--text-2)' }}>
            Start date {earliest ? <span style={{ color: 'var(--muted)' }}>(history from {iso(earliest)})</span> : null}
            <input type="date" value={start} min={earliest ? iso(earliest) : undefined} max={latest ? iso(latest) : undefined} onChange={(e) => setStart(e.target.value)} className="mt-1 w-full rounded-lg px-3 py-2.5 text-base font-bold outline-none" style={field} />
          </label>
          <label className="block text-xs font-semibold" style={{ color: 'var(--text-2)' }}>
            End date {latest ? <span style={{ color: 'var(--muted)' }}>(latest {iso(latest)})</span> : null}
            <input type="date" value={end} min={earliest ? iso(earliest) : undefined} max={latest ? iso(latest) : undefined} onChange={(e) => setEnd(e.target.value)} className="mt-1 w-full rounded-lg px-3 py-2.5 text-base font-bold outline-none" style={field} />
          </label>
          <label className="block text-xs font-semibold" style={{ color: 'var(--text-2)' }}>
            Risk profile
            <select value={profile} onChange={(e) => setProfile(e.target.value as RiskProfile)} className="mt-1 w-full rounded-lg px-3 py-2.5 text-base font-bold outline-none" style={field}>
              <option value="conservative">Conservative</option>
              <option value="balanced">Balanced</option>
              <option value="aggressive">Aggressive</option>
            </select>
          </label>
          <label className="block text-xs font-semibold" style={{ color: 'var(--text-2)' }}>
            Rebalance frequency
            <select value={rebalance} onChange={(e) => setRebalance(e.target.value as Rebalance)} className="mt-1 w-full rounded-lg px-3 py-2.5 text-base font-bold outline-none" style={field}>
              <option value="daily">Daily</option>
              <option value="weekly">Weekly</option>
              <option value="monthly">Monthly</option>
            </select>
          </label>
          <label className="block text-xs font-semibold" style={{ color: 'var(--text-2)' }}>
            Transaction cost (basis points of value traded)
            <input inputMode="decimal" value={costBps} onChange={(e) => setCostBps(e.target.value.replace(/[^0-9.]/g, ''))} className="mt-1 w-full rounded-lg px-3 py-2.5 text-base font-bold tabular-nums outline-none" style={field} />
          </label>
        </div>
        <p className="mt-2 text-xs" style={{ color: 'var(--muted)' }}>Leave the dates empty to use the last 180 days of available data.</p>
        <button type="button" className="btn-primary mt-4 sm:max-w-xs" disabled={!ready || running} onClick={run}>
          {running ? <><Loader2 className="size-4 animate-spin" /> Running...</> : <><Play className="size-4" /> Run Backtest</>}
        </button>
        {!ready ? <p className="mt-2 text-xs" style={{ color: 'var(--muted)' }}>{market.error ? 'Market data is unavailable. Use Retry above.' : 'Waiting for pool histories to load.'}</p> : null}
      </Panel>

      {result && !result.ok ? <div className="rounded-xl p-4 text-sm" style={{ background: 'rgba(255,107,129,0.12)', color: 'var(--text)' }} role="alert">{result.error}</div> : null}

      {ok && ai ? (
        <>
          <div className="rounded-xl p-3 text-xs" style={{ background: 'var(--card-2)', color: 'var(--text-2)' }}>
            Compared over {iso(ok.effectiveStart)} to {iso(ok.effectiveEnd)} ({ok.dates.length - 1} days){ok.effectiveStart !== Math.floor(ok.requestedStart / DAY_MS) * DAY_MS || ok.effectiveEnd < Math.floor(ok.requestedEnd / DAY_MS) * DAY_MS ? `, narrowed from the requested ${iso(ok.requestedStart)} to ${iso(ok.requestedEnd)} so every strategy has data` : ''}.
          </div>
          {ok.warnings.length > 0 ? (
            <ul className="list-disc space-y-1 rounded-xl p-3 pl-7 text-xs" style={{ background: 'rgba(255,176,32,0.12)', color: 'var(--text)' }}>
              {ok.warnings.map((w) => <li key={w}>{w}</li>)}
            </ul>
          ) : null}

          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <MetricCard label="Final value (AI strategy)" value={money(ai.final)} hint="Hypothetical" />
            <MetricCard label="Simulated earnings" value={money(ai.earnings)} hint={`${pctText(ai.cumulativeReturn * 100)} cumulative`} />
            <MetricCard label="Annualized return" value={pctText(ai.annualizedReturn * 100)} hint={`Volatility ${ai.volatility.toFixed(2)}%`} />
            <MetricCard label="Rebalances / costs" value={`${ai.rebalances} / ${money(ai.costs)}`} hint="After the initial deployment" />
          </div>

          <Panel title="Portfolio growth">
            <LineChart series={series} height={300} formatY={(v) => money(v, 0)} />
          </Panel>

          <Panel title="Benchmark comparison">
            <div className="-mx-2 overflow-x-auto px-2">
              <table className="w-full min-w-[820px] text-sm">
                <thead>
                  <tr className="text-left text-xs uppercase tracking-wide" style={{ color: 'var(--muted)', borderBottom: '1px solid var(--border)' }}>
                    {['Strategy', 'Final value', 'Earnings', 'Cumulative', 'Annualized', 'Volatility', 'Rebalances', 'Costs', 'AI minus this'].map((h, i) => <th key={h} scope="col" className={`px-3 py-2 font-bold ${i > 0 ? 'text-right' : ''}`}>{h}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {[ai, ...benchmarks].map((r) => (
                    <tr key={r.id} style={{ borderBottom: '1px solid var(--border)' }}>
                      <td className="px-3 py-3">
                        <span className="flex items-center gap-2 font-bold" style={{ color: 'var(--text)' }}><span className="size-2.5 rounded-full" style={{ background: RUN_COLORS[r.id] }} />{r.label}</span>
                        <span className="block text-xs" style={{ color: 'var(--muted)' }}>{r.detail}</span>
                      </td>
                      <td className="px-3 py-3 text-right tabular-nums" style={{ color: 'var(--text)' }}>{money(r.final)}</td>
                      <td className="px-3 py-3 text-right tabular-nums" style={{ color: 'var(--text)' }}>{money(r.earnings)}</td>
                      <td className="px-3 py-3 text-right tabular-nums" style={{ color: 'var(--text-2)' }}>{pctText(r.cumulativeReturn * 100)}</td>
                      <td className="px-3 py-3 text-right tabular-nums" style={{ color: 'var(--text-2)' }}>{pctText(r.annualizedReturn * 100)}</td>
                      <td className="px-3 py-3 text-right tabular-nums" style={{ color: 'var(--text-2)' }}>{r.volatility.toFixed(2)}%</td>
                      <td className="px-3 py-3 text-right tabular-nums" style={{ color: 'var(--text-2)' }}>{r.rebalances}</td>
                      <td className="px-3 py-3 text-right tabular-nums" style={{ color: 'var(--text-2)' }}>{money(r.costs)}</td>
                      <td className="px-3 py-3 text-right font-bold tabular-nums" style={{ color: r.id === 'ai' ? 'var(--muted)' : ai.final - r.final >= 0 ? 'var(--success)' : 'var(--danger)' }}>{r.id === 'ai' ? '--' : `${ai.final - r.final >= 0 ? '+' : ''}${money(ai.final - r.final)}`}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="mt-2 text-xs" style={{ color: 'var(--muted)' }}>The AI strategy keeps a USDC reserve that earns nothing, so it can trail a fully invested benchmark in a calm market. Results are reported as they came out.</p>
          </Panel>

          <Panel title="Allocation history and rebalance timeline">
            <p className="mb-3 text-xs" style={{ color: 'var(--text-2)' }}>{ok.rebalanceDates.length} rebalance dates; the allocation changed on {changes.length} of them. Newest first, up to 12 shown.</p>
            <ul className="space-y-2">
              {[...changes].reverse().slice(0, 12).map((h) => (
                <li key={h.t} className="rounded-xl p-3 text-xs" style={{ background: 'var(--card-2)', color: 'var(--text-2)' }}>
                  <span className="font-bold" style={{ color: 'var(--text)' }}>{iso(h.t)}</span>
                  <span className="ml-2">{h.weights.map((w) => `${w.label} ${(w.weight * 100).toFixed(0)}%`).join(' · ')} · USDC reserve {(h.reserve * 100).toFixed(0)}%</span>
                </li>
              ))}
            </ul>
          </Panel>

          <Panel title="Limitations">
            <ul className="list-disc space-y-1 pl-4 text-xs" style={{ color: 'var(--text-2)' }}>{ok.disclosures.map((d) => <li key={d}>{d}</li>)}</ul>
          </Panel>
        </>
      ) : null}
    </div>
  )
}
