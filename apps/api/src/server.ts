import { createAwsClients, createLogger, FileStore, loadAwsConfig, ReportStore, requireVariable } from '@expenses/platform';
import { createApp } from './app.ts';

const env = process.env;
const logger = createLogger('api');
const config = loadAwsConfig(env);

const app = createApp({
  reports: new ReportStore(createAwsClients(config).dynamo, requireVariable(env, 'REPORTS_TABLE')),
  files: new FileStore(config, requireVariable(env, 'REPORTS_BUCKET'), env['S3_PUBLIC_ENDPOINT']),
  logger,
});

// Docker sends SIGTERM before it stops a container. Requests in progress are allowed to finish.
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, async () => {
    await app.close();
    logger.info('stopped');
  });
}

await app.listen({ host: '0.0.0.0', port: Number(env['PORT'] ?? 3000) });
logger.info('started');
