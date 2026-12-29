import { describe, expect, it } from 'vitest';
import { calculateVoidCashBack } from './refund.js';

const order = {
  cashPaymentCents: 15_000,
  cashTipCents: 2_000,
  changeOwedCents: 5_000,
  changeReturnedCents: 5_000,
};

describe('calculateVoidCashBack', () => {
  it('gives back the cash payment, the tip and the change still owed', () => {
    expect(calculateVoidCashBack(order)).toEqual({
      cashPaymentCents: 15_000,
      cashTipCents: 2_000,
      owedChangeCents: 5_000,
      totalCents: 22_000,
    });
  });

  it('leaves out change the customer already has', () => {
    expect(calculateVoidCashBack({ ...order, changeReturnedCents: 0 })).toEqual(
      expect.objectContaining({ owedChangeCents: 0, totalCents: 17_000 }),
    );
  });

  it('gives back only the cash tip of an order paid online', () => {
    expect(
      calculateVoidCashBack({
        ...order,
        cashPaymentCents: 0,
        changeOwedCents: 0,
        changeReturnedCents: 0,
      }).totalCents,
    ).toBe(2_000);
  });

  it('has no total for an old void when change was owed', () => {
    expect(calculateVoidCashBack({ ...order, changeReturnedCents: null })).toEqual({
      cashPaymentCents: 15_000,
      cashTipCents: 2_000,
      owedChangeCents: null,
      totalCents: null,
    });
  });

  it('knows the total of an old void when no change was owed', () => {
    expect(
      calculateVoidCashBack({
        ...order,
        changeOwedCents: 0,
        changeReturnedCents: null,
      }).totalCents,
    ).toBe(17_000);
  });
});
