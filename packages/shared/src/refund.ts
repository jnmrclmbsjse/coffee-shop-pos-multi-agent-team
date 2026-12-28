import { addMoney, cents, type MoneyCents } from './money.js';

/** The cash that goes back to the customer with a void. */
export interface VoidCashBack {
  cashPaymentCents: MoneyCents;
  cashTipCents: MoneyCents;
  /** Null for an old void that did not store it, so nobody can tell. */
  owedChangeCents: MoneyCents | null;
  /** Null when one of the parts is not known. */
  totalCents: MoneyCents | null;
}

/** The one place that adds it up, for a void and for what a void will cost. */
export function calculateVoidCashBack(order: {
  cashPaymentCents: number;
  /** The part of the tip that goes back. */
  cashTipCents: number;
  /** The change that was withheld when the order was paid. */
  changeOwedCents: number;
  /** The part of it that goes back with the void. Null when it is not stored. */
  changeReturnedCents: number | null;
}): VoidCashBack {
  const owedChangeCents =
    order.changeOwedCents === 0 ? 0 : order.changeReturnedCents;
  const cashPaymentCents = cents(order.cashPaymentCents);
  const cashTipCents = cents(order.cashTipCents);
  return {
    cashPaymentCents,
    cashTipCents,
    owedChangeCents: owedChangeCents === null ? null : cents(owedChangeCents),
    totalCents:
      owedChangeCents === null
        ? null
        : addMoney(cashPaymentCents, cashTipCents, cents(owedChangeCents)),
  };
}

export interface OrderTip {
  tipCents: MoneyCents;
  /**
   * The tip that went back with the void, or null when the order is not void.
   * It is 0 for a void from before tips were given back (ADR 0025).
   */
  tipReturnedCents: MoneyCents | null;
}
