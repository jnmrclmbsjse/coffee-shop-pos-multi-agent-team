import type { OrderTip, OrderVoidRecord } from '@coffee-shop/shared';
import { formatMoment, formatMoney } from '../ui/format';

/** Who voided or removed an order, and when. */
export function VoidRecord({
  order: { voidedAt, voidedByName, removedUnpaid },
  className,
}: {
  order: OrderVoidRecord;
  className?: string;
}) {
  if (!voidedAt) return null;
  const action = removedUnpaid ? 'Removed' : 'Voided';
  const when = formatMoment(voidedAt);
  return (
    <span className={className}>
      {voidedByName
        ? `${action} by ${voidedByName} on ${when}`
        : `${action} on ${when}. No cashier was selected.`}
    </span>
  );
}

/** Where the cash tip of a void order went. */
export function voidedTipText({
  tipCents,
  tipReturnedCents,
}: OrderTip): string | null {
  if (tipCents <= 0 || tipReturnedCents === null) return null;
  const tip = `Cash tip ${formatMoney(tipCents)}`;
  return tipReturnedCents > 0
    ? `${tip}, returned with the void`
    : `${tip}, not returned. This order was voided before tips were given back.`;
}
