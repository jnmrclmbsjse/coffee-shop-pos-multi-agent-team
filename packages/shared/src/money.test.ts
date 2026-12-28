import { describe, expect, it } from 'vitest';
import { LineDiscountKind } from './domain.js';
import {
  addMoney,
  calculateCashReconciliation,
  calculateLineAmounts,
  calculateOrderTotal,
  cents,
  COMMISSION_GROSS_BAND_CENTS,
  COMMISSION_PER_BAND_CENTS,
  multiplyMoney,
  RENT_ROUNDING_UNIT_CENTS,
  RENT_ROUND_UP_HUNDREDS_DIGIT,
  suggestChairDepositCents,
  suggestCommissionCents,
  suggestGcashDeposit,
  suggestPersonalCommissionCents,
  suggestRentDepositCents,
} from './money.js';

describe('money helpers', () => {
  it.each([
    ['GcashSuggestion_ReceivedAndSent_AddsAndSubtracts', 63_600, 0, 5_400, 58_200, 0],
    ['GCash received adds', 63_600, 1_000, 5_400, 59_200, 0],
    ['GcashSuggestion_MoreSentThanReceived_SuggestsZeroAndReportsRest', 0, 0, 20_000, 0, 20_000],
    ['GcashSuggestion_OlderOnlineSaleCancelled_ReducesTodaysAmount', -20_000, 0, 0, 0, 20_000],
    ['exactly as much sent as came in', 5_400, 0, 5_400, 0, 0],
    ['nothing happened', 0, 0, 0, 0, 0],
  ])('%s', (_name, online, received, sent, suggested, shortfall) => {
    expect(
      suggestGcashDeposit(cents(online), cents(received), cents(sent)),
    ).toEqual({
      suggestedCents: cents(suggested),
      shortfallCents: cents(shortfall),
    });
  });

  it.each([
    [100_000, 2_000, 2_000],
    [275_000, 2_000, 4_000],
    [99_999, 2_000, 0],
    [100_000, null, 0],
    [100_000, 0, 0],
    [-100_000, 2_000, 0],
  ])('suggests personal commission for gross %s and rate %s', (gross, rate, expected) => {
    expect(suggestPersonalCommissionCents(cents(gross), rate === null ? null : cents(rate))).toBe(cents(expected));
  });
  it('computes only with integer cents', () => {
    expect(addMoney(cents(150), cents(75))).toBe(225);
    expect(multiplyMoney(cents(125), 2)).toBe(250);
  });

  it('rejects fractional cents', () => {
    expect(() => cents(1.5)).toThrow(TypeError);
  });
});

describe('commission suggestion', () => {
  it('keeps the rate as named integer-cent constants', () => {
    expect(COMMISSION_GROSS_BAND_CENTS).toBe(100_000);
    expect(COMMISSION_PER_BAND_CENTS).toBe(5_000);
  });

  it.each([
    ['negative gross', -1, 0],
    ['zero gross', 0, 0],
    ['one cent below the first band', 99_999, 0],
    ['the first complete band', 100_000, 5_000],
    ['₱2,750', 275_000, 10_000],
    ['₱999.99', 99_999, 0],
    ['₱3,000', 300_000, 15_000],
  ])('returns the expected amount for %s', (_case, gross, expected) => {
    expect(suggestCommissionCents(cents(gross))).toBe(expected);
  });
});

describe('Journal suggestions', () => {
  it('keeps the rent rule as named integer constants', () => {
    expect(RENT_ROUNDING_UNIT_CENTS).toBe(100_000);
    expect(RENT_ROUND_UP_HUNDREDS_DIGIT).toBe(8);
  });

  it.each([
    [760_000, 70_000],
    [779_999, 70_000],
    [780_000, 80_000],
    [700_000, 70_000],
    [79_900, 0],
    [80_000, 10_000],
    [0, 0],
    [-1, 0],
    [769_999, 70_000],
    [770_000, 70_000],
    [99_999, 10_000],
  ])('for %i cents gross suggests %i cents rent', (gross, expected) => {
    expect(suggestRentDepositCents(cents(gross), 1_000)).toBe(expected);
  });

  it.each([
    [299_999, 0],
    [300_000, 10_000],
    [3_000_000, 10_000],
  ])('for %i cents gross suggests %i cents chair', (gross, expected) => {
    expect(
      suggestChairDepositCents(
        cents(gross),
        cents(10_000),
        cents(300_000),
      ),
    ).toBe(expected);
  });
});

