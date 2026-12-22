import { HomePage } from './HomePage.tsx';
import { ReportPage } from './ReportPage.tsx';
import { HOME_LINK, useReportIdFromAddress } from './navigation.ts';

export function App() {
  const reportId = useReportIdFromAddress();
  return (
    <>
      <header>
        <a href={HOME_LINK}>Expense reports</a>
      </header>
      {/* The key starts a new page for each report, so nothing remains from the previous one. */}
      <main>{reportId ? <ReportPage key={reportId} reportId={reportId} /> : <HomePage />}</main>
    </>
  );
}
