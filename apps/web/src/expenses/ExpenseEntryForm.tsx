import {
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type RefObject,
} from 'react';
import {
  CashMovementKind,
  cents,
  type CashMovement,
  type CreateCashMovementInput,
  type ExpenseCategory,
  type InventoryStaffOption,
} from '@coffee-shop/shared';
import { hasWaitedEnough } from '../connection/fetch-answer';
import {
  defaultStaffSelection,
  useSignedInStaffMemberId,
} from '../auth/signed-in-staff';
import { formatCentsAsPesosInput, parsePesosToCents } from '../catalog/money';
import { LateButton } from '../gcash/LateButton';
import { entryTypeName, movementName } from '../gcash/entry-types';
import { useReady } from '../gcash/use-ready';
import {
  DayChangeNote,
  inOtherDay,
  isOtherDayRefusal,
  type EntryDay,
} from '../saving/entry-day';
import {
  NOT_CONFIRMED_ID,
  bringIntoView,
  notConfirmedMessage,
  useSaveId,
  type EntryLookup,
} from '../saving/save-id';
import { Button } from '../ui/Button';
import { Field } from '../ui/Field';
import { MoneyInput } from '../ui/MoneyInput';
import { formatMoney, formatPrice } from '../ui/format';
import { ExpensesApiError, listExpenseCategories, saveExpense } from './api';
import { SIGN_IN_AGAIN, amountProblem } from './expense-text';
import './expenses.css';

type FieldName = 'category' | 'person' | 'amount' | 'description';
type Errors = Partial<Record<FieldName, string>>;

const CHOOSE_CATEGORY = 'Choose what the money was for.';
/** The server refused a repeat before it looked for the first try. */
export const UNCONFIRMED_REFUSED =
  'We could not confirm that this was saved. Check the values and the name of who recorded it, then save again: it will not be saved twice.';
export const UNCONFIRMED_SIGN_IN =
  'We could not confirm that this was saved. Sign in again, then check the list before you save.';

/** Which field a refusal of the server belongs to. */
const FIELD_OF_REASON: Record<string, FieldName> = {
  EXPENSE_CATEGORY_REQUIRED: 'category',
  EXPENSE_CATEGORY_NOT_AVAILABLE: 'category',
  EXPENSE_STAFF_REQUIRED: 'person',
  EXPENSE_STAFF_NOT_ALLOWED: 'person',
  EXPENSE_STAFF_NOT_AVAILABLE: 'person',
  EXPENSE_DESCRIPTION_REQUIRED: 'description',
  AMOUNT_TOO_LARGE: 'amount',
};

/** Without a refusal, nobody knows whether the save is stored. */
export function isRefusal(error: unknown): error is ExpensesApiError {
  return error instanceof ExpensesApiError && error.status < 500;
}

export interface Outcome {
  tone: 'success' | 'error';
  title: string;
  text: string;
}

export const FIRST_TRY_SAVED: Outcome = {
  tone: 'error',
  title: 'Your first try was saved.',
  text: 'It has the values you entered then. Your later changes were not saved. Find it in the list and correct it there if needed.',
};

export function hasSameValues(
  stored: CashMovement,
  sent: CreateCashMovementInput,
): boolean {
  return (
    stored.kind === sent.kind &&
    (sent.purpose === undefined || stored.purpose === sent.purpose) &&
    stored.amountCents === sent.amountCents &&
    stored.description === (sent.description ?? '') &&
    (stored.expenseCategoryId ?? null) === (sent.expenseCategoryId ?? null) &&
    (stored.salaryStaffMemberId ?? null) ===
      (sent.salaryStaffMemberId ?? null) &&
    stored.recordedByStaffMemberId === (sent.recordedByStaffMemberId ?? null)
  );
}

