import type { OrderVoidRecord } from '@coffee-shop/shared';
import { formatMoment } from '../ui/format';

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
