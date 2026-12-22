import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Readable } from 'node:stream';
import { DeleteObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { GetQueueAttributesCommand, GetQueueUrlCommand, SendMessageCommand } from '@aws-sdk/client-sqs';
import { FixedRateProvider, isFinal, type Report } from '@expenses/core';
import { createAwsClients, createLogger, FileStore, ReportStore, WorkQueue } from '@expenses/platform';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { createResources } from '../../../infra/src/create-resources.ts';
import { runWorker } from '../src/run-worker.ts';

process.env['AWS_ACCESS_KEY_ID'] = 'local';
process.env['AWS_SECRET_ACCESS_KEY'] = 'local';
const config = { region: 'us-east-1', endpoint: 'http://localhost:4566' };
const clients = createAwsClients(config);
const MESSY = readFileSync(new URL('../../../samples/messy-report.csv', import.meta.url));
const MESSY_TOTAL = '145001';

type Dependencies = Parameters<typeof runWorker>[0];

const messageFor = (reportId: string, versionId: string) =>
  JSON.stringify({ Records: [{ s3: { object: { key: `uploads/${reportId}`, versionId } } }] });

const waitFor = <T>(check: () => Promise<T> | T) => vi.waitUntil(check, { timeout: 25_000, interval: 50 });

const history = (report: Report) => report.events.map((event) => event.code);

/** A separate bucket, table and queues for each test, so that the tests can run at the same time. */
async function setUp(cleanUp: typeof onTestFinished) {
  const run = `test-${randomUUID().slice(0, 8)}`;
  const names = { bucket: run, queue: `${run}-q`, deadLetterQueue: `${run}-d`, reportsTable: `${run}-t` };
  await createResources(clients, names, 'http://localhost:5173');

  const logs: string[] = [];
  const deps: Dependencies = {
    reports: new ReportStore(clients.dynamo, names.reportsTable),
    files: new FileStore(config, names.bucket),
    queue: new WorkQueue(clients.sqs, names.queue),
    deadLetterQueue: new WorkQueue(clients.sqs, names.deadLetterQueue),
    rates: new FixedRateProvider(),
    logger: createLogger('worker', (line) => logs.push(line)),
    retryAfterSeconds: 0,
  };
  const getQueueUrl = async (name: string) =>
    (await clients.sqs.send(new GetQueueUrlCommand({ QueueName: name }))).QueueUrl;

  return {
    names,
    deps,
    logs,
    events: () => logs.map((line) => JSON.parse(line).event as string),

    startWorker(changes: Partial<Dependencies> = {}) {
      const shutdown = new AbortController();
      const finished = runWorker({ ...deps, ...changes }, shutdown.signal);
      const stop = async () => {
        shutdown.abort();
        await finished;
      };
      cleanUp(stop);
      return stop;
    },

    async upload() {
      const reportId = randomUUID();
      await deps.reports.create(reportId, 'Dana Example.csv');
      const { VersionId: versionId = '' } = await clients.s3.send(
        new PutObjectCommand({ Bucket: names.bucket, Key: `uploads/${reportId}`, Body: MESSY }),
      );
      return { reportId, versionId };
    },

    /** The worker that uses these files stops in the middle of reading, until release() is called. */
    pausedFiles() {
      const files = new FileStore(config, names.bucket);
      const { promise: released, resolve: release } = Promise.withResolvers<void>();
      const { promise: paused, resolve: onPaused } = Promise.withResolvers<void>();
      vi.spyOn(files, 'openUpload').mockImplementation(async () => ({
        bytes: MESSY.length,
        content: Readable.from(
          (async function* () {
            yield MESSY.subarray(0, 300);
            onPaused();
            await released;
            yield MESSY.subarray(300);
          })(),
        ),
      }));
      cleanUp(() => release());
      return { files, paused, release };
    },

    async send(queueName: string, body: string) {
      await clients.sqs.send(new SendMessageCommand({ QueueUrl: await getQueueUrl(queueName), MessageBody: body }));
    },

    async countMessages(queueName: string): Promise<number> {
      const { Attributes = {} } = await clients.sqs.send(
        new GetQueueAttributesCommand({
          QueueUrl: await getQueueUrl(queueName),
          AttributeNames: ['ApproximateNumberOfMessages', 'ApproximateNumberOfMessagesNotVisible'],
        }),
      );
      return Object.values(Attributes).reduce((sum, count) => sum + Number(count), 0);
    },

    waitUntilFinal: (reportId: string) =>
      waitFor(async () => {
        const report = await deps.reports.get(reportId);
        return report && isFinal(report.status) ? report : undefined;
      }) as Promise<Report>,
  };
}

describe.concurrent('when things go wrong', { timeout: 30_000 }, () => {
  it('a message that comes again after the report is finished changes nothing', async ({ onTestFinished }) => {
    const t = await setUp(onTestFinished);
    t.startWorker();
    const { reportId, versionId } = await t.upload();
    const before = await t.waitUntilFinal(reportId);

    await t.send(t.names.queue, messageFor(reportId, versionId));
    await waitFor(() => t.events().includes('report-not-needed'));

    expect(await t.deps.reports.get(reportId)).toEqual(before);
    await waitFor(async () => (await t.countMessages(t.names.queue)) === 0);
  });

  it('a message that comes again during processing does not start a second attempt', async ({ onTestFinished }) => {
    const t = await setUp(onTestFinished);
    const { files, paused, release } = t.pausedFiles();
    t.startWorker({ files });
    const { reportId, versionId } = await t.upload();
    await paused;

    t.startWorker();
    await t.send(t.names.queue, messageFor(reportId, versionId));
    await waitFor(() => t.events().includes('report-busy'));
    release();

    const report = await t.waitUntilFinal(reportId);
    expect(report.result?.totalAgorot).toBe(MESSY_TOTAL);
    expect(history(report)).toEqual(['CREATED', 'PROCESSING_STARTED', 'COMPLETED']);
  });

  it('a temporary problem is retried, and the result is correct', async ({ onTestFinished }) => {
    const t = await setUp(onTestFinished);
    const files = new FileStore(config, t.names.bucket);
    vi.spyOn(files, 'openUpload').mockRejectedValueOnce(new Error('S3 is unavailable for Dana Example'));
    t.startWorker({ files });

    const report = await t.waitUntilFinal((await t.upload()).reportId);

    expect(report).toMatchObject({ status: 'COMPLETED', result: { totalAgorot: MESSY_TOTAL } });
    expect(history(report)).toEqual(['CREATED', 'PROCESSING_STARTED', 'PROCESSING_RESTARTED', 'COMPLETED']);
    expect(t.events()).toContain('will-retry');
    expect(t.logs.join('')).not.toContain('Dana');
  });

  it('a worker that is told to stop gives its report to another worker at once', async ({ onTestFinished }) => {
    const t = await setUp(onTestFinished);
    const { files, paused, release } = t.pausedFiles();
    const stopFirst = t.startWorker({ files });
    const { reportId } = await t.upload();
    await paused;
    const stopped = stopFirst();
    release(); // the rest of the file is available, but must not be processed
    await stopped;
    expect((await t.deps.reports.get(reportId))?.status).toBe('PROCESSING');

    const startedAt = Date.now();
    t.startWorker();
    const report = await t.waitUntilFinal(reportId);

    expect(Date.now() - startedAt).toBeLessThan(10_000); // and not after the claim expires in 60 seconds
    expect(report.result?.totalAgorot).toBe(MESSY_TOTAL);
  });

  it('a stop that comes while the file is being opened is not missed', async ({ onTestFinished }) => {
    const t = await setUp(onTestFinished);
    const files = new FileStore(config, t.names.bucket);
    const openUpload = files.openUpload.bind(files);
    let stopping: Promise<void> | undefined;
    vi.spyOn(files, 'openUpload').mockImplementation(async (...args) => {
      stopping = stop();
      return openUpload(...args);
    });
    const stop = t.startWorker({ files });
    const { reportId } = await t.upload();

    await waitFor(() => stopping !== undefined);
    await stopping;

    expect((await t.deps.reports.get(reportId))?.status).toBe('PROCESSING');
  });

  it('a worker that lost its claim does not touch the report or the message', async ({ onTestFinished }) => {
    const t = await setUp(onTestFinished);
    const reports = new ReportStore(clients.dynamo, t.names.reportsTable);
    vi.spyOn(reports, 'finish').mockResolvedValue(false);
    t.startWorker({ reports });
    const { reportId } = await t.upload();

    await waitFor(() => t.events().includes('claim-lost'));

    expect((await t.deps.reports.get(reportId))?.status).toBe('PROCESSING');
    expect(await t.countMessages(t.names.queue)).toBeGreaterThan(0);
  });

  it('a report that fails 5 times is marked as failed', async ({ onTestFinished }) => {
    const t = await setUp(onTestFinished);
    const { reportId, versionId } = await t.upload();
    // The file is gone, so every attempt fails in the same way.
    await clients.s3.send(
      new DeleteObjectCommand({ Bucket: t.names.bucket, Key: `uploads/${reportId}`, VersionId: versionId }),
    );
    t.startWorker();

    const report = await t.waitUntilFinal(reportId);

    expect(report).toMatchObject({ status: 'FAILED', failureCode: 'PROCESSING_FAILED' });
    expect(t.events().filter((event) => event === 'will-retry')).toHaveLength(5);
    expect(history(report).at(-1)).toBe('FAILED');
    await waitFor(async () => (await t.countMessages(t.names.deadLetterQueue)) === 0);
  });

  it('the dead-letter queue does not fail a report that a worker still processes', async ({ onTestFinished }) => {
    const t = await setUp(onTestFinished);
    const { files, paused, release } = t.pausedFiles();
    t.startWorker({ files });
    const { reportId, versionId } = await t.upload();
    await paused;

    await t.send(t.names.deadLetterQueue, messageFor(reportId, versionId));
    await waitFor(() => t.events().includes('report-busy'));
    expect((await t.deps.reports.get(reportId))?.status).toBe('PROCESSING');
    release();

    expect((await t.waitUntilFinal(reportId)).status).toBe('COMPLETED');
  });

  it('the dead-letter queue does not get stuck on messages without a known report', async ({ onTestFinished }) => {
    const t = await setUp(onTestFinished);
    t.startWorker();
    await t.send(t.names.deadLetterQueue, 'Dana Example, not JSON');
    await t.send(t.names.deadLetterQueue, messageFor('unknown', 'v1'));

    await waitFor(() => t.events().includes('message-unreadable') && t.events().includes('report-not-found'));

    await waitFor(async () => (await t.countMessages(t.names.deadLetterQueue)) === 0);
    expect(t.logs.join('')).not.toContain('Dana');
  });
});
