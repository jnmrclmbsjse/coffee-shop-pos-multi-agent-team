import type { RefObject } from 'react';
import {
  OrderStatus,
  ServiceType,
  type LineItem,
  type Order,
} from '@coffee-shop/shared';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { formatMoney } from '../ui/format';
import { OrderLine } from './OrderLine';
import { deduction, SERVICE_TYPE_LABELS } from './orderText';

export function OrderPanel({
  order,
  isVoid,
  busy,
  headingRef,
  customerName,
  serviceType,
  parkedCount,
  onCustomerNameChange,
  onCustomerNameSave,
  onServiceTypeChange,
  onDecrease,
  onIncrease,
  onEdit,
  onShowParked,
  onPark,
  onCharge,
  onReview,
  onStartNew,
}: {
  order: Order | null;
  isVoid: boolean;
  busy: boolean;
  headingRef: RefObject<HTMLHeadingElement | null>;
  customerName: string;
  serviceType: ServiceType;
  parkedCount: number;
  onCustomerNameChange: (name: string) => void;
  onCustomerNameSave: () => void;
  onServiceTypeChange: (serviceType: ServiceType) => void;
  onDecrease: (line: LineItem) => void;
  onIncrease: (line: LineItem) => void;
  onEdit: (line: LineItem) => void;
  onShowParked: () => void;
  onPark: () => void;
  onCharge: () => void;
  onReview: () => void;
  onStartNew: () => void;
}) {
  const completed = order?.status === OrderStatus.COMPLETED;
  const lines = order?.lines ?? [];
  const hasReduction =
    order !== null && (order.freeUpsizeCents > 0 || order.discountCents > 0);

  return (
    <aside className="take-order-current" aria-labelledby="current-order-title">
      <header className="current-order-header">
        <div>
          <h2 id="current-order-title" ref={headingRef} tabIndex={-1}>
            {order ? `Order #${order.dayOrderNumber}` : 'New order'}
          </h2>
          {completed && (
            <Badge tone={isVoid ? 'danger' : 'success'}>
              {isVoid ? 'Void' : 'Completed'}
            </Badge>
          )}
          <p>
            Cashier:{' '}
            {order
              ? (order.cashierNameSnapshot ?? 'No cashier')
              : 'Set on first item'}
          </p>
        </div>
        <Button
          disabled={parkedCount === 0}
          aria-haspopup="dialog"
          onClick={onShowParked}
        >
          Parked ({parkedCount})
        </Button>
      </header>

      <div className="current-order-details">
        <input
          className="ui-control"
          aria-label="Customer name (optional)"
          placeholder="Customer name"
          value={customerName}
          maxLength={255}
          disabled={completed}
          onChange={(event) => onCustomerNameChange(event.target.value)}
          onBlur={onCustomerNameSave}
        />
        <div
          className="order-service-type"
          role="group"
          aria-label="Order type"
        >
          {Object.values(ServiceType).map((option) => (
            <Button
              key={option}
              aria-pressed={serviceType === option}
              disabled={completed}
              onClick={() => onServiceTypeChange(option)}
            >
              {SERVICE_TYPE_LABELS[option]}
            </Button>
          ))}
        </div>
      </div>

      <div className="current-order-lines">
        {lines.length === 0 ? (
          <div className="take-order-empty">
            <strong>Order is empty</strong>
            <span>Choose a product size to begin.</span>
          </div>
        ) : (
          lines.map((line) => (
            <OrderLine
              key={line.id}
              line={line}
              busy={busy}
              locked={completed}
              onDecrease={() => onDecrease(line)}
              onIncrease={() => onIncrease(line)}
              onEdit={() => onEdit(line)}
            />
          ))
        )}
      </div>

      <dl className="current-order-totals" aria-live="polite">
        {hasReduction && (
          <>
            <div>
              <dt>Subtotal</dt>
              <dd>{formatMoney(order.subtotalCents)}</dd>
            </div>
            <div>
              <dt>Free upsize</dt>
              <dd>{deduction(order.freeUpsizeCents)}</dd>
            </div>
            <div>
              <dt>Discounts</dt>
              <dd>{deduction(order.discountCents)}</dd>
            </div>
          </>
        )}
        <div className="is-due">
          <dt>Amount due</dt>
          <dd>{formatMoney(order?.totalCents ?? 0)}</dd>
        </div>
      </dl>

      <div
        className={`current-order-actions${completed || !order ? ' is-even' : ''}`}
      >
        {completed ? (
          <>
            <Button large onClick={onReview}>
              Review completed order
            </Button>
            <Button large kind="primary" onClick={onStartNew}>
              Start new order
            </Button>
          </>
        ) : (
          <>
            <Button large busy={busy} onClick={onPark}>
              {order ? 'Park' : 'Discard empty order'}
            </Button>
            <Button
              large
              kind="primary"
              busy={busy}
              disabled={lines.length === 0}
              onClick={onCharge}
            >
              Charge {formatMoney(order?.totalCents ?? 0)}
            </Button>
          </>
        )}
      </div>
    </aside>
  );
}
