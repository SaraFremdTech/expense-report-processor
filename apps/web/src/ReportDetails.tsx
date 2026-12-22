import type { ReportView, ResultView } from '@expenses/api/contract';
import { formatAgorot, formatCount, formatDateTime, formatTime } from './format.ts';
import { PageTitle } from './PageTitle.tsx';
import { RejectedRows } from './RejectedRows.tsx';
import { StatusBadge } from './StatusBadge.tsx';

export function ReportDetails({ report }: { report: ReportView }) {
  const { reportId, fileName, createdAt, state, progress, explanation, history, result, rates } = report;
  return (
    <>
      <PageTitle>{fileName}</PageTitle>
      <p className="hint">
        Uploaded {formatDateTime(createdAt)} · Report number <code>{reportId}</code>
      </p>

      {/* A screen reader announces changes here, but not every change of the percentage. */}
      <div className="card" role="status">
        <StatusBadge state={state} />
        <p>{explanation}</p>
      </div>
      {state === 'PROCESSING' ? (
        <p>
          <progress max={100} value={progress} aria-label="Processing progress" /> {progress}%
        </p>
      ) : null}

      {result && state === 'COMPLETED' ? <Totals result={result} rates={rates} /> : null}
      {result && result.rowsRejected > 0 ? <RejectedRows reportId={reportId} result={result} /> : null}

      <section aria-labelledby="history-title">
        <h2 id="history-title">What happened</h2>
        <ol className="history">
          {history.map(({ at, message }, index) => (
            <li key={index}>
              <time dateTime={at}>{formatTime(at)}</time> {message}
            </li>
          ))}
        </ol>
      </section>
    </>
  );
}

function Totals({ result, rates }: { result: ResultView; rates: ReportView['rates'] }) {
  return (
    <section aria-labelledby="total-title">
      <h2 id="total-title">Total</h2>
      <p className="total">{formatAgorot(result.totalAgorot)}</p>
      <p className="hint">
        {formatCount(result.rowsAccepted)} of {formatCount(result.rowsRead)} rows counted.
        {rates ? ` Exchange rates: 1 USD = ${rates.ilsPerUnit['USD']} ILS, 1 EUR = ${rates.ilsPerUnit['EUR']} ILS.` : null}
      </p>
      <div className="table-scroll">
        <table>
          <caption>By category</caption>
          <thead>
            <tr>
              <th scope="col">Category</th>
              <th scope="col" className="number">
                Rows
              </th>
              <th scope="col" className="number">
                Total
              </th>
            </tr>
          </thead>
          <tbody>
            {result.categories.map(({ name, rowCount, totalAgorot }) => (
              <tr key={name}>
                <td dir="auto">{name}</td>
                <td className="number">{formatCount(rowCount)}</td>
                <td className="number">{formatAgorot(totalAgorot)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
