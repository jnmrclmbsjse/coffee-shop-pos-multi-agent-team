import type {
  OrderHistoryDetail,
  StaffOrderLedger,
  StaffOrderLedgerOrder,
} from './domain.js';
import { addMoney, cents, type MoneyCents } from './money.js';

/** What the customer gets back in cash when an order is voided. */
export interface CashRefund {
  cashPaymentCents: MoneyCents;
  cashTipCents: MoneyCents;
  owedChangeCents: MoneyCents;
  totalCents: MoneyCents;
}

export function calculateCashRefund(order: {
  cashPaymentCents: MoneyCents;
  cashTipCents: MoneyCents;
  changeOwedCents: MoneyCents;
  changeSettled: boolean;
}): CashRefund {
  const owedChangeCents = order.changeSettled
    ? cents(0)
    : order.changeOwedCents;
  return {
    cashPaymentCents: order.cashPaymentCents,
    cashTipCents: order.cashTipCents,
    owedChangeCents,
    totalCents: addMoney(
      addMoney(order.cashPaymentCents, order.cashTipCents),
      owedChangeCents,
    ),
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

export type OrderHistoryDetailWithTip = OrderHistoryDetail & OrderTip;
export type StaffOrderLedgerWithTips = Omit<StaffOrderLedger, 'orders'> & {
  orders: Array<StaffOrderLedgerOrder & OrderTip>;
};
