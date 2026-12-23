import { AlertTriangle, CheckCircle2 } from 'lucide-react'
import { BLOCK_BELOW, REFERENCE_BAND, type ReferenceCheck as Check } from '@/lib/priceCheck'

function rateText(rate: number): string {
  const digits = rate >= 100 ? 2 : rate >= 1 ? 4 : 6
  return rate.toFixed(digits)
}

interface Props {
  fromSymbol: string
  toSymbol: string
  check: Check
  /** Whether the user has accepted a rate far below the reference. */
  accepted?: boolean
  onAccept?: (accepted: boolean) => void
}

/** Shows how a quote compares with the reference price from Circle App Kit. */
export function ReferenceCheck({ fromSymbol, toSymbol, check, accepted = false, onAccept }: Props) {
  const percent = check.deviation * 100
  const worse = check.deviation < -REFERENCE_BAND
  const better = check.deviation > REFERENCE_BAND
  const reference = `1 ${fromSymbol} = ${rateText(check.referenceRate)} ${toSymbol}`

  if (!worse && !better) {
    return (
      <p className="mt-3 flex items-center gap-2 px-1 text-xs" style={{ color: 'var(--muted)' }}>
        <CheckCircle2 className="size-3.5 shrink-0" style={{ color: 'var(--success)' }} />
        Price check passed: within {Math.abs(percent).toFixed(1)}% of the App Kit reference rate ({reference}).
      </p>
    )
  }

  return (
    <div
      role="alert"
      className="mt-3 flex items-start gap-3 rounded-xl p-3 text-xs"
      style={{ background: worse ? 'rgba(255,107,129,0.12)' : 'var(--primary-soft)', color: 'var(--text-2)' }}
    >
      <AlertTriangle className="mt-0.5 size-4 shrink-0" style={{ color: worse ? 'var(--danger)' : 'var(--primary)' }} />
      <div className="text-pretty">
        <strong style={{ color: 'var(--text)' }}>
          {worse ? 'This quote is below the reference rate.' : 'This pool is priced away from the reference rate.'}
        </strong>{' '}
        App Kit reference: {reference}. This quote gives {rateText(check.quotedRate)} {toSymbol} per {fromSymbol} (
        {percent > 0 ? '+' : ''}
        {percent.toFixed(1)}%).{' '}
        {worse
          ? 'You would receive less than the reference price. Try a different amount, or wait for the pool to recover.'
          : 'Testnet pools can be mispriced and the price can move before it settles. Do not treat this rate as the market price.'}
        {check.deviation < BLOCK_BELOW && onAccept ? (
          <label className="mt-2 flex cursor-pointer items-start gap-2 font-semibold" style={{ color: 'var(--text)' }}>
            <input
              type="checkbox"
              checked={accepted}
              onChange={(event) => onAccept(event.target.checked)}
              className="mt-0.5 size-4 shrink-0 accent-[var(--primary)]"
            />
            <span>I understand I will receive about {Math.abs(percent).toFixed(0)}% less than the reference price.</span>
          </label>
        ) : null}
      </div>
    </div>
  )
}
