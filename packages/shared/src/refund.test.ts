import { describe, expect, it } from 'vitest';
import { cents } from './money.js';
import { calculateCashRefund } from './refund.js';

const order = {
  cashPaymentCents: cents(15_000),
  cashTipCents: cents(2_000),
  changeOwedCents: cents(5_000),
  changeSettled: false,
};

describe('calculateCashRefund', () => {
  it('gives back the cash payment, the tip and the change still owed', () => {
    expect(calculateCashRefund(order)).toEqual({
      cashPaymentCents: 15_000,
      cashTipCents: 2_000,
      owedChangeCents: 5_000,
      totalCents: 22_000,
    });
  });

  it('leaves out change the customer already has', () => {
    expect(calculateCashRefund({ ...order, changeSettled: true })).toEqual(
      expect.objectContaining({ owedChangeCents: 0, totalCents: 17_000 }),
    );
  });

  it('gives back only the cash tip of an order paid online', () => {
    expect(
      calculateCashRefund({
        ...order,
        cashPaymentCents: cents(0),
        changeOwedCents: cents(0),
      }).totalCents,
    ).toBe(2_000);
  });
});
