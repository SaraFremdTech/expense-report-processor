import type { Currency, ExchangeRates } from './rates.ts';

// Money is a bigint in the smallest unit (agorot or cents), so no calculation can lose precision.

// Optional minus; digits, plain or with correct thousands separators; up to two decimals.
// At most 12 digits before the dot, so that totals always fit in storage.
const AMOUNT = /^(-?)(\d{1,12}|\d{1,3}(?:,\d{3}){1,3})(?:\.(\d{1,2}))?$/;

const RATE = /^(\d{1,6})(?:\.(\d{1,6}))?$/;
const RATE_SCALE = 1_000_000n;

/** Returns the amount in cents, or undefined if it cannot be read with certainty. */
export function parseAmount(text: string): bigint | undefined {
  const match = AMOUNT.exec(text);
  if (!match) return undefined;

  const [, sign, whole = '', decimals = ''] = match;
  const cents = BigInt(whole.replaceAll(',', '') + decimals.padEnd(2, '0'));
  return sign ? -cents : cents;
}

export type ToAgorot = (cents: bigint, currency: Currency) => bigint;

export function createConverter(rates: ExchangeRates): ToAgorot {
  const scaledRates = {
    ILS: parseRate(rates.ilsPerUnit.ILS),
    USD: parseRate(rates.ilsPerUnit.USD),
    EUR: parseRate(rates.ilsPerUnit.EUR),
  };
  return (cents, currency) => divideRounded(cents * scaledRates[currency], RATE_SCALE);
}

function parseRate(text: string): bigint {
  const match = RATE.exec(text);
  const scaled = match ? BigInt((match[1] ?? '') + (match[2] ?? '').padEnd(6, '0')) : 0n;
  // A wrong rate would silently corrupt every total, so it must stop processing.
  if (scaled === 0n) throw new Error('Invalid exchange rate');
  return scaled;
}

/** Rounds to the nearest whole number, with halves away from zero. */
function divideRounded(value: bigint, divisor: bigint): bigint {
  const half = divisor / 2n;
  return (value < 0n ? value - half : value + half) / divisor;
}
