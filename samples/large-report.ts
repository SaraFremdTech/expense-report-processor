// Generates a large report with invented data, similar to the year-end export of the ERP.
// The expected result is calculated here on its own, and not with the code that it checks.

export interface ExpectedResult {
  rowsAccepted: number;
  rowsRejected: number;
  totalAgorot: string;
}

const AGOROT_PER_CENT = { ILS: 100n, USD: 370n, EUR: 400n }; // hundredths of an agora
const CURRENCIES = ['ILS', 'USD', 'EUR'] as const;
const BAD_ROW_EVERY = 100;

/** Yields the text of the file in pieces, and returns what the system should answer. */
export function* generateLargeReport(bytes: number): Generator<string, ExpectedResult> {
  let rowsAccepted = 0;
  let rowsRejected = 0;
  let total = 0n;
  let length = 0;
  let piece = 'employee,date,category,amount,currency,description\n';

  for (let i = 1; length + piece.length < bytes; i++) {
    const start = `Example Person ${i},2026-12-31,Category ${i % 40}`;
    if (i % BAD_ROW_EVERY === 0) {
      piece += `${start},unknown,ILS,Invented bad row\n`;
      rowsRejected += 1;
    } else {
      const currency = CURRENCIES[i % 3] ?? 'ILS';
      const whole = 100 + (i % 900);
      // Every fourth row is quoted and has a thousands separator, as some tools write it.
      const isQuoted = i % 4 === 0;
      piece += `${start},${isQuoted ? `"1,${whole}.50"` : `${whole}.50`},${currency},Invented description\n`;
      const cents = BigInt(((isQuoted ? 1000 : 0) + whole) * 100 + 50);
      total += (cents * AGOROT_PER_CENT[currency]) / 100n; // exact: these amounts end in 50 cents
      rowsAccepted += 1;
    }
    if (piece.length > 64 * 1024) {
      length += piece.length;
      yield piece;
      piece = '';
    }
  }
  yield piece;
  return { rowsAccepted, rowsRejected, totalAgorot: total.toString() };
}
