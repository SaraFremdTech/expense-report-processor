import type { ReportView } from '@expenses/api/contract';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { formatAgorot, isSettled } from '../src/format.ts';
import { parseReportId, reportLink } from '../src/navigation.ts';
import { RejectedRowsTable } from '../src/RejectedRows.tsx';
import { ReportDetails } from '../src/ReportDetails.tsx';
import { mergeReports, ReportTable } from '../src/ReportList.tsx';

const report = (changes: Partial<ReportView> = {}): ReportView => ({
  reportId: 'r1',
  fileName: 'january.csv',
  createdAt: '2026-01-05T08:00:00.000Z',
  state: 'PROCESSING',
  progress: 40,
  explanation: 'The file is being processed. You can close this page.',
  history: [{ at: '2026-01-05T08:00:00.000Z', message: 'Report created. Waiting for the file.' }],
  ...changes,
});

const result = {
  totalAgorot: '145001',
  categories: [{ name: 'Office', totalAgorot: '145001', rowCount: 6 }],
  rowsRead: 13,
  rowsAccepted: 6,
  rowsRejected: 7,
  rejectionReasons: [{ reason: 'The amount is empty.', count: 7 }],
};

/** The visible text, without the tags. */
const textOf = (element: React.ReactElement) => renderToStaticMarkup(element).replaceAll(/<[^>]+>/g, ' ');

describe('formatAgorot', () => {
  it.each([
    ['145001', '1,450.01'],
    ['5', '0.05'],
    ['-20000', '200.00'],
    ['9007199254740993', '90,071,992,547,409.93'], // a number would end with .92
  ])('shows %s agorot as %s', (agorot, text) => {
    expect(formatAgorot(agorot)).toContain(text);
    expect(formatAgorot(agorot)).toContain('₪');
    expect(/[-−]/.test(formatAgorot(agorot))).toBe(agorot.startsWith('-'));
  });
});

describe('navigation', () => {
  it('finds the report number in the address', () => {
    expect(parseReportId(reportLink('a/b'))).toBe('a/b');
    expect(parseReportId('#/reports/r1')).toBe('r1');
  });

  it.each(['', '#/', '#/reports/', '#/other', '#/reports/%'])('leads to the home page for "%s"', (hash) => {
    expect(parseReportId(hash)).toBeFalsy();
  });
});

it('stops asking about a report only when it cannot change any more', () => {
  expect(['COMPLETED', 'FAILED', 'UPLOAD_NOT_COMPLETED'].every((state) => isSettled(state as never))).toBe(true);
  expect(['WAITING_FOR_FILE', 'QUEUED', 'PROCESSING'].some((state) => isSettled(state as never))).toBe(false);
});

describe('the report page', () => {
  it('shows progress, and no total, while the report is processed', () => {
    const text = textOf(<ReportDetails report={report()} />);
    expect(text).toContain('Processing');
    expect(text).toContain('40%');
    expect(text).toContain('You can close this page');
    expect(text).not.toContain('Total');
  });

  it('shows the total, the categories, the rates and what was left out', () => {
    const rates = { ilsPerUnit: { USD: '3.70', EUR: '4.00' }, source: 'fixed' };
    const text = textOf(<ReportDetails report={report({ state: 'COMPLETED', result, rates })} />);
    expect(text).toContain('1,450.01');
    expect(text).toContain('Office');
    expect(text).toContain('6 of 13 rows counted');
    expect(text).toContain('1 USD = 3.70 ILS');
    expect(text).toContain('Rows left out (7)');
    expect(text).toContain('The amount is empty.');
  });

  it('shows what was left out, but no total, when no row was valid', () => {
    const failed = report({ state: 'FAILED', result: { ...result, categories: [], totalAgorot: '0', rowsAccepted: 0 } });
    const text = textOf(<ReportDetails report={failed} />);
    expect(text).toContain('Rows left out (7)');
    expect(text).not.toContain('₪');
  });

  it('shows text from a file as text, never as HTML', () => {
    const attack = '<img src=x onerror=alert(1)>';
    const rows = [{ firstLine: 2, lastLine: 3, reason: 'The amount is empty.', originalRow: attack }];
    const html = renderToStaticMarkup(<RejectedRowsTable preview={{ rows, totalCount: 5 }} />);
    expect(html).not.toContain('<img');
    expect(html).toContain('2–3');
    expect(html).toContain('The first 1 of 5 rows');
  });
});

describe('the list', () => {
  it('says what to do when it is empty', () => {
    expect(textOf(<ReportTable reports={[]} />)).toContain('There are no reports yet');
  });

  it('shows each report once, with its newest state, newest first', () => {
    const old = report({ reportId: 'a', createdAt: '2026-01-01T00:00:00.000Z' });
    const stale = report({ reportId: 'b', state: 'QUEUED' });
    const fresh = report({ reportId: 'b', state: 'COMPLETED' });
    expect(mergeReports([stale, old], [fresh]).map(({ reportId, state }) => [reportId, state])).toEqual([
      ['b', 'COMPLETED'],
      ['a', 'PROCESSING'],
    ]);
  });
});
