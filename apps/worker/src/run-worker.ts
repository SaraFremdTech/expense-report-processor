import type { WorkQueue } from '@expenses/platform';
import { consume } from './consume.ts';
import { handleDeadLetter } from './handle-dead-letter.ts';
import { handleMessage, type WorkerDependencies } from './handle-message.ts';

/**
 * Processes one report at a time until it is told to stop. To process more reports at the same
 * time, run more workers.
 *
 * The dead-letter queue has its own loop, so a long file does not delay the news that another
 * report failed.
 */
export async function runWorker(
  deps: WorkerDependencies & { deadLetterQueue: WorkQueue },
  shutdown: AbortSignal,
): Promise<void> {
  const { queue, deadLetterQueue, logger } = deps;
  await Promise.all([
    consume(queue, (message) => handleMessage(deps, message, shutdown), logger, shutdown),
    consume(deadLetterQueue, (message) => handleDeadLetter(deps, message), logger, shutdown),
  ]);
}
