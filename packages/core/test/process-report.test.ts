import { createReadStream } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { FixedRateProvider, MAX_FILE_BYTES, processReport, type RejectedRow } from '../src/index.ts';

const rates = await new FixedRateProvider().getRates();
const HEADER = 'category,amount,currency\n';

async function run(source: AsyncIterable<Uint8Array>, fileBytes = 0) {
  const rejected: RejectedRow[] = [];
  const result = await processReport(source, { fileBytes, rates, onRejectedRow: (row) => void rejected.push(row) });
  const { rowsRead, rowsAccepted, rowsRejected } = result.summary;
  // These must hold for every file, so they are checked in every test.
  expect(rowsRead).toBe(rowsAccepted + rowsRejected);
  expect(rejected).toHaveLength(rowsRejected);
  expect(result.summary.categories.reduce((sum, c) => sum + c.totalAgorot, 0n)).toBe(result.summary.totalAgorot);
  return { ...result, rejected };
}

async function* inChunks(content: string | Uint8Array, size = 1_000_000) {
  const bytes = Buffer.from(content);
  for (let at = 0; at < bytes.length; at += size) yield bytes.subarray(at, at + size);
}

const runText = (content: string | Uint8Array, chunkSize?: number) => run(inChunks(content, chunkSize));
const sample = (name: string) => createReadStream(new URL(`../../../samples/${name}`, import.meta.url));

describe('a valid report', () => {
  it('converts to ILS and adds up by category', async () => {
    const { status, summary } = await run(sample('valid-report.csv'));

    expect(status).toBe('COMPLETED');
    expect(summary.totalAgorot).toBe(185550n); // 370.00 + 85.50 + 200.00 + 1200.00
    expect(summary.categories).toEqual([
      { name: 'Office', totalAgorot: 120000n, rowCount: 1 },
      { name: 'Travel', totalAgorot: 57000n, rowCount: 2 },
      { name: 'Meals', totalAgorot: 8550n, rowCount: 1 },
    ]);
  });
});

describe('the messy sample', () => {
  it('counts the good rows and explains every other row', async () => {
    const { status, summary, rejected } = await run(sample('messy-report.csv'));

    expect(status).toBe('COMPLETED');
    expect(summary.totalAgorot).toBe(145001n); // 370.00 + 10.01 + 40 + 1200 + 30 - 200
    expect(summary.categories.map(({ name, totalAgorot }) => [name, totalAgorot])).toEqual([
      ['Office', 100000n],
      ['Travel', 38001n],
      ['Meals', 4000n],
      ['Uncategorized', 3000n],
    ]);
    expect(rejected.map(({ firstLine, code }) => [firstLine, code])).toEqual([
      [4, 'MISSING_AMOUNT'],
      [5, 'INVALID_AMOUNT'],
      [7, 'MISSING_CURRENCY'],
      [9, 'UNSUPPORTED_CURRENCY'],
      [10, 'MALFORMED_ROW'],
      [15, 'MALFORMED_ROW'],
      [16, 'INVALID_AMOUNT'],
    ]);
    expect(rejected[0]?.content).toBe('Dana Example,2026-01-06,Meals,,ILS,No amount');
    expect(summary.rejectedByReason).toEqual({
      MISSING_AMOUNT: 1,
      INVALID_AMOUNT: 2,
      MISSING_CURRENCY: 1,
      UNSUPPORTED_CURRENCY: 1,
      MALFORMED_ROW: 2,
    });
  });
});

describe('broken quotation marks', () => {
  it('lose one line only, even with many valid rows after it', async () => {
    const goodRows = 'Food,1,ILS\n'.repeat(500);
    const { summary, rejected } = await runText(`${HEADER}"Taxi,10,ILS\n${goodRows}`);

    expect(summary.rowsAccepted).toBe(500);
    expect(rejected).toEqual([{ firstLine: 2, lastLine: 2, code: 'MALFORMED_ROW', content: '"Taxi,10,ILS' }]);
  });

  it('do not damage a properly quoted row that follows', async () => {
    const { summary, rejected } = await runText(`${HEADER}"Taxi,10,ILS\n"Hotel",5,ILS\nFood,1,ILS\n`);

    expect(summary.totalAgorot).toBe(600n);
    expect(rejected.map((row) => row.firstLine)).toEqual([2]);
  });

  it('report the full line range of a multi-line row that is rejected', async () => {
    const { rejected } = await runText(`${HEADER}"two\nlines",x,ILS\nFood,1,ILS\n`);

    expect(rejected).toEqual([{ firstLine: 2, lastLine: 3, code: 'INVALID_AMOUNT', content: '"two\nlines",x,ILS' }]);
  });
});

