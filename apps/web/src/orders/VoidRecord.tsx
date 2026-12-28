import type {
  OrderCashBack,
  OrderTip,
  OrderVoidRecord,
  VoidCashBack,
} from '@coffee-shop/shared';
import { formatMoment, formatMoney } from '../ui/format';

/** Who voided or removed an order, and when. */
export function VoidRecord({
  order: { voidedAt, voidedByName, removedUnpaid },
}: {
  order: OrderVoidRecord;
}) {
  if (!voidedAt) return null;
  const action = removedUnpaid ? 'Removed' : 'Voided';
  const when = formatMoment(voidedAt);
  return (
    <>
      {voidedByName
        ? `${action} by ${voidedByName} on ${when}`
        : `${action} on ${when}. No cashier was selected.`}
    </>
  );
}

type VoidMoney = OrderCashBack & OrderTip & { changeOwedCents: number };

/** The cash to hand back for a void. Only the server knows the amount. */
export function CashBack({
  order: { cashBack, changeOwedCents, tipCents, tipReturnedCents },
}: {
  order: VoidMoney;
}) {
  if (!cashBack) return null;
  const { cashPaymentCents, cashTipCents, owedChangeCents, totalCents } =
    cashBack;
  const parts = [
    [cashPaymentCents, 'payment'] as const,
    [cashTipCents, 'tip'] as const,
    [owedChangeCents ?? 0, 'change still owed'] as const,
  ].filter(([amount]) => amount > 0);
  const named =
    totalCents !== null && parts.length === 1
      ? parts[0]![1]
      : parts
          .map(([amount, name]) => `${formatMoney(amount)} ${name}`)
          .join(', ');
  return (
    <>
      <p>
        <strong>
          {totalCents === null
            ? `Cash back for this void: ${named}. Change of ${formatMoney(changeOwedCents)} was owed too. This older record does not say if the customer already got it.`
            : totalCents > 0
              ? `Cash back for this void: ${formatMoney(totalCents)} (${named}). Hand it back once, if this was not done yet.`
              : 'No cash back for this void.'}
        </strong>
      </p>
      {tipCents > 0 && tipReturnedCents === 0 && (
        <p>
          Cash tip {formatMoney(tipCents)}, not returned. This order was voided
          before tips were given back.
        </p>
      )}
    </>
  );
}

/** What became of the change that was owed on a void order. */
export function voidedChangeLabel(cashBack: VoidCashBack | null): string {
  const owedChangeCents = cashBack?.owedChangeCents ?? null;
  if (owedChangeCents === null) return 'Change owed when paid';
  return owedChangeCents > 0 ? 'Change in the cash back' : 'Change given';
}
