import type { Order } from '@coffee-shop/shared';

const saves = new EventTarget();
const SAVED = 'saved-without-cashier';

/** Passes a new order or void on, and says so when it has no cashier. */
export function noteCashierOf<T extends Order>(order: T): T {
  if (order.cashierNameSnapshot === null) saves.dispatchEvent(new Event(SAVED));
  return order;
}

export function onSavedWithoutCashier(listener: () => void): () => void {
  saves.addEventListener(SAVED, listener);
  return () => saves.removeEventListener(SAVED, listener);
}