describe('line discount helpers', () => {
  it('calculates an evenly divisible Senior discount', () => {
    expect(
      calculateLineAmounts(cents(100), 1, LineDiscountKind.SENIOR),
    ).toEqual({
      lineGrossCents: 100,
      discountCents: 20,
      lineTotalCents: 80,
    });
  });

  it('rounds a Senior discount upward per line', () => {
    expect(
      calculateLineAmounts(cents(103), 1, LineDiscountKind.SENIOR),
    ).toEqual({
      lineGrossCents: 103,
      discountCents: 21,
      lineTotalCents: 82,
    });
  });

  it('rounds a Senior discount downward per line', () => {
    expect(
      calculateLineAmounts(cents(102), 1, LineDiscountKind.SENIOR),
    ).toEqual({
      lineGrossCents: 102,
      discountCents: 20,
      lineTotalCents: 82,
    });
  });

  it('calculates gross before discount for a quantity greater than one', () => {
    expect(
      calculateLineAmounts(cents(103), 3, LineDiscountKind.SENIOR),
    ).toEqual({
      lineGrossCents: 309,
      discountCents: 62,
      lineTotalCents: 247,
    });
  });

  it('returns zero discount for NONE', () => {
    expect(calculateLineAmounts(cents(103), 2, LineDiscountKind.NONE)).toEqual({
      lineGrossCents: 206,
      discountCents: 0,
      lineTotalCents: 206,
    });
  });

  it('rolls up total from the pre-discount subtotal', () => {
    expect(calculateOrderTotal(cents(515), cents(103), cents(0))).toBe(412);
  });
});

describe('cash reconciliation helpers', () => {
  const baseInput = {
    status: 'CLOSED' as const,
    openingFloatCents: cents(0),
    payments: [],
    cashTipCents: [],
    cashInCents: cents(0),
    cashOutCents: cents(0),
    cashExpensesCents: cents(0),
    outstandingChangeCents: cents(0),
    latestCountedCents: cents(0),
  };

  it.each([
    ['cash in', { cashInCents: cents(700) }, 700],
    ['cash out', { cashOutCents: cents(700) }, -700],
    ['cash expenses', { cashExpensesCents: cents(700) }, -700],
    [
      'unsettled outstanding change',
      { outstandingChangeCents: cents(700) },
      700,
    ],
  ])('applies the %s term independently', (_name, override, expected) => {
    expect(
      calculateCashReconciliation({
        ...baseInput,
        ...override,
      }).expectedCashCents,
    ).toBe(expected);
  });

  it('calculates every labelled term when all terms are non-zero', () => {
    expect(
      calculateCashReconciliation({
        status: 'CLOSED',
        openingFloatCents: cents(10_000),
        payments: [
          { method: 'CASH', amountCents: cents(25_000) },
          { method: 'ONLINE', amountCents: cents(8_000) },
          { method: 'CASH', amountCents: cents(-2_000) },
        ],
        cashTipCents: [cents(1_500), cents(-500)],
        cashInCents: cents(4_000),
        cashOutCents: cents(2_000),
        cashExpensesCents: cents(3_000),
        outstandingChangeCents: cents(500),
        latestCountedCents: cents(33_000),
      }),
    ).toEqual({
      cashSalesCents: 23_000,
      onlineSalesCents: 8_000,
      grossSalesCents: 31_000,
      tipsCents: 1_000,
      cashInCents: 4_000,
      cashOutCents: 2_000,
      cashExpensesCents: 3_000,
      outstandingChangeCents: 500,
      expectedCashCents: 33_500,
      actualCashCents: 33_000,
      varianceCents: -500,
    });
  });

  it('subtracts a negative correcting cash-out total without changing its sign', () => {
    const result = calculateCashReconciliation({
      ...baseInput,
      cashOutCents: cents(-500),
    });

    expect(result.cashOutCents).toBe(-500);
    expect(result.expectedCashCents).toBe(500);
  });

  it('includes unsettled change and omits settled change from the supplied total', () => {
    const unsettled = calculateCashReconciliation({
      ...baseInput,
      outstandingChangeCents: cents(650),
    });
    const settled = calculateCashReconciliation(baseInput);

    expect(unsettled.outstandingChangeCents).toBe(650);
    expect(unsettled.expectedCashCents).toBe(650);
    expect(settled.outstandingChangeCents).toBe(0);
    expect(settled.expectedCashCents).toBe(0);
  });

  it('returns null actual cash and variance for an open day', () => {
    const result = calculateCashReconciliation({
      ...baseInput,
      status: 'OPEN',
      openingFloatCents: cents(10_000),
      latestCountedCents: cents(99_999),
    });

    expect(result.expectedCashCents).toBe(10_000);
    expect(result.actualCashCents).toBeNull();
    expect(result.varianceCents).toBeNull();
  });

  it('returns null actual cash and variance when a closed day has no count', () => {
    const result = calculateCashReconciliation({
      ...baseInput,
      latestCountedCents: null,
    });

    expect(result.actualCashCents).toBeNull();
    expect(result.varianceCents).toBeNull();
  });
});
