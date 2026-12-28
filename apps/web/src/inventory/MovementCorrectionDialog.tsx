import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type RefObject,
} from 'react';
import { flushSync } from 'react-dom';
import {
  largestMovementAmount,
  MovementType,
  type InventoryStaffOption,
  type StockMovementListItem,
} from '@coffee-shop/shared';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { Field, focusFirstError } from '../ui/Field';
import { InventoryApiError, correctStockMovement } from './api';
import {
  LONGEST_REASON,
  amountUnit,
  amountWords,
  enteredWords,
  packOf,
  packWords,
  packsInReason,
  parseAmount,
  entryAmountWords,
  savedAmountWords,
  sizeOfOne,
  unitWord,
  type EntryPack,
  type MeasuredItem,
} from './delivery-words';
import {
  Choice,
  ENTER_BY_LABELS,
  NOT_A_SIZE,
  PackFields,
  type EnterBy,
} from './PackFields';
import {
  errorMessages,
  isAlreadySaved,
  isRefused,
  outOfDateMessage,
  useSaveId,
} from './saving';

export const MOVEMENT_LABELS: Record<MovementType, string> = {
  [MovementType.DELIVERY]: 'Delivery',
  [MovementType.WASTAGE]: 'Wastage',
};

/** A whole number of 0 or more, or null. 0 means that the entry is a mistake. */
const parseCount = (text: string) =>
  text.trim() !== '' && Number(text) === 0 ? 0 : parseAmount(text);

const MISTAKE_HELP = 'If this entry is a mistake, enter 0.';

const sizeText = (pack: EntryPack | null) =>
  pack?.size ? String(pack.size) : '';

