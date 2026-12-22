import type {
  CreatedReport,
  ErrorResponse,
  RejectedRowsPreview,
  ReportListPage,
  ReportView,
} from '@expenses/api/contract';

/** An error whose message can be shown to the user. */
export class ApiError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

const reportPath = (reportId: string) => `/api/reports/${encodeURIComponent(reportId)}`;

export const getReport = (reportId: string, signal: AbortSignal) =>
  request<ReportView>(reportPath(reportId), { signal });

export const getRejectedRows = (reportId: string, signal: AbortSignal) =>
  request<RejectedRowsPreview>(`${reportPath(reportId)}/rejected-rows`, { signal });

export const rejectedRowsDownloadLink = (reportId: string) => `${reportPath(reportId)}/rejected-rows/download`;

export const getReports = (cursor?: string, signal?: AbortSignal) =>
  request<ReportListPage>(`/api/reports${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''}`, signal ? { signal } : {});

/** Creates a report and sends its file directly to S3. Returns the report number. */
export async function uploadReport(file: File, onProgress: (percent: number) => void): Promise<string> {
  const { reportId, upload } = await request<CreatedReport>('/api/reports', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ fileName: file.name }),
  });

  const form = new FormData();
  for (const [name, value] of Object.entries(upload.fields)) form.append(name, value);
  form.append('file', file); // S3 ignores everything after the file, so it must be last
  await sendForm(upload.url, form, onProgress);
  return reportId;
}

async function request<T>(path: string, init: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, init);
  } catch (error) {
    if (init.signal?.aborted) throw error;
    throw new ApiError('We cannot reach the server. Check your connection.', 0);
  }
  if (response.ok) return response.json();
  const body: Partial<ErrorResponse> = await response.json().catch(() => ({}));
  throw new ApiError(body.message ?? 'The server is not available. Try again in a moment.', response.status);
}

/** fetch() does not report upload progress, so this uses the older XMLHttpRequest. */
function sendForm(url: string, form: FormData, onProgress: (percent: number) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const fail = () => reject(new ApiError('The upload did not finish. Try again.', 0));
    const xhr = new XMLHttpRequest();
    xhr.upload.onprogress = ({ loaded, total }) => onProgress(total > 0 ? Math.floor((loaded / total) * 100) : 0);
    xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? resolve() : fail());
    xhr.onerror = fail;
    xhr.open('POST', url);
    xhr.send(form);
  });
}