/** Moves the focus, and brings `shown` out from under the header of the page. */
export function focusOn(
  element: HTMLElement | null | undefined,
  shown: Element | null | undefined = element,
) {
  element?.focus({ preventScroll: true });
  shown?.scrollIntoView?.({ block: 'center' });
}

/** The form is taller than the screen, so its first line is shown. */
export function focusOnForm(form: HTMLFormElement | null) {
  focusOn(form, form?.querySelector('legend'));
}

/** The button of the entry being corrected, when the owner has hidden it. */
function withOriginal(
  visible: ExpenseCategory[],
  correcting: CashMovement | undefined,
): ExpenseCategory[] {
  const id = correcting?.expenseCategoryId;
  if (!correcting || !id || visible.some((category) => category.id === id)) {
    return visible;
  }
  return [
    ...visible,
    {
      id,
      name: correcting.category ?? 'Hidden category',
      needsStaffName: Boolean(correcting.salaryStaffMemberId),
      // Not known here. The server asks for words when they are needed.
      needsDescription: false,
      readyAmounts: [],
    },
  ];
}

interface ExpenseEntryFormProps {
  staff: InventoryStaffOption[];
  /** The entry to correct. Without it, the form records a new expense. */
  correcting?: CashMovement;
  /** Where a new entry goes. A correction stays in the day of its entry. */
  day?: EntryDay;
  /**
   * The entries and totals on the page are out of date. Load them again without
   * taking this form off the page: it still shows what happened.
   */
  onChanged: () => void;
  /** Loads the list again and looks for an entry in it. */
  findEntry: (id: string) => Promise<EntryLookup>;
  /**
   * An earlier try was saved, and its day closed since. Null when the values
   * were changed after it. The page takes this form away.
   */
  onSavedBeforeClose: (amountCents: number | null) => void;
  /** The day was closed first. Nothing was saved. */
  onDayClosed: () => void;
  /** Leaves a correction. True when nobody knows whether it was saved. */
  onClose?: (wasUnconfirmed: boolean) => void;
  /**
   * True while a save is under way or nobody knows whether it arrived. The page
   * must keep this form then: another form would save the same expense again.
   */
  onBusyChange?: (busy: boolean) => void;
}

/**
 * Records an expense with one of the owner's buttons. The page chooses the kind
 * of entry around it.
 */
