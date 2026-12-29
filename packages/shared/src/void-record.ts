import type {
  Order,
  OrderHistoryDetail,
  OrderHistoryList,
  OrderHistoryListItem,
  StaffOrderLedger,
  StaffOrderLedgerOrder,
} from './domain.js';
import type { OrderTip, VoidCashBack } from './refund.js';

/** Who voided or removed an order, and when. Empty for any other order. */
export interface OrderVoidRecord {
  voidedAt: string | null;
  /** The cashier selected on that till, when there was one. */
  voidedByName: string | null;
  /** True when the order was removed before anyone paid it. */
  removedUnpaid: boolean;
}

/** Null when the order is not void, or was never paid. */
export interface OrderCashBack {
  cashBack: VoidCashBack | null;
}

/** The answer to a void, and to a repeat of the same request. */
export type VoidedOrder = Order & OrderCashBack;

export type OrderHistoryDetailWithVoid = OrderHistoryDetail &
  OrderVoidRecord &
  OrderCashBack &
  OrderTip;
export type OrderHistoryListItemWithVoid = OrderHistoryListItem &
  OrderVoidRecord;
export type OrderHistoryListWithVoids = Omit<OrderHistoryList, 'items'> & {
  items: OrderHistoryListItemWithVoid[];
};
export type StaffOrderLedgerOrderWithVoid = StaffOrderLedgerOrder &
  OrderVoidRecord &
  OrderCashBack &
  OrderTip;
export type StaffOrderLedgerWithVoids = Omit<StaffOrderLedger, 'orders'> & {
  orders: StaffOrderLedgerOrderWithVoid[];
};
