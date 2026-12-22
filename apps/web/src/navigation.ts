import { useSyncExternalStore } from 'react';

// Two pages do not justify a routing library. The address after "#" never reaches the server, and
// it can be copied and sent to support.

export const HOME_LINK = '#/';

export const reportLink = (reportId: string) => `#/reports/${encodeURIComponent(reportId)}`;

export function parseReportId(hash: string): string | undefined {
  const encoded = /^#\/reports\/([^/]+)$/.exec(hash)?.[1];
  try {
    return encoded && decodeURIComponent(encoded);
  } catch {
    return undefined; // a damaged link leads to the home page
  }
}

export function useReportIdFromAddress(): string | undefined {
  return useSyncExternalStore(subscribe, () => parseReportId(window.location.hash));
}

function subscribe(onChange: () => void) {
  window.addEventListener('hashchange', onChange);
  return () => window.removeEventListener('hashchange', onChange);
}
