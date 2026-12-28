import { describe, expect, it } from 'vitest';
import {
  atMostMoney,
  atMostPieces,
  type DayMoney,
  dayTotalProblem,
  largestCorrection,
  MAX_AMOUNT_CENTS,
  MAX_DATABASE_INTEGER,
  MAX_DAY_CENTS,
} from './limits.js';
import { calculateCashReconciliation, cents } from './money.js';

const day = (values: Partial<Record<keyof DayMoney, number>>): DayMoney =>
  ({
    cashSalesCents: 0,
    onlineSalesCents: 0,
    tipsCents: 0,
    cashInCents: 0,
    cashOutCents: 0,
    cashExpensesCents: 0,
    outstandingChangeCents: 0,
    ...values,
  }) as DayMoney;
const change = (values: Partial<Record<keyof DayMoney, number>>) =>
  values as Partial<DayMoney>;

describe('the words for a limit', () => {
  it('names the field and the most it can be', () => {
    expect(atMostMoney('The float')).toBe(
      'The float can be at most ₱1,000,000.00.',
    );
    expect(atMostPieces('The par quantity')).toBe(
      'The par quantity can be at most 1,000,000.',
    );
  });

  it('lets a correction keep an amount from before the limit', () => {
    expect(largestCorrection(50)).toBe(MAX_AMOUNT_CENTS);
    expect(largestCorrection(MAX_AMOUNT_CENTS + 7)).toBe(MAX_AMOUNT_CENTS + 7);
  });
});

describe('what fits in a day', () => {
  it.each([
    ['cashInCents', 'cashSalesCents', /into the drawer/],
    ['tipsCents', 'outstandingChangeCents', /into the drawer/],
    ['cashExpensesCents', 'cashOutCents', /out of the drawer/],
    ['onlineSalesCents', 'onlineSalesCents', /online sales/],
  ] as const)('adds %s to %s', (earlier, added, message) => {
    const before = day({ [earlier]: MAX_DAY_CENTS - 1 });
    expect(dayTotalProblem(before, change({ [added]: 1 }))).toBeNull();
    expect(dayTotalProblem(before, change({ [added]: 2 }))).toMatch(message);
  });

  it('counts refunds of earlier days as money out', () => {
    const before = day({ cashExpensesCents: MAX_DAY_CENTS - 1 });
    expect(dayTotalProblem(before, change({ cashSalesCents: -2 }))).toMatch(
      /out of the drawer/,
    );
  });

  it('takes any change that makes a total smaller', () => {
    const before = day({ cashExpensesCents: 3 * MAX_DAY_CENTS });
    expect(dayTotalProblem(before, change({ cashExpensesCents: -1 }))).toBeNull();
    expect(dayTotalProblem(before, change({ cashExpensesCents: 0 }))).toBeNull();
    expect(dayTotalProblem(before, change({ cashExpensesCents: 1 }))).not.toBeNull();
    // The other side of the day is not too large.
    expect(dayTotalProblem(before, change({ cashInCents: 1 }))).toBeNull();
  });

  it.each([
    ['cashInCents', 0],
    ['cashExpensesCents', MAX_AMOUNT_CENTS],
  ] as const)(
    'leaves every figure of the closing small enough to save: %s',
    (side, counted) => {
      const { cashInCents, cashExpensesCents } = day({ [side]: MAX_DAY_CENTS });
      const figures = calculateCashReconciliation({
        status: 'CLOSED',
        openingFloatCents: MAX_AMOUNT_CENTS,
        payments: [],
        cashTipCents: [],
        cashInCents,
        cashOutCents: cents(0),
        cashExpensesCents,
        outstandingChangeCents: cents(0),
        latestCountedCents: cents(counted),
      });
      for (const figure of Object.values(figures)) {
        expect(Math.abs(figure!)).toBeLessThanOrEqual(MAX_DATABASE_INTEGER);
      }
    },
  );
});
