import { useCallback, useMemo, useState } from 'react'
import { ArrowDown, ExternalLink, Loader2, SlidersHorizontal } from 'lucide-react'
import { useAccount } from 'wagmi'
import { buildTxExplorerUrl } from '@/onchain-facts'
import { Amount, parseUsdc } from '@/onchain-money'
import { CHAIN_ID } from '@/lib/pool'
import { formatFixed } from '@/lib/format'
import { APPKIT_TOKENS, tokenBySymbol, type SwapSymbol } from '@/lib/tokens'
import { useTxFlow } from '@/hooks/useTxFlow'
import { Link } from '@/lib/router'
import {
  quoteErrorText,
  useFallbackPlan,
  useMarketExecute,
  useMarketQuote,
  useReferencePrices,
  useRoundTripCheck,
} from '@/hooks/useMarketSwap'
import { BLOCK_BELOW, compareToReference } from '@/lib/priceCheck'
import { isNoRouteError } from '@/lib/swapPlan'
import { useTokenBalances } from '@/hooks/useTokenBalances'
import { PageTitle } from '@/components/PageTitle'
import { PlanDetails } from '@/components/PlanDetails'
import { PriceCheck } from '@/components/PriceCheck'
import { ReferenceCheck } from '@/components/ReferenceCheck'
import { RouteDetails } from '@/components/RouteDetails'
import { TokenSelect } from '@/components/TokenSelect'
import { TxButton } from '@/components/TxButton'
import type { PageProps } from './types'

const SLIPPAGE_OPTIONS = [50, 100, 300] as const
/** Keeps a little USDC back when swapping "Max" so the wallet can still pay network fees. */
const FEE_RESERVE = parseUsdc('0.1')

