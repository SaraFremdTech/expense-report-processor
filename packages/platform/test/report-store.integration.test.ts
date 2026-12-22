import { randomUUID } from 'node:crypto';
import type { ProcessingResult } from '@expenses/core';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createResources } from '../../../infra/src/create-resources.ts';
import { CLAIM_DURATION_MS, createAwsClients, InvalidCursorError, ReportStore, type Claim } from '../src/index.ts';

process.env['AWS_ACCESS_KEY_ID'] = 'local';
process.env['AWS_SECRET_ACCESS_KEY'] = 'local';
const clients = createAwsClients({ region: 'us-east-1', endpoint: 'http://localhost:4566' });

const START = Date.parse('2026-01-05T08:00:00.000Z');
const rates = { ilsPerUnit: { ILS: '1', USD: '3.70', EUR: '4.00' }, source: 'fixed' };
const completed: ProcessingResult = {
  status: 'COMPLETED',
  summary: {
    rowsRead: 3,
    rowsAccepted: 2,
    rowsRejected: 1,
    rejectedByReason: { INVALID_AMOUNT: 1 },
    totalAgorot: 9_007_199_254_740_993n, // cannot be held exactly by a JavaScript number
    categories: [{ name: 'Travel', totalAgorot: 9_007_199_254_740_993n, rowCount: 2 }],
  },
};

let table: string;
let now: number;
let store: ReportStore;
let reportId: string;

async function createStore() {
  const run = `test-${randomUUID().slice(0, 8)}`;
  const names = { bucket: run, queue: `${run}-q`, deadLetterQueue: `${run}-d`, reportsTable: `${run}-t` };
  await createResources(clients, names, 'http://localhost:5173');
  return names.reportsTable;
}

async function claimed(attemptId: string): Promise<Claim> {
  const result = await store.claim(reportId, 'v1', attemptId);
  if (result.outcome !== 'claimed') throw new Error(`Expected a claim, got ${result.outcome}`);
  return result.claim;
}

const history = async () => (await store.get(reportId))?.events.map((event) => event.code);

beforeAll(async () => {
  table = await createStore();
});

beforeEach(async () => {
  now = START;
  store = new ReportStore(clients.dynamo, table, () => now);
  reportId = randomUUID();
  await store.create(reportId, 'january.csv');
});

describe('a normal report', () => {
  it('goes from created to completed', async () => {
    expect(await store.get(reportId)).toMatchObject({ status: 'AWAITING_UPLOAD', fileName: 'january.csv' });

    const claim = await claimed('a1');
    expect(await store.renew(claim, 40)).toBe(true);
    expect(await store.get(reportId)).toMatchObject({ status: 'PROCESSING', progress: 40, sourceVersionId: 'v1' });

    expect(await store.finish(claim, { result: completed, rates, rejectedRowsKey: 'rejected/x' })).toBe(true);

    const report = await store.get(reportId);
    expect(report).toMatchObject({ status: 'COMPLETED', progress: 100, rates, rejectedRowsKey: 'rejected/x' });
    expect(report?.result?.totalAgorot).toBe('9007199254740993');
    expect(report?.result?.categories[0]?.totalAgorot).toBe('9007199254740993');
    expect(await history()).toEqual(['CREATED', 'PROCESSING_STARTED', 'COMPLETED']);
  });

  it('keeps the reason and the counts when the file cannot be used', async () => {
    const result: ProcessingResult = { status: 'FAILED', code: 'NO_VALID_ROWS', summary: completed.summary };
    await store.finish(await claimed('a1'), { result, rates });

    expect(await store.get(reportId)).toMatchObject({
      status: 'FAILED',
      failureCode: 'NO_VALID_ROWS',
      result: { rowsRejected: 1 },
    });
  });

  it('does not expose the claim', async () => {
    await claimed('a1');
    expect(Object.keys((await store.get(reportId)) ?? {})).not.toEqual(
      expect.arrayContaining([expect.stringMatching(/attemptId|claimExpiresAt|listKey/)]),
    );
  });
});

describe('the same message arrives twice', () => {
  it('gives the report to exactly one of ten workers', async () => {
    const results = await Promise.all(
      Array.from({ length: 10 }, (_, i) => store.claim(reportId, 'v1', `worker-${i}`)),
    );

    expect(results.filter((result) => result.outcome === 'claimed')).toHaveLength(1);
    expect(results.filter((result) => result.outcome === 'busy')).toHaveLength(9);
    expect(await history()).toEqual(['CREATED', 'PROCESSING_STARTED']);
  });

  it('tells the second worker how long to wait', async () => {
    await claimed('a1');
    now += 10_000;
    expect(await store.claim(reportId, 'v1', 'a2')).toEqual({
      outcome: 'busy',
      retryAfterMs: CLAIM_DURATION_MS - 10_000,
    });
  });

  it('does nothing after the report is final', async () => {
    await store.finish(await claimed('a1'), { result: completed, rates });
    now += CLAIM_DURATION_MS * 2;
    expect(await store.claim(reportId, 'v1', 'a2')).toEqual({ outcome: 'not-needed' });
  });
});

