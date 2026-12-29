import { useState, type RefObject } from 'react';
import { Link } from 'react-router-dom';
import type { Order } from '@coffee-shop/shared';
import { SERVICE_TYPE_LABELS } from '../orders/orderText';
import {
  RemoveOrderDialog,
  type RemoveOrderOutcome,
} from '../orders/RemoveOrderDialog';
import type { TakeOrderNavigation } from '../orders/TakeOrderPage';
import { Button, buttonClass } from '../ui/Button';
import { formatMoney, formatTime } from '../ui/format';

export type UnpaidOrder = Pick<
  Order,
  | 'clientGeneratedId'
  | 'dayOrderNumber'
  | 'customerName'
  | 'serviceType'
  | 'totalCents'
  | 'recordedAt'
>;

/** The orders that must be paid or removed before the day can close. */
export function UnpaidOrders({
  orders,
  headingRef,
  fallbackFocusRef,
  onRemoveFinish,
}: {
  orders: UnpaidOrder[];
  headingRef: RefObject<HTMLHeadingElement | null>;
  /** For when the last order, and this list with it, is gone. */
  fallbackFocusRef: RefObject<HTMLElement | null>;
  onRemoveFinish: (
    order: UnpaidOrder,
    outcome: RemoveOrderOutcome,
    message: string,
  ) => void;
}) {
  const [removing, setRemoving] = useState<UnpaidOrder | null>(null);

  return (
    <>
      {orders.length > 0 && (
        <section
          className="pos-panel close-unpaid"
          aria-labelledby="close-unpaid-title"
        >
          <div className="pos-panel-head">
            <h2 id="close-unpaid-title" ref={headingRef} tabIndex={-1}>
              Finish these orders first
            </h2>
            <p className="pos-help">
              Each order must be paid or removed before you can close the day.
              Do this before you count the cash.
            </p>
          </div>
          <ul>
            {orders.map((order) => {
              const navigation: TakeOrderNavigation = {
                resumeOrderId: order.clientGeneratedId,
                isFromCloseDay: true,
              };
              return (
                <li key={order.clientGeneratedId}>
                  <div>
                    <strong>
                      #{order.dayOrderNumber} ·{' '}
                      {order.customerName ?? 'Walk-in'}
                    </strong>
                    <span>
                      {SERVICE_TYPE_LABELS[order.serviceType]} ·{' '}
                      {formatMoney(order.totalCents)} · Started{' '}
                      {formatTime(order.recordedAt)}
                    </span>
                  </div>
                  <div className="close-unpaid-actions">
                    <Button
                      aria-label={`Remove order #${order.dayOrderNumber}`}
                      onClick={() => setRemoving(order)}
                    >
                      Remove order
                    </Button>
                    <Link
                      className={buttonClass('primary')}
                      to="/pos/order"
                      state={navigation}
                      aria-label={`Take payment for order #${order.dayOrderNumber}`}
                    >
                      Take payment
                    </Link>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}
      {removing && (
        <RemoveOrderDialog
          order={removing}
          fallbackFocusRef={fallbackFocusRef}
          onClose={() => setRemoving(null)}
          onFinish={(outcome, message) => {
            setRemoving(null);
            onRemoveFinish(removing, outcome, message);
          }}
        />
      )}
    </>
  );
}
