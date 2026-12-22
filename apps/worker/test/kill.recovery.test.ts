import { spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { PutObjectCommand } from '@aws-sdk/client-s3';
import { isFinal, type Report } from '@expenses/core';
import { createAwsClients, ReportStore } from '@expenses/platform';
import { afterEach, expect, it, vi } from 'vitest';
import { createResources } from '../../../infra/src/create-resources.ts';

const environment = {
  AWS_ENDPOINT_URL: 'http://localhost:4566',
  AWS_REGION: 'us-east-1',
  AWS_ACCESS_KEY_ID: 'local',
  AWS_SECRET_ACCESS_KEY: 'local',
};
Object.assign(process.env, environment);
const clients = createAwsClients({ region: 'us-east-1', endpoint: environment.AWS_ENDPOINT_URL });
const workers: ChildProcess[] = [];

afterEach(() => {
  for (const worker of workers) worker.kill('SIGKILL');
});

it('a worker that is killed in the middle of a file is replaced, and nothing is counted twice', async () => {
  const run = `test-${randomUUID().slice(0, 8)}`;
  const names = { bucket: run, queue: `${run}-q`, deadLetterQueue: `${run}-d`, reportsTable: `${run}-t` };
  await createResources(clients, names, 'http://localhost:5173');
  const reports = new ReportStore(clients.dynamo, names.reportsTable);

  // A separate process, because a function in this one cannot be killed without warning.
  const startWorker = () => {
    const main = fileURLToPath(new URL('../src/main.ts', import.meta.url));
    const worker = spawn(process.execPath, [main], {
      stdio: 'ignore',
      env: {
        ...process.env,
        REPORTS_BUCKET: names.bucket,
        REPORTS_QUEUE: names.queue,
        REPORTS_DEAD_LETTER_QUEUE: names.deadLetterQueue,
        REPORTS_TABLE: names.reportsTable,
      },
    });
    workers.push(worker);
    return worker;
  };
  const waitFor = (check: (report: Report) => boolean, timeout: number) =>
    vi.waitUntil(
      async () => {
        const report = await reports.get(reportId);
        return report && check(report) ? report : undefined;
      },
      { timeout, interval: 50 },
    );

  const rows = 600_000;
  const content = `category,amount,currency\n${'"Food","1.00",ILS\n'.repeat(rows)}`;
  const reportId = randomUUID();
  await reports.create(reportId, 'big.csv');
  await clients.s3.send(new PutObjectCommand({ Bucket: names.bucket, Key: `uploads/${reportId}`, Body: content }));

  const first = startWorker();
  await waitFor((report) => report.status === 'PROCESSING' && report.progress > 0, 30_000);
  first.kill('SIGKILL');
  startWorker();

  const report = await waitFor((current) => isFinal(current.status), 140_000);
  expect(report?.status).toBe('COMPLETED');
  expect(report?.result).toMatchObject({ rowsAccepted: rows, totalAgorot: String(rows * 100) });
  expect(report?.events.map((event) => event.code)).toEqual([
    'CREATED',
    'PROCESSING_STARTED',
    'PROCESSING_RESTARTED',
    'COMPLETED',
  ]);
});
