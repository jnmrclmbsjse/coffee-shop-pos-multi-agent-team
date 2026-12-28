import { LATE_CLOSING_ENDS, SHOP_OFFSET_HOURS } from '@coffee-shop/shared';

const SHOP_TIME_ZONE = 'Asia/Manila';

/** How many days back a missed business day can still be opened. */
export const MISSED_DAY_LIMIT = 7;

// The shop's own calendar date. Any server-side "today" in this codebase must
// be the Asia/Manila date, not the UTC one: between 00:00 and 08:00 Manila the
// two disagree by a day.
export function shopDate(value: Date): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: SHOP_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(value);
  const part = (type: Intl.DateTimeFormatPartTypes): string =>
    parts.find((item) => item.type === type)?.value ?? '';
  return `${part('year')}-${part('month')}-${part('day')}`;
}

export function shiftIsoDate(value: string, days: number): string {
  const date = new Date(`${value}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/**
 * A date as staff read it, for example 28 Dec 2026. Months have three letters, as
 * on the screens: en-GB writes only "Sept" longer, en-AU also "June" and "July".
 */
export function readableDate(value: string): string {
  return new Intl.DateTimeFormat('en-GB', {
    dateStyle: 'medium',
    timeZone: 'UTC',
  })
    .format(new Date(`${value}T00:00:00.000Z`))
    .replace('Sept', 'Sep');
}

/** From here on, a sale for this business date is entered afterwards. */
export function lateClosingEnds(businessDate: Date): Date {
  const hours = 24 + LATE_CLOSING_ENDS - SHOP_OFFSET_HOURS;
  return new Date(businessDate.getTime() + hours * 3_600_000);
}
