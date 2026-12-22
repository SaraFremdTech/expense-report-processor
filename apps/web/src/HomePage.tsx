import { FindReport } from './FindReport.tsx';
import { PageTitle } from './PageTitle.tsx';
import { ReportList } from './ReportList.tsx';
import { UploadForm } from './UploadForm.tsx';

export function HomePage() {
  return (
    <>
      <PageTitle>Upload an expense report</PageTitle>
      <UploadForm />
      <section aria-labelledby="reports-title">
        <div className="section-header">
          <h2 id="reports-title">Reports</h2>
          <FindReport />
        </div>
        <ReportList />
      </section>
    </>
  );
}
