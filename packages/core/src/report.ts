import type { ReportSummary } from './process-report.ts';
import type { ExchangeRates } from './rates.ts';
import type { FailureCode } from './reasons.ts';

export type ReportStatus = 'AWAITING_UPLOAD' | 'PROCESSING' | 'COMPLETED' | 'FAILED';

/** The history shown to users and support. */
export const EVENT_MESSAGES = {
  CREATED: 'Report created. Waiting for the file.',
  PROCESSING_STARTED: 'Processing started.',
  PROCESSING_RESTARTED: 'Processing was interrupted and started again from the beginning.',
  COMPLETED: 'Processing finished.',
  FAILED: 'The report could not be processed.',
} as const;

export type EventCode = keyof typeof EVENT_MESSAGES;

export interface ReportEvent {
  at: string;
  code: EventCode;
}

/** A summary with money as text, because JSON numbers cannot hold every bigint exactly. */
export interface StoredSummary extends Omit<ReportSummary, 'totalAgorot' | 'categories'> {
  totalAgorot: string;
  categories: { name: string; totalAgorot: string; rowCount: number }[];
}

export interface Report {
  reportId: string;
  fileName: string;
  createdAt: string;
  status: ReportStatus;
  /** Percentage of the file that has been read. */
  progress: number;
  events: ReportEvent[];
  failureCode?: FailureCode;
  result?: StoredSummary;
  rates?: ExchangeRates;
  /** The file version that was processed. A later upload to the same report is ignored. */
  sourceVersionId?: string;
  rejectedRowsKey?: string;
}

export function isFinal(status: ReportStatus): boolean {
  return status === 'COMPLETED' || status === 'FAILED';
}

export function toStoredSummary(summary: ReportSummary): StoredSummary {
  return {
    ...summary,
    totalAgorot: summary.totalAgorot.toString(),
    categories: summary.categories.map((category) => ({
      ...category,
      totalAgorot: category.totalAgorot.toString(),
    })),
  };
}