describe('a worker stops in the middle', () => {
  it('lets another worker start again once the claim expires', async () => {
    await claimed('a1');
    now += CLAIM_DURATION_MS;

    await claimed('a2');

    expect(await store.get(reportId)).toMatchObject({ status: 'PROCESSING', progress: 0 });
    expect(await history()).toEqual(['CREATED', 'PROCESSING_STARTED', 'PROCESSING_RESTARTED']);
  });

  it('refuses everything from the old worker after it lost its claim', async () => {
    const old = await claimed('a1');
    now += CLAIM_DURATION_MS;
    const current = await claimed('a2');

    expect(await store.renew(old, 90)).toBe(false);
    expect(await store.finish(old, { result: completed, rates })).toBe(false);
    expect(await store.release(old)).toBe(false);
    expect(await store.get(reportId)).toMatchObject({ status: 'PROCESSING', progress: 0 });
    expect(await store.finish(current, { result: completed, rates })).toBe(true);
  });

  it('does not lose the report while the claim is renewed', async () => {
    const claim = await claimed('a1');
    now += CLAIM_DURATION_MS - 1;
    await store.renew(claim, 50);
    now += CLAIM_DURATION_MS - 1;
    expect(await store.claim(reportId, 'v1', 'a2')).toMatchObject({ outcome: 'busy' });
  });

  it('can be retried at once when the worker released it', async () => {
    await store.release(await claimed('a1'));
    await claimed('a2');
  });
});

describe('a second file for the same report', () => {
  it('is ignored, also when the first attempt stopped in the middle', async () => {
    await claimed('a1');
    now += CLAIM_DURATION_MS;
    expect(await store.claim(reportId, 'v2', 'a2')).toEqual({ outcome: 'not-needed' });
    await claimed('a3'); // the first version can still be processed
  });
});

describe('a message in the dead-letter queue', () => {
  it('marks the report as failed, with a reason', async () => {
    await claimed('a1');
    now += CLAIM_DURATION_MS;
    expect(await store.failAbandoned(reportId)).toEqual({ outcome: 'failed' });
    expect(await store.get(reportId)).toMatchObject({ status: 'FAILED', failureCode: 'PROCESSING_FAILED' });
  });

  it('works for a report that was never claimed', async () => {
    expect(await store.failAbandoned(reportId)).toEqual({ outcome: 'failed' });
  });

  it('does not touch a report that is being processed or is final', async () => {
    const claim = await claimed('a1');
    expect(await store.failAbandoned(reportId)).toMatchObject({ outcome: 'busy' });
    await store.finish(claim, { result: completed, rates });
    expect(await store.failAbandoned(reportId)).toEqual({ outcome: 'not-needed' });
    expect(await store.get(reportId)).toMatchObject({ status: 'COMPLETED' });
  });
});

describe('a report that does not exist', () => {
  it('is reported as such, and is not created by accident', async () => {
    expect(await store.get('unknown')).toBeUndefined();
    expect(await store.claim('unknown', 'v1', 'a1')).toEqual({ outcome: 'not-found' });
    expect(await store.failAbandoned('unknown')).toEqual({ outcome: 'not-found' });
    expect(await store.get('unknown')).toBeUndefined();
  });

  it('cannot replace an existing one', async () => {
    await expect(store.create(reportId, 'other.csv')).rejects.toThrow();
  });
});

describe('the list', () => {
  it('returns every report once, newest first, in pages', async () => {
    const own = new ReportStore(clients.dynamo, await createStore(), () => now);
    for (const id of ['r1', 'r2', 'r3', 'r4', 'r5']) {
      now += 1000;
      await own.create(id, `${id}.csv`);
    }

    const seen: string[] = [];
    let cursor: string | undefined;
    do {
      const page = await own.list(2, cursor);
      seen.push(...page.reports.map((report) => report.reportId));
      cursor = page.nextCursor;
    } while (cursor);

    expect(seen).toEqual(['r5', 'r4', 'r3', 'r2', 'r1']);
  });

  it('refuses a cursor it did not create', async () => {
    await expect(store.list(2, 'not a cursor')).rejects.toThrow(InvalidCursorError);
  });
});
