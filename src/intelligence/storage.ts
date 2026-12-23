import type { StrategyParams } from './optimizer'

const KEY = 'zaroat-strategies-v1'
const MAX_SAVED = 20

export interface SavedStrategy {
  id: string
  savedAt: number
  params: StrategyParams
  /** What the strategy looked like when it was saved. Labelled as an estimate wherever it is shown. */
  summary: { estimatedApy: number; holdings: { label: string; weight: number }[]; reserveWeight: number }
}

function isParams(v: unknown): v is StrategyParams {
  if (typeof v !== 'object' || v === null) return false
  const p = v as Record<string, unknown>
  return (
    typeof p.amount === 'number' &&
    typeof p.durationDays === 'number' &&
    typeof p.reservePct === 'number' &&
    typeof p.maxPerProtocolPct === 'number' &&
    (p.profile === 'conservative' || p.profile === 'balanced' || p.profile === 'aggressive')
  )
}

export function loadStrategies(): SavedStrategy[] {
  try {
    const raw = window.localStorage.getItem(KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    return (parsed as unknown[]).flatMap((item) => {
      const s = item as Partial<SavedStrategy> | null
      return s && typeof s.id === 'string' && typeof s.savedAt === 'number' && isParams(s.params) && s.summary ? [s as SavedStrategy] : []
    })
  } catch {
    return []
  }
}

export function saveStrategy(strategy: SavedStrategy): SavedStrategy[] {
  const next = [strategy, ...loadStrategies()].slice(0, MAX_SAVED)
  try {
    window.localStorage.setItem(KEY, JSON.stringify(next))
  } catch {
    // Storage can be blocked or full; the caller still shows the strategy.
  }
  return next
}

export function deleteStrategy(id: string): SavedStrategy[] {
  const next = loadStrategies().filter((s) => s.id !== id)
  try {
    window.localStorage.setItem(KEY, JSON.stringify(next))
  } catch {
    // Ignored for the same reason.
  }
  return next
}
