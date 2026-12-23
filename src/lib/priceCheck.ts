/** Inside this gap from the reference rate a quote counts as fair (fees and normal spread). */
export const REFERENCE_BAND = 0.02
/** A quote this far below the reference rate is blocked: the swap would hand the user a clearly bad price. */
export const BLOCK_BELOW = -0.05

export interface ReferenceCheck {
  /** What 1 unit of the paid token is worth in the received token at the reference prices. */
  referenceRate: number
  /** What this quote gives for 1 unit of the paid token. */
  quotedRate: number
  /** (quoted - fair) / fair. Negative means the user gets less than the reference price. */
  deviation: number
}

/**
 * Compares a quote with the reference USD prices from Circle App Kit.
 * The numbers are for display and gating only; no amount sent to the chain is computed here.
 */
export function compareToReference(
  amountIn: string,
  amountOut: string,
  priceIn: number | undefined,
  priceOut: number | undefined,
): ReferenceCheck | undefined {
  const paid = Number(amountIn)
  const received = Number(amountOut)
  if (!(paid > 0) || !(received > 0) || !priceIn || !priceOut) return undefined
  const referenceRate = priceIn / priceOut
  const quotedRate = received / paid
  return { referenceRate, quotedRate, deviation: (quotedRate - referenceRate) / referenceRate }
}
