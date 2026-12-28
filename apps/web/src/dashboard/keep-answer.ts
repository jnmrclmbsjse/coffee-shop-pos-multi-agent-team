import { shopDate } from '../reporting/format';
import { formatTime } from '../ui/format';

/**
 * Whether the last good answer can stay when a new read fails. Not after
 * midnight in the shop, and not when the account may no longer see it.
 */
export function canKeep(readAt: number, error: unknown, now: number): boolean {
  const status = (error as { status?: unknown } | null)?.status;
  return (
    status !== 401 &&
    status !== 403 &&
    shopDate(new Date(readAt)) === shopDate(new Date(now))
  );
}

export const notUpdatedWords = (readAt: number) =>
  `These figures could not be updated. They are from ${formatTime(new Date(readAt).toISOString())}.`;
