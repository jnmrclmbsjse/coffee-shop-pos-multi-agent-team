import { shiftIsoDate } from '@coffee-shop/shared';
import { formatDate } from '../ui/format';

/** The shop is 8 hours ahead of UTC all year. */
const shopToday = () =>
  new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString().slice(0, 10);

/** `today, 29 Dec 2026` or `30 Dec 2026`. */
export function startText(startsOn: string): string {
  return `${startsOn === shopToday() ? 'today, ' : ''}${formatDate(startsOn)}`;
}

/**
 * A recipe starts after the newest business day, so today or tomorrow. A later
 * start means that a day was opened with a date in the future.
 */
export function isFarAhead(startsOn: string): boolean {
  return startsOn > shiftIsoDate(shopToday(), 2);
}

export function newestBusinessDay(nextStartsOn: string): string {
  return formatDate(shiftIsoDate(nextStartsOn, -1));
}
