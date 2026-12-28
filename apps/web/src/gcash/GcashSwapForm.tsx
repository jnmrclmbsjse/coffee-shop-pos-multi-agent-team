import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import {
  CashMovementKind,
  CashMovementPurpose,
  cents,
  type CashMovement,
  type InventoryStaffOption,
} from '@coffee-shop/shared';
import {
  defaultStaffSelection,
  useSignedInStaffMemberId,
} from '../auth/signed-in-staff';
import { formatCentsAsPesosInput, parsePesosToCents } from '../catalog/money';
import {
  UNCONFIRMED,
  UNCONFIRMED_SIGN_IN,
  focusOn,
  focusOnForm,
  type Outcome,
} from '../expenses/ExpenseEntryForm';
import {
  ExpensesApiError,
  saveExpense as saveCashMovement,
} from '../expenses/api';
import {
  AMOUNT_ERROR,
  SIGN_IN_AGAIN,
  isSavableAmount,
} from '../expenses/expense-text';
import { useSaveId } from '../inventory/saving';
import { Button } from '../ui/Button';
import { Field } from '../ui/Field';
import { formatMoney } from '../ui/format';
import { ChoiceCards } from './ChoiceCards';
import { LateButton } from './LateButton';
import { entryTypeName, isSwap, movementName } from './entry-types';
import { useReady } from './use-ready';

type Direction =
  | CashMovementPurpose.GCASH_SENT
  | CashMovementPurpose.GCASH_RECEIVED;

const DIRECTIONS = [
  {
    value: CashMovementPurpose.GCASH_SENT,
    label: 'Customer gave cash',
    text: 'We sent GCash. The drawer goes up.',
  },
  {
    value: CashMovementPurpose.GCASH_RECEIVED,
    label: 'Customer sent GCash',
    text: 'We gave cash. The drawer goes down.',
  },
] as const;

const KIND = {
  [CashMovementPurpose.GCASH_SENT]: CashMovementKind.CASH_IN,
  [CashMovementPurpose.GCASH_RECEIVED]: CashMovementKind.CASH_OUT,
};

interface Effect {
  drawer: string;
  gcash: string;
}

/** What an entry does to the drawer and to the GCash of the shop. */
function effectOf({
  kind,
  purpose,
  amountCents,
}: Pick<CashMovement, 'kind' | 'purpose' | 'amountCents'>): Effect {
  const up = `goes up by ${formatMoney(amountCents)}`;
  const down = `goes down by ${formatMoney(amountCents)}`;
  const addsCash = kind === CashMovementKind.CASH_IN;
  return {
    drawer: addsCash ? up : down,
    gcash: !isSwap({ purpose }) ? 'no change' : addsCash ? down : up,
  };
}

/** What staff check before they save. */
function SwapInWords({
  direction,
  amountCents,
}: {
  direction: Direction;
  amountCents: number;
}) {
  const amount = formatMoney(amountCents);
  return direction === CashMovementPurpose.GCASH_SENT ? (
    <>
      <strong>
        Customer gave {amount} cash. We sent {amount} GCash.
      </strong>{' '}
      The drawer goes up.
    </>
  ) : (
    <>
      <strong>
        Customer sent {amount} GCash. We gave {amount} cash.
      </strong>{' '}
      The drawer goes down.
    </>
  );
}

function savedText({ kind, amountCents }: CashMovement): string {
  const amount = formatMoney(amountCents);
  return kind === CashMovementKind.CASH_IN
    ? `${amount} added to the drawer. ${amount} GCash sent to the customer.`
    : `${amount} taken from the drawer. ${amount} GCash received from the customer.`;
}

const capital = (text: string) => text[0]!.toUpperCase() + text.slice(1);

