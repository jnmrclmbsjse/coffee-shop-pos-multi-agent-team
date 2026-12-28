import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  largestMovementAmount,
  MovementType,
  type InventoryItem,
  type StockMovementList,
  type StockMovementListItem,
} from '@coffee-shop/shared';
import { Notice } from '../catalog/components';
import { Button } from '../ui/Button';
import { Field } from '../ui/Field';
import { SearchSelect, type UnfinishedText } from '../ui/SearchSelect';
import { InventoryApiError, createStockMovement } from './api';
import {
  LONGEST_REASON,
  enteredWords,
  packOf,
  packWords,
  parseAmount,
  savedAmountWords,
  unitWord,
} from './delivery-words';
import { itemOptions, NO_ITEM, NOT_AN_ITEM } from './item-search';
import { MOVEMENT_LABELS } from './MovementCorrectionDialog';
import { NotSavedMessage, RepeatDeliveryDialog } from './RepeatDeliveryDialog';
import {
  errorMessages,
  isAlreadySaved,
  isOtherDayOpen,
  isRefused,
  outOfDateMessage,
  useSaveId,
  useTypedForDay,
} from './saving';

type EnterBy = 'packs' | 'total';

const ENTER_BY_LABELS: Record<EnterBy, string> = {
  packs: 'Packs',
  total: 'Total amount',
};

const REASON_MAX_LENGTH = 80;
const NOT_AN_AMOUNT = 'Enter 1 or more.';
const TOO_LARGE = 'This is too large. Check the numbers.';

type Message =
  | { tone: 'error'; title: string }
  | { tone: 'saved'; title: string; text: string }
  | { tone: 'notSaved' };

type FieldErrors = Partial<Record<'item' | 'amount' | 'packs' | 'packSize' | 'reason', string>>;

const EMPTY_DRAFT = {
  itemId: '',
  type: MovementType.DELIVERY,
  amount: '',
  packs: '',
  packSize: '',
  reason: '',
};

