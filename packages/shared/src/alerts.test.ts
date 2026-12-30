import { describe, expect, it } from 'vitest';
import {
  daysWithoutSalary,
  shiftIsoDate,
  sumShortAndOver,
  upcomingPayday,
} from './alerts.js';
import { cents } from './money.js';

describe('shiftIsoDate', () => {
  it.each([
    ['2026-12-31', 1, '2027-01-01'],
    ['2027-03-01', -1, '2027-02-28'],
    ['2028-03-01', -1, '2028-02-29'],
    ['2026-12-28', -15, '2026-12-13'],
  ])('moves %s by %i days to %s', (date, days, expected) => {
    expect(shiftIsoDate(date, days)).toBe(expected);
  });
});

describe('sumShortAndOver', () => {
  it('never lets an over day hide a short day', () => {
    expect(
      sumShortAndOver([cents(-12_000), cents(12_000), cents(-8_500), cents(0)]),
    ).toEqual({ shortCents: 20_500, overCents: 12_000 });
  });

  it('is zero for both when no day has a difference', () => {
    expect(sumShortAndOver([])).toEqual({ shortCents: 0, overCents: 0 });
    expect(sumShortAndOver([cents(0)])).toEqual({
      shortCents: 0,
      overCents: 0,
    });
  });
});

describe('upcomingPayday', () => {
  it.each([
    ['2026-12-02', '2026-12-05', 3],
    ['2026-12-04', '2026-12-05', 1],
    ['2026-12-05', '2026-12-05', 0],
    ['2026-12-17', '2026-12-20', 3],
    ['2026-12-20', '2026-12-20', 0],
  ])('on %s reminds of %s, %i days away', (today, date, daysAway) => {
    expect(upcomingPayday(today)).toEqual({ date, daysAway });
  });

  it.each([
    '2026-12-01',
    '2026-12-06',
    '2026-12-12',
    '2026-12-15',
    '2026-12-16',
    '2026-12-21',
    '2026-12-25',
    '2026-12-31',
    '2027-02-28',
    '2028-02-29',
  ])('says nothing on %s', (today) => {
    expect(upcomingPayday(today)).toBeNull();
  });
});

describe('daysWithoutSalary', () => {
  const maya = { staffMemberId: 'maya', displayName: 'Maya', isActive: true };
  const bruno = { staffMemberId: 'bruno', displayName: 'Bruno', isActive: false };

  it('lists a day with no record at all, oldest first', () => {
    expect(
      daysWithoutSalary({
        closedDates: ['2026-12-25', '2026-12-24', '2026-12-23'],
        records: [{ workDate: '2026-12-23', staffMemberId: 'maya' }],
        scheduled: new Map(),
      }),
    ).toEqual([
      { businessDate: '2026-12-24', staff: [] },
      { businessDate: '2026-12-25', staff: [] },
    ]);
  });

  it('names only the scheduled people without a record', () => {
    expect(
      daysWithoutSalary({
        closedDates: ['2026-12-24', '2026-12-25'],
        records: [
          { workDate: '2026-12-24', staffMemberId: 'maya' },
          { workDate: '2026-12-25', staffMemberId: 'maya' },
          { workDate: '2026-12-25', staffMemberId: 'bruno' },
        ],
        scheduled: new Map([
          ['2026-12-24', [maya, bruno]],
          ['2026-12-25', [maya, bruno]],
        ]),
      }),
    ).toEqual([{ businessDate: '2026-12-24', staff: [{ displayName: 'Bruno', isActive: false }] }]);
  });

  it('does not accept a record for somebody else in place of a scheduled person', () => {
    expect(
      daysWithoutSalary({
        closedDates: ['2026-12-24'],
        records: [{ workDate: '2026-12-24', staffMemberId: 'bruno' }],
        scheduled: new Map([['2026-12-24', [maya]]]),
      }),
    ).toEqual([{ businessDate: '2026-12-24', staff: [{ displayName: 'Maya', isActive: true }] }]);
  });

  it('still lists an unrecorded day when the schedule has nobody on it', () => {
    expect(
      daysWithoutSalary({
        closedDates: ['2026-12-24'],
        records: [],
        scheduled: new Map([['2026-12-24', []]]),
      }),
    ).toEqual([{ businessDate: '2026-12-24', staff: [] }]);
  });
});
