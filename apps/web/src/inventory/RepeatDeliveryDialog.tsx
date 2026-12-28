import type { RefObject } from 'react';
import type { StockMovementListItem } from '@coffee-shop/shared';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import {
  recordedTime,
  savedAmountWords,
  type MeasuredItem,
} from './delivery-words';
import './RepeatDeliveryDialog.css';

/** The answer after "Do not save", the close button or Esc. */
export function NotSavedMessage() {
  return (
    <div className="delivery-not-saved" role="status">
      <strong>Not saved.</strong>
      <p>What you typed is still in the form.</p>
    </div>
  );
}

/** Asked by the owner's page and by the POS, before a delivery is saved twice. */
export function RepeatDeliveryDialog({
  itemLabel,
  item,
  entered,
  repeats,
  error,
  saving,
  returnFocusRef,
  onCancel,
  onSave,
}: {
  itemLabel: string;
  item: MeasuredItem;
  /** The amount that the person is saving. */
  entered: string;
  repeats: StockMovementListItem[];
  error: string;
  saving: boolean;
  returnFocusRef?: RefObject<HTMLElement | null>;
  onCancel: () => void;
  onSave: () => void;
}) {
  return (
    <Dialog
      title="Is this the same delivery?"
      description={itemLabel}
      busy={saving}
      returnFocusRef={returnFocusRef}
      onClose={onCancel}
      actions={
        <>
          <Button busy={saving} onClick={onSave}>
            {saving ? 'Saving…' : 'Save as another delivery'}
          </Button>
          <Button kind="primary" disabled={saving} onClick={onCancel}>
            Do not save
          </Button>
        </>
      }
    >
      {error && (
        <p className="ui-field-error" role="alert">
          {error}
        </p>
      )}
      <ul className="delivery-repeats">
        {repeats.map((repeat) => (
          <li key={repeat.id}>
            This item already has a delivery of{' '}
            <strong>
              {savedAmountWords(repeat.quantity, repeat.baseUnit, item)}
            </strong>{' '}
            at{' '}
            {recordedTime(repeat)}
            {repeat.recordedByNameSnapshot
              ? ` by ${repeat.recordedByNameSnapshot}`
              : ', no name given'}
            .
          </li>
        ))}
      </ul>
      <p className="delivery-repeat-entered">
        You are saving <strong>{entered}</strong>. If it is the same delivery,
        do not save it again.
      </p>
    </Dialog>
  );
}
