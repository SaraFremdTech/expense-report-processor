import { randomUUID } from 'node:crypto';
import { PutObjectCommand } from '@aws-sdk/client-s3';
import { formatRejectedRow, REJECTED_ROWS_HEADER, type ProcessingResult } from '@expenses/core';
import { createAwsClients, createLogger, FileStore, ReportStore } from '@expenses/platform';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createResources } from '../../../infra/src/create-resources.ts';
import { createApp } from '../src/app.ts';
import type { CreatedReport } from '../src/contract.ts';

process.env['AWS_ACCESS_KEY_ID'] = 'local';
process.env['AWS_SECRET_ACCESS_KEY'] = 'local';
const config = { region: 'us-east-1', endpoint: 'http://localhost:4566' };
const clients = createAwsClients(config);
const WEB_ORIGIN = 'http://localhost:5173';
const FILE_NAME = 'Dana Example January.csv';

const run = `test-${randomUUID().slice(0, 8)}`;
const names = { bucket: run, queue: `${run}-q`, deadLetterQueue: `${run}-d`, reportsTable: `${run}-t` };
const reports = new ReportStore(clients.dynamo, names.reportsTable);
const files = new FileStore(config, names.bucket);
let logs: string[];
let app: ReturnType<typeof createApp>;

beforeAll(() => createResources(clients, names, WEB_ORIGIN));

beforeEach(() => {
  logs = [];
  app = createApp({ reports, files, logger: createLogger('api', (line) => logs.push(line)) });
});

async function createReport(): Promise<CreatedReport> {
  const response = await app.inject({ method: 'POST', url: '/reports', payload: { fileName: FILE_NAME } });
  expect(response.statusCode).toBe(201);
  return response.json();
}

/** Sends the file the way a browser does. */
function upload({ url, fields }: CreatedReport['upload'], content: string) {
  const form = new FormData();
  for (const [name, value] of Object.entries(fields)) form.append(name, value);
  form.append('file', new Blob([content]), FILE_NAME);
  return fetch(url, { method: 'POST', body: form, headers: { origin: WEB_ORIGIN } });
}

const get = (url: string) => app.inject({ method: 'GET', url });

async function complete(reportId: string, rejectedRows: number) {
  const key = `rejected/${reportId}/a1.csv`;
  const row = (i: number) => formatRejectedRow({ firstLine: i + 2, lastLine: i + 2, code: 'MISSING_AMOUNT', content: `row ${i},,ILS` });
  const body = REJECTED_ROWS_HEADER + Array.from({ length: rejectedRows }, (_, i) => row(i)).join('');
  await clients.s3.send(new PutObjectCommand({ Bucket: names.bucket, Key: key, Body: body }));

  const claim = await reports.claim(reportId, 'v1', 'a1');
  if (claim.outcome !== 'claimed') throw new Error('Expected a claim');
  const result: ProcessingResult = {
    status: 'COMPLETED',
    summary: {
      rowsRead: rejectedRows + 1,
      rowsAccepted: 1,
      rowsRejected: rejectedRows,
      rejectedByReason: { MISSING_AMOUNT: rejectedRows },
      totalAgorot: 500n,
      categories: [{ name: 'Food', totalAgorot: 500n, rowCount: 1 }],
    },
  };
  const rates = { ilsPerUnit: { ILS: '1', USD: '3.70', EUR: '4.00' }, source: 'fixed' };
  await reports.finish(claim.claim, { result, rates, rejectedRowsKey: key });
}

describe('uploading a report', () => {
  it('lets the browser send the file directly to S3, and then shows it as queued', async () => {
    const created = await createReport();
    expect((await get(`/reports/${created.reportId}`)).json()).toMatchObject({
      state: 'WAITING_FOR_FILE',
      fileName: FILE_NAME,
    });

    const response = await upload(created.upload, 'category,amount,currency\n');

    expect(response.status).toBe(204);
    expect(response.headers.get('access-control-allow-origin')).toBe(WEB_ORIGIN);
    expect((await get(`/reports/${created.reportId}`)).json()).toMatchObject({ state: 'QUEUED' });
  });

  it('limits the permission to 60 MB and to this report', async () => {
    const { reportId, upload: permission } = await createReport();

    // Moto does not enforce the policy, so its content is checked instead.
    const policy = JSON.parse(Buffer.from(permission.fields['Policy'] ?? '', 'base64').toString());
    expect(policy.conditions).toContainEqual(['content-length-range', 0, 60 * 1024 * 1024]);
    expect(policy.conditions).toContainEqual({ key: `uploads/${reportId}` });
    expect(permission.maxBytes).toBe(60 * 1024 * 1024);
  });

  it.each([[{}], [{ fileName: '' }], [{ fileName: 'x'.repeat(256) }]])('refuses %j', async (payload) => {
    const response = await app.inject({ method: 'POST', url: '/reports', payload });
    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({ message: 'The request is not valid.' });
  });
});

