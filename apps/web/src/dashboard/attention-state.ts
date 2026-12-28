import type { AttentionItem } from './attention-sources';

export interface RowState {
  /** `none` until the first answer. */
  answer: 'none' | 'failed' | { item: AttentionItem | null };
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
  | { type: 'answered'; id: string; answer: RowState['answer'] };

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

export function attentionReducer(
  state: AttentionState,
  action: AttentionAction,
): AttentionState {
  const rows: AttentionState['rows'] = {
    ...state.rows,
    [action.id]:
      action.type === 'checking'
        ? { answer: state.rows[action.id]?.answer ?? 'none', pending: true }
        : { answer: action.answer, pending: false },
  };
  const all = Object.values(rows);
  if (all.some((row) => row.pending)) return { ...state, rows };
  return {
    rows,
    summary: {
      alerts: all.filter(itemOf).length,
      failures: all.filter((row) => row.answer === 'failed').length,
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
