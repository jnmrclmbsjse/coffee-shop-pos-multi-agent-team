import { useEffect, useRef, useState, type RefObject } from 'react';
import { OrderStatus, type Order } from '@coffee-shop/shared';
import { Button } from '../ui/Button';
import { formatMoney } from '../ui/format';
import { useIsSlow } from './OrderPanel';
import { itemCount } from './orderText';

/** Null until the browser has looked. */
function useIsInView(
  ref: RefObject<HTMLElement | null>,
  onChange: (isInView: boolean) => void,
): boolean | null {
  const [isInView, setIsInView] = useState<boolean | null>(null);
  const onChangeRef = useRef(onChange);
  useEffect(() => {
    onChangeRef.current = onChange;
  });
  useEffect(() => {
    const target = ref.current;
    if (!target) return;
    // Not all of it: a part of a pixel can stay outside the screen.
    const observer = new IntersectionObserver(
      (entries) => {
        const isNowInView = entries.at(-1)!.intersectionRatio >= 0.9;
        onChangeRef.current(isNowInView);
        setIsInView(isNowInView);
      },
      { threshold: 0.9 },
    );
    observer.observe(target);
    return () => observer.disconnect();
  }, [ref]);
  return isInView;
}

/**
 * A phone has the order below all products. While Park and Charge are out of
 * sight, this bar takes their place. It is as high as they are, so it covers
 * them until they are whole, and nothing jumps when it goes.
 *
 * It is there before the first item too. If it came with that item, it would
 * cover the size that was tapped, and take the next tap.
 *
 * With no order open it leads to the parked orders, which are down there too.
 *
 * It is not a live region: the amount due in the order is, and says each change.
 */
export function OrderBar({
  order,
  isVoid,
  parkedCount,
  actionsRef,
  isAdding,
  isSaving,
  onShowOrder,
  onShowParked,
  onFocusLost,
}: {
  order: Order | null;
  /** A voided order keeps the status Completed. */
  isVoid: boolean;
  parkedCount: number;
  /** The row with Park and Charge. */
  actionsRef: RefObject<HTMLElement | null>;
  /** The first item is still being saved. */
  isAdding: boolean;
  /** A change to the items has no answer yet. */
  isSaving: boolean;
  onShowOrder: () => void;
  onShowParked: () => void;
  /** The bar goes while one of its buttons has the focus. */
  onFocusLost: () => void;
}) {
  const barRef = useRef<HTMLDivElement>(null);
  const actionsAreInView = useIsInView(actionsRef, (areInView) => {
    if (areInView && barRef.current?.contains(document.activeElement)) {
      onFocusLost();
    }
  });
  const hasItems = order !== null && order.lines.length > 0;
  const addingIsSlow = useIsSlow(isAdding, 1_000);
  const savingIsSlow = useIsSlow(isSaving && hasItems, 2_000);

  const showsParked = order === null && !addingIsSlow && parkedCount > 0;

  if (actionsAreInView !== false) return null;
  return (
    <div ref={barRef} className="order-bar" role="group" aria-label="Current order">
      {hasItems ? (
        <>
          <p>
            <span>
              {order.status === OrderStatus.COMPLETED
                ? `Order #${order.dayOrderNumber} · ${isVoid ? 'Void' : 'Completed'}`
                : itemCount(order)}
              {savingIsSlow && ' · Saving…'}
            </span>
            <strong>{formatMoney(order.totalCents)}</strong>
          </p>
          <Button large kind="primary" onClick={onShowOrder}>
            View order
          </Button>
        </>
      ) : showsParked ? (
        <Button
          large
          className="is-whole-row"
          aria-haspopup="dialog"
          onClick={onShowParked}
        >
          Parked ({parkedCount})
        </Button>
      ) : (
        <p>{addingIsSlow ? <strong>Adding…</strong> : <span>No items yet</span>}</p>
      )}
    </div>
  );
}