export function Choice<Value extends string>({
  legend,
  name,
  options,
  value,
  disabled = false,
  onChange,
}: {
  legend: string;
  name: string;
  options: Record<Value, string>;
  value: Value;
  disabled?: boolean;
  onChange: (value: Value) => void;
}) {
  return (
    <fieldset className="delivery-choice">
      <legend>{legend}</legend>
      <div>
        {(Object.entries(options) as [Value, string][]).map(([key, label]) => (
          <label key={key}>
            <input
              type="radio"
              name={name}
              value={key}
              checked={value === key}
              disabled={disabled}
              onChange={() => onChange(key)}
            />
            {label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export function DeliveryForm({
  items,
  itemLabel,
  businessDate,
  onSaved,
  onReload,
  onDayClosed,
}: {
  items: InventoryItem[];
  itemLabel: (item: InventoryItem) => string;
  /** The open day on the page. */
  businessDate: string | null;
  onSaved: (movement: StockMovementListItem) => void;
  /** Null when the open day could not be loaded. */
  onReload: () => Promise<StockMovementList | null>;
  onDayClosed: () => Promise<void>;
}) {
  const [draft, setDraft] = useState(EMPTY_DRAFT);
  const [enterBy, setEnterBy] = useState<EnterBy>('packs');
  const [errors, setErrors] = useState<FieldErrors>({});
  const [message, setMessage] = useState<Message | null>(null);
  /** What was typed for the item is not a choice yet. */
  const [itemText, setItemText] = useState<UnfinishedText>(null);
  const [saving, setSaving] = useState(false);
  const [repeats, setRepeats] = useState<StockMovementListItem[] | null>(null);
  // Set while an earlier try may have been saved without an answer.
  const unconfirmed = useRef(false);
  const saveId = useSaveId();
  const typedFor = useTypedForDay(businessDate);
  const itemRef = useRef<HTMLInputElement>(null);
  const messageRef = useRef<HTMLDivElement>(null);

  // On a phone it can be under the menu or off the screen.
  useEffect(() => {
    messageRef.current?.scrollIntoView?.({ block: 'nearest' });
  }, [message, repeats]);

  const options = itemOptions(items, itemLabel);
  const item = items.find(({ id }) => id === draft.itemId);
  // Only the size of a pack tells what the packs are in.
  const pack = enterBy === 'packs' ? packOf(item) : null;
  const packUnit = pack?.sizeUnit ?? item?.unit;
  const packs = parseAmount(draft.packs);
  const packSize = parseAmount(draft.packSize);
  const total =
    enterBy === 'total'
      ? parseAmount(draft.amount)
      : packs !== null && packSize !== null
        ? packs * packSize * (pack?.sizeOfUnit ?? 1)
        : null;
  const amount =
    total === null ? '' : savedAmountWords(total, pack?.baseUnit, item);
  const entered =
    total !== null && enterBy === 'packs'
      ? enteredWords(packs!, packSize!, pack, item)
      : amount;
  const reason = [
    total !== null && enterBy === 'packs' && packWords(packs!, packSize!, pack),
    draft.reason.trim(),
  ]
    .filter(Boolean)
    .join(', ');
  const kind = MOVEMENT_LABELS[draft.type].toLowerCase();

  function change(patch: Partial<typeof EMPTY_DRAFT>) {
    // Disabled fields would lose the focus, and what is sent must not change.
    if (saving) return;
    const next = { ...draft, ...patch };
    typedFor.typed(next);
    setDraft(next);
    setErrors({});
    setMessage(null);
  }

  function changeItem(itemId: string) {
    const next = packOf(items.find(({ id }) => id === itemId));
    let { packSize: size } = draft;
    if (next) {
      size = String(next.size);
      if (!saving) setEnterBy('packs');
    }
    else if (packOf(item)) size = '';
    change({ itemId, packSize: size });
  }

  function findErrors(): FieldErrors {
    const found: FieldErrors = {};
    if (itemText) found.item = NOT_AN_ITEM;
    else if (!item) found.item = 'Choose an item.';
    if (enterBy === 'packs') {
      if (packs === null) found.packs = NOT_AN_AMOUNT;
      if (packSize === null) found.packSize = NOT_AN_AMOUNT;
    } else if (total === null) found.amount = NOT_AN_AMOUNT;
    if (total !== null && total > largestMovementAmount(pack?.baseUnit)) {
      found[enterBy === 'packs' ? 'packSize' : 'amount'] = TOO_LARGE;
    }
    if (reason.length > LONGEST_REASON) {
      found.reason = 'Make this shorter.';
    }
    return found;
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    const found = findErrors();
    setErrors(found);
    setMessage(null);
    if (Object.keys(found).length === 0) void save([]);
    else if (found.item) itemRef.current?.focus();
  }

  async function save(seenDeliveryIds: string[]) {
    if (!item || total === null) return;
    setSaving(true);
    setMessage(null);
    try {
      const saved = await createStockMovement({
        clientGeneratedId: saveId.current(),
        inventoryItemId: item.id,
        type: draft.type,
        quantity: total,
        ...(pack ? { baseUnit: pack.baseUnit } : {}),
        reason: reason || null,
        seenDeliveryIds,
        businessDate: typedFor.current(),
      });
      saveId.renew();
      typedFor.forget();
      unconfirmed.current = false;
      setRepeats(null);
      setDraft({ ...EMPTY_DRAFT, type: draft.type });
      setMessage({
        tone: 'saved',
        title: `${MOVEMENT_LABELS[draft.type]} saved`,
        text: `${amount} of ${itemLabel(item)}. You can record the next one.`,
      });
      onSaved(saved);
      // The next line of the receipt starts with its item. The message stays in
      // view.
      requestAnimationFrame(() =>
        itemRef.current?.focus({ preventScroll: true }),
      );
    } catch (error) {
      await handleFailure(error);
    } finally {
      setSaving(false);
    }
  }

  function showError(title: string) {
    setMessage({ tone: 'error', title });
  }

  async function handleFailure(error: unknown) {
    if (isAlreadySaved(error)) {
      saveId.renew();
      unconfirmed.current = false;
      setRepeats(null);
      await onReload();
      showError(
        'An earlier try was saved. Look for it in the lists below. Your latest changes were not saved. Save this only if it is a separate entry.',
      );
      return;
    }
    if (error instanceof InventoryApiError && error.status === 409) {
      // The server looked for this save first, so no earlier try was saved.
      unconfirmed.current = false;
      if (error.repeats) {
        if (repeats) {
          showError('Another delivery was just recorded. Check the list again.');
        }
        setRepeats(error.repeats);
        return;
      }
      setRepeats(null);
      if (isOtherDayOpen(error)) {
        typedFor.remember(error.openBusinessDate);
        const list = await onReload();
        if (list?.businessDay.isOpen !== false) {
          showError(`This was not saved. ${error.message}`);
          return;
        }
      }
      await onDayClosed();
      return;
    }
    if (error instanceof InventoryApiError && error.status === 400) {
      setRepeats(null);
      showError(
        outOfDateMessage(error) ??
          'This was not saved. The item may be switched off. Choose another item and save again.',
      );
      return;
    }
    if (!isRefused(error)) unconfirmed.current = true;
    showError(
      errorMessages(
        error,
        `We could not confirm that this ${kind} was saved. Everything you typed is still here. Save again: it will not be saved twice.`,
      ).join(' '),
    );
  }

  async function doNotSave() {
    const mayBeSaved = unconfirmed.current;
    setRepeats(null);
    if (!mayBeSaved) {
      setMessage({ tone: 'notSaved' });
    }
    await onReload();
    if (mayBeSaved) {
      showError(
        'We do not know if this delivery was saved. Look for it in the list below before you save it again.',
      );
    }
  }

  return (
    <form className="delivery-form" noValidate onSubmit={submit}>
      <fieldset className="delivery-form-fields">
        <legend className="sr-only">New entry</legend>
        <Field
          label="Item"
          required
          error={errors.item ?? (itemText === 'left' && NOT_AN_ITEM)}
          className="is-wide"
        >
          {(control) => (
            <SearchSelect
              control={control}
              inputRef={itemRef}
              options={options}
              value={draft.itemId}
              placeholder="Choose an item"
              clearLabel="Clear item"
              noMatch={NO_ITEM}
              readOnly={saving}
              onChange={changeItem}
              onUnfinished={(text) => {
                setItemText(text);
                if (text === 'typing') change({});
              }}
            />
          )}
        </Field>
        <div className="delivery-choices is-wide">
          <Choice
            legend="Type"
            name="delivery-type"
            options={MOVEMENT_LABELS}
            value={draft.type}
            onChange={(type) => change({ type })}
          />
          <Choice
            legend="Enter by"
            name="delivery-enter-by"
            options={ENTER_BY_LABELS}
            value={enterBy}
            onChange={(value) => {
              if (!saving) setEnterBy(value);
              change({});
            }}
          />
        </div>
        {draft.type === MovementType.DELIVERY && (
          <p className="delivery-rule is-wide">
            Check that staff did not count these boxes in today&apos;s opening
            count. They would count twice.
          </p>
        )}
        {enterBy === 'packs' ? (
          <>
            <Field label="How many packs" required error={errors.packs}>
              {(control) => (
                <input
                  {...control}
                  type="number"
                  inputMode="numeric"
                  min="1"
                  step="1"
                  value={draft.packs}
                  onChange={(event) => change({ packs: event.target.value })}
                />
              )}
            </Field>
            <Field
              label={
                packUnit
                  ? `In one pack (${unitWord(packUnit)})`
                  : 'In one pack'
              }
              required
              error={errors.packSize}
            >
              {(control) => (
                <input
                  {...control}
                  type="number"
                  inputMode="numeric"
                  min="1"
                  step="1"
                  value={draft.packSize}
                  onChange={(event) => change({ packSize: event.target.value })}
                />
              )}
            </Field>
          </>
        ) : (
          <Field
            label={item ? `Amount (${unitWord(item.unit)})` : 'Amount'}
            required
            error={errors.amount}
            className="is-wide"
          >
            {(control) => (
              <input
                {...control}
                type="number"
                inputMode="numeric"
                min="1"
                step="1"
                value={draft.amount}
                onChange={(event) => change({ amount: event.target.value })}
              />
            )}
          </Field>
        )}
        <p className="delivery-total is-wide" aria-live="polite">
          {entered && (
            <>
              This saves <strong>{entered}</strong>
            </>
          )}
        </p>
        <Field
          label="Reason (optional)"
          className="is-wide"
          error={errors.reason}
        >
          {(control) => (
            <input
              {...control}
              type="text"
              maxLength={REASON_MAX_LENGTH}
              value={draft.reason}
              onChange={(event) => change({ reason: event.target.value })}
            />
          )}
        </Field>
      </fieldset>
      <div className="delivery-form-end">
        <Button kind="primary" type="submit" busy={saving}>
          {saving ? 'Saving…' : `Save ${kind}`}
        </Button>
      </div>
      {message && repeats === null && (
        <div className="delivery-message" ref={messageRef}>
          {message.tone === 'notSaved' ? (
            <NotSavedMessage />
          ) : (
            <Notice
              tone={message.tone === 'error' ? 'danger' : 'success'}
              title={message.title}
            >
              {message.tone === 'saved' && <p>{message.text}</p>}
            </Notice>
          )}
        </div>
      )}
      {repeats && item && (
        <RepeatDeliveryDialog
          itemLabel={itemLabel(item)}
          item={item}
          entered={entered}
          repeats={repeats}
          error={message?.tone === 'error' ? message.title : ''}
          saving={saving}
          onCancel={() => void doNotSave()}
          onSave={() => void save(repeats.map(({ id }) => id))}
        />
      )}
    </form>
  );
}
