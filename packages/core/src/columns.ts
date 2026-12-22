import { FileFailure } from './reasons.ts';

export interface Columns {
  amount: number;
  currency: number;
  category: number;
  /** Number of columns in the header. A row with a different number is broken. */
  count: number;
}

// Proposed names; Finance has not confirmed them (DESIGN.md 1.3).
const KNOWN_NAMES = {
  amount: ['amount', 'sum', 'סכום'],
  currency: ['currency', 'currency code', 'מטבע'],
  category: ['category', 'expense category', 'expense type', 'קטגוריה'],
};

/** Returns undefined if a required column is missing. */
export function findColumns(header: string[]): Columns | undefined {
  const names = header.map((name) => name.trim().toLowerCase().replaceAll(/[\s_-]+/g, ' '));

  const amount = findColumn(names, KNOWN_NAMES.amount);
  const currency = findColumn(names, KNOWN_NAMES.currency);
  const category = findColumn(names, KNOWN_NAMES.category);
  if (amount === undefined || currency === undefined || category === undefined) return undefined;

  return { amount, currency, category, count: header.length };
}

function findColumn(names: string[], known: string[]): number | undefined {
  const matches = names.flatMap((name, index) => (known.includes(name) ? [index] : []));
  if (matches.length > 1) throw new FileFailure('AMBIGUOUS_COLUMNS');
  return matches[0];
}
