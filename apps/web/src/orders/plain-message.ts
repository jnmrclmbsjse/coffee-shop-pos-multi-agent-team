import { MAX_ORDER_PAYMENT_CENTS } from '@coffee-shop/shared';
import { formatMoney } from '../ui/format';

/** The shop system names the field and the centavos. The till needs neither. */
export function plainMessage(message: string): string {
  return /Cents must not exceed \d+$/.test(message)
    ? `One of the amounts is more than ${formatMoney(MAX_ORDER_PAYMENT_CENTS)}. Check the amounts, then try again.`
    : message;
}
