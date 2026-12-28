import type { AttentionItem } from './attention-sources';
import { canKeep } from './keep-answer';

export interface RowState {
  /** `none` until the first answer. */
  answer: 'none' | 'failed' | { item: AttentionItem | null; readAt: number };
  /** The alert is from the last good check, because a newer one failed. */
  old?: boolean;
  /** A check is running. The last answer stays until the new one arrives. */
  pending: boolean;
}

export interface Summary {
  alerts: number;
  failures: number;
}

export interface AttentionState {
  rows: Record<string, RowState>;
  /** Counts the answers each time every check has settled. */
  summary: Summary | null;
}

export type AttentionAction =
  | { type: 'checking'; id: string }
  | { type: 'answered'; id: string; item: AttentionItem | null; at: number }
  | { type: 'failed'; id: string; error: unknown; at: number };

export function itemOf(row: RowState): AttentionItem | null {
  return typeof row.answer === 'object' ? row.answer.item : null;
}

export function isClear(row: RowState): boolean {
  return typeof row.answer === 'object' && row.answer.item === null;
}

export function startState(ids: readonly string[]): AttentionState {
  return {
    rows: Object.fromEntries(
      ids.map((id) => [id, { answer: 'none', pending: true }]),
    ),
    summary: null,
  };
}

function nextRow(row: RowState, action: AttentionAction): RowState {
  switch (action.type) {
    case 'checking':
      return { ...row, pending: true };
    case 'answered':
      return { answer: { item: action.item, readAt: action.at }, pending: false };
    case 'failed':
      // "Nothing to do" is no answer to keep: something can have come up since.
      return typeof row.answer === 'object' &&
        row.answer.item !== null &&
        canKeep(row.answer.readAt, action.error, action.at)
        ? { answer: row.answer, old: true, pending: false }
        : { answer: 'failed', pending: false };
  }
}

export function attentionReducer(
  state: AttentionState,
  action: AttentionAction,
): AttentionState {
  const rows: AttentionState['rows'] = {
    ...state.rows,
    [action.id]: nextRow(state.rows[action.id]!, action),
  };
  const all = Object.values(rows);
  if (all.some((row) => row.pending)) return { ...state, rows };
  return {
    rows,
    summary: {
      alerts: all.filter(itemOf).length,
      failures: all.filter((row) => row.answer === 'failed' || row.old).length,
    },
  };
}

export function summaryWords({ alerts, failures }: Summary, total: number) {
  if (alerts === 0) return `${failures} of ${total} could not be checked.`;
  const attention =
    alerts === 1
      ? '1 thing needs your attention.'
      : `${alerts} things need your attention.`;
  return failures === 0
    ? attention
    : `${attention} ${failures} could not be checked.`;
}