describe('a completed report', () => {
  it('shows the result and why rows were left out', async () => {
    const { reportId } = await createReport();
    await complete(reportId, 2);

    expect((await get(`/reports/${reportId}`)).json()).toMatchObject({
      state: 'COMPLETED',
      explanation: 'Completed. 2 rows were left out of the total.',
      result: { totalAgorot: '500', rejectionReasons: [{ reason: 'The amount is empty.', count: 2 }] },
      rates: { source: 'fixed' },
    });
  });

  it('shows the first 100 rejected rows and lets the user download all', async () => {
    const { reportId } = await createReport();
    await complete(reportId, 150);

    const preview = (await get(`/reports/${reportId}/rejected-rows`)).json();
    expect(preview.rows).toHaveLength(100);
    expect(preview.totalCount).toBe(150);
    expect(preview.rows[0]).toEqual({
      firstLine: 2,
      lastLine: 2,
      reason: 'The amount is empty.',
      originalRow: 'row 0,,ILS',
    });

    const redirect = await get(`/reports/${reportId}/rejected-rows/download`);
    expect(redirect.statusCode).toBe(302);
    const download = await fetch(redirect.headers.location ?? '');
    expect(download.headers.get('content-disposition')).toContain(`rejected-rows-${reportId}.csv`);
    expect((await download.text()).trim().split('\n')).toHaveLength(151);
  });

  it('has nothing to download when no row was left out', async () => {
    const { reportId } = await createReport();
    expect((await get(`/reports/${reportId}/rejected-rows`)).json()).toEqual({ rows: [], totalCount: 0 });
    expect((await get(`/reports/${reportId}/rejected-rows/download`)).statusCode).toBe(404);
  });
});

describe('the list', () => {
  it('returns pages of 20, newest first', async () => {
    for (let i = 0; i < 21; i++) await createReport();
    const newest = await createReport();

    const first = (await get('/reports')).json();
    const second = (await get(`/reports?cursor=${encodeURIComponent(first.nextCursor)}`)).json();

    expect(first.reports).toHaveLength(20);
    expect(first.reports[0].reportId).toBe(newest.reportId);
    expect(second.reports.length).toBeGreaterThan(0);
  });

  it('refuses an invalid cursor', async () => {
    expect((await get('/reports?cursor=wrong')).statusCode).toBe(400);
  });
});

describe('problems', () => {
  it.each(['', '/rejected-rows', '/rejected-rows/download'])('explains that a report does not exist: %s', async (path) => {
    const response = await get(`/reports/unknown${path}`);
    expect(response.statusCode).toBe(404);
    expect(response.json().message).toContain('could not find this report');
  });

  it('hides technical details when the database fails', async () => {
    const broken = new ReportStore(clients.dynamo, 'missing-table');
    app = createApp({ reports: broken, files, logger: createLogger('api', (line) => logs.push(line)) });

    const response = await app.inject({ method: 'POST', url: '/reports', payload: { fileName: FILE_NAME } });

    expect(response.statusCode).toBe(500);
    expect(response.json()).toEqual({ message: 'Something went wrong on our side. Try again in a moment.' });
    expect(JSON.parse(logs[0] ?? '{}')).toMatchObject({
      event: 'unexpected-error',
      errorName: 'ResourceNotFoundException',
    });
    expect(logs.join('')).not.toContain('Dana');
  });

  it('never caches or logs personal details', async () => {
    const { reportId } = await createReport();
    const response = await get(`/reports/${reportId}`);

    expect(response.headers['cache-control']).toBe('no-store');
    expect(logs).toHaveLength(1);
    expect(logs.join('')).toContain(reportId);
    expect(logs.join('')).not.toContain('Dana');
  });
});
