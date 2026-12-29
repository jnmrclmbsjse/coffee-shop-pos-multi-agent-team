/** The one place that turns stored values into the text people read. */

const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const SHOP_TIME_ZONE = 'Asia/Manila';
const PESOS = new Intl.NumberFormat('en-PH', { maximumFractionDigits: 0 });

/** `₱1,234.50`, and `−₱100.00` with a true minus sign in front. */
export function formatMoney(cents: number): string {
  const absolute = Math.abs(cents);
  const centavos = String(absolute % 100).padStart(2, '0');
  const pesos = PESOS.format(Math.trunc(absolute / 100));
  return `${cents < 0 ? '−' : ''}₱${pesos}.${centavos}`;
}

/** `₱99` for a whole peso price, `₱99.50` otherwise. For size buttons. */
export function formatPrice(cents: number): string {
  return formatMoney(cents).replace(/\.00$/, '');
}

/** Midnight UTC is 8 AM in the shop, so the calendar day never shifts. */
function calendarDate(isoDate: string): Date | null {
  if (!ISO_DATE_PATTERN.test(isoDate)) return null;
  const date = new Date(`${isoDate}T00:00:00Z`);
  // 31 February parses as 3 March, so check that the day survived.
  return !Number.isNaN(date.getTime()) &&
    date.toISOString().startsWith(isoDate)
    ? date
    : null;
}

/** Whether the text is a real day, such as one read from the address. */
export function isDate(text: string | null): text is string {
  return text !== null && calendarDate(text) !== null;
}

/** en-GB writes "Sept"; every other month has three letters. */
function parts(date: Date, options: Intl.DateTimeFormatOptions) {
  const found = new Intl.DateTimeFormat('en-GB', {
    ...options,
    timeZone: SHOP_TIME_ZONE,
  }).formatToParts(date);
  return (type: Intl.DateTimeFormatPartTypes) =>
    (found.find((part) => part.type === type)?.value ?? '').replace(
      /^Sept$/,
      'Sep',
    );
}

/** `27 Dec 2026`. Text that is not a date comes back unchanged. */
export function formatDate(isoDate: string): string {
  const date = calendarDate(isoDate);
  if (!date) return isoDate;
  const part = parts(date, { day: 'numeric', month: 'short', year: 'numeric' });
  return `${part('day')} ${part('month')} ${part('year')}`;
}

/** `1–15 Aug 2026`, or both dates in full when they are in two months. */
export function formatDateRange(from: string, to: string): string {
  const start = formatDate(from);
  if (from === to) return start;
  return from.slice(0, 7) === to.slice(0, 7)
    ? `${start.split(' ')[0]}–${formatDate(to)}`
    : `${start} to ${formatDate(to)}`;
}

/** `27 Dec`, for a day of the last weeks. The two parts stay on one line. */
export function formatDayAndMonth(isoDate: string): string {
  return formatDate(isoDate)
    .replace(/ \d{4}$/, '')
    .replace(' ', '\u00a0');
}

/** `27 Dec`, or `27 Dec 2025` when that is not the year of `today`. */
export function formatDayNear(isoDate: string, today: string): string {
  return isoDate.slice(0, 4) === today.slice(0, 4)
    ? formatDayAndMonth(isoDate)
    : formatDate(isoDate).replace(' ', '\u00a0');
}

/** `Sun 27 Dec`, for headers and day columns. */
export function formatDay(isoDate: string): string {
  const date = calendarDate(isoDate);
  if (!date) return isoDate;
  const part = parts(date, { weekday: 'short', day: 'numeric', month: 'short' });
  return `${part('weekday')} ${part('day')} ${part('month')}`;
}

/** `Sunday, 27 December 2026`, to name a day that is not today. */
export function formatFullDate(isoDate: string): string {
  const date = calendarDate(isoDate);
  if (!date) return isoDate;
  const part = parts(date, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
  return `${part('weekday')}, ${part('day')} ${part('month')} ${part('year')}`;
}

/** `7:10 PM` in shop time. */
export function formatTime(timestamp: string): string {
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return timestamp;
  const part = parts(date, {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });
  return `${part('hour')}:${part('minute')} ${part('dayPeriod').toUpperCase()}`;
}

/** `27 Dec 2026, 7:10 PM` in shop time. */
export function formatDateTime(timestamp: string): string {
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return timestamp;
  const part = parts(date, { day: 'numeric', month: 'short', year: 'numeric' });
  return `${part('day')} ${part('month')} ${part('year')}, ${formatTime(timestamp)}`;
}

/** `27 Dec 2026 at 7:10 PM` in shop time, inside a sentence. */
export function formatMoment(timestamp: string): string {
  return formatDateTime(timestamp).replace(', ', ' at ');
}
