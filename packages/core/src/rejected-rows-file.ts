import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { parse } from 'csv-parse';
import type { RejectedRow } from './process-report.ts';
import { REJECTION_MESSAGES } from './reasons.ts';

// The file of rejected rows that Finance downloads. Writing and reading it are kept together,
// because they must agree on the format.

/** The byte order mark tells Excel that the file is UTF-8. Without it, Hebrew text is unreadable. */
export const REJECTED_ROWS_HEADER = '\uFEFFfirst_line,last_line,reason,original_row\r\n';

export interface ListedRejectedRow {
  firstLine: number;
  lastLine: number;
  reason: string;
  originalRow: string;
}

export function formatRejectedRow({ firstLine, lastLine, code, content }: RejectedRow): string {
  return `${firstLine},${lastLine},${quote(REJECTION_MESSAGES[code])},${quote(disarm(content))}\r\n`;
}

/** Reads the first rows only, and closes the source without reading the rest. */
export async function readRejectedRows(source: AsyncIterable<Uint8Array>, limit: number): Promise<ListedRejectedRow[]> {
  const rows: ListedRejectedRow[] = [];
  try {
    await pipeline(Readable.from(source), parse({ bom: true, from: 2 }), async (records: AsyncIterable<string[]>) => {
      for await (const [firstLine, lastLine, reason = '', originalRow = ''] of records) {
        rows.push({ firstLine: Number(firstLine), lastLine: Number(lastLine), reason, originalRow });
        if (rows.length === limit) break;
      }
    });
  } catch (error) {
    // Stopping early is reported as an error by pipeline(), but here it is the goal.
    if (rows.length < limit) throw error;
  }
  return rows;
}

function quote(text: string): string {
  return `"${text.replaceAll('"', '""')}"`;
}

/** Excel runs a cell that starts with one of these characters as a formula. An apostrophe prevents it. */
function disarm(text: string): string {
  return /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
}
