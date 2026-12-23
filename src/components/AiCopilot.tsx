import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { ArrowUp, Bot, Sparkles, Trash2, X } from 'lucide-react'
import { Markdown } from '@/components/Markdown'
import { navigate } from '@/lib/router'
import { askModel, fetchAiStatus } from '@/intelligence/chat'
import type { AiStatus, ChatMessage } from '@/intelligence/chatTypes'
import { answerWithRules, SUGGESTIONS } from '@/intelligence/rules'
import type { ActionCard, ToolContext } from '@/intelligence/tools'
import { useArcPool } from '@/intelligence/useArcPool'
import { usePosition } from '@/hooks/usePosition'
import { SHARE_DECIMALS, USDC_DECIMALS } from '@/lib/pool'

interface UiMessage {
  id: number
  role: 'user' | 'assistant'
  content: string
  cards?: ActionCard[]
  /** Set on answers that came from the rule-based assistant. */
  rules?: boolean
}

const pctOf = (n: number) => `${n.toFixed(2)}%`
const usdOf = (n: number) => (n >= 1e6 ? `$${(n / 1e6).toFixed(1)}M` : `$${Math.round(n).toLocaleString('en-US')}`)

function Card({ card, onGo }: { card: ActionCard; onGo: (to: string) => void }) {
  const box = 'rounded-xl p-3 text-xs'
  const boxStyle = { background: 'var(--card-2)', border: '1px solid var(--border)', color: 'var(--text-2)' } as const
  const button = 'mt-2 min-h-9 rounded-lg px-3 text-xs font-bold'
  switch (card.kind) {
    case 'pools':
      return (
        <div className={box} style={boxStyle}>
          <p className="mb-1 font-bold" style={{ color: 'var(--text)' }}>Mainnet USDC pools</p>
          <ul className="space-y-1">
            {card.rows.map((r) => (
              <li key={r.id} className="flex justify-between gap-2">
                <span className="truncate">{r.label} · {r.chain}</span>
                <span className="shrink-0 tabular-nums" style={{ color: 'var(--text)' }}>{pctOf(r.apy)} · {usdOf(r.tvlUsd)}</span>
              </li>
            ))}
          </ul>
          <button type="button" className={button} style={{ background: 'var(--primary)', color: 'var(--on-primary)' }} onClick={() => onGo('/intelligence?tab=market')}>Open Market Explorer</button>
        </div>
      )
    case 'strategy':
      return (
        <div className={box} style={boxStyle}>
          <p className="font-bold" style={{ color: 'var(--text)' }}>Simulated strategy · estimate</p>
          <p className="mt-0.5 tabular-nums">{pctOf(card.estimatedApy)} APY · {usdOf(card.earnings)} over {card.days}d · {card.reservePct.toFixed(0)}% reserve · risk {card.risk}</p>
          <div className="mt-2 space-y-1">
            {card.holdings.slice(0, 8).map((h, i) => (
              <div key={`${h.label}-${i}`}>
                <div className="flex justify-between"><span className="truncate">{h.label}</span><span className="tabular-nums">{(h.weight * 100).toFixed(1)}%</span></div>
                <div className="h-1.5 rounded-full" style={{ background: 'var(--card)' }}><div className="h-1.5 rounded-full" style={{ width: `${Math.min(100, h.weight * 100)}%`, background: 'var(--primary)' }} /></div>
              </div>
            ))}
          </div>
          {card.issues.map((i) => <p key={i} className="mt-2" style={{ color: '#ffb020' }}>{i}</p>)}
        </div>
      )
    case 'stake':
      return (
        <div className={box} style={boxStyle}>
          <p className="font-bold" style={{ color: 'var(--text)' }}>Stake on Arc Testnet{card.amount ? ` · ${card.amount} USDC` : ''}</p>
          <p>Opens the stake form{card.amount ? ' with this amount filled in' : ''}. You confirm in your wallet.</p>
          <button type="button" className={button} style={{ background: 'var(--primary)', color: 'var(--on-primary)' }} onClick={() => onGo(card.amount ? `/?amount=${card.amount}` : '/')}>Open stake form</button>
        </div>
      )
    case 'withdraw':
      return (
        <div className={box} style={boxStyle}>
          <p className="font-bold" style={{ color: 'var(--text)' }}>Withdraw{card.amount ? ` · ${card.amount} rUSDC` : ''}</p>
          <button type="button" className={button} style={{ background: 'var(--primary)', color: 'var(--on-primary)' }} onClick={() => onGo(card.amount ? `/withdrawals?amount=${card.amount}` : '/withdrawals')}>Open withdrawal form</button>
        </div>
      )
    case 'navigate':
      return (
        <button type="button" className="min-h-9 rounded-lg px-3 text-xs font-bold" style={{ background: 'var(--card-2)', color: 'var(--primary)', border: '1px solid var(--border)' }} onClick={() => onGo(card.to)}>{card.label}</button>
      )
  }
}

