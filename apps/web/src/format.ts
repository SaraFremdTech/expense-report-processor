import type { ReportState } from '@expenses/api/contract';

const ils = new Intl.NumberFormat('en-IL', { style: 'currency', currency: 'ILS' });
const count = new Intl.NumberFormat('en-IL');
const dateTime = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short' });
const time = new Intl.DateTimeFormat('en-GB', { timeStyle: 'medium' });

/** Agorot arrive as text. They are never turned into a number, which could change a large amount. */
export function formatAgorot(agorot: string): string {
  const [, sign = '', digits = ''] = /^(-?)(\d+)$/.exec(agorot) ?? [];
  const padded = digits.padStart(3, '0');
  return ils.format(`${sign}${padded.slice(0, -2)}.${padded.slice(-2)}` as Intl.StringNumericLiteral);
}

export const formatCount = (value: number) => count.format(value);
export const formatDateTime = (iso: string) => dateTime.format(new Date(iso));
export const formatTime = (iso: string) => time.format(new Date(iso));

export const STATE_LABELS: Record<ReportState, string> = {
  WAITING_FOR_FILE: 'Waiting for file',
  UPLOAD_NOT_COMPLETED: 'Upload not completed',
  QUEUED: 'In queue',
  PROCESSING: 'Processing',
  COMPLETED: 'Completed',
  FAILED: 'Failed',
};

/** True if the report will not change any more, so there is no reason to ask about it again. */
export function isSettled(state: ReportState): boolean {
  return state === 'COMPLETED' || state === 'FAILED' || state === 'UPLOAD_NOT_COMPLETED';
}
