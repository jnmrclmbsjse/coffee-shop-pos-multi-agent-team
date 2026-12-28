/**
 * A date as staff read it, for example 28 Dec 2026. Months have three letters, as
 * on the screens: en-GB writes only "Sept" longer, en-AU also "June" and "July".
 */
export function readableDate(date: Date): string {
  return new Intl.DateTimeFormat('en-GB', {
    dateStyle: 'medium',
    timeZone: 'UTC',
  })
    .format(date)
    .replace('Sept', 'Sep');
}
