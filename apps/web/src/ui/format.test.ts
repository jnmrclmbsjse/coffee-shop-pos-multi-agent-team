import { describe, expect, it } from 'vitest';
import {
  formatDate,
  formatDateRange,
  formatDateTime,
  formatDay,
  formatDayNear,
  formatFullDate,
  formatMoment,
  formatMoney,
  formatPrice,
  formatTime,
} from './format';

describe('formats', () => {
  it.each([
    [0, '₱0.00'],
    [5, '₱0.05'],
    [123450, '₱1,234.50'],
    [-10000, '−₱100.00'],
    [-2047000, '−₱20,470.00'],
  ])('FormatMoney_For%i_MatchesContract', (cents, text) => {
    expect(formatMoney(cents)).toBe(text);
  });

  it.each([
    [9900, '₱99'],
    [9950, '₱99.50'],
    [120000, '₱1,200'],
  ])('FormatPrice_For%i_DropsEmptyCentavos', (cents, text) => {
    expect(formatPrice(cents)).toBe(text);
  });

  it.each([
    ['2026-12-27', 'Sunday, 27 December 2026'],
    ['2026-09-01', 'Tuesday, 1 September 2026'],
    ['not a date', 'not a date'],
  ])('FormatFullDate_For%s_NamesTheDay', (value, text) => {
    expect(formatFullDate(value)).toBe(text);
  });

  it('FormatMoment_InASentence_SaysAt', () => {
    expect(formatMoment('2026-12-28T04:10:00.000Z')).toBe(
      '28 Dec 2026 at 12:10 PM',
    );
    expect(formatMoment('not a time')).toBe('not a time');
  });

  it.each([
    ['2026-12-27', '27 Dec 2026', 'Sun 27 Dec'],
    ['2026-09-01', '1 Sep 2026', 'Tue 1 Sep'],
    ['not a date', 'not a date', 'not a date'],
    ['2026-13-40', '2026-13-40', '2026-13-40'],
    ['2026-02-31', '2026-02-31', '2026-02-31'],
  ])('FormatDate_For%s_MatchesContract', (value, date, day) => {
    expect(formatDate(value)).toBe(date);
    expect(formatDay(value)).toBe(day);
  });

  it('FormatDayNear_InAnotherYear_ShowsTheYear', () => {
    expect(formatDayNear('2026-12-27', '2026-12-28')).toBe('27\u00a0Dec');
    expect(formatDayNear('2025-12-31', '2026-01-02')).toBe('31\u00a0Dec 2025');
  });

  it('FormatDateRange_ForOneMonthOrTwo_MatchesContract', () => {
    expect(formatDateRange('2026-08-01', '2026-08-15')).toBe('1–15 Aug 2026');
    expect(formatDateRange('2026-08-12', '2026-09-03')).toBe(
      '12 Aug 2026 to 3 Sep 2026',
    );
    expect(formatDateRange('2026-08-12', '2026-08-12')).toBe('12 Aug 2026');
  });

  it('FormatDateTime_InShopTime_MatchesContract', () => {
    expect(formatDateTime('2026-12-27T11:10:00Z')).toBe('27 Dec 2026, 7:10 PM');
    // Past midnight in Manila while it is still the day before in UTC.
    expect(formatDateTime('2026-12-26T16:05:00Z')).toBe('27 Dec 2026, 12:05 AM');
    expect(formatTime('2026-12-26T16:05:00Z')).toBe('12:05 AM');
  });
});
