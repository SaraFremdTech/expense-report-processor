import type { Report } from '@expenses/core';
import { describe, expect, it } from 'vitest';
import { toReportView } from '../src/report-view.ts';

const CREATED = Date.parse('2026-01-05T08:00:00.000Z');
const HOUR = 60 * 60 * 1000;

function report(changes: Partial<Report> = {}): Report {
  return {
    reportId: 'r1',
    fileName: 'january.csv',
    createdAt: new Date(CREATED).toISOString(),
    status: 'AWAITING_UPLOAD',
    progress: 0,
    events: [{ at: new Date(CREATED).toISOString(), code: 'CREATED' }],
    ...changes,
  };
}

const result = (rowsRejected: number) => ({
  rowsRead: 10,
  rowsAccepted: 10 - rowsRejected,
  rowsRejected,
  rejectedByReason: {},
  totalAgorot: '100',
  categories: [],
});

describe('a report without a stored result', () => {
  it.each([
    ['WAITING_FOR_FILE', false, HOUR],
    ['UPLOAD_NOT_COMPLETED', false, HOUR + 1],
    ['QUEUED', true, 0],
    ['QUEUED', true, HOUR * 5],
  ])('is %s when hasUpload is %s after %i ms', (state, hasUpload, age) => {
    expect(toReportView(report(), hasUpload, CREATED + age).state).toBe(state);
  });
});

describe('the explanation', () => {
  it.each([
    [0, 'Completed. Every row was counted.'],
    [1, 'Completed. 1 row was left out of the total.'],
    [2, 'Completed. 2 rows were left out of the total.'],
  ])('says that %i rows were left out', (rowsRejected, text) => {
    const view = toReportView(report({ status: 'COMPLETED', result: result(rowsRejected) }), true, CREATED);
    expect(view.explanation).toBe(text);
  });

  it('says why a report failed, and what to do', () => {
    const view = toReportView(report({ status: 'FAILED', failureCode: 'EXCEL_FILE' }), true, CREATED);
    expect(view.explanation).toBe('This looks like an Excel file. Save it as CSV and upload it again.');
  });
});

it('shows sentences and not codes, with the most common reason first', () => {
  const view = toReportView(
    report({
      status: 'COMPLETED',
      result: { ...result(3), rejectedByReason: { MISSING_CURRENCY: 1, MISSING_AMOUNT: 2 } },
    }),
    true,
    CREATED,
  );
  expect(view.result?.rejectionReasons).toEqual([
    { reason: 'The amount is empty.', count: 2 },
    { reason: 'The currency is empty.', count: 1 },
  ]);
  expect(view.history[0]?.message).toBe('Report created. Waiting for the file.');
});
