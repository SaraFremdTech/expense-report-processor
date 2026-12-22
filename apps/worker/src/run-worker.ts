import { setTimeout as delay } from 'node:timers/promises';
import { handleMessage, type WorkerDependencies } from './handle-message.ts';

const WAIT_AFTER_ERROR_MS = 5_000;

/**
 * Handles one message at a time until it is told to stop. To process more reports at the same
 * time, run more workers.
 */
export async function runWorker(deps: WorkerDependencies, shutdown: AbortSignal): Promise<void> {
  while (!shutdown.aborted) {
    try {
      const message = await deps.queue.receive();
      if (!message) continue;
      if (shutdown.aborted) return await deps.queue.hideFor(message, 0); // for another worker, at once
      await handleMessage(deps, message, shutdown);
    } catch (error) {
      // The message was not deleted, so it comes back. The pause prevents a fast loop of errors.
      deps.logger.error('unexpected-error', error);
      await delay(WAIT_AFTER_ERROR_MS, undefined, { signal: shutdown }).catch(() => {});
    }
  }
}
