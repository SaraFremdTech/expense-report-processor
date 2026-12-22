import type { ReportView } from '@expenses/api/contract';
import { useCallback } from 'react';
import { getReport } from './api.ts';
import { isSettled } from './format.ts';
import { HOME_LINK } from './navigation.ts';
import { PageTitle } from './PageTitle.tsx';
import { ReportDetails } from './ReportDetails.tsx';
import { usePolling } from './usePolling.ts';

const isReportSettled = (report: ReportView) => isSettled(report.state);

export function ReportPage({ reportId }: { reportId: string }) {
  const load = useCallback((signal: AbortSignal) => getReport(reportId, signal), [reportId]);
  const { data: report, error } = usePolling(load, isReportSettled);

  return (
    <>
      <p>
        <a href={HOME_LINK}>← All reports</a>
      </p>
      {report ? (
        <>
          {error ? <p className="error">{error} We keep trying.</p> : null}
          <ReportDetails report={report} />
        </>
      ) : error ? (
        <>
          <PageTitle>We cannot show this report</PageTitle>
          <p className="error">{error}</p>
        </>
      ) : (
        <p role="status">Loading the report…</p>
      )}
    </>
  );
}
