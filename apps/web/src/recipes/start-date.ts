import { shiftIsoDate } from '@coffee-shop/shared';
import { formatDate } from '../ui/format';

/** The shop is 8 hours ahead of UTC all year. */
const shopToday = () =>
  new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString().slice(0, 10);

const isToday = (date: string) => date === shopToday();
/** Then a business day with the date of today was opened, maybe closed again. */
const isTomorrow = (date: string) => date === shiftIsoDate(shopToday(), 1);

/** `today, 28 Dec 2026`, `tomorrow, 29 Dec 2026` or `30 Dec 2026`. */
export function startText(startsOn: string): string {
  const day = isToday(startsOn) ? 'today, ' : isTomorrow(startsOn) ? 'tomorrow, ' : '';
  return day + formatDate(startsOn);
}

/** When "uses no ingredients" starts. Null for a start in the past. */
export function markStartText(startsOn: string): string | null {
  if (startsOn < shopToday()) return null;
  if (isTomorrow(startsOn)) {
    return `This starts ${startText(startsOn)}, because today was already opened. Tonight’s expected amounts may still be too high.`;
  }
  return `This starts ${isToday(startsOn) ? '' : 'on '}${startText(startsOn)}. Days before that do not change.`;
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
