import { useEffect, useState } from 'react'
import { Sparkles } from 'lucide-react'
import { AiStrategy, DEFAULT_INPUTS, type StrategyInputs } from '@/intelligence/components/AiStrategy'
import { Backtesting } from '@/intelligence/components/Backtesting'
import { MarketExplorer } from '@/intelligence/components/MarketExplorer'
import { Overview } from '@/intelligence/components/Overview'
import { SourcePill } from '@/intelligence/components/shared'
import type { RiskProfile } from '@/intelligence/types'

const TABS = [
  { id: 'overview', label: 'Overview' },
  { id: 'market', label: 'Market Explorer' },
  { id: 'strategy', label: 'AI Strategy' },
  { id: 'backtest', label: 'Backtesting' },
] as const
type TabId = (typeof TABS)[number]['id']

function initialTab(): TabId {
  const value = new URLSearchParams(window.location.search).get('tab')
  return TABS.find((t) => t.id === value)?.id ?? 'overview'
}

/** Inputs from a link such as /intelligence?tab=strategy&amount=1000&days=90&profile=balanced, validated before use. */
function inputsFromUrl(): StrategyInputs | undefined {
  const params = new URLSearchParams(window.location.search)
  const amount = params.get('amount')
  if (!amount || !/^\d{1,12}(\.\d{1,6})?$/.test(amount)) return undefined
  const days = Number(params.get('days'))
  const profile = params.get('profile')
  return {
    ...DEFAULT_INPUTS,
    amount,
    duration: [7, 30, 90, 180, 365].includes(days) ? days : DEFAULT_INPUTS.duration,
    profile: profile === 'conservative' || profile === 'aggressive' || profile === 'balanced' ? profile : DEFAULT_INPUTS.profile,
  }
}

export function IntelligencePage() {
  const [tab, setTab] = useState<TabId>(initialTab)
  const [inputs, setInputs] = useState<StrategyInputs>(() => inputsFromUrl() ?? DEFAULT_INPUTS)
  const [autoRun, setAutoRun] = useState(0)

  // Links opened from the assistant change the URL while this page is already showing.
  useEffect(() => {
    const onChange = () => {
      setTab(initialTab())
      const fromUrl = inputsFromUrl()
      if (fromUrl) setInputs(fromUrl)
    }
    window.addEventListener('popstate', onChange)
    return () => window.removeEventListener('popstate', onChange)
  }, [])

  const select = (id: TabId) => {
    setTab(id)
    const url = new URL(window.location.href)
    url.searchParams.set('tab', id)
    window.history.replaceState(null, '', url)
  }

  return (
    <div className="mx-auto w-full max-w-6xl">
      <header className="mb-6 text-center">
        <div className="mx-auto mb-3 flex w-fit items-center gap-2 rounded-full px-3 py-1 text-xs font-extrabold" style={{ background: 'var(--primary-soft)', color: 'var(--primary)' }}>
          <Sparkles className="size-3.5" /> AI
        </div>
        <h1 className="font-display text-2xl font-bold sm:text-3xl" style={{ color: 'var(--text)', letterSpacing: '-0.02em' }}>ZAROAT DEFI Intelligence</h1>
        <p className="mx-auto mt-2 max-w-xl text-sm text-pretty" style={{ color: 'var(--text-2)' }}>
          Smarter strategies for your USDC. Real mainnet yield data informs simulations; staking itself happens on Arc Testnet.
        </p>
        <div className="mt-3 flex flex-wrap items-center justify-center gap-2"><SourcePill kind="mainnet" /><SourcePill kind="testnet" /><SourcePill kind="simulated" /></div>
      </header>

      <div className="mb-6 flex justify-center">
        <div className="flex max-w-full gap-1 overflow-x-auto rounded-2xl p-1" role="tablist" aria-label="Intelligence sections" style={{ background: 'var(--card)', border: '1px solid var(--border)' }}>
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              id={`tab-${t.id}`}
              aria-selected={tab === t.id}
              aria-controls={`panel-${t.id}`}
              onClick={() => select(t.id)}
              className="min-h-10 shrink-0 whitespace-nowrap rounded-xl px-4 text-sm font-bold transition-colors"
              style={{ background: tab === t.id ? 'var(--primary)' : 'transparent', color: tab === t.id ? '#fff' : 'var(--text-2)' }}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      <div role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`}>
        {tab === 'overview' ? <Overview onOpenStrategy={() => select('strategy')} /> : null}
        {tab === 'market' ? <MarketExplorer /> : null}
        {tab === 'strategy' ? (
          <AiStrategy
            inputs={inputs}
            setInputs={setInputs}
            onRunBacktest={() => {
              setAutoRun((n) => n + 1)
              select('backtest')
            }}
          />
        ) : null}
        {tab === 'backtest' ? (
          <Backtesting
            profile={inputs.profile}
            setProfile={(profile: RiskProfile) => setInputs({ ...inputs, profile })}
            capital={inputs.amount}
            setCapital={(amount) => setInputs({ ...inputs, amount })}
            autoRun={autoRun}
          />
        ) : null}
      </div>
    </div>
  )
}
