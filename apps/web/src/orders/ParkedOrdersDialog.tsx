import { useRef, useState, type RefObject } from 'react';
import type { Order } from '@coffee-shop/shared';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { formatMoney } from '../ui/format';
import { itemCount, SERVICE_TYPE_LABELS } from './orderText';
import { RemoveOrderDialog, type RemoveOrderOutcome } from './RemoveOrderDialog';

export function ParkedOrdersDialog({
  orders,
  orderIsOpen,
  busy,
  error,
  fallbackFocusRef,
  onClose,
  onResume,
  onRemoveFinish,
}: {
  orders: Order[];
  orderIsOpen: boolean;
  busy: boolean;
  error: string | null;
  fallbackFocusRef: RefObject<HTMLElement | null>;
  onClose: () => void;
  onResume: (order: Order) => void;
  onRemoveFinish: (order: Order, outcome: RemoveOrderOutcome) => void;
}) {
  const [removing, setRemoving] = useState<Order | null>(null);
  const [removal, setRemoval] = useState<{
    outcome: RemoveOrderOutcome;
    message: string;
  } | null>(null);
  // Removing an order takes its own button away.
  const listRef = useRef<HTMLDivElement>(null);

  return (
    <Dialog
      title="Parked orders"
      description={
        orderIsOpen
          ? 'Park the current order before resuming another.'
          : undefined
      }
      busy={busy}
      fallbackFocusRef={fallbackFocusRef}
      onClose={onClose}
    >
      {error && (
        <p className="order-window-error" role="alert">
          {error}
        </p>
      )}
      <div aria-live="polite" aria-atomic="true">
        {removal && !removing && (
          <p
            className={
              removal.outcome === 'removed'
                ? 'order-window-note'
                : 'order-window-error'
            }
          >
            {removal.message}
          </p>
        )}
      </div>
      <div className="parked-orders-list" ref={listRef} tabIndex={-1}>
        {orders.length === 0 ? (
          <p className="parked-orders-empty">No parked orders.</p>
        ) : (
          <ul className="parked-orders">
            {orders.map((order) => (
              <li key={order.id}>
                <div>
                  <strong>
                    #{order.dayOrderNumber} · {order.customerName ?? 'Walk-in'}
                  </strong>
                  <span>
                    {SERVICE_TYPE_LABELS[order.serviceType]} ·{' '}
                    {itemCount(order)} · {formatMoney(order.totalCents)}
                  </span>
                </div>
                <div className="parked-order-actions">
                  <Button
                    aria-label={`Remove order #${order.dayOrderNumber}`}
                    busy={busy}
                    onClick={() => setRemoving(order)}
                  >
                    Remove
                  </Button>
                  <Button
                    aria-label={`Resume order #${order.dayOrderNumber}`}
                    disabled={orderIsOpen}
                    busy={busy}
                    onClick={() => onResume(order)}
                  >
                    Resume
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
      {removing && (
        <RemoveOrderDialog
          order={removing}
          fallbackFocusRef={listRef}
          onClose={() => setRemoving(null)}
          onFinish={(outcome, message) => {
            setRemoval({ outcome, message });
            setRemoving(null);
            onRemoveFinish(removing, outcome);
          }}
        />
      )}
    </Dialog>
  );
}
