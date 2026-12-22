import type { RejectedRowsPreview, ResultView } from '@expenses/api/contract';
import { useCallback } from 'react';
import { getRejectedRows, rejectedRowsDownloadLink } from './api.ts';
import { formatCount } from './format.ts';
import { usePolling } from './usePolling.ts';

const isLoaded = () => true; // the rows of a finished report never change

export function RejectedRows({ reportId, result }: { reportId: string; result: ResultView }) {
  const load = useCallback((signal: AbortSignal) => getRejectedRows(reportId, signal), [reportId]);
  const { data: preview, error } = usePolling(load, isLoaded);

  return (
    <section aria-labelledby="rejected-title">
      <div className="section-header">
        <h2 id="rejected-title">Rows left out ({formatCount(result.rowsRejected)})</h2>
        <a href={rejectedRowsDownloadLink(reportId)}>Download all as CSV</a>
      </div>
      <ul>
        {result.rejectionReasons.map(({ reason, count }) => (
          <li key={reason}>
            <b>{formatCount(count)}</b> {count === 1 ? 'row' : 'rows'}: {reason}
          </li>
        ))}
      </ul>
      {error ? <p className="error">{error}</p> : null}
      {preview ? <RejectedRowsTable preview={preview} /> : error ? null : <p role="status">Loading the rows…</p>}
    </section>
  );
}

export function RejectedRowsTable({ preview: { rows, totalCount } }: { preview: RejectedRowsPreview }) {
  return (
    <div className="table-scroll">
      <table>
        <caption>
          {rows.length < totalCount
            ? `The first ${formatCount(rows.length)} of ${formatCount(totalCount)} rows. The download contains all of them.`
            : 'All rows that were left out'}
        </caption>
        <thead>
          <tr>
            <th scope="col">Line</th>
            <th scope="col">Why</th>
            <th scope="col">Original row</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(({ firstLine, lastLine, reason, originalRow }) => (
            <tr key={firstLine}>
              <td>{firstLine === lastLine ? firstLine : `${firstLine}–${lastLine}`}</td>
              <td>{reason}</td>
              <td>
                <code className="row" dir="auto">
                  {originalRow}
                </code>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
