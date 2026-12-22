import type { Columns } from './columns.ts';
import { parseAmount } from './money.ts';
import type { Currency } from './rates.ts';
import type { RejectionCode } from './reasons.ts';

export interface Expense {
  cents: bigint;
  currency: Currency;
  category: string;
}

export type RowResult = { ok: true; expense: Expense } | { ok: false; code: RejectionCode };

const UNCATEGORIZED = 'Uncategorized';
const MAX_CATEGORY_LENGTH = 100;
const REPLACEMENT_CHARACTER = '\uFFFD'; // what the decoder writes for bytes it cannot read

const CURRENCY_FORMS = new Map<string, Currency>([
  ['ILS', 'ILS'],
  ['NIS', 'ILS'],
  ['₪', 'ILS'],
  ['ש"ח', 'ILS'],
  ['ש״ח', 'ILS'],
  ['USD', 'USD'],
  ['$', 'USD'],
  ['EUR', 'EUR'],
  ['€', 'EUR'],
]);

/** Checks one row. The order is fixed, so a row with several problems always gets the same reason. */
export function readRow(fields: string[], columns: Columns): RowResult {
  if (fields.length !== columns.count) return reject('MALFORMED_ROW');
  if (fields.some((field) => field.includes(REPLACEMENT_CHARACTER))) return reject('UNREADABLE_TEXT');

  const amountText = cell(fields, columns.amount);
  if (!amountText) return reject('MISSING_AMOUNT');
  const cents = parseAmount(amountText);
  if (cents === undefined) return reject('INVALID_AMOUNT');

  const currencyText = cell(fields, columns.currency);
  if (!currencyText) return reject('MISSING_CURRENCY');
  const currency = CURRENCY_FORMS.get(currencyText.toUpperCase());
  if (!currency) return reject('UNSUPPORTED_CURRENCY');

  const category = cell(fields, columns.category).replaceAll(/\s+/g, ' ') || UNCATEGORIZED;
  if (category.length > MAX_CATEGORY_LENGTH) return reject('CATEGORY_TOO_LONG');

  return { ok: true, expense: { cents, currency, category } };
}

function cell(fields: string[], index: number): string {
  return (fields[index] ?? '').trim();
}

function reject(code: RejectionCode): RowResult {
  return { ok: false, code };
}
