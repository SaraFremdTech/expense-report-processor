import type { ReportListPage, ReportView } from '@expenses/api/contract';
import { useState } from 'react';
import { ApiError, getReports } from './api.ts';
import { formatAgorot, formatCount, formatDateTime, isSettled } from './format.ts';
import { reportLink } from './navigation.ts';
import { StatusBadge } from './StatusBadge.tsx';
import { usePolling } from './usePolling.ts';

const loadNewest = (signal: AbortSignal) => getReports(undefined, signal);
const areAllSettled = (page: ReportListPage) => page.reports.every((report) => isSettled(report.state));

export function ReportList() {
  const { data: newest, error } = usePolling(loadNewest, areAllSettled);
  const [older, setOlder] = useState<ReportListPage>();
  const [isLoading, setIsLoading] = useState(false);
  const [olderError, setOlderError] = useState<string>();

  if (!newest) return error ? <p className="error">{error}</p> : <p role="status">Loading reports…</p>;

  const reports = mergeReports(older?.reports ?? [], newest.reports);
  const nextCursor = (older ?? newest).nextCursor;

  async function loadOlder() {
    setIsLoading(true);
    setOlderError(undefined);
    try {
      const page = await getReports(nextCursor);
      setOlder((current) => ({ ...page, reports: [...(current?.reports ?? reports), ...page.reports] }));
    } catch (problem) {
      setOlderError(problem instanceof ApiError ? problem.message : 'We could not load older reports.');
    }
    setIsLoading(false);
  }

  return (
    <>
      {error ? <p className="error">{error} We keep trying.</p> : null}
      <ReportTable reports={reports} />
      {olderError ? <p className="error">{olderError}</p> : null}
      {nextCursor ? (
        <button type="button" className="secondary" onClick={loadOlder} disabled={isLoading}>
          {isLoading ? 'Loading…' : 'Show older reports'}
        </button>
      ) : null}
    </>
  );
}

/** A report can be in both lists. The later list has the newer information. */
export function mergeReports(older: ReportView[], newest: ReportView[]): ReportView[] {
  const byId = new Map([...older, ...newest].map((report) => [report.reportId, report]));
  return [...byId.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function ReportTable({ reports }: { reports: ReportView[] }) {
  if (reports.length === 0) return <p>There are no reports yet. Upload the first one above.</p>;
  return (
    <div className="table-scroll">
      <table>
        <thead>
          <tr>
            <th scope="col">File</th>
            <th scope="col">Uploaded</th>
            <th scope="col">Status</th>
            <th scope="col" className="number">
              Rows left out
            </th>
            <th scope="col" className="number">
              Total
            </th>
          </tr>
        </thead>
        <tbody>
          {reports.map(({ reportId, fileName, createdAt, state, progress, result }) => (
            <tr key={reportId}>
              <td>
                <a href={reportLink(reportId)} dir="auto">
                  {fileName}
                </a>
              </td>
              <td>{formatDateTime(createdAt)}</td>
              <td>
                <StatusBadge state={state} /> {state === 'PROCESSING' ? `${progress}%` : null}
              </td>
              <td className="number">{result ? formatCount(result.rowsRejected) : '–'}</td>
              <td className="number">{result && state === 'COMPLETED' ? formatAgorot(result.totalAgorot) : '–'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
