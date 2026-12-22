// What the API returns. The web app imports these types, so both sides always agree.

export type ReportState =
  | 'WAITING_FOR_FILE'
  | 'UPLOAD_NOT_COMPLETED'
  | 'QUEUED'
  | 'PROCESSING'
  | 'COMPLETED'
  | 'FAILED';

export interface ReportView {
  reportId: string;
  fileName: string;
  createdAt: string;
  state: ReportState;
  /** Percentage of the file that has been read. */
  progress: number;
  /** One plain sentence that answers "what happened to my report?". */
  explanation: string;
  history: { at: string; message: string }[];
  result?: ResultView;
  /** ILS for one unit of each currency, and where the rates came from. */
  rates?: { ilsPerUnit: Record<string, string>; source: string };
}

export interface ResultView {
  /** Amounts are whole agorot as text, because they may be too large for a JSON number. */
  totalAgorot: string;
  categories: { name: string; totalAgorot: string; rowCount: number }[];
  rowsRead: number;
  rowsAccepted: number;
  rowsRejected: number;
  /** Most common first. */
  rejectionReasons: { reason: string; count: number }[];
}

export interface CreatedReport {
  reportId: string;
  /** Send the file to this address as a form: all the fields first, then the file in a field named "file". */
  upload: { url: string; fields: Record<string, string>; maxBytes: number };
}

export interface ReportListPage {
  reports: ReportView[];
  nextCursor?: string;
}

export interface RejectedRowsPreview {
  /** The first rows only. The download contains all of them. */
  rows: { firstLine: number; lastLine: number; reason: string; originalRow: string }[];
  totalCount: number;
}

export interface ErrorResponse {
  message: string;
}
