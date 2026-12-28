import { useState, type RefObject } from 'react';
import {
  LineDiscountKind,
  LinePreference,
  type LineItem,
  type UpdateOrderLineInput,
} from '@coffee-shop/shared';
import { linePreferenceLabel } from '../reporting/orderHistoryFormat';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { Field } from '../ui/Field';
import { DISCOUNT_LABELS, lineName } from './orderText';

const NOTE_LIMIT = 255;

function sameChoices(one: LinePreference[], other: LinePreference[]): boolean {
  return (
    one.length === other.length && one.every((choice) => other.includes(choice))
  );
}

/** One window for everything on a line, sent as one save. */
export function EditItemDialog({
  line,
  busy,
  error,
  onTryAgain,
  isRetrying,
  fallbackFocusRef,
  onClose,
  onSave,
  onRemove,
}: {
  line: LineItem;
  busy: boolean;
  error: string | null;
  /** Set while nothing answers. The window stays until the server does. */
  onTryAgain?: () => void;
  isRetrying: boolean;
  fallbackFocusRef: RefObject<HTMLElement | null>;
  onClose: () => void;
  onSave: (changes: UpdateOrderLineInput) => void;
  onRemove: () => void;
}) {
  const [preferences, setPreferences] = useState(line.preferences);
  const [note, setNote] = useState(line.preferenceNote ?? '');
  const [discountKind, setDiscountKind] = useState(line.discountKind);
  const [freeUpsizeCount, setFreeUpsizeCount] = useState(line.freeUpsizeCount);
  const trimmedNote = note.trim();
  const noteTooLong = trimmedNote.length > NOTE_LIMIT;

  const save = () => {
    if (noteTooLong) return;
    const changes: UpdateOrderLineInput = {
      ...(!sameChoices(preferences, line.preferences) && { preferences }),
      ...(trimmedNote !== (line.preferenceNote ?? '') && {
        preferenceNote: trimmedNote || null,
      }),
      ...(discountKind !== line.discountKind && { discountKind }),
      ...(freeUpsizeCount !== line.freeUpsizeCount && { freeUpsizeCount }),
    };
    if (Object.keys(changes).length === 0) onClose();
    else onSave(changes);
  };

  return (
    <Dialog
      title={`Edit ${lineName(line)}`}
      wide
      busy={busy}
      fallbackFocusRef={fallbackFocusRef}
      onClose={onClose}
      onSubmit={(event) => {
        event.preventDefault();
        save();
      }}
      startAction={
        <Button
          kind="danger"
          aria-label={`Remove ${line.productNameSnapshot}`}
          busy={busy}
          onClick={onRemove}
        >
          Remove
        </Button>
      }
      actions={
        <>
          <Button busy={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button
            kind="primary"
            type="submit"
            busy={busy}
            disabled={noteTooLong}
          >
            {busy ? 'Saving…' : 'Save line'}
          </Button>
        </>
      }
    >
      {error && (
        <div className="order-window-error">
          {isRetrying ? <p>Trying again…</p> : <p role="alert">{error}</p>}
          {onTryAgain && (
            <Button busy={isRetrying} onClick={onTryAgain}>
              Try again
            </Button>
          )}
        </div>
      )}
      <div className="edit-item">
        <div>
          <fieldset className="order-choices is-two-across">
            <legend>Preferences</legend>
            {Object.values(LinePreference).map((preference) => (
              <label key={preference}>
                <input
                  type="checkbox"
                  checked={preferences.includes(preference)}
                  onChange={() =>
                    setPreferences((current) =>
                      current.includes(preference)
                        ? current.filter((value) => value !== preference)
                        : [...current, preference],
                    )
                  }
                />
                {linePreferenceLabel(preference)}
              </label>
            ))}
          </fieldset>
          {preferences.includes(LinePreference.SWEETER) &&
            preferences.includes(LinePreference.LESS_SWEET) && (
              <p className="order-window-note">
                Sweeter and Less sweet are both selected. This combination will
                be saved as requested.
              </p>
            )}
          <Field
            label="Preparation note (optional)"
            help={
              <span aria-live="polite">
                {trimmedNote.length} / {NOTE_LIMIT} characters
              </span>
            }
            error={
              noteTooLong &&
              `Shorten the note to ${NOTE_LIMIT} characters or fewer.`
            }
          >
            {(control) => (
              <textarea
                {...control}
                rows={3}
                value={note}
                onChange={(event) => setNote(event.target.value)}
              />
            )}
          </Field>
        </div>
        <div>
          <fieldset className="order-choices">
            <legend>Discount</legend>
            {Object.values(LineDiscountKind).map((discount) => (
              <label key={discount}>
                <input
                  type="radio"
                  name="line-discount"
                  value={discount}
                  checked={discountKind === discount}
                  onChange={() => setDiscountKind(discount)}
                />
                {DISCOUNT_LABELS[discount]}
              </label>
            ))}
          </fieldset>
          <p className="order-window-note">
            For this item only. PWD and Senior are recorded without customer ID
            details.
          </p>
          {line.freeUpsizeEligible && (
            <div
              className="edit-item-upsize"
              role="group"
              aria-label="Free upsize count"
            >
              <h3>Free upsize</h3>
              <div>
                <Button
                  aria-label="Decrease free upsize count"
                  disabled={freeUpsizeCount === 0}
                  onClick={() => setFreeUpsizeCount((count) => count - 1)}
                >
                  −
                </Button>
                <output aria-live="polite">
                  <strong>{freeUpsizeCount}</strong> of {line.quantity} drink
                  {line.quantity === 1 ? '' : 's'}
                </output>
                <Button
                  aria-label="Increase free upsize count"
                  disabled={freeUpsizeCount >= line.quantity}
                  onClick={() => setFreeUpsizeCount((count) => count + 1)}
                >
                  +
                </Button>
              </div>
            </div>
          )}
        </div>
      </div>
    </Dialog>
  );
}
