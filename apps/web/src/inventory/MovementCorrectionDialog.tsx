import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type RefObject,
} from 'react';
import {
  largestMovementAmount,
  MovementType,
  type InventoryStaffOption,
  type StockMovementListItem,
} from '@coffee-shop/shared';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { Field } from '../ui/Field';
import { InventoryApiError, correctStockMovement } from './api';
import {
  amountUnit,
  amountWords,
  savedAmountWords,
  unitWord,
  type MeasuredItem,
} from './delivery-words';
import {
  errorMessages,
  isAlreadySaved,
  isRefused,
  useSaveId,
} from './saving';

export const MOVEMENT_LABELS: Record<MovementType, string> = {
  [MovementType.DELIVERY]: 'Delivery',
  [MovementType.WASTAGE]: 'Wastage',
};

/**
 * `2 cases of 12 cartons`. Written by the forms, so it can be out of date after
 * a correction.
 */
const PACK_WORDS =
  /\b\d[\d,]* [^\s,][^,]{0,39}? of \d[\d,]*(?: (?:ml|g)\b| [^\s,\d]+(?=,|$))?/;

/** Why the list behind the window must load again. */
export type CorrectionOutcome =
  | 'saved'
  | 'alreadySaved'
  | 'alreadyCorrected'
  | 'dayClosed'
  | 'unconfirmed';

