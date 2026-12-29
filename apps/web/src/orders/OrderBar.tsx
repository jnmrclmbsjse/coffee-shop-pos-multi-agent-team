import { useEffect, useState, type RefObject } from 'react';
import { OrderStatus, type Order } from '@coffee-shop/shared';
import { Button } from '../ui/Button';
import { formatMoney } from '../ui/format';
import { useIsSlow } from './OrderPanel';
import { itemCount } from './orderText';

/** Null until the browser has looked. */
function useIsInView(ref: RefObject<HTMLElement | null>): boolean | null {
  const [isInView, setIsInView] = useState<boolean | null>(null);
  useEffect(() => {
    // Not all of it: a part of a pixel can stay outside the screen.
    const observer = new IntersectionObserver(
      (entries) => setIsInView(entries.at(-1)!.intersectionRatio >= 0.9),
      { threshold: 0.9 },
    );
    observer.observe(ref.current!);
    return () => observer.disconnect();
  }, [ref]);
  return isInView;
}

/**
 * A phone has the order below all products. While Park and Charge are out of
 * sight, this bar takes their place. It is as high as they are, so it covers
 * them until they are whole, and nothing jumps when it goes.
 *
 * It is not a live region: the amount due in the order is, and says each change.
 */
export function OrderBar({
  order,
  actionsRef,
  isAdding,
  isSaving,
  onShowOrder,
}: {
  order: Order | null;
  /** The row with Park and Charge. */
  actionsRef: RefObject<HTMLElement | null>;
  /** The first item is still being saved. */
  isAdding: boolean;
  /** A change to the items has no answer yet. */
  isSaving: boolean;
  onShowOrder: () => void;
}) {
  const actionsAreInView = useIsInView(actionsRef);
  const hasItems = order !== null && order.lines.length > 0;
  const addingIsSlow = useIsSlow(isAdding, 1_000);
  const savingIsSlow = useIsSlow(isSaving && hasItems, 2_000);

  if (actionsAreInView !== false || !(hasItems || addingIsSlow)) return null;
  return (
    <div className="order-bar" role="group" aria-label="Current order">
      {hasItems ? (
        <>
          <p>
            <span>
              {order.status === OrderStatus.COMPLETED
                ? `Order #${order.dayOrderNumber} · Completed`
                : itemCount(order)}
              {savingIsSlow && ' · Saving…'}
            </span>
            <strong>{formatMoney(order.totalCents)}</strong>
          </p>
          <Button large kind="primary" onClick={onShowOrder}>
            View order
          </Button>
        </>
      ) : (
        <p>
          <strong>Adding…</strong>
        </p>
      )}
    </div>
  );
}
