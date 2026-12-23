import { useState } from 'react'
import { ShieldAlert } from 'lucide-react'
import { assessArcPool } from '../arcGuardian'
import { assessPool, RISK_DISCLAIMER } from '../guardian'
import { runStress, SCENARIOS, type PoolState, type ScenarioId } from '../stress'
import type { PoolAnalysis } from '../analysis'
import { PROTOCOL_LABELS } from '../types'
import { useArcPool } from '../useArcPool'
import { Panel, RiskBadge, SourcePill, money, pctText } from './shared'

function FactorTable({ factors }: { factors: ReturnType<typeof assessPool>['factors'] }) {
  if (factors.length === 0) return null
  return (
    <ul className="mt-3 space-y-1.5">
      {factors.map((f) => (
        <li key={f.name} className="rounded-lg p-2.5 text-xs" style={{ background: 'var(--card-2)' }}>
          <div className="flex items-center justify-between gap-2">
            <span className="font-bold" style={{ color: 'var(--text)' }}>{f.name}</span>
            <span className="tabular-nums" style={{ color: 'var(--text-2)' }}>{f.value}</span>
          </div>
          <p className="mt-0.5" style={{ color: 'var(--muted)' }}>{f.rule}</p>
        </li>
      ))}
    </ul>
  )
}

function Num({ label, value, tone }: { label: string; value: string; tone?: 'bad' | 'good' }) {
  return (
    <div className="well p-3">
      <p className="text-xs" style={{ color: 'var(--muted)' }}>{label}</p>
      <p className="mt-0.5 text-lg font-extrabold tabular-nums" style={{ color: tone === 'bad' ? 'var(--danger)' : tone === 'good' ? 'var(--success)' : 'var(--text)' }}>{value}</p>
    </div>
  )
}

