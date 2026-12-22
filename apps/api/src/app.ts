import { randomUUID } from 'node:crypto';
import { MAX_FILE_BYTES, readRejectedRows, type Report } from '@expenses/core';
import { InvalidCursorError, type FileStore, type Logger, type ReportStore } from '@expenses/platform';
import Fastify, { type FastifyError, type FastifyInstance, type FastifyReply } from 'fastify';
import type { CreatedReport, ErrorResponse, RejectedRowsPreview, ReportListPage, ReportView } from './contract.ts';
import { toReportView } from './report-view.ts';

const PAGE_SIZE = 20;
const PREVIEW_ROWS = 100;

export interface AppDependencies {
  reports: ReportStore;
  files: FileStore;
  logger: Logger;
  now?: () => number;
}

interface ById {
  Params: { reportId: string };
}

export function createApp({ reports, files, logger, now = Date.now }: AppDependencies): FastifyInstance {
  // Fastify's own logger writes addresses and error messages, so only ours is used (R12).
  const app = Fastify({ logger: false });

  app.addHook('onRequest', async (_request, reply) => {
    // Reports contain personal details, which must not stay in a browser or proxy cache.
    reply.header('cache-control', 'no-store');
  });

  app.setErrorHandler((error: FastifyError, _request, reply) => {
    const status = error instanceof InvalidCursorError ? 400 : (error.statusCode ?? 500);
    if (status < 500) return sendError(reply, status, 'The request is not valid.');
    logger.error('unexpected-error', error);
    return sendError(reply, 500, 'Something went wrong on our side. Try again in a moment.');
  });

  app.setNotFoundHandler((_request, reply) => sendError(reply, 404, 'This address does not exist.'));

  app.get('/health', async () => ({ status: 'ok' }));

  app.post<{ Body: { fileName: string } }>(
    '/reports',
    {
      schema: {
        body: {
          type: 'object',
          required: ['fileName'],
          properties: { fileName: { type: 'string', minLength: 1, maxLength: 255 } },
        },
      },
    },
    async (request, reply): Promise<CreatedReport> => {
      const reportId = randomUUID();
      const permission = await files.createUploadPermission(reportId);
      await reports.create(reportId, request.body.fileName);
      logger.info('report-created', { reportId });
      reply.status(201);
      return { reportId, upload: { ...permission, maxBytes: MAX_FILE_BYTES } };
    },
  );

  app.get<{ Querystring: { cursor?: string } }>('/reports', async (request): Promise<ReportListPage> => {
    const page = await reports.list(PAGE_SIZE, request.query.cursor);
    return { ...page, reports: await Promise.all(page.reports.map(view)) };
  });

  app.get<ById>('/reports/:reportId', async (request, reply): Promise<ReportView | ErrorResponse> => {
    const report = await reports.get(request.params.reportId);
    return report ? view(report) : reportNotFound(reply);
  });

  app.get<ById>(
    '/reports/:reportId/rejected-rows',
    async (request, reply): Promise<RejectedRowsPreview | ErrorResponse> => {
      const report = await reports.get(request.params.reportId);
      if (!report) return reportNotFound(reply);
      if (!report.rejectedRowsKey) return { rows: [], totalCount: 0 };
      return {
        rows: await readRejectedRows(await files.read(report.rejectedRowsKey), PREVIEW_ROWS),
        totalCount: report.result?.rowsRejected ?? 0,
      };
    },
  );

  app.get<ById>('/reports/:reportId/rejected-rows/download', async (request, reply) => {
    const report = await reports.get(request.params.reportId);
    if (!report) return reportNotFound(reply);
    if (!report.rejectedRowsKey) return sendError(reply, 404, 'No rows were left out of this report.');
    return reply.redirect(
      await files.createDownloadLink(report.rejectedRowsKey, `rejected-rows-${report.reportId}.csv`),
    );
  });

  /** S3 does not tell the database that a file arrived, so for a waiting report we ask S3. */
  async function view(report: Report): Promise<ReportView> {
    const hasUpload = report.status !== 'AWAITING_UPLOAD' || (await files.hasUpload(report.reportId));
    return toReportView(report, hasUpload, now());
  }

  return app;
}

function reportNotFound(reply: FastifyReply): ErrorResponse {
  reply.status(404);
  return { message: 'We could not find this report. Check the report number.' };
}

function sendError(reply: FastifyReply, status: number, message: string) {
  return reply.status(status).send({ message } satisfies ErrorResponse);
}
