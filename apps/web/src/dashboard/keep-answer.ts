import { shopDate } from '../reporting/format';
import { formatTime } from '../ui/format';

export const isSameShopDay = (readAt: number, now: number) =>
  shopDate(new Date(readAt)) === shopDate(new Date(now));

/**
 * Whether the last good answer can stay when a new read fails. Not after
 * midnight in the shop, and not when the account may no longer see it.
 */
export function canKeep(readAt: number, error: unknown, now: number): boolean {
  const status = (error as { status?: unknown } | null)?.status;
  return status !== 401 && status !== 403 && isSameShopDay(readAt, now);
}

/** `5:37 PM`, which stays on one line. */
export const readTime = (readAt: number) =>
  formatTime(new Date(readAt).toISOString()).replace(' ', '\u00a0');
