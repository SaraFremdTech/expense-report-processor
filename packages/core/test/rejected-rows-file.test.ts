import { describe, expect, it } from 'vitest';
import { formatRejectedRow, readRejectedRows, REJECTED_ROWS_HEADER, type RejectedRow } from '../src/index.ts';

const row = (content: string, firstLine = 2, lastLine = firstLine): RejectedRow => ({
  firstLine,
  lastLine,
  code: 'INVALID_AMOUNT',
  content,
});

async function* file(rows: RejectedRow[]) {
  yield Buffer.from(REJECTED_ROWS_HEADER);
  for (const each of rows) yield Buffer.from(formatRejectedRow(each));
}

describe('the rejected rows file', () => {
  it.each([
    ['quotation marks and commas', 'Food,"12,50",ILS'],
    ['line breaks', 'Food,"two\nlines",ILS'],
    ['a broken quotation mark', '"Taxi,10,ILS'],
    ['Hebrew', 'נסיעות,abc,₪'],
  ])('returns a row with %s exactly as it was', async (_name, content) => {
    const [read] = await readRejectedRows(file([row(content, 7, 8)]), 10);

    expect(read).toMatchObject({ firstLine: 7, lastLine: 8, originalRow: content });
    expect(read?.reason).toContain('The amount is not a number');
  });

  it.each(['=1+1', '+1', '-1', '@SUM(A1)', '\t=1'])('prevents Excel from running %s', (content) => {
    expect(formatRejectedRow(row(content))).toContain(`,"'${content}"`);
  });

  it('stops at the limit and closes the source', async () => {
    let isClosed = false;
    async function* endless() {
      try {
        yield Buffer.from(REJECTED_ROWS_HEADER);
        while (true) yield Buffer.from(formatRejectedRow(row('x')));
      } finally {
        isClosed = true;
      }
    }
    expect(await readRejectedRows(endless(), 100)).toHaveLength(100);
    expect(isClosed).toBe(true);
  });

  it('does not hide a lost connection', async () => {
    async function* broken() {
      yield Buffer.from(REJECTED_ROWS_HEADER + formatRejectedRow(row('x')));
      throw new Error('connection lost');
    }
    await expect(readRejectedRows(broken(), 100)).rejects.toThrow('connection lost');
  });
});
