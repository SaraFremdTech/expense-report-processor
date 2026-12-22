import type { FormEvent } from 'react';
import { reportLink } from './navigation.ts';

/** For support, who receive a report number from a user. */
export function FindReport() {
  function open(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const reportId = String(new FormData(event.currentTarget).get('reportId')).trim();
    if (reportId) window.location.hash = reportLink(reportId);
  }

  return (
    <form className="find" onSubmit={open}>
      <label htmlFor="report-id">Report number</label>
      <input id="report-id" name="reportId" required autoComplete="off" spellCheck={false} />
      <button type="submit" className="secondary">
        Open
      </button>
    </form>
  );
}
