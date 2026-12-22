import { findColumns, type Columns } from './columns.ts';
import { decodeText } from './decode-text.ts';
import { MAX_FILE_BYTES } from './limits.ts';
import { createConverter } from './money.ts';
import type { ExchangeRates } from './rates.ts';
import { parseRecord, readRecords, type CsvRecord } from './read-records.ts';
import { FileFailure, type FailureCode, type RejectionCode } from './reasons.ts';
import { readRow, type Expense } from './row-rules.ts';
import { splitLines, type Line } from './split-lines.ts';

const DELIMITERS = [',', ';', '\t'];
// Protects the size of the stored report (DESIGN.md 3.4).
const MAX_CATEGORIES = 500;

export interface RejectedRow {
  firstLine: number;
  lastLine: number;
  code: RejectionCode;
  content: string;
}

export interface CategoryTotal {
  name: string;
  totalAgorot: bigint;
  rowCount: number;
}

export interface ReportSummary {
  rowsRead: number;
  rowsAccepted: number;
  rowsRejected: number;
  rejectedByReason: Partial<Record<RejectionCode, number>>;
  totalAgorot: bigint;
  /** Largest total first. */
  categories: CategoryTotal[];
}

export type ProcessingResult =
  | { status: 'COMPLETED'; summary: ReportSummary }
  | { status: 'FAILED'; code: FailureCode; summary: ReportSummary };

export interface ProcessOptions {
  /** Size of the whole file, checked before anything is read. */
  fileBytes: number;
  rates: ExchangeRates;
  /** Called for every rejected row, in file order. Reading waits for it, so rows do not pile up in memory. */
  onRejectedRow: (row: RejectedRow) => Promise<void> | void;
}

/**
 * Reads a CSV file as a stream and calculates the report.
 *
 * A problem with the file is a FAILED result. An exception always means something else went
 * wrong, such as a lost connection, and the work can be tried again.
 */
export async function processReport(
  source: AsyncIterable<Uint8Array>,
  { fileBytes, rates, onRejectedRow }: ProcessOptions,
): Promise<ProcessingResult> {
  const totals = new Totals(rates);
  const lines = splitLines(decodeText(source));
  try {
    if (fileBytes > MAX_FILE_BYTES) throw new FileFailure('FILE_TOO_LARGE');
    const { columns, delimiter } = await readHeader(lines);

    for await (const record of readRecords(lines, delimiter)) {
      const result = checkRecord(record, columns);
      if (result.ok) {
        totals.accept(result.expense);
      } else {
        totals.reject(result.code);
        const { firstLine, lastLine, content } = record;
        await onRejectedRow({ firstLine, lastLine, code: result.code, content });
      }
    }
    if (totals.rowsAccepted === 0) throw new FileFailure('NO_VALID_ROWS');
    return { status: 'COMPLETED', summary: totals.summary() };
  } catch (error) {
    if (error instanceof FileFailure) {
      return { status: 'FAILED', code: error.code, summary: totals.summary() };
    }
    throw error;
  } finally {
    await lines.return(undefined); // closes the source if reading stopped early
  }
}

async function readHeader(lines: AsyncGenerator<Line>): Promise<{ columns: Columns; delimiter: string }> {
  // next() and not "for await", which would close the stream after the header.
  let next = await lines.next();
  while (!next.done && next.value.text.trim() === '') next = await lines.next();
  if (next.done) throw new FileFailure('EMPTY_FILE');

  // The right delimiter is the one that reveals the required columns.
  for (const delimiter of DELIMITERS) {
    const columns = findColumns(parseRecord([next.value], delimiter) ?? []);
    if (columns) return { columns, delimiter };
  }
  throw new FileFailure('MISSING_COLUMNS');
}

function checkRecord(record: CsvRecord, columns: Columns) {
  return record.fields ? readRow(record.fields, columns) : ({ ok: false, code: 'MALFORMED_ROW' } as const);
}

class Totals {
  rowsAccepted = 0;
  #rowsRejected = 0;
  #totalAgorot = 0n;
  readonly #rejectedByReason: Partial<Record<RejectionCode, number>> = {};
  readonly #categories = new Map<string, CategoryTotal>();
  readonly #toAgorot;

  constructor(rates: ExchangeRates) {
    this.#toAgorot = createConverter(rates);
  }

  accept({ cents, currency, category }: Expense): void {
    const agorot = this.#toAgorot(cents, currency);
    const total = this.#categoryTotal(category);
    total.totalAgorot += agorot;
    total.rowCount += 1;
    this.#totalAgorot += agorot;
    this.rowsAccepted += 1;
  }

  reject(code: RejectionCode): void {
    this.#rejectedByReason[code] = (this.#rejectedByReason[code] ?? 0) + 1;
    this.#rowsRejected += 1;
  }

  summary(): ReportSummary {
    return {
      rowsRead: this.rowsAccepted + this.#rowsRejected,
      rowsAccepted: this.rowsAccepted,
      rowsRejected: this.#rowsRejected,
      rejectedByReason: { ...this.#rejectedByReason },
      totalAgorot: this.#totalAgorot,
      categories: [...this.#categories.values()].sort((a, b) => compare(b.totalAgorot, a.totalAgorot)),
    };
  }

  /** Letter case is ignored. The first spelling in the file is the one shown. */
  #categoryTotal(name: string): CategoryTotal {
    const key = name.toLowerCase();
    let total = this.#categories.get(key);
    if (!total) {
      if (this.#categories.size === MAX_CATEGORIES) throw new FileFailure('TOO_MANY_CATEGORIES');
      total = { name, totalAgorot: 0n, rowCount: 0 };
      this.#categories.set(key, total);
    }
    return total;
  }
}

function compare(a: bigint, b: bigint): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