interface GcashSwapFormProps {
  staff: InventoryStaffOption[];
  /** The entry to correct. Without it, the form records a new swap. */
  correcting?: CashMovement;
  /** The entries and totals are out of date. Load them behind this form. */
  onChanged: () => void;
  /** The day was closed first. Nothing was saved. */
  onDayClosed: () => void;
  /** Leaves a correction, saved or not. */
  onClose?: () => void;
  /**
   * True while a save is under way or nobody knows whether it arrived. The page
   * must keep this form then: another form would save the same swap again.
   */
  onBusyChange?: (busy: boolean) => void;
}

/** Records cash that a customer swapped for GCash, or the other way round. */
export function GcashSwapForm(props: GcashSwapFormProps) {
  const [entryNumber, setEntryNumber] = useState(0);
  const [done, setDone] = useState<Outcome | null>(null);
  const doneRef = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    if (done) focusOn(doneRef.current);
  }, [done]);

  if (!done) {
    return (
      <SwapFields
        {...props}
        key={entryNumber}
        takesFocus={entryNumber > 0}
        onDone={setDone}
      />
    );
  }
  return (
    <div className="expense-form">
      <div
        className={`staff-inventory-message ${done.tone}`}
        role={done.tone === 'error' ? 'alert' : 'status'}
      >
        <p tabIndex={-1} ref={doneRef}>
          <strong>{done.title}</strong> {done.text}
        </p>
      </div>
      <div className="expense-actions">
        {props.correcting ? (
          <LateButton kind="primary" onClick={props.onClose}>
            Done
          </LateButton>
        ) : (
          <LateButton
            kind="primary"
            onClick={() => {
              setDone(null);
              setEntryNumber((number) => number + 1);
            }}
          >
            Add another
          </LateButton>
        )}
      </div>
    </div>
  );
}

