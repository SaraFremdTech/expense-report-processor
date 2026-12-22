import { randomUUID } from 'node:crypto';
import type { Readable } from 'node:stream';
import { formatRejectedRow, processReport, REJECTED_ROWS_HEADER, type RateProvider } from '@expenses/core';
import {
  parseUploadMessage,
  type Claim,
  type FileStore,
  type FinishedWork,
  type Logger,
  type QueueMessage,
  type ReportStore,
  type Upload,
  type WorkQueue,
} from '@expenses/platform';
import { ClaimLostError, startHeartbeat } from './heartbeat.ts';

export interface WorkerDependencies {
  reports: ReportStore;
  files: FileStore;
  queue: WorkQueue;
  rates: RateProvider;
  logger: Logger;
  /** Pause before another attempt after a temporary problem. */
  retryAfterSeconds?: number;
}

/**
 * Handles one delivery of a message. The message is deleted only when nothing is left to do, so
 * whatever goes wrong, and wherever the worker stops, SQS delivers it again.
 */
export async function handleMessage(deps: WorkerDependencies, message: QueueMessage, shutdown: AbortSignal): Promise<void> {
  const { reports, queue, logger } = deps;

  const upload = parseUploadMessage(message.body);
  if (!upload) {
    logger.info('message-ignored');
    return queue.delete(message);
  }

  const { reportId } = upload;
  const attemptId = randomUUID();
  const result = await reports.claim(reportId, upload.versionId, attemptId);
  switch (result.outcome) {
    case 'claimed':
      logger.info('report-claimed', { reportId, attemptId });
      return processClaimed(deps, message, upload, result.claim, shutdown);
    case 'busy':
      // Not deleted: if the other worker dies, this message is what starts the work again.
      logger.info('report-busy', { reportId });
      return queue.hideFor(message, Math.ceil(result.retryAfterMs / 1000) + 1);
    case 'not-needed':
      logger.info('report-not-needed', { reportId });
      return queue.delete(message);
    case 'not-found':
      logger.warn('report-not-found', { reportId });
      return queue.delete(message);
  }
}

async function processClaimed(
  deps: WorkerDependencies,
  message: QueueMessage,
  upload: Upload,
  claim: Claim,
  shutdown: AbortSignal,
): Promise<void> {
  const { reports, queue, logger, retryAfterSeconds = 10 } = deps;
  const startedAt = Date.now();
  try {
    const work = await processFile(deps, message, upload, claim, shutdown);
    if (!(await reports.finish(claim, work))) throw new ClaimLostError();

    const { status, summary } = work.result;
    const { rowsRead, rowsAccepted, rowsRejected } = summary;
    const reasonCode = work.result.status === 'FAILED' ? work.result.code : undefined;
    const durationMs = Date.now() - startedAt;
    logger.info('report-finished', { ...claim, status, reasonCode, rowsRead, rowsAccepted, rowsRejected, durationMs });
  } catch (error) {
    if (error instanceof ClaimLostError) {
      // Another worker owns the report and has its own delivery of the message. Do not touch either.
      logger.warn('claim-lost', { ...claim });
      return;
    }
    logger.error('will-retry', error, claim);
    await reports.release(claim);
    return queue.hideFor(message, shutdown.aborted ? 0 : retryAfterSeconds);
  }
  await queue.delete(message);
}

async function processFile(
  { reports, files, queue, rates: rateProvider, logger }: WorkerDependencies,
  message: QueueMessage,
  upload: Upload,
  claim: Claim,
  shutdown: AbortSignal,
): Promise<FinishedWork> {
  const rates = await rateProvider.getRates();
  const { content, bytes } = await files.openUpload(upload.reportId, upload.versionId);
  const rejectedRows = files.createRejectedRowsWriter(claim.reportId, claim.attemptId);

  let bytesRead = 0;
  const stopHeartbeat = startHeartbeat({
    reports,
    queue,
    logger,
    claim,
    message,
    // 99 at most: the report is complete only when the result is saved.
    getProgress: () => Math.min(99, Math.floor((bytesRead / bytes) * 100)),
    onClaimLost: () => content.destroy(new ClaimLostError()),
  });
  const stopReading = () => content.destroy(new Error('The worker is shutting down'));
  shutdown.addEventListener('abort', stopReading, { once: true });
  if (shutdown.aborted) stopReading(); // it was aborted before we listened, while the file was opened

  try {
    const result = await processReport(count(content, (size) => (bytesRead += size)), {
      fileBytes: bytes,
      rates,
      onRejectedRow: async (row) => {
        if (rejectedRows.isEmpty) await rejectedRows.write(REJECTED_ROWS_HEADER);
        await rejectedRows.write(formatRejectedRow(row));
      },
    });
    const rejectedRowsKey = await rejectedRows.finish();
    return { result, rates, ...(rejectedRowsKey !== undefined && { rejectedRowsKey }) };
  } finally {
    shutdown.removeEventListener('abort', stopReading);
    await stopHeartbeat();
    rejectedRows.cancel();
    content.destroy();
  }
}

async function* count(content: Readable, onRead: (size: number) => void): AsyncGenerator<Uint8Array> {
  for await (const chunk of content) {
    onRead(chunk.length);
    yield chunk;
  }
}
