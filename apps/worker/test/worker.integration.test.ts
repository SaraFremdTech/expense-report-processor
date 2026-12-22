import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { GetQueueAttributesCommand, GetQueueUrlCommand } from '@aws-sdk/client-sqs';
import { ListObjectsV2Command, PutObjectCommand } from '@aws-sdk/client-s3';
import { FixedRateProvider, isFinal, readRejectedRows, type Report } from '@expenses/core';
import { createAwsClients, createLogger, FileStore, ReportStore, WorkQueue } from '@expenses/platform';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createResources } from '../../../infra/src/create-resources.ts';
import { runWorker } from '../src/run-worker.ts';

process.env['AWS_ACCESS_KEY_ID'] = 'local';
process.env['AWS_SECRET_ACCESS_KEY'] = 'local';
const config = { region: 'us-east-1', endpoint: 'http://localhost:4566' };
const clients = createAwsClients(config);

const run = `test-${randomUUID().slice(0, 8)}`;
const names = { bucket: run, queue: `${run}-q`, deadLetterQueue: `${run}-d`, reportsTable: `${run}-t` };
const reports = new ReportStore(clients.dynamo, names.reportsTable);
const files = new FileStore(config, names.bucket);

let logs: string[];
let deps: Parameters<typeof runWorker>[0];
let stopWorker: () => Promise<void>;

function startWorker() {
  const shutdown = new AbortController();
  const finished = runWorker(deps, shutdown.signal);
  return async () => {
    shutdown.abort();
    await finished;
  };
}

async function upload(content: string | Uint8Array): Promise<string> {
  const reportId = randomUUID();
  await reports.create(reportId, 'Dana Example.csv');
  await clients.s3.send(new PutObjectCommand({ Bucket: names.bucket, Key: `uploads/${reportId}`, Body: content }));
  return reportId;
}

async function waitUntilFinal(reportId: string): Promise<Report> {
  return vi.waitUntil(
    async () => {
      const report = await reports.get(reportId);
      return report && isFinal(report.status) ? report : undefined;
    },
    { timeout: 10_000, interval: 50 },
  );
}

const sample = (name: string) => readFileSync(new URL(`../../../samples/${name}`, import.meta.url));

beforeAll(async () => {
  await createResources(clients, names, 'http://localhost:5173');
  logs = [];
  deps = {
    reports,
    files,
    queue: new WorkQueue(clients.sqs, names.queue),
    deadLetterQueue: new WorkQueue(clients.sqs, names.deadLetterQueue),
    rates: new FixedRateProvider(),
    logger: createLogger('worker', (line) => logs.push(line)),
  };
  stopWorker = startWorker();
});

afterAll(() => stopWorker());

describe('the worker', () => {
  it('turns an uploaded file into a result with totals and rejected rows', async () => {
    const report = await waitUntilFinal(await upload(sample('messy-report.csv')));

    expect(report).toMatchObject({
      status: 'COMPLETED',
      progress: 100,
      result: { totalAgorot: '145001', rowsRead: 13, rowsAccepted: 6, rowsRejected: 7 },
      rates: { source: 'fixed' },
    });
    const rejected = await readRejectedRows(await files.read(report.rejectedRowsKey ?? ''), 100);
    expect(rejected.map((row) => row.firstLine)).toEqual([4, 5, 7, 9, 10, 15, 16]);
    expect(rejected[0]).toMatchObject({
      reason: 'The amount is empty.',
      originalRow: 'Dana Example,2026-01-06,Meals,,ILS,No amount',
    });
  });

  it('creates no rejected-rows file when every row was counted', async () => {
    const reportId = await upload(sample('valid-report.csv'));
    const report = await waitUntilFinal(reportId);

    expect(report.result?.totalAgorot).toBe('185550');
    expect(report.rejectedRowsKey).toBeUndefined();
    const { KeyCount } = await clients.s3.send(
      new ListObjectsV2Command({ Bucket: names.bucket, Prefix: `rejected/${reportId}` }),
    );
    expect(KeyCount).toBe(0);
  });

  it('fails at once, without retries, for a file that is not a CSV', async () => {
    const report = await waitUntilFinal(await upload(Buffer.from([0x50, 0x4b, 0x03, 0x04, 0, 0])));

    expect(report).toMatchObject({ status: 'FAILED', failureCode: 'EXCEL_FILE' });
    expect(report.events.map((event) => event.code)).toEqual(['CREATED', 'PROCESSING_STARTED', 'FAILED']);
  });

  it('writes many rejected rows, more than one part of an S3 upload', async () => {
    const badRows = 60_000;
    const content = `category,amount,currency,description\nFood,1,ILS,\n${`Food,x,ILS,${'d'.repeat(60)}\n`.repeat(badRows)}`;
    const report = await waitUntilFinal(await upload(content));

    expect(report.result?.rowsRejected).toBe(badRows);
    expect(await readRejectedRows(await files.read(report.rejectedRowsKey ?? ''), badRows + 1)).toHaveLength(badRows);
  });

  it('leaves no message behind and logs no personal details', async () => {
    const reportId = await upload(sample('messy-report.csv'));
    await waitUntilFinal(reportId);
    await stopWorker();

    const { QueueUrl } = await clients.sqs.send(new GetQueueUrlCommand({ QueueName: names.queue }));
    const { Attributes } = await clients.sqs.send(
      new GetQueueAttributesCommand({
        QueueUrl,
        AttributeNames: ['ApproximateNumberOfMessages', 'ApproximateNumberOfMessagesNotVisible'],
      }),
    );
    expect(Object.values(Attributes ?? {})).toEqual(['0', '0']);

    const finished = logs.map((line) => JSON.parse(line)).find((entry) => entry.event === 'report-finished' && entry.reportId === reportId);
    expect(finished).toMatchObject({ status: 'COMPLETED', rowsRead: 13, durationMs: expect.any(Number) });
    expect(logs.join('')).not.toMatch(/Dana|Noam|Tamar|Meals|\.csv/);
  });
});