function SwapFields({
  staff,
  correcting,
  takesFocus,
  onChanged,
  onDayClosed,
  onClose,
  onBusyChange,
  onDone,
}: GcashSwapFormProps & {
  takesFocus: boolean;
  onDone: (outcome: Outcome) => void;
}) {
  const id = useId();
  const signedInStaffMemberId = useSignedInStaffMemberId();
  const [direction, setDirection] = useState<Direction | null>(
    correcting && isSwap(correcting) ? (correcting.purpose as Direction) : null,
  );
  const [amount, setAmount] = useState(
    correcting ? formatCentsAsPesosInput(correcting.amountCents) : '',
  );
  const [note, setNote] = useState(correcting?.description ?? '');
  const [recordedBy, setRecordedBy] = useState(() =>
    defaultStaffSelection(staff, signedInStaffMemberId),
  );
  const [errors, setErrors] = useState<{ direction?: string; amount?: string }>(
    {},
  );
  const [formError, setFormError] = useState('');
  const [reviewing, setReviewing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [unconfirmed, setUnconfirmed] = useState(false);
  /** Counts up when the form must take the focus, and not while typing. */
  const [focusRequest, setFocusRequest] = useState(takesFocus ? 1 : 0);
  const saveId = useSaveId();
  const formRef = useRef<HTMLFormElement>(null);
  const reviewRef = useRef<HTMLHeadingElement>(null);
  const actionsRef = useRef<HTMLDivElement>(null);
  const ready = useReady();
  const reportBusy = useRef(onBusyChange);
  reportBusy.current = onBusyChange;
  const busy = saving || unconfirmed;

  const amountCents = parsePesosToCents(amount);
  const swap =
    direction && amountCents !== null && isSavableAmount(amountCents)
      ? {
          kind: KIND[direction],
          purpose: direction,
          amountCents: cents(amountCents),
        }
      : null;

  useEffect(() => {
    if (takesFocus) return;
    formRef.current
      ?.querySelector('fieldset')
      ?.scrollIntoView?.({ block: 'nearest' });
  }, [takesFocus]);

  // The message pushes Save down.
  useEffect(() => {
    if (formError) actionsRef.current?.scrollIntoView?.({ block: 'nearest' });
  }, [formError]);

  useEffect(() => {
    if (focusRequest === 0) return;
    const invalid = formRef.current?.querySelector<HTMLElement>(
      '[aria-invalid="true"]',
    );
    // The group cannot take the focus, its first choice can.
    if (invalid) focusOn(invalid.querySelector('input') ?? invalid);
    else focusOnForm(formRef.current);
  }, [focusRequest]);

  useEffect(() => {
    if (reviewing) focusOn(reviewRef.current);
  }, [reviewing]);

  useEffect(() => {
    if (!busy) return;
    reportBusy.current?.(true);
    return () => reportBusy.current?.(false);
  }, [busy]);

  function changed(field?: keyof typeof errors) {
    if (field) setErrors((current) => ({ ...current, [field]: undefined }));
    // The page stays locked until the save is known, so the reason stays too.
    if (!unconfirmed) setFormError('');
  }

  function leave() {
    // The correction may be saved after all.
    if (unconfirmed) onChanged();
    onClose?.();
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    if (!unconfirmed) setFormError('');
    if (!swap) {
      setErrors({
        direction: direction ? undefined : 'Choose what the customer gave us.',
        amount: isSavableAmount(amountCents) ? undefined : AMOUNT_ERROR,
      });
      setFocusRequest((count) => count + 1);
      return;
    }
    if (!correcting) return void save();
    if (
      correcting.purpose === swap.purpose &&
      correcting.amountCents === swap.amountCents &&
      correcting.description === note.trim()
    ) {
      setFormError('Nothing is different yet. Change a value, or cancel.');
      return;
    }
    setReviewing(true);
  }

  async function save() {
    if (saving || !swap) return;
    // An earlier try can still arrive, so its id must stay the id of this save.
    const isRetry = saveId.pending() !== null;
    setSaving(true);
    setFormError('');
    try {
      const saved = await saveCashMovement(
        {
          clientGeneratedId: saveId.current(),
          ...swap,
          description: note.trim() || null,
          recordedByStaffMemberId: recordedBy || null,
        },
        correcting?.id,
      );
      onChanged();
      onDone({
        tone: 'success',
        title: correcting ? 'Correction saved.' : 'Saved.',
        text: correcting
          ? `${savedText(saved)} The old entry stays in the list, but only the new one counts.`
          : savedText(saved),
      });
    } catch (error) {
      setSaving(false);
      showProblem(error, isRetry);
    }
  }

  function showProblem(error: unknown, isRetry: boolean) {
    if (!(error instanceof ExpensesApiError) || error.status >= 500) {
      setUnconfirmed(true);
      // The list can show whether the entry is there.
      onChanged();
      setFormError(UNCONFIRMED);
      return;
    }
    // Any other refusal can come before the server looks for an earlier try.
    if (error.reason || error.status === 409) setUnconfirmed(false);
    if (error.reason === 'ALREADY_SAVED_DIFFERENTLY' && error.savedId) {
      onChanged();
      onDone({
        tone: 'error',
        title: 'Your first try was saved.',
        text: 'It has the values you entered then. Your later changes were not saved. Find it in the list and correct it there if needed.',
      });
      return;
    }
    if (error.correctedById) {
      onChanged();
      onDone({
        tone: 'error',
        title: 'Not saved.',
        text: 'Someone else corrected this entry first. Check the list for the newest values.',
      });
      return;
    }
    if (error.status === 409 && error.reason === null) {
      onDayClosed();
      return;
    }

    if (error.reason === 'ALREADY_SAVED_DIFFERENTLY' || !isRetry) saveId.renew();
    if (error.isOlderServer) {
      setFormError(
        'Not saved. The app is being updated. Try again in a few minutes.',
      );
    } else if (error.needsSignIn) {
      setFormError(isRetry ? UNCONFIRMED_SIGN_IN : SIGN_IN_AGAIN);
    } else {
      // Without a reason, the server's text is not written for staff.
      setFormError(
        (error.reason && error.message) ||
          'Not saved. Check the values and the name of who recorded it, then save again.',
      );
    }
  }

  const problem = formError && (
    <p className="staff-inventory-message error" role="alert">
      {formError}
    </p>
  );

  if (reviewing && correcting && swap) {
    const before = effectOf(correcting);
    const after = effectOf(swap);
    const rows = [
      ['Type', movementName(correcting), entryTypeName('GCASH_SWAP')],
      ['Drawer', capital(before.drawer), capital(after.drawer)],
      ['GCash', capital(before.gcash), capital(after.gcash)],
      ['Note', correcting.description || 'None', note.trim() || 'None'],
    ] as const;
    return (
      <section className="expense-form" aria-labelledby={`${id}-review`}>
        <h3 id={`${id}-review`} tabIndex={-1} ref={reviewRef}>
          Check the correction
        </h3>
        {!unconfirmed && (
          <p className="expense-note">Nothing is saved yet.</p>
        )}
        <table className="expense-review gcash-review">
          <thead>
            <tr>
              <th scope="col">
                <span className="sr-only">Value</span>
              </th>
              <th scope="col">Before</th>
              <th scope="col">After</th>
            </tr>
          </thead>
          <tbody>
            {rows
              .filter(([label, old, next]) => label !== 'Type' || old !== next)
              .map(([label, old, next]) => (
                <tr key={label} className={old === next ? '' : 'is-changed'}>
                  <th scope="row">{label}</th>
                  <td>{old}</td>
                  <td>
                    {next}
                    {old !== next && <small>Changed</small>}
                  </td>
                </tr>
              ))}
          </tbody>
        </table>
        {problem}
        <div className="expense-actions" ref={actionsRef}>
          <Button disabled={saving} onClick={leave}>
            Cancel
          </Button>
          <Button
            disabled={saving}
            onClick={() => {
              setReviewing(false);
              setFocusRequest((count) => count + 1);
            }}
          >
            Back
          </Button>
          <LateButton kind="primary" busy={saving} onClick={() => void save()}>
            {saving ? 'Saving…' : 'Save correction'}
          </LateButton>
        </div>
      </section>
    );
  }

  return (
    <form
      className="expense-form"
      aria-label={correcting ? 'Correct the GCash swap' : 'New GCash swap'}
      noValidate
      tabIndex={-1}
      ref={formRef}
      onSubmit={submit}
    >
      <ChoiceCards
        legend="What did the customer give us?"
        wide
        choices={DIRECTIONS}
        value={direction}
        error={errors.direction}
        disabled={saving}
        onChange={(next) => {
          if (!ready) return;
          setDirection(next);
          changed('direction');
        }}
      />

      <Field
        label="Amount in pesos"
        required
        className="expense-amount"
        error={errors.amount}
      >
        {(control) => (
          <input
            {...control}
            type="text"
            inputMode="decimal"
            autoComplete="off"
            placeholder="0.00"
            value={amount}
            disabled={saving}
            onChange={(event) => {
              setAmount(event.target.value);
              changed('amount');
            }}
          />
        )}
      </Field>

      <p className="gcash-effect">
        <span>
          {swap ? (
            <SwapInWords
              direction={swap.purpose}
              amountCents={swap.amountCents}
            />
          ) : (
            'What happened, in words, shows here.'
          )}
        </span>
      </p>

      <Field label="Note (optional)">
        {(control) => (
          <input
            {...control}
            type="text"
            autoComplete="off"
            value={note}
            disabled={saving}
            onChange={(event) => {
              setNote(event.target.value);
              changed();
            }}
          />
        )}
      </Field>

      <Field
        label={correcting ? 'Corrected by (optional)' : 'Recorded by (optional)'}
      >
        {(control) => (
          <select
            {...control}
            value={recordedBy}
            disabled={saving}
            onChange={(event) => setRecordedBy(event.target.value)}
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

      {problem}
      <div className="expense-actions" ref={actionsRef}>
        {correcting && (
          <Button disabled={saving} onClick={leave}>
            Cancel
          </Button>
        )}
        <Button kind="primary" type="submit" busy={saving}>
          {correcting ? 'Check correction' : saving ? 'Saving…' : 'Save swap'}
        </Button>
      </div>
    </form>
  );
}