export function SwapPage({ refetch }: PageProps) {
  const { address } = useAccount()
  const [fromSym, setFromSym] = useState<SwapSymbol>('USDC')
  const [toSym, setToSym] = useState<SwapSymbol>('EURC')
  const [input, setInput] = useState('')
  const [slippageBps, setSlippageBps] = useState<number>(100)
  const [showSettings, setShowSettings] = useState(false)
  // The quote the user has agreed to take even though it is far below the reference price.
  const [acceptedQuote, setAcceptedQuote] = useState<string>()

  const from = tokenBySymbol(fromSym)
  const to = tokenBySymbol(toSym)

  const { balances, refetch: refetchBalances } = useTokenBalances()
  const refreshAll = useCallback(() => {
    refetch()
    void refetchBalances()
  }, [refetch, refetchBalances])

  // Wallet connection, network switching and the pending state of the wallet transaction.
  const flow = useTxFlow(refreshAll)

  // Quote through Circle App Kit, across the liquidity available on Arc.
  const marketAmount = useMemo(() => {
    if (input === '' || input === '.') return 0n
    try {
      return Amount.parse(input, from.decimals).raw
    } catch {
      return null
    }
  }, [input, from.decimals])
  const hasMarketAmount = marketAmount !== null && marketAmount > 0n
  const fromBalance = balances[fromSym]
  const marketProblem =
    marketAmount === null
      ? `Use at most ${from.decimals} decimal places`
      : hasMarketAmount && fromBalance !== undefined && marketAmount > fromBalance
        ? 'Amount exceeds your balance'
        : null

  const quote = useMarketQuote({
    from,
    to,
    amountIn: input,
    slippageBps,
    enabled: hasMarketAmount && marketProblem === null,
  })
  // Router fallback: only when no single pool can fill the order.
  const directFailed =
    hasMarketAmount && marketProblem === null && !quote.isFetching && isNoRouteError(quote.error)
  const fallback = useFallbackPlan({ from, to, amountIn: quote.reviewedAmount, slippageBps, enabled: directFailed })
  const prices = useReferencePrices()
  const priceIn = prices.data?.[fromSym]
  const priceOut = prices.data?.[toSym]
  const hasReference = priceIn !== undefined && priceOut !== undefined
  // Without a reference price (cirBTC has none), fall back to checking the swap against its reverse.
  const roundTrip = useRoundTripCheck({
    from,
    to,
    estimate: quote.estimate,
    slippageBps,
    enabled: prices.isFetched && !hasReference,
  })
  const market = useMarketExecute(() => {
    setInput('')
    refreshAll()
  })

  const phase = market.isExecuting ? 'processing' : 'idle'

  function pickFrom(symbol: SwapSymbol) {
    if (symbol === toSym) setToSym(fromSym)
    setFromSym(symbol)
    setInput('')
  }
  function pickTo(symbol: SwapSymbol) {
    if (symbol === fromSym) setFromSym(toSym)
    setToSym(symbol)
    setInput('')
  }
  function flip() {
    setFromSym(toSym)
    setToSym(fromSym)
    setInput('')
  }

  function setMax() {
    const balance = balances[fromSym] ?? 0n
    const reserve = fromSym === 'USDC' ? FEE_RESERVE : 0n
    const max = balance > reserve ? balance - reserve : 0n
    setInput(Amount.fromRaw(max, from.decimals).toString())
  }

  // What the bottom panel and the button show.
  let output = ''
  let problem: string | null = marketProblem
  let ctaLabel = 'Enter an amount'
  let canSubmit = false
  let onAction: () => void | Promise<void> = () => undefined

  if (quote.estimate) output = quote.estimate.estimatedOutput.amount
  else if (fallback.plan) output = fallback.plan.totalOut
  if (hasMarketAmount && marketProblem === null) {
    if (flow.isConnected && directFailed) {
      const plan = fallback.plan
      if (plan) {
        const swaps = plan.kind === 'via' ? 2 : plan.parts
        ctaLabel = `Swap ${fromSym} for ${toSym} in ${swaps} steps`
        canSubmit = true
        onAction = async () => {
          await market.executePlan(plan, from, to, slippageBps)
        }
      } else if (fallback.error) {
        problem =
          fromSym === 'cirBTC' || toSym === 'cirBTC'
            ? 'No route, even by splitting or going through USDC. cirBTC liquidity on testnet is thin, so only some amounts can be filled. Try a different amount.'
            : quoteErrorText(quote.error)
        ctaLabel = 'No route available'
      } else {
        ctaLabel = 'Searching more routes...'
      }
    } else if (flow.isConnected && quote.error) {
      problem = quoteErrorText(quote.error)
      ctaLabel = 'No route available'
    } else if (quote.isFetching || !quote.estimate) {
      ctaLabel = flow.isConnected ? 'Getting best price...' : 'Enter an amount'
    } else {
      ctaLabel = `Swap ${fromSym} for ${toSym}`
      canSubmit = true
      onAction = async () => {
        await market.execute(from, to, quote.reviewedAmount, slippageBps)
      }
    }
  }

  const quotedIn = quote.estimate
    ? quote.estimate.amountIn
    : fallback.plan?.kind === 'via'
      ? fallback.plan.legs[0].amountIn
      : fallback.plan?.kind === 'split'
        ? fallback.plan.totalIn
        : undefined
  const reference = quotedIn && output ? compareToReference(quotedIn, output, priceIn, priceOut) : undefined
  // A quote far below the reference price needs an explicit tick before the swap button works,
  // so nobody swaps into a clearly bad rate by mistake. Changing the pair or amount asks again.
  const quoteKey = `${fromSym}-${toSym}-${quotedIn ?? ''}-${output}`
  const needsAcceptance = canSubmit && reference !== undefined && reference.deviation < BLOCK_BELOW
  const accepted = acceptedQuote === quoteKey
  if (needsAcceptance && !accepted) {
    canSubmit = false
    ctaLabel = 'Accept the rate to continue'
  }

  const balanceText =
    address === undefined
      ? 'Connect a wallet to see your balance'
      : fromBalance === undefined
        ? 'Loading balance...'
        : `Balance: ${formatFixed(fromBalance, from.decimals, from.decimals === 8 ? 6 : 4)} ${fromSym}`

  const lastHash = market.lastHash
  const provider = quote.estimate?.route?.provider ?? (fallback.plan?.kind === 'split' ? fallback.plan.estimate.route?.provider : fallback.plan?.legs[0].route?.provider)

  return (
    <div className="page-col">
      <PageTitle title="Swap" subtitle="Swap USDC, EURC and cirBTC on Arc with Circle App Kit" />

      <section className="card p-3 sm:p-4">
        <div className="relative flex items-center justify-between px-3 pb-3 pt-2">
          <span className="text-sm font-bold" style={{ color: 'var(--text)' }}>
            Swap
          </span>
          <button
            type="button"
            onClick={() => setShowSettings((s) => !s)}
            aria-label="Slippage settings"
            aria-expanded={showSettings}
            className="flex size-9 items-center justify-center rounded-lg transition-colors hover:bg-[var(--card-2)]"
            style={{ color: showSettings ? 'var(--primary)' : 'var(--muted)' }}
          >
            <SlidersHorizontal className="size-5" />
          </button>
          {showSettings ? (
            <div className="well absolute right-2 top-full z-20 mt-1 w-64 p-3" style={{ boxShadow: 'var(--shadow)' }}>
              <p className="text-xs font-bold" style={{ color: 'var(--text)' }}>
                Slippage tolerance
              </p>
              <div className="mt-2 grid grid-cols-3 gap-2" role="radiogroup" aria-label="Slippage tolerance">
                {SLIPPAGE_OPTIONS.map((bps) => (
                  <button
                    key={bps}
                    type="button"
                    role="radio"
                    aria-checked={slippageBps === bps}
                    onClick={() => setSlippageBps(bps)}
                    className="min-h-10 rounded-lg text-sm font-bold transition-colors"
                    style={{
                      background: slippageBps === bps ? 'var(--primary)' : 'var(--card)',
                      color: slippageBps === bps ? '#fff' : 'var(--text-2)',
                    }}
                  >
                    {bps / 100}%
                  </button>
                ))}
              </div>
              <p className="mt-2 text-xs text-pretty" style={{ color: 'var(--muted)' }}>
                Lower slippage protects against price moves but can make a swap fail.
              </p>
            </div>
          ) : null}
        </div>

        <div className="relative space-y-1">
          <div className="well p-4 pb-6" style={{ background: 'var(--card-2)' }}>
            <div className="flex items-center gap-3">
              <input
                inputMode="decimal"
                aria-label={`${fromSym} amount to pay`}
                value={input}
                onChange={(event) => {
                  const next = event.target.value.replace(/,/g, '.')
                  if (next === '' || /^\d*\.?\d*$/.test(next)) setInput(next)
                }}
                placeholder="0"
                className="min-w-0 flex-1 bg-transparent text-3xl font-bold tabular-nums outline-none placeholder:text-[var(--muted)]"
                style={{ color: 'var(--text)' }}
              />
              <TokenSelect value={fromSym} onChange={pickFrom} balances={balances} label="Token to pay" tokens={APPKIT_TOKENS} />
            </div>
            <div className="mt-3 flex items-center justify-between text-xs">
              <span style={{ color: problem ? 'var(--danger)' : 'var(--muted)' }}>
                {problem ?? balanceText}
              </span>
              {flow.isConnected ? (
                <button type="button" onClick={setMax} className="link text-xs font-extrabold">
                  MAX
                </button>
              ) : null}
            </div>
          </div>

          <button
            type="button"
            onClick={flip}
            aria-label="Reverse swap direction"
            className="absolute left-1/2 top-1/2 z-10 flex size-10 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-xl transition-transform hover:rotate-180"
            style={{
              background: 'var(--card)',
              color: 'var(--primary)',
              border: '3px solid var(--card)',
              boxShadow: '0 0 0 1px var(--border), 0 0 18px rgba(201,108,232,0.4)',
            }}
          >
            <ArrowDown className="size-5" />
          </button>

          <div className="well p-4 pt-6" style={{ background: 'var(--card-2)' }}>
            <div className="flex items-center gap-3">
              <div className="relative min-w-0 flex-1">
                <input
                  readOnly
                  aria-label={`${toSym} amount to receive`}
                  value={output}
                  placeholder="0"
                  className="w-full bg-transparent text-3xl font-bold tabular-nums outline-none placeholder:text-[var(--muted)]"
                  style={{ color: 'var(--text)' }}
                />
                {quote.isFetching || fallback.isFetching ? (
                  <Loader2 className="absolute right-0 top-1/2 size-4 -translate-y-1/2 animate-spin" style={{ color: 'var(--muted)' }} />
                ) : null}
              </div>
              <TokenSelect value={toSym} onChange={pickTo} balances={balances} label="Token to receive" tokens={APPKIT_TOKENS} />
            </div>
            <p className="mt-3 text-xs" style={{ color: 'var(--muted)' }}>
              {address === undefined
                ? 'Connect a wallet to get the best price across Arc liquidity'
                : 'Best price across Arc market liquidity'}
            </p>
          </div>
        </div>

        {quote.estimate ? (
          <>
            <RouteDetails estimate={quote.estimate} slippageBps={slippageBps} />
            {reference ? null : (
              <PriceCheck
                fromSymbol={fromSym}
                amountIn={quote.estimate.amountIn}
                returned={roundTrip.returned}
                ratio={roundTrip.ratio}
                isFetching={roundTrip.isFetching}
              />
            )}
          </>
        ) : null}
        {!quote.estimate && fallback.plan ? (
          <PlanDetails plan={fallback.plan} from={from} to={to} slippageBps={slippageBps} />
        ) : null}

        {reference ? (
          <ReferenceCheck
            fromSymbol={fromSym}
            toSymbol={toSym}
            check={reference}
            accepted={accepted}
            onAccept={(value) => setAcceptedQuote(value ? quoteKey : undefined)}
          />
        ) : null}

        <div className="mt-3">
          <TxButton
            label={ctaLabel}
            onClick={onAction}
            phase={phase}
            isConnected={flow.isConnected}
            wrongChain={flow.wrongChain}
            isSwitching={flow.isSwitching}
            onSwitch={flow.switchToArc}
            disabled={!canSubmit}
            busyLabel={market.progress}
          />
        </div>

        {lastHash ? (
          <a
            href={buildTxExplorerUrl(CHAIN_ID, lastHash)}
            target="_blank"
            rel="noopener noreferrer"
            className="link mt-3 inline-flex items-center gap-1 px-1 text-xs"
          >
            Latest transaction <ExternalLink className="size-3" />
          </a>
        ) : null}

        <p className="mt-4 px-1 text-center text-xs text-pretty" style={{ color: 'var(--muted)' }}>
          Routed by Circle App Kit. App Kit picks the pool for each swap
          {provider ? ` (currently through ${provider})` : ''}, and that provider can change by route. Its terms apply.
          This is Arc Testnet.
        </p>
        <p className="px-1 pb-1 pt-2 text-center text-xs" style={{ color: 'var(--muted)' }}>
          Want rUSDC? <Link to="/" className="link">Stake USDC</Link> instead of swapping.
        </p>
      </section>
    </div>
  )
}
