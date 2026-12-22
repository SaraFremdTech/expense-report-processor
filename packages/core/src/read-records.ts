import { parse } from 'csv-parse/sync';
import { MAX_LINE_LENGTH, type Line } from './split-lines.ts';

export interface CsvRecord {
  firstLine: number;
  lastLine: number;
  /** The original text, exactly as it was in the file. */
  content: string;
  /** Undefined if the quotation marks are broken. */
  fields: string[] | undefined;
}

const MAX_LINES_PER_RECORD = 100;

/**
 * Groups lines into records, because a quoted field may contain line breaks.
 *
 * csv-parse could read the whole stream itself, but then one missing quotation mark makes it
 * treat all the following rows as part of a single field. Here, if a group of lines is not a
 * valid record, only its first line is rejected and reading continues from the next line.
 */
export async function* readRecords(lines: AsyncIterable<Line>, delimiter: string): AsyncGenerator<CsvRecord> {
  const waiting: Line[] = [];

  for await (const line of lines) {
    waiting.push(line);
    yield* takeRecords(waiting, delimiter, false);
  }
  yield* takeRecords(waiting, delimiter, true);
}

/** Removes every complete record from the waiting lines. */
function* takeRecords(waiting: Line[], delimiter: string, isEndOfFile: boolean): Generator<CsvRecord> {
  while (waiting.length > 0) {
    const size = countRecordLines(waiting);
    const mayStillClose = !isEndOfFile && waiting.length < MAX_LINES_PER_RECORD && totalLength(waiting) < MAX_LINE_LENGTH;
    if (size === undefined && mayStillClose) return;

    const fields = size === undefined ? undefined : parseRecord(waiting.slice(0, size), delimiter);
    const taken = waiting.splice(0, fields && size ? size : 1);
    // Blank lines and rows with only separators hold no data, so there is nothing to report.
    if (isBlank(taken) || fields?.every((field) => field.trim() === '')) continue;

    yield {
      firstLine: taken[0]?.number ?? 0,
      lastLine: taken.at(-1)?.number ?? 0,
      content: join(taken),
      fields,
    };
  }
}

/** A record ends at the first line where every opened quotation mark has been closed. */
function countRecordLines(lines: Line[]): number | undefined {
  let isInsideQuotes = false;
  for (const [index, line] of lines.entries()) {
    if (countQuotes(line.text) % 2 === 1) isInsideQuotes = !isInsideQuotes;
    if (!isInsideQuotes) return index + 1;
  }
  return undefined;
}

function countQuotes(text: string): number {
  let count = 0;
  for (let at = text.indexOf('"'); at !== -1; at = text.indexOf('"', at + 1)) count += 1;
  return count;
}

export function parseRecord(lines: Line[], delimiter: string): string[] | undefined {
  if (lines.some((line) => line.isCut)) return undefined;
  if (isBlank(lines)) return [];

  const text = join(lines);
  // Without quotation marks, every delimiter separates two fields. Skipping the parser for
  // these rows, which are most of a large file, makes processing several times faster.
  if (!text.includes('"')) return text.split(delimiter);

  try {
    const records: string[][] = parse(text, {
      delimiter,
      record_delimiter: '\n',
      relax_column_count: true,
    });
    return records.length === 1 ? records[0] : undefined;
  } catch {
    // The error is dropped on purpose: its message contains the row. The caller reports the line.
    return undefined;
  }
}

function join(lines: Line[]): string {
  return lines.map((line) => line.text).join('\n');
}

function isBlank(lines: Line[]): boolean {
  return lines.every((line) => line.text.trim() === '');
}

function totalLength(lines: Line[]): number {
  return lines.reduce((sum, line) => sum + line.text.length, 0);
}
