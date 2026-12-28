import type { RefObject } from 'react';
import type { Order } from '@coffee-shop/shared';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { formatMoney } from '../ui/format';
import { itemCount, SERVICE_TYPE_LABELS } from './orderText';

export function ParkedOrdersDialog({
  orders,
  orderIsOpen,
  busy,
  error,
  fallbackFocusRef,
  onClose,
  onResume,
}: {
  orders: Order[];
  orderIsOpen: boolean;
  busy: boolean;
  error: string | null;
  fallbackFocusRef: RefObject<HTMLElement | null>;
  onClose: () => void;
  onResume: (order: Order) => void;
}) {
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
                  {SERVICE_TYPE_LABELS[order.serviceType]} · {itemCount(order)}{' '}
                  · {formatMoney(order.totalCents)}
                </span>
              </div>
              <Button
                aria-label={`Resume order #${order.dayOrderNumber}`}
                disabled={orderIsOpen}
                busy={busy}
                onClick={() => onResume(order)}
              >
                Resume
              </Button>
            </li>
          ))}
        </ul>
      )}
    </Dialog>
  );
}