describe('files from different tools', () => {
  const expected = { status: 'COMPLETED', total: 1250n, name: 'נסיעות' };
  const hebrew = 'קטגוריה,סכום,מטבע\nנסיעות,12.50,₪\n';
  const windows1255 = Buffer.from([...hebrew.replace('₪', 'ILS')].map((char) => {
    const code = char.charCodeAt(0);
    return code >= 0x5d0 ? code - 0x5d0 + 0xe0 : code;
  }));

  it.each([
    ['UTF-8', Buffer.from(hebrew)],
    ['UTF-8 with a byte order mark', Buffer.from(`\uFEFF${hebrew}`)],
    ['UTF-16', Buffer.from(`\uFEFF${hebrew}`, 'utf16le')],
    ['Windows-1255', windows1255],
    ['semicolons', Buffer.from(hebrew.replaceAll(',', ';'))],
    ['tabs', Buffer.from(hebrew.replaceAll(',', '\t'))],
    ['Windows line endings', Buffer.from(hebrew.replaceAll('\n', '\r\n'))],
    ['no final line break', Buffer.from(hebrew.trimEnd())],
  ])('reads %s', async (_name, bytes) => {
    const { status, summary } = await runText(bytes);

    expect({ status, total: summary.totalAgorot, name: summary.categories[0]?.name }).toEqual(expected);
  });

  it('gives the same result wherever the stream is cut', async () => {
    for (const size of [1, 2, 3, 7]) {
      expect((await runText(hebrew, size)).summary.categories[0]?.name).toBe(expected.name);
    }
  });

  it('rejects a row with unreadable characters', async () => {
    // The start is plain UTF-8, so a stray byte after the first 64 KB cannot change the encoding.
    const start = Buffer.from(HEADER + 'Food,1,ILS\n'.repeat(7000));
    const { rejected } = await runText(Buffer.concat([start, Buffer.from([0xe0]), Buffer.from('x,1,ILS\n')]));

    expect(rejected.map((row) => row.code)).toEqual(['UNREADABLE_TEXT']);
  });
});

describe('categories', () => {
  it('rejects a name that is too long, and accepts the longest allowed', async () => {
    const { rejected, summary } = await runText(`${HEADER}${'a'.repeat(101)},1,ILS\n${'b'.repeat(100)},1,ILS\n`);

    expect(rejected.map((row) => row.code)).toEqual(['CATEGORY_TOO_LONG']);
    expect(summary.rowsAccepted).toBe(1);
  });
});

describe('files that cannot be used', () => {
  const manyCategories = (count: number) =>
    HEADER + Array.from({ length: count }, (_, i) => `category ${i},1,ILS\n`).join('');

  it.each([
    ['nothing', '', 'EMPTY_FILE'],
    ['only blank lines', '\n \n', 'EMPTY_FILE'],
    ['an .xlsx file', Buffer.from([0x50, 0x4b, 0x03, 0x04, 0, 0]), 'EXCEL_FILE'],
    ['an .xls file', Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0, 0]), 'EXCEL_FILE'],
    ['a PDF', '%PDF-1.7 text', 'NOT_TEXT'],
    ['other binary data', Buffer.from([1, 2, 0, 3]), 'NOT_TEXT'],
    ['text that is not a table', 'Dear team,\nplease see below.\n', 'MISSING_COLUMNS'],
    ['no currency column', 'category,amount\nFood,1\n', 'MISSING_COLUMNS'],
    ['two amount columns', 'category,amount,sum,currency\nFood,1,2,ILS\n', 'AMBIGUOUS_COLUMNS'],
    ['only a header', HEADER, 'NO_VALID_ROWS'],
    ['only bad rows', `${HEADER}Food,x,ILS\n`, 'NO_VALID_ROWS'],
    ['501 categories', manyCategories(501), 'TOO_MANY_CATEGORIES'],
    ['one endless line', 'a'.repeat(200_000), 'MISSING_COLUMNS'],
  ])('%s', async (_name, content, code) => {
    expect(await runText(content)).toMatchObject({ status: 'FAILED', code });
  });

  it('a file above the size limit, but not one of exactly that size', async () => {
    const content = () => inChunks(`${HEADER}Food,1,ILS\n`);
    expect(await run(content(), MAX_FILE_BYTES + 1)).toMatchObject({ status: 'FAILED', code: 'FILE_TOO_LARGE' });
    expect((await run(content(), MAX_FILE_BYTES)).status).toBe('COMPLETED');
  });

  it('accepts 500 categories', async () => {
    expect((await runText(manyCategories(500))).status).toBe('COMPLETED');
  });

  it('still lists the rejected rows when no row is valid', async () => {
    expect((await runText(`${HEADER}Food,x,ILS\n`)).rejected).toHaveLength(1);
  });
});

describe('the source stream', () => {
  it('lets timers run during processing, because the claim on the report is renewed by one', async () => {
    let ticks = 0;
    const timer = setInterval(() => (ticks += 1), 5);
    await runText(HEADER + '"Food","1.00",ILS\n'.repeat(50_000), 64 * 1024);
    clearInterval(timer);
    expect(ticks).toBeGreaterThan(5);
  });

  it('passes on a connection error, so that the work can be tried again', async () => {
    async function* broken() {
      yield Buffer.from(HEADER);
      throw new Error('connection lost');
    }
    await expect(run(broken())).rejects.toThrow('connection lost');
  });

  it.each([
    ['a missing column', 'a,b\n1,2\n'],
    ['two amount columns', 'category,amount,sum,currency\n'],
  ])('is closed when processing stops early because of %s', async (_name, header) => {
    let isClosed = false;
    async function* source() {
      try {
        yield Buffer.from(header.padEnd(70_000, '\n'));
        yield Buffer.from('more');
      } finally {
        isClosed = true;
      }
    }
    await run(source());
    expect(isClosed).toBe(true);
  });
});
