import {
  EVENT_MESSAGES,
  FAILURE_MESSAGES,
  REJECTION_MESSAGES,
  type RejectionCode,
  type Report,
  type StoredSummary,
} from '@expenses/core';
import type { ReportState, ReportView, ResultView } from './contract.ts';

const UPLOAD_GIVEN_UP_AFTER_MS = 60 * 60 * 1000;

/** Turns a stored report into what a person sees: sentences and not codes. */
export function toReportView(report: Report, hasUpload: boolean, now: number): ReportView {
  const state = findState(report, hasUpload, now);
  return {
    reportId: report.reportId,
    fileName: report.fileName,
    createdAt: report.createdAt,
    state,
    progress: report.progress,
    explanation: explain(state, report),
    history: report.events.map(({ at, code }) => ({ at, message: EVENT_MESSAGES[code] })),
    ...(report.result && { result: toResultView(report.result) }),
    ...(report.rates && { rates: report.rates }),
  };
}

function findState(report: Report, hasUpload: boolean, now: number): ReportState {
  if (report.status !== 'AWAITING_UPLOAD') return report.status;
  if (hasUpload) return 'QUEUED';
  const age = now - Date.parse(report.createdAt);
  return age > UPLOAD_GIVEN_UP_AFTER_MS ? 'UPLOAD_NOT_COMPLETED' : 'WAITING_FOR_FILE';
}

function explain(state: ReportState, { failureCode, result }: Report): string {
  switch (state) {
    case 'WAITING_FOR_FILE':
      return 'We are waiting for the file to finish uploading.';
    case 'UPLOAD_NOT_COMPLETED':
      return 'The upload was not completed. Upload the file again as a new report.';
    case 'QUEUED':
      return 'The file was received and is waiting for its turn. You can close this page.';
    case 'PROCESSING':
      return 'The file is being processed. You can close this page.';
    case 'COMPLETED':
      return explainCompleted(result?.rowsRejected ?? 0);
    case 'FAILED':
      return FAILURE_MESSAGES[failureCode ?? 'PROCESSING_FAILED'];
  }
}

function explainCompleted(rowsRejected: number): string {
  if (rowsRejected === 0) return 'Completed. Every row was counted.';
  return rowsRejected === 1
    ? 'Completed. 1 row was left out of the total.'
    : `Completed. ${rowsRejected} rows were left out of the total.`;
}

function toResultView({ rejectedByReason, ...result }: StoredSummary): ResultView {
  const rejectionReasons = Object.entries(rejectedByReason)
    .map(([code, count]) => ({ reason: REJECTION_MESSAGES[code as RejectionCode], count }))
    .sort((a, b) => b.count - a.count);
  return { ...result, rejectionReasons };
}
