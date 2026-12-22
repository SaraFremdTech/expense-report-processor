import { useEffect, useState } from 'react';
import { ApiError } from './api.ts';

const POLL_EVERY_MS = 2_000;

export interface Polled<T> {
  data?: T;
  /** The last request failed. Older data may still be shown with it. */
  error?: string;
}

/**
 * Loads data, and loads it again every 2 seconds until it is settled or the user leaves the page.
 * Both functions must stay the same between renders, or loading starts over.
 */
export function usePolling<T>(load: (signal: AbortSignal) => Promise<T>, isSettled: (data: T) => boolean): Polled<T> {
  const [state, setState] = useState<Polled<T>>({});

  useEffect(() => {
    const leaving = new AbortController();
    let timer: number | undefined;

    async function poll() {
      try {
        const data = await load(leaving.signal);
        if (leaving.signal.aborted) return;
        setState({ data });
        if (isSettled(data)) return;
      } catch (error) {
        if (leaving.signal.aborted) return;
        const message = error instanceof ApiError ? error.message : 'Something went wrong on this page.';
        setState((current) => ({ ...current, error: message }));
        // Trying again helps when the server is not available, but not when the report does not exist.
        if (error instanceof ApiError && error.status >= 400 && error.status < 500) return;
      }
      timer = window.setTimeout(poll, POLL_EVERY_MS);
    }

    void poll();
    return () => {
      leaving.abort();
      window.clearTimeout(timer);
    };
  }, [load, isSettled]);

  return state;
}