/** Floating assistant on every page. */
export function AiCopilot() {
  const [open, setOpen] = useState(false)
  const [messages, setMessages] = useState<UiMessage[]>([])
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState<AiStatus>()
  const history = useRef<ChatMessage[]>([])
  const nextId = useRef(1)
  const endRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)

  const { data, snapshot, address } = useArcPool()
  const position = usePosition(data)

  // Everything the tools may read about the wallet and the Arc Testnet pool, in plain numbers.
  const ctx = useMemo<ToolContext>(() => {
    const usdc = (raw: bigint | undefined) => (raw === undefined ? undefined : Number(raw) / 10 ** USDC_DECIMALS)
    return {
      address,
      arc: snapshot
        ? { ...snapshot, exchangeRate: usdc(data.exchangeRate), lockedRewards: usdc(data.lockedRewards), paused: data.paused }
        : undefined,
      position: address
        ? { shares: Number(position.shares) / 10 ** SHARE_DECIMALS, stakedValue: usdc(position.stakedValue) ?? 0, principal: usdc(position.principal), earned: usdc(position.earned), claimable: usdc(position.claimable) }
        : undefined,
    }
  }, [address, snapshot, data.exchangeRate, data.lockedRewards, data.paused, position.shares, position.stakedValue, position.principal, position.earned, position.claimable])
  const ctxRef = useRef(ctx)
  useEffect(() => {
    ctxRef.current = ctx
  }, [ctx])

  useEffect(() => {
    if (!open) return
    inputRef.current?.focus()
    if (!status) void fetchAiStatus().then(setStatus)
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && setOpen(false)
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [open, status])

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'end' })
  }, [messages, busy])

  const push = (message: Omit<UiMessage, 'id'>) => setMessages((all) => [...all, { ...message, id: nextId.current++ }])
  const go = (to: string) => {
    navigate(to)
    setOpen(false)
  }

  async function send(raw: string) {
    const text = raw.trim()
    if (!text || busy) return
    setInput('')
    push({ role: 'user', content: text })
    setBusy(true)
    const live = status ?? (await fetchAiStatus())
    if (!status) setStatus(live)
    try {
      if (live.mode === 'llm') {
        try {
          const answer = await askModel([...history.current, { role: 'user', content: text }], ctxRef.current)
          history.current = answer.history
          push({ role: 'assistant', content: answer.content, cards: answer.cards })
          return
        } catch (error) {
          // The model could not answer. Say so, then answer from the fixed commands instead of staying silent.
          const reason = error instanceof Error ? error.message : 'the AI service failed'
          const fallback = await answerWithRules(text, ctxRef.current)
          history.current = [...history.current, { role: 'user', content: text }, { role: 'assistant', content: fallback.content }]
          push({ role: 'assistant', content: `_The AI model is unavailable (${reason}). Answering in rule-based mode._\n\n${fallback.content}`, cards: fallback.cards, rules: true })
          return
        }
      }
      const answer = await answerWithRules(text, ctxRef.current)
      history.current = [...history.current, { role: 'user', content: text }, { role: 'assistant', content: answer.content }]
      push({ role: 'assistant', content: answer.content, cards: answer.cards, rules: true })
    } finally {
      setBusy(false)
    }
  }

  const onSubmit = (event: FormEvent) => {
    event.preventDefault()
    void send(input)
  }

  const modeText = status ? (status.mode === 'llm' ? `AI model${status.provider ? ` · ${status.provider === 'gemini' ? 'Gemini' : status.provider === 'deepseek' ? 'DeepSeek' : 'OpenAI'}` : ''}` : 'Rule-based mode') : 'Checking...'

  return (
    <>
      {!open ? (
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label="Open ZAROAT AI assistant"
          className="fixed bottom-4 right-4 z-40 flex min-h-12 items-center gap-2 rounded-full px-4 text-sm font-extrabold text-[color:var(--on-primary)] shadow-lg transition-transform hover:scale-105 sm:bottom-6 sm:right-6"
          style={{ background: 'var(--primary)', boxShadow: '0 8px 30px rgba(201,108,232,0.4)' }}
        >
          <Sparkles className="size-5" /> <span className="hidden sm:inline">ZAROAT AI</span>
        </button>
      ) : null}

      {open ? (
        <div className="fixed inset-0 z-50 flex justify-end" role="dialog" aria-modal="false" aria-label="ZAROAT AI assistant">
          <button type="button" aria-label="Close assistant" className="absolute inset-0 bg-black/40 sm:hidden" onClick={() => setOpen(false)} />
          <aside className="card relative flex h-dvh w-full flex-col sm:w-[420px] sm:rounded-l-3xl" style={{ borderRadius: 0 }}>
            <header className="flex items-center justify-between gap-2 px-4 py-3" style={{ borderBottom: '1px solid var(--border)' }}>
              <div className="flex items-center gap-2">
                <span className="flex size-8 items-center justify-center rounded-full" style={{ background: 'var(--primary-soft)', color: 'var(--primary)' }}><Bot className="size-4" /></span>
                <div>
                  <p className="text-sm font-extrabold" style={{ color: 'var(--text)' }}>ZAROAT AI</p>
                  <p className="text-[11px] font-semibold" style={{ color: status?.mode === 'llm' ? 'var(--success)' : '#ffb020' }}>{modeText}</p>
                </div>
              </div>
              <div className="flex items-center gap-1">
                <button type="button" onClick={() => { setMessages([]); history.current = [] }} disabled={messages.length === 0} aria-label="Clear conversation" className="flex size-9 items-center justify-center rounded-lg disabled:opacity-40" style={{ background: 'var(--card-2)', color: 'var(--text-2)' }}><Trash2 className="size-4" /></button>
                <button type="button" onClick={() => setOpen(false)} aria-label="Close" className="flex size-9 items-center justify-center rounded-lg" style={{ background: 'var(--card-2)', color: 'var(--text)' }}><X className="size-4" /></button>
              </div>
            </header>

            <div className="flex-1 space-y-4 overflow-y-auto px-4 py-4" aria-live="polite">
              {messages.length === 0 ? (
                <div>
                  <p className="text-sm" style={{ color: 'var(--text-2)' }}>
                    Ask about USDC yields, strategies, your stake or the pool&apos;s risk.{' '}
                    {status?.mode === 'rules' ? 'No AI model key is configured on the server, so I answer a fixed set of commands from live data.' : 'Numbers come from live tools, not from the model.'}
                  </p>
                  <p className="mt-2 text-[11px]" style={{ color: 'var(--muted)' }}>Mainnet figures are market data. Staking and your balance are on Arc Testnet with test funds.</p>
                </div>
              ) : null}
              {messages.map((m) => (
                <div key={m.id} className={m.role === 'user' ? 'flex justify-end' : ''}>
                  <div className={m.role === 'user' ? 'max-w-[85%] rounded-2xl rounded-br-md px-3 py-2 text-sm' : 'w-full space-y-2'} style={m.role === 'user' ? { background: 'var(--primary)', color: 'var(--on-primary)' } : { color: 'var(--text-2)' }}>
                    {m.role === 'user' ? m.content : <Markdown text={m.content} />}
                    {m.cards?.map((c, i) => <Card key={i} card={c} onGo={go} />)}
                  </div>
                </div>
              ))}
              {busy ? (
                <div className="flex items-center gap-1.5 text-xs" style={{ color: 'var(--muted)' }} role="status" aria-label="ZAROAT AI is typing">
                  {[0, 1, 2].map((n) => <span key={n} className="size-1.5 animate-bounce rounded-full" style={{ background: 'var(--primary)', animationDelay: `${n * 0.15}s` }} />)}
                  <span className="ml-1">Working on it...</span>
                </div>
              ) : null}
              <div ref={endRef} />
            </div>

            <div className="px-4 pb-1">
              <div className="flex gap-1.5 overflow-x-auto pb-2">
                {SUGGESTIONS.map((q) => (
                  <button key={q} type="button" disabled={busy} onClick={() => void send(q)} className="shrink-0 rounded-full px-3 py-1.5 text-xs font-semibold disabled:opacity-50" style={{ background: 'var(--card-2)', color: 'var(--text-2)', border: '1px solid var(--border)' }}>
                    {q}
                  </button>
                ))}
              </div>
            </div>

            <form onSubmit={onSubmit} className="flex items-end gap-2 px-4 pb-4">
              <textarea
                ref={inputRef}
                value={input}
                rows={1}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault()
                    void send(input)
                  }
                }}
                aria-label="Message ZAROAT AI"
                placeholder="Ask about yields, strategies or your stake"
                className="max-h-28 min-h-11 flex-1 resize-none rounded-xl px-3 py-2.5 text-sm outline-none"
                style={{ background: 'var(--card-2)', color: 'var(--text)', border: '1px solid var(--border)' }}
              />
              <button type="submit" disabled={busy || !input.trim()} aria-label="Send" className="flex size-11 shrink-0 items-center justify-center rounded-xl text-[color:var(--on-primary)] disabled:opacity-40" style={{ background: 'var(--primary)' }}>
                <ArrowUp className="size-5" />
              </button>
            </form>
          </aside>
        </div>
      ) : null}
    </>
  )
}
