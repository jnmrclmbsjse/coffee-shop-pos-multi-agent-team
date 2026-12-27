import type {
  OrderHistoryDetail,
  OrderHistoryList,
  OrderHistoryListItem,
  StaffOrderLedger,
  StaffOrderLedgerOrder,
} from './domain.js';

/** Who voided or removed an order, and when. Empty for any other order. */
export interface OrderVoidRecord {
  voidedAt: string | null;
  /** The cashier selected on that till, when there was one. */
  voidedByName: string | null;
  /** True when the order was removed before anyone paid it. */
  removedUnpaid: boolean;
}

export type OrderHistoryDetailWithVoid = OrderHistoryDetail & OrderVoidRecord;
export type OrderHistoryListItemWithVoid = OrderHistoryListItem &
  OrderVoidRecord;
export type OrderHistoryListWithVoids = Omit<OrderHistoryList, 'items'> & {
  items: OrderHistoryListItemWithVoid[];
};
export type StaffOrderLedgerOrderWithVoid = StaffOrderLedgerOrder &
  OrderVoidRecord;
export type StaffOrderLedgerWithVoids = Omit<StaffOrderLedger, 'orders'> & {
  orders: StaffOrderLedgerOrderWithVoid[];
};