const wholeText = (amount: number) =>
  Number.isInteger(amount) ? String(amount) : '';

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
  packsForEveryItem = false,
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
  /** Offers packs for an item without a pack size too, as the owner's form. */
  packsForEveryItem?: boolean;
  returnFocusRef: RefObject<HTMLElement | null>;
  onCancel: () => void;
  onDone: (outcome: CorrectionOutcome) => void;
}) {
  const oldItem = measuredItem(movement.inventoryItemId);
  const [savedPacks] = useState(() => packsInReason(movement, oldItem));
  const entered =
    savedPacks?.isExact && savedPacks.isFromForm && movement.quantity > 0
      ? { ...savedPacks, pack: savedPacks.pack! }
      : null;
  const oldPacks = {
    packs: entered ? String(entered.packs) : '',
    packSize: sizeText(packFor(movement.inventoryItemId)),
  };
  const [itemId, setItemId] = useState(movement.inventoryItemId);
  const [type, setType] = useState(movement.type);
  const [enterBy, setEnterBy] = useState<EnterBy>(entered ? 'packs' : 'total');
  const [packDraft, setPackDraft] = useState(oldPacks);
  const [quantity, setQuantity] = useState(String(movement.quantity));
  // Without the pack words, which are written again from the amount.
  const [reason, setReason] = useState(
    (entered ? entered.rest : movement.reason) ?? '',
  );
  const [correctedBy, setCorrectedBy] = useState(defaultCorrectedBy);
  const [errors, setErrors] = useState<{
    quantity?: string;
    packs?: string;
    packSize?: string;
    reason?: string;
  }>({});
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const saveId = useSaveId();
  const formErrorRef = useRef<HTMLParagraphElement>(null);
  const busy = saving || leaving;
  // The entry can be in ml while its item is counted in cartons.
  const oldUnit = amountUnit(movement.baseUnit, oldItem?.unit);
  const isSameItem = itemId === movement.inventoryItemId;
  const item = measuredItem(itemId);
  const totalBaseUnit = isSameItem ? (movement.baseUnit ?? null) : null;
  const unit = isSameItem ? oldUnit : item?.unit;
  const pack = packFor(itemId);
  const byPack = enterBy === 'packs' && pack !== null;
  const baseUnit = byPack ? pack.baseUnit : totalBaseUnit;
  const packs = parseCount(packDraft.packs);
  const packSize = parseAmount(packDraft.packSize);
  const packTotal =
    packs === 0
      ? 0
      : packs !== null && packSize !== null && pack
        ? packs * packSize * pack.sizeOfUnit
        : null;
  const amount = byPack ? packTotal : parseCount(quantity);
  const inItems =
    totalBaseUnit && Number(quantity) > 0
      ? savedAmountWords(Number(quantity), totalBaseUnit, oldItem)
      : '';
  const newReason = [wordsOfPacks(), reason.trim()].filter(Boolean).join(', ');
  // In the reason as it is now. A note that was there before stays as it is.
  const typedPacks = packsInReason(
    { reason, quantity: amount ?? 0, baseUnit },
    item,
    [item?.packName, oldItem?.packName],
  );
  const reasonPacks =
    typedPacks && entered?.rest.includes(typedPacks.words) ? null : typedPacks;
  const isContradiction =
    reasonPacks !== null &&
    Boolean(amount) &&
    !reasonPacks.isExact &&
    // Words in an unknown unit can only be compared with the old amount.
    (reasonPacks.pack !== null || amount !== movement.quantity);
  const originalIsListed = items.some(
    (item) => item.id === movement.inventoryItemId,
  );

  // The fields scroll, so the error can be out of sight.
  useEffect(() => {
    formErrorRef.current?.scrollIntoView?.({ block: 'nearest' });
  }, [formError]);

  function packFor(id: string): EntryPack | null {
    const known = measuredItem(id);
    if (id === movement.inventoryItemId) {
      if (entered) return entered.pack;
      const saved = packOf(known) ?? savedPacks?.pack;
      if (saved) return saved;
    }
    const isOld = id === movement.inventoryItemId;
    return (
      packOf(known) ??
      (packsForEveryItem
        ? {
            packName: null,
            baseUnit: (isOld && movement.baseUnit) || null,
            size: 0,
            sizeUnit: isOld
              ? amountUnit(movement.baseUnit, known?.unit)
              : known?.unit,
            sizeOfUnit: 1,
            isOneItem: false,
          }
        : null)
    );
  }

  /** The pack words that are true for the new amount. */
  function wordsOfPacks(): string {
    if (!byPack) {
      return isSameItem && entered && amount === movement.quantity
        ? entered.words
        : '';
    }
    if (!packs || packSize === null) return '';
    return isSameItem &&
      packs === entered?.packs &&
      packSize === entered.pack.size
      ? entered.words
      : packWords(packs, packSize, pack);
  }

  function changeItem(nextId: string) {
    setItemId(nextId);
    setErrors({});
    if (nextId === movement.inventoryItemId) {
      setPackDraft(oldPacks);
      if (entered) setEnterBy('packs');
      if (entered || byPack || movement.baseUnit) {
        setQuantity(String(movement.quantity));
      }
      return;
    }
    // 2 cases of one item are not 2 of the next.
    setPackDraft({ packs: '', packSize: sizeText(packFor(nextId)) });
    // 24,000 ml must not turn into 24,000 pieces of the other item.
    if (movement.baseUnit || byPack) setQuantity('');
  }

  /** Keeps the amount, when it is a whole number in the other way too. */
  function changeEnterBy(next: EnterBy) {
    if (!pack || next === enterBy) return;
    setEnterBy(next);
    setErrors({});
    const one =
      pack.baseUnit === totalBaseUnit
        ? 1
        : totalBaseUnit === null
          ? sizeOfOne(item)
          : null;
    if (next === 'total') {
      setQuantity(
        packTotal !== null && one !== null ? wholeText(packTotal / one) : '',
      );
      return;
    }
    const size = packSize ?? pack.size;
    setPackDraft({
      packs:
        amount !== null && one !== null
          ? wholeText((amount * one) / (size * pack.sizeOfUnit))
          : '',
      packSize: size ? String(size) : '',
    });
    // New pack words are written, so the ones in the reason must go.
    if (reasonPacks) setReason(reasonPacks.rest);
  }

  function findErrors(): typeof errors {
    const count = 'Enter a whole number, zero or more.';
    const found: typeof errors = {};
    if (byPack) {
      if (packs === null) found.packs = count;
      if (packSize === null && packs !== 0) found.packSize = NOT_A_SIZE;
    } else if (amount === null) found.quantity = count;
    if (amount !== null && amount > largestMovementAmount(baseUnit)) {
      found[byPack ? 'packs' : 'quantity'] =
        'This is too large. Check the number.';
    }
    if (newReason.length > LONGEST_REASON) found.reason = 'Make this shorter.';
    return found;
  }

  function leave() {
    if (saveId.pending() === null) return onCancel();
    // The list must load again before it can show what was saved.
    setLeaving(true);
    onDone('unconfirmed');
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError('');
    const found = findErrors();
    // At once, so that the keyboard of a tablet stays open.
    const form = event.currentTarget;
    flushSync(() => setErrors(found));
    if (amount === null || Object.keys(found).length > 0) {
      focusFirstError(form);
      return;
    }
    if (
      itemId === movement.inventoryItemId &&
      type === movement.type &&
      amount === movement.quantity &&
      newReason === (movement.reason ?? '')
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
        reason: newReason || null,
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
          ? (outOfDateMessage(error) ??
            'These values were not saved. The item or the staff member may be switched off. Choose another one and save again.')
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
      description={`You are fixing: ${MOVEMENT_LABELS[movement.type]}, ${movementLabel}, ${entered ? enteredWords(entered.packs, entered.pack.size, entered.pack, oldItem) : entryAmountWords(movement.quantity, movement.baseUnit, oldItem)}. The old entry stays in the list, but only the new one is used.`}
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
      {pack && (
        <Choice
          legend="Enter by"
          name="correction-enter-by"
          options={ENTER_BY_LABELS}
          value={enterBy}
          disabled={busy}
          onChange={changeEnterBy}
        />
      )}
      {byPack ? (
        <div className="correction-packs">
          <PackFields
            packName={pack.packName}
            unit={pack.sizeUnit}
            packs={packDraft.packs}
            packSize={packDraft.packSize}
            fewest={0}
            packsHelp={MISTAKE_HELP}
            errors={errors}
            disabled={busy}
            onChange={(patch) => {
              setPackDraft({ ...packDraft, ...patch });
              setErrors({
                ...errors,
                packSize: 'packSize' in patch ? undefined : errors.packSize,
                // Too large can be the fault of either field.
                packs: 'packs' in patch || packs ? undefined : errors.packs,
              });
            }}
          />
          <p aria-live="polite">
            {amount !== null && (
              <>
                This saves{' '}
                <strong>
                  {packs && packSize
                    ? enteredWords(packs, packSize, pack, item)
                    : savedAmountWords(0, pack.baseUnit, item)}
                </strong>
              </>
            )}
          </p>
        </div>
      ) : (
        <Field
          label={unit ? `Total amount (${unitWord(unit)})` : 'Total amount'}
          required
          help={`${inItems && inItems !== amountWords(Number(quantity), unit) ? `This is ${inItems}. ` : ''}${MISTAKE_HELP}`}
          error={errors.quantity}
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
              onChange={(event) => {
                setQuantity(event.target.value);
                setErrors({ ...errors, quantity: undefined });
              }}
            />
          )}
        </Field>
      )}
      {isContradiction && (
        <p className="correction-warning" role="status">
          {`The reason says “${reasonPacks.words}”, but the amount is ${savedAmountWords(amount!, baseUnit, item)}. ${
            byPack
              ? 'Check the amount, or change the reason.'
              : pack
                ? 'To fix the amount, choose Packs.'
                : 'Enter the total amount.'
          }`}
        </p>
      )}
      <Field label="Reason (optional)" error={errors.reason}>
        {(control) => (
          <input
            {...control}
            type="text"
            maxLength={120}
            value={reason}
            disabled={busy}
            onChange={(event) => {
              setReason(event.target.value);
              setErrors({ ...errors, reason: undefined });
            }}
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
