import { setTimeout as delay } from 'node:timers/promises';
import type { Claim, Logger, QueueMessage, ReportStore, WorkQueue } from '@expenses/platform';

export class ClaimLostError extends Error {
  override name = 'ClaimLostError';
}

export interface HeartbeatOptions {
  reports: ReportStore;
  queue: WorkQueue;
  logger: Logger;
  claim: Claim;
  message: QueueMessage;
  getProgress: () => number;
  /** Called when another worker took over, so this one must stop. */
  onClaimLost: () => void;
  /** How often progress is saved. */
  progressEveryMs?: number;
  /** How often the claim and the message are extended, even without progress. */
  renewEveryMs?: number;
}

// Matches the visibility timeout of the queue.
const HIDE_MESSAGE_SECONDS = 60;

/**
 * Shows that this worker is alive while it processes a file. If the worker dies, the heartbeat
 * stops, the claim and the message expire within a minute, and another worker starts again.
 *
 * Returns a function that stops the heartbeat and waits until its last write is done.
 */
export function startHeartbeat(options: HeartbeatOptions): () => Promise<void> {
  const { reports, queue, logger, claim, message, getProgress, onClaimLost } = options;
  const { progressEveryMs = 2_000, renewEveryMs = 20_000 } = options;
  const stop = new AbortController();

  async function run() {
    let lastRenewal = Date.now();
    let lastProgress = 0;

    while (await wait(progressEveryMs, stop.signal)) {
      const progress = getProgress();
      const mustRenew = Date.now() - lastRenewal >= renewEveryMs;
      if (!mustRenew && progress === lastProgress) continue;

      try {
        if (!(await reports.renew(claim, progress))) return onClaimLost();
        lastProgress = progress;
        if (mustRenew) {
          await queue.hideFor(message, HIDE_MESSAGE_SECONDS);
          lastRenewal = Date.now();
        }
      } catch (error) {
        // One failed renewal is harmless: the next one is soon, and the claim lasts longer than that.
        // If all of them fail, the claim expires and the final save is refused.
        logger.error('renewal-failed', error, claim);
      }
    }
  }

  const finished = run();
  return async () => {
    stop.abort();
    await finished;
  };
}

/** Returns false if it was stopped before the time passed. */
async function wait(ms: number, signal: AbortSignal): Promise<boolean> {
  try {
    await delay(ms, undefined, { signal });
    return true;
  } catch {
    return false;
  }
}
