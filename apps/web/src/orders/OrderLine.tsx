import { Fragment, type ReactNode } from 'react';
import {
  LineDiscountKind,
  shotChangeText,
  type LineItem,
} from '@coffee-shop/shared';
import { linePreferenceLabel } from '../reporting/orderHistoryFormat';
import { Button } from '../ui/Button';
import { formatMoney } from '../ui/format';
import { DISCOUNT_LABELS, deduction, lineName } from './orderText';

function details(line: LineItem): ReactNode[] {
  const parts: ReactNode[] = [line.variantNameSnapshot];
  if (line.quantity > 1) {
    parts.push(<span>{formatMoney(line.unitPriceCents)} each</span>);
  }
  const shots = shotChangeText({
    shotChange: line.shotChange,
    quantity: line.quantity,
    servings: line.packagingServingsSnapshot,
  });
  if (shots) parts.push(shots);
  parts.push(...line.preferences.map(linePreferenceLabel));
  if (line.discountKind !== LineDiscountKind.NONE) {
    parts.push(
      <span>
        {DISCOUNT_LABELS[line.discountKind]} {deduction(line.discountCents)}
      </span>,
    );
  }
  if (line.freeUpsizeCount > 0) {
    parts.push(
      <span>
        {line.freeUpsizeCount} free upsize
        {line.freeUpsizeCount === 1 ? '' : 's'}{' '}
        {deduction(line.freeUpsizeCents)}
      </span>,
    );
  }
  return parts;
}

export function OrderLine({
  line,
  locked,
  onDecrease,
  onIncrease,
  onEdit,
}: {
  line: LineItem;
  /** A completed order, or one of a closed day, can be read, not changed. */
  locked: boolean;
  onDecrease: () => void;
  onIncrease: () => void;
  onEdit: () => void;
}) {
  const upsizeNeedsQuantity =
    line.quantity > 1 && line.freeUpsizeCount >= line.quantity;
  const helpId = `decrement-help-${line.id}`;
  return (
    <article className="order-line">
      <div className="order-line-quantity">
        <Button
          aria-label={`Decrease ${line.productNameSnapshot} quantity`}
          aria-describedby={upsizeNeedsQuantity ? helpId : undefined}
          disabled={locked || upsizeNeedsQuantity}
          onClick={onDecrease}
        >
          −
        </Button>
        <output aria-label={`Quantity ${line.quantity}`}>{line.quantity}</output>
        <Button
          aria-label={`Increase ${line.productNameSnapshot} quantity`}
          disabled={locked}
          onClick={onIncrease}
        >
          +
        </Button>
        {upsizeNeedsQuantity && (
          <span id={helpId} className="sr-only">
            Reduce the free upsize count before reducing quantity.
          </span>
        )}
      </div>
      <div className="order-line-item">
        <div className="order-line-name">
          <h3>{line.productNameSnapshot}</h3>
          {!locked && <span aria-hidden="true">Edit</span>}
          <strong>{formatMoney(line.lineTotalCents)}</strong>
        </div>
        <p>
          {details(line).map((part, index) => (
            <Fragment key={index}>
              {index > 0 && '\u00a0· '}
              {part}
            </Fragment>
          ))}
        </p>
        {line.preferenceNote && <p>Note: {line.preferenceNote}</p>}
        {!locked && (
          <button
            type="button"
            aria-label={`Edit ${lineName(line)}`}
            onClick={onEdit}
          />
        )}
      </div>
    </article>
  );
}
