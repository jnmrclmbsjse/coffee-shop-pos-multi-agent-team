import { useState, type FormEvent, type RefObject } from 'react';
import type { Order } from '@coffee-shop/shared';
import { getDeviceId } from '../auth/device';
import { bringIntoView, useSaveId } from '../saving/save-id';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { Field } from '../ui/Field';
import { useLeaveWarning } from '../ui/use-leave-warning';
import { gotNoAnswer, OrderCaptureApiError, removeParkedOrder } from './api';
import './order-dialogs.css';

/**
 * `refused`: the order can no longer be removed, so the list on the screen is
 * out of date. `unknown`: the person left before the server answered.
 */
export type RemoveOrderOutcome = 'removed' | 'refused' | 'unknown';

export function RemoveOrderDialog({
  order,
  fallbackFocusRef,
  onClose,
  onFinish,
}: {
  order: Pick<Order, 'clientGeneratedId' | 'dayOrderNumber'>;
  fallbackFocusRef?: RefObject<HTMLElement | null>;
  onClose: () => void;
  onFinish: (outcome: RemoveOrderOutcome, message: string) => void;
}) {
  const saveId = useSaveId();
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isRemoving, setIsRemoving] = useState(false);
  const [isUnsure, setIsUnsure] = useState(false);
  const label = `Order #${order.dayOrderNumber}`;
  useLeaveWarning(
    isRemoving || isUnsure,
    `${label} may not be removed yet. If you leave, check the parked orders. Leave this page?`,
  );

  async function remove(event: FormEvent) {
    event.preventDefault();
    const voidReason = reason.trim();
    if (!voidReason) {
      setReasonError('Enter a reason before removing the order.');
      return;
    }
    setIsRemoving(true);
    setError(null);
    try {
      await removeParkedOrder(order.clientGeneratedId, {
        clientGeneratedId: saveId.current(),
        deviceId: getDeviceId(),
        voidReason,
      });
      onFinish('removed', `${label} removed.`);
    } catch (failure) {
      if (gotNoAnswer(failure)) {
        setIsUnsure(true);
        setError(
          'We could not confirm that this order was removed. Tap Remove order again: it will not be removed twice.',
        );
        return;
      }
      const { status, message } = failure as OrderCaptureApiError;
      if (status === 404) {
        onFinish('refused', `${label} is no longer on the list.`);
      } else if (status === 409) {
        onFinish('refused', message);
      } else {
        setError(message);
      }
    } finally {
      setIsRemoving(false);
    }
  }

  const close = () => {
    if (isUnsure) {
      onFinish('unknown', `${label} may already be removed. Check the list.`);
    } else {
      onClose();
    }
  };

  return (
    <Dialog
      title={`Remove order #${order.dayOrderNumber}?`}
      description='This order has not been paid. It stays in the order history as "Removed, not paid".'
      busy={isRemoving}
      fallbackFocusRef={fallbackFocusRef}
      onClose={close}
      onSubmit={(event) => void remove(event)}
      actions={
        <>
          <Button busy={isRemoving} onClick={close}>
            Keep order
          </Button>
          <Button kind="danger" type="submit" busy={isRemoving}>
            {isRemoving ? 'Removing…' : 'Remove order'}
          </Button>
        </>
      }
    >
      <Field label="Reason" required error={reasonError}>
        {(control) => (
          <textarea
            {...control}
            rows={3}
            maxLength={255}
            value={reason}
            // A retry returns the first removal, with the reason sent then.
            readOnly={isRemoving || isUnsure}
            onChange={(event) => {
              setReason(event.target.value);
              setReasonError(null);
            }}
          />
        )}
      </Field>
      {error && (
        <p className="order-window-error" role="alert" ref={bringIntoView}>
          {error}
        </p>
      )}
    </Dialog>
  );
}
