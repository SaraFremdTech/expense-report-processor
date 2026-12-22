import { setTimeout as delay } from 'node:timers/promises';
import type { Logger, QueueMessage, WorkQueue } from '@expenses/platform';

const WAIT_AFTER_ERROR_MS = 5_000;

/** Handles the messages of one queue, one at a time, until it is told to stop. */
export async function consume(
  queue: WorkQueue,
  handle: (message: QueueMessage) => Promise<void>,
  logger: Logger,
  shutdown: AbortSignal,
): Promise<void> {
  while (!shutdown.aborted) {
    try {
      const message = await queue.receive();
      if (!message) continue;
      if (shutdown.aborted) return await queue.hideFor(message, 0); // for another worker, at once
      await handle(message);
    } catch (error) {
      // The message was not deleted, so it comes back. The pause prevents a fast loop of errors.
      logger.error('unexpected-error', error);
      await delay(WAIT_AFTER_ERROR_MS, undefined, { signal: shutdown }).catch(() => {});
    }
  }
}