export function ExpenseEntryForm(props: ExpenseEntryFormProps) {
  const { correcting, onClose } = props;
  const [categories, setCategories] = useState<ExpenseCategory[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [entryNumber, setEntryNumber] = useState(0);
  const [done, setDone] = useState<Outcome | null>(null);
  const doneRef = useRef<HTMLParagraphElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const openingRef = useRef<HTMLDivElement>(null);

  async function load() {
    setLoadFailed(false);
    try {
      setCategories(await listExpenseCategories());
    } catch {
      setLoadFailed(true);
    }
  }

  useEffect(() => {
    void load();
    openingRef.current?.scrollIntoView?.({ block: 'nearest' });
  }, []);

  useEffect(() => {
    if (done) focusOn(doneRef.current);
  }, [done]);

  useEffect(() => {
    if (entryNumber > 0) focusOnForm(formRef.current);
  }, [entryNumber]);

  if (done) {
    return (
      <div className="expense-form">
        <div
          className={`pos-note ${done.tone === 'error' ? 'is-danger' : 'is-success'}`}
          role={done.tone === 'error' ? 'alert' : 'status'}
        >
          <p tabIndex={-1} ref={doneRef}>
            <strong>{done.title}</strong> {done.text}
          </p>
        </div>
        <div className="expense-actions">
          {correcting ? (
            <LateButton kind="primary" onClick={() => onClose?.(false)}>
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

  if (categories === null) {
    return (
      <div className="expense-form gcash-opening" ref={openingRef}>
        {loadFailed ? (
          <>
            <p className="pos-note is-danger" role="alert">
              The expense buttons could not be loaded.
            </p>
            <div className="expense-actions">
              {onClose && (
                <Button onClick={() => onClose(false)}>Cancel</Button>
              )}
              <Button kind="primary" onClick={() => void load()}>
                Try again
              </Button>
            </div>
          </>
        ) : (
          <p role="status">Loading the expense buttons…</p>
        )}
      </div>
    );
  }

  const choices = withOriginal(categories, correcting);
  if (choices.length === 0) {
    return (
      <div className="expense-form">
        <p role="status">
          There are no expense buttons. Ask the owner to show one.
        </p>
        <div className="expense-actions">
          {onClose && <Button onClick={() => onClose(false)}>Cancel</Button>}
          <Button onClick={() => void load()}>Check again</Button>
        </div>
      </div>
    );
  }

  return (
    <EntryFields
      {...props}
      key={entryNumber}
      categories={choices}
      formRef={formRef}
      onCategoriesOutOfDate={() => void load()}
      onDone={setDone}
    />
  );
}

function EntryFields({
  staff,
  correcting,
  day,
  categories,
  formRef,
  onChanged,
  findEntry,
  onSavedBeforeClose,
  onDayClosed,
  onClose,
  onBusyChange,
  onCategoriesOutOfDate,
  onDone,
}: ExpenseEntryFormProps & {
  categories: ExpenseCategory[];
  formRef: RefObject<HTMLFormElement | null>;
  onCategoriesOutOfDate: () => void;
  onDone: (outcome: Outcome) => void;
}) {
  const id = useId();
  const signedInStaffMemberId = useSignedInStaffMemberId();
  const [categoryId, setCategoryId] = useState(
    correcting?.expenseCategoryId ?? '',
  );
  const [amount, setAmount] = useState(
    correcting ? formatCentsAsPesosInput(correcting.amountCents) : '',
  );
  /** A ready amount of one button must not stay for another button. */
  const [amountIsReady, setAmountIsReady] = useState(false);
  const [personId, setPersonId] = useState(
    correcting?.salaryStaffMemberId ?? '',
  );
  const [description, setDescription] = useState(correcting?.description ?? '');
  const [recordedBy, setRecordedBy] = useState(() =>
    defaultStaffSelection(staff, signedInStaffMemberId),
  );
  const [errors, setErrors] = useState<Errors>({});
  const [formError, setFormError] = useState('');
  const [reviewing, setReviewing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [unconfirmed, setUnconfirmed] = useState(false);
  /** Counts up when the form must take the focus, and not while typing. */
  const [focusRequest, setFocusRequest] = useState(0);
  const saveId = useSaveId();
  const busy = saving || unconfirmed;
  const reportBusy = useRef(onBusyChange);
  reportBusy.current = onBusyChange;
  const reviewRef = useRef<HTMLHeadingElement>(null);
  const actionsRef = useRef<HTMLDivElement>(null);
  const ready = useReady();

  const category = categories.find((choice) => choice.id === categoryId);
  const amountCents = parsePesosToCents(amount);
  const people =
    correcting?.salaryStaffMemberId &&
    !staff.some((person) => person.id === correcting.salaryStaffMemberId)
      ? [
          ...staff,
          {
            id: correcting.salaryStaffMemberId,
            displayName: correcting.salaryStaffName ?? 'Former staff',
          },
        ]
      : staff;
  const personName = category?.needsStaffName
    ? (people.find((person) => person.id === personId)?.displayName ?? null)
    : null;

  // The message pushes Save down.
  useEffect(() => {
    if (formError) actionsRef.current?.scrollIntoView?.({ block: 'nearest' });
  }, [formError]);

  // After the render, so a field that was just added can take the focus.
  useEffect(() => {
    if (focusRequest === 0) return;
    const invalid = formRef.current?.querySelector<HTMLElement>(
      '[aria-invalid="true"]',
    );
    // The group of buttons cannot take the focus, its first button can.
    if (invalid) focusOn(invalid.querySelector('input') ?? invalid);
    else focusOnForm(formRef.current);
  }, [focusRequest, formRef]);

  useEffect(() => {
    if (reviewing) focusOn(reviewRef.current);
  }, [reviewing]);

  useEffect(() => {
    if (!busy) return;
    reportBusy.current?.(true);
    return () => reportBusy.current?.(false);
  }, [busy]);

  function requestFocus() {
    setFocusRequest((count) => count + 1);
  }

  function leave() {
    onClose?.(unconfirmed);
  }

  function clearFormError() {
    setFormError('');
  }

  function clearError(name: FieldName) {
    setErrors((current) =>
      current[name] ? { ...current, [name]: undefined } : current,
    );
    clearFormError();
  }

  function chooseCategory(next: ExpenseCategory) {
    if (!ready) return;
    setCategoryId(next.id);
    if (amountIsReady) {
      setAmount('');
      setAmountIsReady(false);
    }
    setErrors({});
    clearFormError();
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    const found: Errors = {};
    if (!category) found.category = CHOOSE_CATEGORY;
    const wrongAmount = amountProblem(amountCents, {
      replacedCents: correcting?.amountCents,
    });
    if (wrongAmount) found.amount = wrongAmount;
    if (category?.needsStaffName && !personName) {
      found.person = 'Choose who took the money.';
    }
    if (category?.needsDescription && !description.trim()) {
      found.description =
        'Write a few words about what you bought or paid for.';
    }
    setErrors(found);
    setFormError('');
    if (Object.keys(found).length > 0) return requestFocus();
    if (!correcting) return void save();
    if (
      correcting.kind === CashMovementKind.EXPENSE &&
      correcting.expenseCategoryId === categoryId &&
      correcting.amountCents === amountCents &&
      correcting.description === description.trim() &&
      (correcting.salaryStaffMemberId ?? '') === (personName ? personId : '')
    ) {
      setFormError('Nothing is different yet. Change a value, or cancel.');
      return;
    }
    setReviewing(true);
  }

  async function isFromClosedDay(entryId: string): Promise<boolean> {
    const { isLoaded, entry } = await findEntry(entryId);
    return isLoaded && !entry;
  }

  function showSaved(saved: CashMovement) {
    onDone({
      tone: 'success',
      title: correcting
        ? 'Correction saved.'
        : `Saved${inOtherDay(day?.businessDate)}.`,
      text: [
        `${formatMoney(saved.amountCents)} for ${saved.category}`,
        saved.salaryStaffName && `, taken by ${saved.salaryStaffName}`,
        saved.description && `: ${saved.description}`,
        '.',
        correcting &&
          ' The old entry stays in the list, but only the new one counts.',
      ]
        .filter(Boolean)
        .join(''),
    });
  }

  async function save() {
    if (saving || !category || amountCents === null) return;
    // An earlier try can still arrive, so its id must stay the id of this save.
    const isRetry = saveId.pending() !== null;
    const input: CreateCashMovementInput = {
      clientGeneratedId: saveId.current(),
      kind: CashMovementKind.EXPENSE,
      amountCents: cents(amountCents),
      description: description.trim() || null,
      expenseCategoryId: category.id,
      salaryStaffMemberId: personName ? personId : null,
      recordedByStaffMemberId: recordedBy || null,
      ...(day && { businessDate: day.businessDate }),
    };
    setSaving(true);
    setFormError('');
    try {
      const saved = await saveExpense(input, correcting?.id);
      if (!isRetry) onChanged();
      // The first try can be older than the open day.
      else if (await isFromClosedDay(saved.id))
        return onSavedBeforeClose(saved.amountCents);
      showSaved(saved);
    } catch (error) {
      if (!isRefusal(error)) {
        const entry = hasWaitedEnough(error)
          ? undefined
          : (await findEntry(input.clientGeneratedId)).entry;
        if (entry && hasSameValues(entry, input)) return showSaved(entry);
        if (entry) return onDone(FIRST_TRY_SAVED);
      } else if (
        error.reason === 'ALREADY_SAVED_DIFFERENTLY' &&
        error.savedId
      ) {
        if (await isFromClosedDay(error.savedId)) return onSavedBeforeClose(null);
        return onDone(FIRST_TRY_SAVED);
      }
      setSaving(false);
      showProblem(error, isRetry);
    }
  }

  function showProblem(error: unknown, isRetry: boolean) {
    if (!isRefusal(error)) {
      setUnconfirmed(true);
      return;
    }
    if (isOtherDayRefusal(error, day)) {
      setUnconfirmed(false);
      saveId.renew();
      return;
    }
    // Any other refusal can come before the server looks for an earlier try.
    if (error.reason || error.status === 409) setUnconfirmed(false);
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
    const field = error.reason ? FIELD_OF_REASON[error.reason] : undefined;
    // The fields to change are not on the review.
    if (field) setReviewing(false);
    if (error.reason === 'EXPENSE_CATEGORY_NOT_AVAILABLE') {
      setCategoryId('');
      onCategoriesOutOfDate();
    }
    if (field) {
      setErrors({ [field]: error.message });
      requestFocus();
    } else if (error.needsSignIn)
      setFormError(isRetry ? UNCONFIRMED_SIGN_IN : SIGN_IN_AGAIN);
    else if (isRetry && !error.reason) {
      setUnconfirmed(true);
      setFormError(UNCONFIRMED_REFUSED);
    } else {
      // Without a reason, the server's text is not written for staff.
      setFormError(
        (error.reason && error.message) ||
          'Not saved. Check the values and the name of who recorded it, then save again.',
      );
    }
  }

  const saveLabel = `Save ${category?.name ?? 'expense'}`;
  const nextStep = !correcting
    ? saveLabel
    : reviewing
      ? 'Save correction'
      : 'Check correction and then Save correction';
  const problemText =
    formError || (unconfirmed && !saving ? notConfirmedMessage(nextStep) : '');
  const problem = problemText && (
    <p
      id={unconfirmed ? NOT_CONFIRMED_ID : undefined}
      className="pos-note is-danger"
      role="alert"
      ref={bringIntoView}
    >
      {problemText}
    </p>
  );
  // Back from the review the form starts at its top, far from its buttons.
  const isProblemFirst = Boolean(correcting) && unconfirmed && !formError;

  if (reviewing && correcting && category && amountCents !== null) {
    const rows: Array<[label: string, before: string, after: string]> = [
      ['Type', movementName(correcting), entryTypeName('EXPENSE')],
      [
        'Category',
        correcting.category ?? 'None',
        correcting.expenseCategoryId === category.id
          ? (correcting.category ?? category.name)
          : category.name,
      ],
      ['Amount', formatMoney(correcting.amountCents), formatMoney(amountCents)],
      ['Who took it', correcting.salaryStaffName ?? 'None', personName ?? 'None'],
      [
        'Description',
        correcting.description || 'None',
        description.trim() || 'None',
      ],
    ];
    return (
      <section className="expense-form" aria-labelledby={`${id}-review`}>
        <h3 id={`${id}-review`} tabIndex={-1} ref={reviewRef}>
          Check the correction
        </h3>
        {!unconfirmed && (
          <p className="expense-note">Nothing is saved yet.</p>
        )}
        <table className="expense-review">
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
              .filter(
                ([label, before, after]) =>
                  before !== after ||
                  (label !== 'Type' && (label !== 'Who took it' || personName)),
              )
              .map(([label, before, after]) => (
                <tr key={label} className={before === after ? '' : 'is-changed'}>
                  <th scope="row">{label}</th>
                  <td>{before}</td>
                  <td>
                    {after}
                    {before !== after && <small>Changed</small>}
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
              requestFocus();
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
      aria-label={correcting ? 'Correct the expense' : 'New expense'}
      noValidate
      tabIndex={-1}
      ref={formRef}
      onSubmit={submit}
    >
      {isProblemFirst && problem}
      <fieldset
        className="expense-choices"
        role="radiogroup"
        aria-required="true"
        aria-invalid={errors.category ? true : undefined}
        aria-describedby={errors.category ? `${id}-category-error` : undefined}
        disabled={saving}
      >
        <legend>
          What was it for?{' '}
          <span className="ui-field-required" aria-hidden="true">
            *
          </span>
        </legend>
        <div className="expense-choice-grid">
          {categories.map((choice) => (
            <label key={choice.id}>
              <input
                type="radio"
                name={`${id}-category`}
                value={choice.id}
                checked={choice.id === categoryId}
                onChange={() => chooseCategory(choice)}
              />
              <span>
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d="m5 12 5 5 9-10" />
                </svg>
                {choice.name}
              </span>
            </label>
          ))}
        </div>
        {errors.category && (
          <p className="ui-field-error" id={`${id}-category-error`} role="alert">
            {errors.category}
          </p>
        )}
      </fieldset>

      {category?.needsStaffName && (
        <Field label="Who took it?" required error={errors.person}>
          {(control) => (
            <select
              {...control}
              value={personId}
              disabled={saving}
              onChange={(event) => {
                setPersonId(event.target.value);
                clearError('person');
              }}
            >
              <option value="">Choose a person</option>
              {people.map((person) => (
                <option key={person.id} value={person.id}>
                  {person.displayName}
                </option>
              ))}
            </select>
          )}
        </Field>
      )}

      {category && category.readyAmounts.length > 0 && (
        <div
          className="expense-ready-amounts"
          role="group"
          aria-label={`Usual amounts for ${category.name}`}
        >
          {category.readyAmounts.map((ready, index) => (
            <Button
              key={index}
              disabled={saving}
              aria-pressed={amountCents === ready.amountCents}
              onClick={() => {
                setAmount(formatCentsAsPesosInput(ready.amountCents));
                setAmountIsReady(true);
                clearError('amount');
              }}
            >
              {ready.label && <span>{ready.label}</span>}{' '}
              <strong>{formatPrice(ready.amountCents)}</strong>
            </Button>
          ))}
        </div>
      )}

      <Field
        label="Amount in pesos"
        required
        className="expense-amount"
        error={errors.amount}
      >
        {(control) => (
          <MoneyInput
            {...control}
            placeholder="0.00"
            value={amount}
            disabled={saving}
            onChange={(event) => {
              setAmount(event.target.value);
              setAmountIsReady(false);
              clearError('amount');
            }}
          />
        )}
      </Field>

      <Field
        label={
          category?.needsDescription ? 'Description' : 'Description (optional)'
        }
        required={category?.needsDescription}
        help={category?.needsDescription && 'What did you buy or pay for?'}
        error={errors.description}
      >
        {(control) => (
          <input
            {...control}
            type="text"
            autoComplete="off"
            value={description}
            disabled={saving}
            onChange={(event) => {
              setDescription(event.target.value);
              clearError('description');
            }}
          />
        )}
      </Field>

      <Field
        label={
          correcting ? 'Corrected by (optional)' : 'Recorded by (optional)'
        }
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

      {!isProblemFirst && problem}
      <DayChangeNote
        day={day}
        isEmpty={!categoryId && !amount.trim() && !description.trim()}
      />
      <div className="expense-actions" ref={actionsRef}>
        {correcting && (
          <Button disabled={saving} onClick={leave}>
            Cancel
          </Button>
        )}
        <Button kind="primary" type="submit" busy={saving}>
          {correcting
            ? 'Check correction'
            : saving
              ? 'Saving…'
              : saveLabel}
        </Button>
      </div>
    </form>
  );
}
