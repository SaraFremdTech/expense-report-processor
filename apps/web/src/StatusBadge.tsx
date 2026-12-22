import type { ReportState } from '@expenses/api/contract';
import { STATE_LABELS } from './format.ts';

/** The colour only supports the text, which says everything on its own. */
export function StatusBadge({ state }: { state: ReportState }) {
  return <span className={`badge badge-${state.toLowerCase()}`}>{STATE_LABELS[state]}</span>;
}