/** Risk monitoring: the live Arc Testnet pool, the riskiest holdings of the market, and a stress test simulator. */
export function Guardian({ analyses }: { analyses: PoolAnalysis[] }) {
  const { snapshot, isLoading } = useArcPool()
  const arc = snapshot ? assessArcPool(snapshot) : undefined
  const hasDeposits = (snapshot?.tvl ?? 0) > 0

  const [scenario, setScenario] = useState<ScenarioId>('withdraw30')
  const [useLive, setUseLive] = useState(true)
  const [tvlText, setTvlText] = useState('100000')
  const [idleText, setIdleText] = useState('10')
  const [apyText, setApyText] = useState('4')

  const live = hasDeposits && useLive && snapshot
  const tvl = Number(tvlText)
  const idlePct = Number(idleText)
  const apy = Number(apyText)
  const hypotheticalValid = Number.isFinite(tvl) && tvl > 0 && Number.isFinite(idlePct) && idlePct >= 0 && idlePct <= 100 && Number.isFinite(apy) && apy >= 0
  const state: PoolState | undefined = live
    ? { tvl: snapshot.tvl, idle: snapshot.idle, deployed: snapshot.deployed, apy: snapshot.streamApr ?? 0, source: 'live' }
    : hypotheticalValid
      ? { tvl, idle: (tvl * idlePct) / 100, deployed: tvl * (1 - idlePct / 100), apy, source: 'hypothetical' }
      : undefined
  const result = state ? runStress(scenario, state) : undefined

  const rated = analyses
    .filter((a) => a.metrics)
    .map((a) => ({ a, risk: assessPool(a.metrics) }))
    .filter((r) => r.risk.level === 'High' || r.risk.level === 'Critical')
    .sort((x, y) => y.a.pool.tvlUsd - x.a.pool.tvlUsd)

  return (
    <section className="space-y-4" aria-labelledby="guardian-title">
      <div className="flex flex-wrap items-center gap-2">
        <ShieldAlert className="size-5" style={{ color: 'var(--primary)' }} />
        <h2 id="guardian-title" className="text-lg font-extrabold" style={{ color: 'var(--text)' }}>AI Guardian</h2>
        <span className="text-xs" style={{ color: 'var(--muted)' }}>Transparent risk indicators. No score is a safety claim.</span>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="ZAROAT DEFI pool" action={<SourcePill kind="testnet" />}>
          {isLoading && !snapshot ? (
            <p className="text-sm" style={{ color: 'var(--muted)' }}>Reading the pool...</p>
          ) : arc ? (
            <>
              <div className="flex items-center gap-3">
                <RiskBadge level={arc.level} />
                <span className="text-xs" style={{ color: 'var(--text-2)' }}>{arc.reasons[0]}</span>
              </div>
              {snapshot && hasDeposits ? (
                <div className="mt-3 grid grid-cols-2 gap-2">
                  <Num label="Total staked" value={money(snapshot.tvl)} />
                  <Num label="Idle USDC" value={money(snapshot.idle)} />
                  <Num label="30% run covered" value={pctText((arc.coverage30 ?? 0) * 100, 0)} tone={(arc.coverage30 ?? 0) >= 1 ? 'good' : 'bad'} />
                  <Num label="50% run covered" value={pctText((arc.coverage50 ?? 0) * 100, 0)} tone={(arc.coverage50 ?? 0) >= 1 ? 'good' : 'bad'} />
                </div>
              ) : null}
              <FactorTable factors={arc.factors} />
              <p className="mt-3 text-xs" style={{ color: 'var(--muted)' }}>
                Coverage counts idle USDC only. The liquidity of the vaults the pool lends to is not verified here, so it is not counted.
              </p>
            </>
          ) : (
            <p className="text-sm" style={{ color: 'var(--danger)' }}>The pool could not be read from Arc Testnet.</p>
          )}
        </Panel>

        <Panel title="Mainnet pools needing attention" action={<SourcePill kind="mainnet" />}>
          {rated.length === 0 ? (
            <p className="text-sm" style={{ color: 'var(--text-2)' }}>
              {analyses.some((a) => a.metrics) ? 'No loaded pool is rated High or Critical on the available statistics.' : 'Waiting for pool histories to load.'}
            </p>
          ) : (
            <ul className="space-y-2">
              {rated.slice(0, 5).map(({ a, risk }) => (
                <li key={a.pool.id} className="rounded-xl p-3" style={{ background: 'var(--card-2)' }}>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-bold" style={{ color: 'var(--text)' }}>{PROTOCOL_LABELS[a.pool.family]} {a.pool.symbol} · {a.pool.chain}</span>
                    <RiskBadge level={risk.level} />
                  </div>
                  <ul className="mt-1 list-disc pl-4 text-xs" style={{ color: 'var(--text-2)' }}>
                    {risk.reasons.map((r) => <li key={r}>{r}</li>)}
                  </ul>
                </li>
              ))}
            </ul>
          )}
          <p className="mt-3 text-xs" style={{ color: 'var(--muted)' }}>{RISK_DISCLAIMER}</p>
        </Panel>
      </div>

      <Panel title="Stress test simulator" action={<SourcePill kind="simulated" />}>
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3" role="radiogroup" aria-label="Scenario">
          {SCENARIOS.map((s) => (
            <button
              key={s.id}
              type="button"
              role="radio"
              aria-checked={scenario === s.id}
              onClick={() => setScenario(s.id)}
              className="rounded-xl p-3 text-left transition-colors"
              style={{ background: scenario === s.id ? 'var(--primary-soft)' : 'var(--card-2)', border: `1px solid ${scenario === s.id ? 'var(--primary)' : 'var(--border)'}` }}
            >
              <span className="block text-sm font-bold" style={{ color: 'var(--text)' }}>{s.title}</span>
              <span className="mt-0.5 block text-xs" style={{ color: 'var(--text-2)' }}>{s.description}</span>
            </button>
          ))}
        </div>

        <div className="mt-4 rounded-xl p-4" style={{ background: 'var(--card-2)' }}>
          {hasDeposits ? (
            <label className="mb-3 flex cursor-pointer items-center gap-2 text-sm font-semibold" style={{ color: 'var(--text)' }}>
              <input type="checkbox" checked={useLive} onChange={(e) => setUseLive(e.target.checked)} className="size-4 accent-[var(--primary)]" />
              Use the live pool ({money(snapshot?.tvl ?? 0)} staked on Arc Testnet)
            </label>
          ) : (
            <p className="mb-3 text-xs" style={{ color: 'var(--text-2)' }}>The pool has no deposits, so enter hypothetical values. Nothing below describes real conditions.</p>
          )}
          {live ? null : (
            <div className="grid gap-3 sm:grid-cols-3">
              {[
                { label: 'Hypothetical pool TVL (USDC)', value: tvlText, set: setTvlText },
                { label: 'Idle liquidity (% of TVL)', value: idleText, set: setIdleText },
                { label: 'Yield paid to stakers (% APY)', value: apyText, set: setApyText },
              ].map((f) => (
                <label key={f.label} className="block text-xs font-semibold" style={{ color: 'var(--text-2)' }}>
                  {f.label}
                  <input
                    inputMode="decimal"
                    value={f.value}
                    onChange={(e) => f.set(e.target.value.replace(/[^0-9.]/g, ''))}
                    className="mt-1 w-full rounded-lg px-3 py-2 text-sm font-bold tabular-nums outline-none"
                    style={{ background: 'var(--card)', color: 'var(--text)', border: '1px solid var(--border)' }}
                  />
                </label>
              ))}
            </div>
          )}
          {!live && !hypotheticalValid ? <p className="mt-2 text-xs" style={{ color: 'var(--danger)' }}>Enter a TVL above zero, an idle share from 0 to 100 and a non-negative APY.</p> : null}
        </div>

        {result ? (
          <div className="mt-4" aria-live="polite">
            <div className="mb-2 flex flex-wrap items-center gap-2">
              <span className="text-sm font-extrabold" style={{ color: 'var(--text)' }}>{result.scenario.title}</span>
              <SourcePill kind={result.source === 'live' ? 'testnet' : 'simulated'} />
              <span className="text-xs" style={{ color: 'var(--muted)' }}>{result.source === 'live' ? 'Live pool numbers, simulated event' : 'Hypothetical numbers'}</span>
            </div>
            <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
              {result.demand > 0 ? (
                <>
                  <Num label="Withdrawal demand" value={money(result.demand, 0)} />
                  <Num label="Available liquidity" value={money(result.available, 0)} />
                  <Num label="Withdrawal coverage" value={result.coverageRatio === null ? '--' : `${(result.coverageRatio * 100).toFixed(0)}%`} tone={(result.coverageRatio ?? 0) >= 1 ? 'good' : 'bad'} />
                  <Num label="Liquidity shortfall" value={money(result.shortfall, 0)} tone={result.shortfall > 0 ? 'bad' : 'good'} />
                </>
              ) : null}
              {result.valueImpact !== 0 ? <Num label="Portfolio value impact" value={money(result.valueImpact, 0)} tone="bad" /> : null}
              {result.yieldImpactPerYear !== 0 ? <Num label="Yield change per year" value={money(result.yieldImpactPerYear, 0)} tone="bad" /> : null}
              <Num label="Recommended idle reserve" value={`${result.recommendedReservePct.toFixed(0)}% of TVL`} />
            </div>
            {result.mitigations.length > 0 ? (
              <div className="mt-3">
                <p className="text-xs font-bold" style={{ color: 'var(--text)' }}>Suggested mitigation</p>
                <ul className="mt-1 list-disc pl-4 text-xs" style={{ color: 'var(--text-2)' }}>
                  {result.mitigations.map((m) => <li key={m}>{m}</li>)}
                </ul>
              </div>
            ) : null}
            {result.notes.length > 0 ? (
              <ul className="mt-2 list-disc pl-4 text-xs" style={{ color: 'var(--muted)' }}>
                {result.notes.map((n) => <li key={n}>{n}</li>)}
              </ul>
            ) : null}
          </div>
        ) : null}
      </Panel>
    </section>
  )
}
