import {
  parseUploadMessage,
  UnknownMessageError,
  type Logger,
  type QueueMessage,
  type ReportStore,
  type WorkQueue,
} from '@expenses/platform';

export interface DeadLetterDependencies {
  reports: ReportStore;
  deadLetterQueue: WorkQueue;
  logger: Logger;
}

/**
 * SQS moves a message here after it was delivered 5 times without success. Without this handler
 * the report would say "processing" forever. The message is deleted only after the report was
 * updated, so a crash here is also safe.
 */
export async function handleDeadLetter(
  { reports, deadLetterQueue, logger }: DeadLetterDependencies,
  message: QueueMessage,
): Promise<void> {
  const reportId = findReportId(message);
  if (!reportId) {
    // It names no report, so there is nothing to update. The log is what makes it visible.
    logger.warn('message-unreadable');
    return deadLetterQueue.delete(message);
  }

  const result = await reports.failAbandoned(reportId);
  switch (result.outcome) {
    case 'failed':
      logger.warn('report-abandoned', { reportId });
      break;
    case 'busy':
      // A worker is still processing it and may succeed. Look again when its claim ends.
      logger.info('report-busy', { reportId });
      return deadLetterQueue.hideFor(message, Math.ceil(result.retryAfterMs / 1000) + 1);
    case 'not-needed':
      logger.info('report-not-needed', { reportId });
      break;
    case 'not-found':
      logger.warn('report-not-found', { reportId });
      break;
  }
  await deadLetterQueue.delete(message);
}

function findReportId({ body }: QueueMessage): string | undefined {
  try {
    return parseUploadMessage(body)?.reportId;
  } catch (error) {
    if (error instanceof UnknownMessageError) return undefined;
    throw error;
  }
}
