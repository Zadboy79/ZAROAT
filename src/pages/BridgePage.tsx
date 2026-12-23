import { useMemo, useState } from 'react'
import { ArrowDown, ExternalLink, Loader2 } from 'lucide-react'
import { ConnectKitButton } from 'connectkit'
import { useAccount } from 'wagmi'
import { Amount, parseUsdc } from '@/onchain-money'
import { BRIDGE_CHAINS, type BridgeChain, type BridgeChainName } from '@/lib/bridgeChains'
import { formatFixed, shortAddress } from '@/lib/format'
import { useBridgeBalance, useBridgeEstimate, useBridgeExecute } from '@/hooks/useBridge'
import { BridgeProgress } from '@/components/BridgeProgress'
import { ChainSelect } from '@/components/ChainSelect'
import { PageTitle } from '@/components/PageTitle'
import { TokenIcon } from '@/components/TokenIcons'

/** Keeps a little USDC back when bridging "Max" from Arc, where USDC also pays the network fee. */
const ARC_FEE_RESERVE = parseUsdc('0.1')
const FAUCET_URL = 'https://faucet.circle.com'

function chainOf(key: BridgeChainName): BridgeChain {
  return BRIDGE_CHAINS.find((chain) => chain.key === key) ?? BRIDGE_CHAINS[0]
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 py-2">
      <dt className="row-label shrink-0">{label}</dt>
      <dd className="text-right text-sm font-semibold tabular-nums" style={{ color: 'var(--text)' }}>
        {children}
      </dd>
    </div>
  )
}

