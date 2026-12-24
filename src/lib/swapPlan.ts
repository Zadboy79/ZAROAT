import type { SwapEstimate } from '@circle-fin/app-kit'
import { Amount } from '@/onchain-money'
import type { SwapToken } from '@/lib/tokens'

/**
 * Fallback routes used when no single pool can fill the order.
 * - via: two swaps through USDC (for pairs with no direct pool, such as EURC to cirBTC).
 * - split: the same order cut into equal smaller swaps (for pools that fill only small sizes).
 * Each swap is its own wallet confirmation and its own transaction.
 */
export type FallbackPlan =
  | {
      kind: 'via'
      legs: [SwapEstimate, SwapEstimate]
      /** Estimated tokens received after both swaps. */
      totalOut: string
      /** Minimum received after both swaps, based on the second swap's slippage limit. */
      minOut: string
    }
  | {
      kind: 'split'
      parts: number
      chunk: string
      estimate: SwapEstimate
      /** Total paid: the chunk size times the number of swaps (rounding dust stays in the wallet). */
      totalIn: string
      totalOut: string
      minOut: string
    }

/** Smallest swap worth making when an order is split, by the token being paid. */
export const MIN_SPLIT_CHUNK: Record<string, number> = { USDC: 1, EURC: 1, cirBTC: 0.00005, rUSDC: 1 }

export const MAX_SPLITS = 6

export function isNoRouteError(error: unknown): boolean {
  const message = error instanceof Error ? error.message.toLowerCase() : ''
  return message.includes('no route') || message.includes('not found')
}

/** Splits an amount into `parts` equal chunks in base units. Returns null if the amount is too small to split. */
export function splitAmount(amountIn: string, token: SwapToken, parts: number) {
  const raw = Amount.parse(amountIn, token.decimals).raw
  const chunkRaw = raw / BigInt(parts)
  if (chunkRaw <= 0n) return null
  return {
    chunk: Amount.fromRaw(chunkRaw, token.decimals).toString(),
    total: Amount.fromRaw(chunkRaw * BigInt(parts), token.decimals).toString(),
  }
}

/** Multiplies a human decimal string by a whole number without losing precision. */
export function multiplyAmount(value: string, token: SwapToken, times: number): string {
  try {
    return Amount.fromRaw(Amount.parse(value, token.decimals).raw * BigInt(times), token.decimals).toString()
  } catch {
    return String(Number(value) * times)
  }
}

/**
 * Turns the `amountOut` of a finished swap into a decimal string. App Kit documents base units ('99500000') but the
 * live service has returned a decimal ('2.027943'), and reading either as the other crashed a swap that had already
 * gone through. A value with a point is a decimal. A whole number is read as base units unless that falls below the
 * guaranteed `minimum`, in which case it can only have been a whole decimal. Returns undefined if it cannot be read.
 */
export function amountOutText(value: string | undefined, token: SwapToken, minimum?: string): string | undefined {
  if (!value) return undefined
  const text = value.trim()
  try {
    if (/^\d+\.\d+$/.test(text)) return Amount.parse(text, token.decimals).toString()
    if (/^\d+$/.test(text)) {
      const asRaw = Amount.fromRaw(BigInt(text), token.decimals)
      if (minimum === undefined) return asRaw.toString()
      const floor = Amount.parse(minimum, token.decimals).raw
      if (asRaw.raw >= floor) return asRaw.toString()
      const asHuman = Amount.parse(text, token.decimals)
      return asHuman.raw >= floor ? asHuman.toString() : asRaw.toString()
    }
  } catch {
    // Unreadable amounts are reported as unknown, never thrown.
  }
  return undefined
}
