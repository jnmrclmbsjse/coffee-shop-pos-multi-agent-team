import {
  useEffect,
  useRef,
  useState,
  type MouseEventHandler,
  type RefObject,
} from 'react';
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

/** Brings an added or changed line into view, without moving the page. */
function useShowChangedLine(order: Order | null) {
  const linesRef = useRef<HTMLDivElement>(null);
  const previousRef = useRef<Order | null>(null);
  useEffect(() => {
    const previous = previousRef.current;
    previousRef.current = order;
    if (!order || previous?.id !== order.id) return;
    const changed = order.lines.findIndex((line) => {
      const before = previous.lines.find(({ id }) => id === line.id);
      return JSON.stringify(before) !== JSON.stringify(line);
    });
    const list = linesRef.current;
    const row = list?.children[changed];
    if (!list || !row) return;
    const frame = list.getBoundingClientRect();
    const box = row.getBoundingClientRect();
    if (box.top < frame.top || box.height > frame.height) {
      list.scrollTop += box.top - frame.top;
    } else if (box.bottom > frame.bottom) {
      list.scrollTop += box.bottom - frame.bottom;
    }
  }, [order]);
  return linesRef;
}

/** Quick saves show nothing, so the text does not flash. */
export function useIsSlow(isWaiting: boolean, afterMs: number): boolean {
  const [isSlow, setIsSlow] = useState(false);
  useEffect(() => {
    if (!isWaiting) return;
    const timer = window.setTimeout(() => setIsSlow(true), afterMs);
    return () => {
      window.clearTimeout(timer);
      setIsSlow(false);
    };
  }, [isWaiting, afterMs]);
  return isSlow;
}

export function OrderPanel({
  order,
  isVoid,
  changesAreBlocked,
  busy,
  isAdding,
  isSaving,
  headingRef,
  actionsRef,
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
  onBackToProducts,
}: {
  order: Order | null;
  isVoid: boolean;
  /** The day is closed, a payment is checked, or a save has no answer. */
  changesAreBlocked: boolean;
  busy: boolean;
  /** The first item is still being saved. */
  isAdding: boolean;
  /** A change to the items has no answer yet. */
  isSaving: boolean;
  headingRef: RefObject<HTMLHeadingElement | null>;
  actionsRef: RefObject<HTMLDivElement | null>;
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
  onCharge: MouseEventHandler;
  onReview: () => void;
  onStartNew: () => void;
  /** Only on a phone, where the products are above the order. */
  onBackToProducts?: () => void;
}) {
  const completed = order?.status === OrderStatus.COMPLETED;
  const locked = completed || changesAreBlocked;
  const lines = order?.lines ?? [];
  const linesRef = useShowChangedLine(order);
  const addingIsSlow = useIsSlow(isAdding, 1_000);
  const savingIsSlow = useIsSlow(isSaving && lines.length > 0, 2_000);
  const hasReduction =
    order !== null && (order.freeUpsizeCents > 0 || order.discountCents > 0);

  return (
    <aside className="take-order-current" aria-labelledby="current-order-title">
      {onBackToProducts && (
        <Button className="back-to-products" onClick={onBackToProducts}>
          Back to products
        </Button>
      )}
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
          disabled={locked}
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
              disabled={locked}
              onClick={() => onServiceTypeChange(option)}
            >
              {SERVICE_TYPE_LABELS[option]}
            </Button>
          ))}
        </div>
      </div>

      <div className="current-order-lines" ref={linesRef}>
        {lines.length === 0 ? (
          <div className="take-order-empty" role="status">
            {addingIsSlow ? (
              <strong>Adding…</strong>
            ) : (
              <>
                <strong>Order is empty</strong>
                <span>Choose a product size to begin.</span>
              </>
            )}
          </div>
        ) : (
          lines.map((line) => (
            <OrderLine
              key={line.id}
              line={line}
              locked={locked}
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
          <dt>
            Amount due
            {savingIsSlow && (
              <span className="current-order-saving">Saving…</span>
            )}
          </dt>
          <dd>{formatMoney(order?.totalCents ?? 0)}</dd>
        </div>
      </dl>

      <div
        ref={actionsRef}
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
              disabled={lines.length === 0 || changesAreBlocked}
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
