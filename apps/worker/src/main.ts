import { FixedRateProvider } from '@expenses/core';
import {
  createAwsClients,
  createLogger,
  FileStore,
  loadAwsConfig,
  ReportStore,
  requireVariable,
  WorkQueue,
} from '@expenses/platform';
import { runWorker } from './run-worker.ts';

const env = process.env;
const logger = createLogger('worker');
const config = loadAwsConfig(env);
const clients = createAwsClients(config);

// Docker sends SIGTERM before it stops a container. The current report goes back to the queue,
// so another worker can start it at once.
const shutdown = new AbortController();
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => shutdown.abort());
}

logger.info('started');
await runWorker(
  {
    reports: new ReportStore(clients.dynamo, requireVariable(env, 'REPORTS_TABLE')),
    files: new FileStore(config, requireVariable(env, 'REPORTS_BUCKET')),
    queue: new WorkQueue(clients.sqs, requireVariable(env, 'REPORTS_QUEUE')),
    deadLetterQueue: new WorkQueue(clients.sqs, requireVariable(env, 'REPORTS_DEAD_LETTER_QUEUE')),
    rates: new FixedRateProvider(),
    logger,
  },
  shutdown.signal,
);
logger.info('stopped');