export function BridgePage() {
  const { address, isConnected } = useAccount()
  const [fromKey, setFromKey] = useState<BridgeChainName>('Base_Sepolia')
  const [toKey, setToKey] = useState<BridgeChainName>('Arc_Testnet')
  const [input, setInput] = useState('')

  const from = chainOf(fromKey)
  const to = chainOf(toKey)
  const balance = useBridgeBalance(from)

  const amount = useMemo(() => {
    if (input === '' || input === '.') return 0n
    try {
      return Amount.parse(input, from.usdcDecimals).raw
    } catch {
      return null
    }
  }, [input, from.usdcDecimals])
  const hasAmount = amount !== null && amount > 0n
  const problem =
    amount === null
      ? `Use at most ${from.usdcDecimals} decimal places`
      : hasAmount && balance.data !== undefined && amount > balance.data
        ? `Amount exceeds your USDC balance on ${from.label}`
        : null

  const quote = useBridgeEstimate({ from, to, amount: input, enabled: hasAmount && problem === null })
  const run = useBridgeExecute(() => {
    setInput('')
    void balance.refetch()
  })

  // Fees paid in USDC come out of the amount; network fees are paid in the source chain's gas token.
  const usdcFees = (quote.estimate?.fees ?? []).flatMap((fee) => (fee.token === 'USDC' && fee.amount ? [Number(fee.amount)] : []))
  const totalFees = usdcFees.reduce((sum, fee) => sum + fee, 0)
  const gasTotal = (quote.estimate?.gasFees ?? []).reduce((sum, item) => sum + Number(item.fees?.fee ?? 0), 0)
  const sent = Number(quote.reviewedAmount)
  const receive = quote.estimate ? sent - totalFees : undefined
  const tooSmall = receive !== undefined && receive <= 0

  const busy = run.status === 'running'
  const showProgress = run.status !== 'idle'

  function pickFrom(key: BridgeChainName) {
    if (key === toKey) setToKey(fromKey)
    setFromKey(key)
    setInput('')
    run.reset()
  }
  function pickTo(key: BridgeChainName) {
    if (key === fromKey) setFromKey(toKey)
    setToKey(key)
    run.reset()
  }
  function flip() {
    setFromKey(toKey)
    setToKey(fromKey)
    setInput('')
    run.reset()
  }
  function setMax() {
    const total = balance.data ?? 0n
    const reserve = from.key === 'Arc_Testnet' ? ARC_FEE_RESERVE : 0n
    setInput(Amount.fromRaw(total > reserve ? total - reserve : 0n, from.usdcDecimals).toString())
  }

  let ctaLabel = 'Enter an amount'
  let canSubmit = false
  let notice: string | null = problem
  if (hasAmount && problem === null) {
    if (quote.error) {
      ctaLabel = 'Route unavailable'
      notice = 'No route for this transfer right now. Try a different amount or chain pair.'
    } else if (quote.isFetching || !quote.estimate) {
      ctaLabel = 'Getting quote...'
    } else if (tooSmall) {
      ctaLabel = 'Amount too small'
      notice = 'The amount does not cover the fees. Try a larger amount.'
    } else {
      ctaLabel = `Bridge USDC to ${to.label}`
      canSubmit = true
    }
  }

  const balanceText =
    address === undefined
      ? 'Connect a wallet to see your balance'
      : balance.data === undefined
        ? 'Loading balance...'
        : `Balance: ${formatFixed(balance.data, from.usdcDecimals, 4)} USDC`

  return (
    <div className="page-col">
      <PageTitle title="Bridge" subtitle="Move test USDC between Arc Testnet and other testnets with Circle App Kit" />

      <section className="card p-3 sm:p-4">
        <div className="px-3 pb-3 pt-2 text-sm font-bold" style={{ color: 'var(--text)' }}>
          Bridge USDC
        </div>

        <div className="relative space-y-1">
          <div className="well p-4 pb-6" style={{ background: 'var(--card-2)' }}>
            <div className="mb-3 flex items-center justify-between gap-3">
              <span className="text-xs font-bold uppercase tracking-wider" style={{ color: 'var(--muted)' }}>
                From
              </span>
              <ChainSelect value={fromKey} onChange={pickFrom} label="Source chain" />
            </div>
            <div className="flex items-center gap-3">
              <input
                inputMode="decimal"
                aria-label={`USDC amount to bridge from ${from.label}`}
                value={input}
                disabled={busy}
                onChange={(event) => {
                  const next = event.target.value.replace(/,/g, '.')
                  if (next === '' || /^\d*\.?\d*$/.test(next)) setInput(next)
                }}
                placeholder="0"
                className="min-w-0 flex-1 bg-transparent text-3xl font-bold tabular-nums outline-none placeholder:text-[var(--muted)]"
                style={{ color: 'var(--text)' }}
              />
              <span
                className="flex shrink-0 items-center gap-2 rounded-full py-1.5 pl-1.5 pr-3 text-base font-bold"
                style={{ background: 'var(--card)', color: 'var(--text)', border: '1px solid var(--border)' }}
              >
                <TokenIcon symbol="USDC" size={28} />
                USDC
              </span>
            </div>
            <div className="mt-3 flex items-center justify-between text-xs">
              <span style={{ color: notice && problem ? 'var(--danger)' : 'var(--muted)' }}>{problem ?? balanceText}</span>
              {isConnected ? (
                <button type="button" onClick={setMax} disabled={busy} className="link text-xs font-extrabold">
                  MAX
                </button>
              ) : null}
            </div>
          </div>

          <button
            type="button"
            onClick={flip}
            disabled={busy}
            aria-label="Reverse bridge direction"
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
            <div className="mb-3 flex items-center justify-between gap-3">
              <span className="text-xs font-bold uppercase tracking-wider" style={{ color: 'var(--muted)' }}>
                To
              </span>
              <ChainSelect value={toKey} onChange={pickTo} label="Destination chain" />
            </div>
            <div className="relative">
              <input
                readOnly
                aria-label={`USDC amount you receive on ${to.label}`}
                value={receive !== undefined && receive > 0 ? receive.toFixed(6).replace(/\.?0+$/, '') : ''}
                placeholder="0"
                className="w-full bg-transparent text-3xl font-bold tabular-nums outline-none placeholder:text-[var(--muted)]"
                style={{ color: 'var(--text)' }}
              />
              {quote.isFetching ? (
                <Loader2 className="absolute right-0 top-1/2 size-4 -translate-y-1/2 animate-spin" style={{ color: 'var(--muted)' }} />
              ) : null}
            </div>
            <p className="mt-3 text-xs" style={{ color: 'var(--muted)' }}>
              {address ? `Sent to your wallet ${shortAddress(address)} on ${to.label}` : 'Connect a wallet to set the recipient'}
            </p>
          </div>
        </div>

        {quote.estimate && !tooSmall ? (
          <dl className="well mt-3 divide-y px-4 py-1" style={{ borderColor: 'var(--border)' }}>
            {(quote.estimate.fees ?? []).map((fee, index) => (
              <Row key={`${fee.type}-${index}`} label={fee.type === 'forwarder' ? `Forwarding fee (receive on ${to.label})` : 'Circle transfer fee'}>
                {fee.amount ? `${fee.amount} ${fee.token}` : 'Not available'}
              </Row>
            ))}
            <Row label={`Network fee on ${from.label}`}>
              {gasTotal > 0 ? `${gasTotal.toFixed(6).replace(/\.?0+$/, '')} ${from.gasSymbol}` : 'Not available'}
            </Row>
            <Row label="You receive">{receive !== undefined ? `${receive.toFixed(6).replace(/\.?0+$/, '')} USDC` : '--'}</Row>
          </dl>
        ) : null}

        {notice && !problem ? (
          <p className="mt-3 px-1 text-xs" style={{ color: 'var(--danger)' }}>
            {notice}
          </p>
        ) : null}

        {showProgress ? <BridgeProgress steps={run.steps} from={from} to={to} /> : null}
        {run.message ? (
          <p className="mt-3 px-1 text-xs text-pretty" style={{ color: run.status === 'error' ? 'var(--danger)' : 'var(--muted)' }}>
            {run.message}
          </p>
        ) : null}

        <div className="mt-3">
          {!isConnected ? (
            <ConnectKitButton.Custom>
              {({ show }) => (
                <button type="button" onClick={show} className="btn-primary">
                  Connect wallet
                </button>
              )}
            </ConnectKitButton.Custom>
          ) : run.status === 'success' ? (
            <button type="button" onClick={run.reset} className="btn-primary">
              Make another transfer
            </button>
          ) : run.canRetry ? (
            <button type="button" onClick={() => void run.retry()} className="btn-primary">
              Retry from the failed step
            </button>
          ) : (
            <button
              type="button"
              disabled={!canSubmit || busy}
              onClick={() => void run.bridge(from, to, quote.reviewedAmount, address ?? '')}
              className="btn-primary"
            >
              {busy ? (
                <>
                  <Loader2 className="size-4 animate-spin" /> Bridging...
                </>
              ) : (
                ctaLabel
              )}
            </button>
          )}
        </div>

        <div className="mt-4 space-y-2 px-1 pb-1 text-center text-xs text-pretty" style={{ color: 'var(--muted)' }}>
          <p>
            Powered by Circle App Kit and CCTP. You need USDC and a little gas ({from.gasSymbol}) on {from.label}. Circle
            mints the USDC on {to.label} for you, so no gas is needed there. This is testnet only.
          </p>
          <p>
            Need test USDC?{' '}
            <a href={FAUCET_URL} target="_blank" rel="noopener noreferrer" className="link inline-flex items-center gap-1">
              Circle faucet <ExternalLink className="size-3" />
            </a>
          </p>
        </div>
      </section>
    </div>
  )
}
