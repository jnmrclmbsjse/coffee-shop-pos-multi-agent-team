import {
  LineDiscountKind,
  ServiceType,
  type LineItem,
  type Order,
} from '@coffee-shop/shared';
import { formatMoney } from '../ui/format';
import { gotNoAnswer } from './api';

const VOID_NOT_CONFIRMED_MESSAGE =
  'We could not confirm that the order was voided. Tap Void completed order again: it will not be voided twice.';

export function voidErrorMessage(error: unknown): string {
  return gotNoAnswer(error) || !(error instanceof Error)
    ? VOID_NOT_CONFIRMED_MESSAGE
    : error.message;
}

export const DISCOUNT_LABELS: Record<LineDiscountKind, string> = {
  [LineDiscountKind.NONE]: 'None',
  [LineDiscountKind.PWD]: 'PWD',
  [LineDiscountKind.SENIOR]: 'Senior',
};

export const SERVICE_TYPE_LABELS: Record<ServiceType, string> = {
  [ServiceType.DINE_IN]: 'Dine-in',
  [ServiceType.TAKE_OUT]: 'Take-out',
};

/** Zero stays `₱0.00`, never `−₱0.00`. */
export function deduction(cents: number): string {
  return formatMoney(cents === 0 ? 0 : -cents);
}

export function lineName(line: LineItem): string {
  return `${line.productNameSnapshot}, ${line.variantNameSnapshot}`;
}

export function lineSummary(line: LineItem): string {
  return `${line.quantity} × ${lineName(line)}`;
}

export function itemCount(order: Order): string {
  const count = order.lines.reduce((total, line) => total + line.quantity, 0);
  return `${count} item${count === 1 ? '' : 's'}`;
}