export function MovementCorrectionDialog<Item extends { id: string }>({
  movement,
  items,
  staff,
  defaultCorrectedBy = '',
  movementLabel,
  itemLabel,
  measuredItem,
  returnFocusRef,
  onCancel,
  onDone,
}: {
  movement: StockMovementListItem;
  items: Item[];
  /** Leave out when the server names the person from the login. */
  staff?: InventoryStaffOption[];
  defaultCorrectedBy?: string;
  /** The item of the entry, with its size. */
  movementLabel: string;
  itemLabel: (item: Item) => string;
  /** Undefined for an item that the page does not know. */
  measuredItem: (itemId: string) => MeasuredItem | undefined;
  returnFocusRef: RefObject<HTMLElement | null>;
  onCancel: () => void;
  onDone: (outcome: CorrectionOutcome) => void;
}) {
  const [itemId, setItemId] = useState(movement.inventoryItemId);
  const [type, setType] = useState(movement.type);
  const [quantity, setQuantity] = useState(String(movement.quantity));
  const [reason, setReason] = useState(movement.reason ?? '');
  const [correctedBy, setCorrectedBy] = useState(defaultCorrectedBy);
  const [quantityError, setQuantityError] = useState('');
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const saveId = useSaveId();
  const formErrorRef = useRef<HTMLParagraphElement>(null);
  const busy = saving || leaving;
  // The entry can be in ml while its item is counted in cartons.
  const oldItem = measuredItem(movement.inventoryItemId);
  const oldUnit = amountUnit(movement.baseUnit, oldItem?.unit);
  const isSameItem = itemId === movement.inventoryItemId;
  const baseUnit = isSameItem ? movement.baseUnit : null;
  const unit = isSameItem ? oldUnit : measuredItem(itemId)?.unit;
  const inItems =
    baseUnit && Number(quantity) > 0
      ? savedAmountWords(Number(quantity), baseUnit, oldItem)
      : '';
  const packWords = PACK_WORDS.exec(reason)?.[0];
  const packWordsAreOld =
    packWords !== undefined &&
    reason === movement.reason &&
    quantity !== String(movement.quantity);
  const originalIsListed = items.some(
    (item) => item.id === movement.inventoryItemId,
  );

  // The fields scroll, so the error can be out of sight.
  useEffect(() => {
    formErrorRef.current?.scrollIntoView?.({ block: 'nearest' });
  }, [formError]);

  function changeItem(nextId: string) {
    setItemId(nextId);
    // 24,000 ml must not turn into 24,000 pieces of the other item.
    if (movement.baseUnit) {
      setQuantity(
        nextId === movement.inventoryItemId ? String(movement.quantity) : '',
      );
    }
  }

  function leave() {
    if (saveId.pending() === null) return onCancel();
    // The list must load again before it can show what was saved.
    setLeaving(true);
    onDone('unconfirmed');
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setQuantityError('');
    setFormError('');
    const amount = Number(quantity);
    if (quantity === '' || !Number.isInteger(amount) || amount < 0) {
      setQuantityError('Enter a whole number, zero or more.');
      return;
    }
    if (amount > largestMovementAmount(baseUnit)) {
      setQuantityError('This is too large. Check the number.');
      return;
    }
    if (
      itemId === movement.inventoryItemId &&
      type === movement.type &&
      amount === movement.quantity &&
      reason.trim() === (movement.reason ?? '')
    ) {
      setFormError('Nothing is different yet. Change a value, or cancel.');
      return;
    }

    const isRetry = saveId.pending() !== null;
    setSaving(true);
    try {
      await correctStockMovement(movement.id, {
        clientGeneratedId: saveId.current(),
        inventoryItemId: itemId,
        type,
        quantity: amount,
        ...(baseUnit ? { baseUnit } : {}),
        recordedByStaffMemberId: correctedBy || null,
        reason: reason.trim() || null,
      });
      onDone('saved');
    } catch (error) {
      if (isAlreadySaved(error)) return onDone('alreadySaved');
      if (error instanceof InventoryApiError) {
        if (error.reason === 'ALREADY_CORRECTED') {
          return onDone('alreadyCorrected');
        }
        if (error.status === 409) return onDone('dayClosed');
      }
      if (isRefused(error) && !isRetry) saveId.renew();
      setFormError(
        error instanceof InventoryApiError && error.status === 400
          ? 'These values were not saved. The item or the staff member may be switched off. Choose another one and save again.'
          : errorMessages(
              error,
              'We could not confirm that the correction was saved. Your changes are still here. Save again: it will not be saved twice.',
            ).join(' '),
      );
      setSaving(false);
    }
  }

  return (
    <Dialog
      title="Fix this entry"
      description={`You are fixing: ${MOVEMENT_LABELS[movement.type]}, ${movementLabel}, ${savedAmountWords(movement.quantity, movement.baseUnit, oldItem)}. The old entry stays in the list, but only the new one is used.`}
      busy={busy}
      returnFocusRef={returnFocusRef}
      onClose={leave}
      onSubmit={save}
      actions={
        <>
          <Button disabled={saving} busy={leaving} onClick={leave}>
            {leaving ? 'Checking the list…' : 'Cancel'}
          </Button>
          <Button
            kind="primary"
            type="submit"
            disabled={leaving}
            busy={saving}
          >
            {saving ? 'Saving…' : 'Save correction'}
          </Button>
        </>
      }
    >
      {formError && (
        <p
          className="staff-inventory-message error"
          role="alert"
          ref={formErrorRef}
        >
          {formError}
        </p>
      )}
      <Field label="Item" required>
        {(control) => (
          <select
            {...control}
            value={itemId}
            disabled={busy}
            onChange={(event) => changeItem(event.target.value)}
          >
            {!originalIsListed && (
              <option value={movement.inventoryItemId}>
                {movementLabel}
              </option>
            )}
            {items.map((item) => (
              <option key={item.id} value={item.id}>
                {itemLabel(item)}
              </option>
            ))}
          </select>
        )}
      </Field>
      <Field label="Type" required>
        {(control) => (
          <select
            {...control}
            value={type}
            disabled={busy}
            onChange={(event) => setType(event.target.value as MovementType)}
          >
            {Object.entries(MOVEMENT_LABELS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        )}
      </Field>
      <Field
        label={unit ? `Total amount (${unitWord(unit)})` : 'Total amount'}
        required
        help={`${inItems && inItems !== amountWords(Number(quantity), unit) ? `This is ${inItems}. ` : ''}If this entry is a mistake, enter 0.`}
        error={quantityError}
      >
        {(control) => (
          <input
            {...control}
            type="number"
            inputMode="numeric"
            min="0"
            step="1"
            value={quantity}
            disabled={busy}
            onChange={(event) => setQuantity(event.target.value)}
          />
        )}
      </Field>
      <Field
        label="Reason (optional)"
        help={
          packWordsAreOld &&
          `This still says “${packWords}”. Change it if that is not right.`
        }
      >
        {(control) => (
          <input
            {...control}
            type="text"
            maxLength={120}
            value={reason}
            disabled={busy}
            onChange={(event) => setReason(event.target.value)}
          />
        )}
      </Field>
      {staff && (
        <Field label="Corrected by (optional)">
          {(control) => (
            <select
              {...control}
              value={correctedBy}
              disabled={busy}
              onChange={(event) => setCorrectedBy(event.target.value)}
            >
              <option value="">Not given</option>
              {staff.map((person) => (
                <option key={person.id} value={person.id}>
                  {person.displayName}
                </option>
              ))}
            </select>
          )}
        </Field>
      )}
    </Dialog>
  );
}
