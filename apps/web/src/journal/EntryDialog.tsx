import type {
  JournalDeposit,
  JournalMissingDay,
  JournalWithdrawal,
} from '@coffee-shop/shared';
import { useRef, useState, type FormEvent } from 'react';
import {
  gcashSources,
  isShort,
  shortfallText,
} from '../gcash/bulk-total';
import { useSaveId } from '../inventory/saving';
import type { SaveFailure } from '../saving/save-failure';
import { shopDate } from '../reporting/format';
import { AmountInput } from '../ui/AmountInput';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { Field } from '../ui/Field';
import { formatDate, formatMoney } from '../ui/format';
import { Notice } from '../ui/Notice';
import { useMounted } from '../ui/use-mounted';
import { SAVING_WARNING, useLeaveWarning } from '../ui/use-leave-warning';
import {
  createJournalDeposit,
  createJournalWithdrawal,
  updateJournalDeposit,
  updateJournalWithdrawal,
  type JournalLedgerDetail,
} from './api';
import {
  amountForInput,
  currencyToCents,
  entryProblem,
  refusalOf,
} from './domain';

export type EntryKind = 'deposit' | 'withdrawal';

/** `entry` set means editing it. `date` starts a new deposit on that day. */
export type EntryTarget =
  | { kind: 'deposit'; entry?: JournalDeposit; date?: string }
  | { kind: 'withdrawal'; entry?: JournalWithdrawal };

type EntryErrors = Partial<Record<'date' | 'amount', string>>;

/**
 * `amountSource` is the one record of whether the amount field still holds the
 * server's suggestion or the administrator's own figure.
 */
type AmountSource = 'suggested' | 'manual';

/**
 * The suggestion for a business day, straight from the server's missing-days
 * list. A day the server did not return (an open day, a date with no trading
 * day, a day that already has a deposit) gets no suggestion, and neither does a
 * fully manual ledger. Nothing is computed in the browser (ADR 0018 §5), and a
 * ₱0 suggestion is a real one (§6), so callers compare with `null`.
 */
function suggestionFor(
  days: readonly JournalMissingDay[] | null,
  businessDate: string,
): number | null {
  return (
    days?.find((day) => day.businessDate === businessDate)
      ?.suggestedAmountCents ?? null
  );
}

function firstDate(
  target: EntryTarget,
  days: readonly JournalMissingDay[] | null,
): string {
  if (target.kind === 'withdrawal') {
    return target.entry?.withdrawnOn ?? shopDate();
  }
  // Default a deposit to the most recent outstanding closed day: today is
  // normally still open and therefore not depositable.
  return (
    target.entry?.businessDate ??
    target.date ??
    days?.at(-1)?.businessDate ??
    shopDate()
  );
}

export function EntryDialog({
  ledger,
  target,
  missingDays,
  onClose,
  onSaved,
  onCheckList,
  onDoubt,
  onLate,
}: {
  ledger: JournalLedgerDetail;
  target: EntryTarget;
  missingDays: readonly JournalMissingDay[] | null;
  onClose: () => void;
  /** `shortDays`: the day, when it still needs a withdrawal. */
  onSaved: (message: string, shortDays: JournalMissingDay[]) => void;
  /**
   * The list on the page may be old. `unconfirmed`: the answer got lost, so
   * nobody knows whether this day was saved.
   */
  onCheckList: (unconfirmed: JournalMissingDay[]) => void;
  /** What the page must still say when the window closes by itself. */
  onDoubt: (problem: SaveFailure) => void;
  /** The answer came after the window closed. */
  onLate: (tone: 'success' | 'danger', result: SaveFailure) => void;
}) {
  const { kind, entry } = target;
  const isDeposit = kind === 'deposit';
  const label = isDeposit ? 'Deposit' : 'Withdrawal';

  /** The amount field for a day: its suggestion, or empty rather than ₱0.00. */
  function suggestedInput(day: string): string {
    const suggested = isDeposit ? suggestionFor(missingDays, day) : null;
    return suggested === null ? '' : amountForInput(suggested);
  }

  const [date, setDate] = useState(() => firstDate(target, missingDays));
  const [amount, setAmount] = useState(() =>
    entry ? amountForInput(entry.amountCents) : suggestedInput(date),
  );
  const [amountSource, setAmountSource] = useState<AmountSource>(
    entry ? 'manual' : 'suggested',
  );
  const [note, setNote] = useState(entry?.note ?? '');
  const [errors, setErrors] = useState<EntryErrors>({});
  const [formError, setFormError] = useState<SaveFailure | null>(null);
  const mounted = useMounted();
  const withdrawalSaveId = useSaveId();
  const [saving, setSaving] = useState(false);
  useLeaveWarning(saving, SAVING_WARNING);
  const dateRef = useRef<HTMLInputElement>(null);

  const day = isDeposit
    ? missingDays?.find((candidate) => candidate.businessDate === date)
    : undefined;
  const suggested = isDeposit ? suggestionFor(missingDays, date) : null;
  const showsSuggestion = suggested !== null && amountSource === 'suggested';
  const alreadyRecorded =
    isDeposit &&
    ledger.deposits.some(
      (deposit) => deposit.businessDate === date && deposit.id !== entry?.id,
    );

  function changeDate(next: string) {
    setDate(next);
    setErrors((current) => ({ ...current, date: undefined }));
    // An earlier try of this withdrawal can still be saved, so that stays said.
    if (withdrawalSaveId.pending() === null) setFormError(null);
    // Still on the suggestion, so follow the new day's.
    if (isDeposit && amountSource === 'suggested') {
      setAmount(suggestedInput(next));
    }
  }

  function changeSource(source: AmountSource) {
    setAmountSource(source);
    setAmount(source === 'suggested' ? suggestedInput(date) : '');
    if (source === 'manual') {
      document.getElementById('journal-entry-amount')?.focus();
    }
    setErrors((current) => ({ ...current, amount: undefined }));
  }

  function refuse(nextErrors: EntryErrors) {
    setErrors(nextErrors);
    const first = nextErrors.date ? 'date' : 'amount';
    document.getElementById(`journal-entry-${first}`)?.focus();
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const nextErrors: EntryErrors = {};
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      nextErrors.date = `Choose a valid ${isDeposit ? 'business day' : 'withdrawal date'}.`;
    } else if (isDeposit && date < ledger.startDate) {
      nextErrors.date = `Choose a business day on or after ${formatDate(ledger.startDate)}.`;
    }
    const parsed = currencyToCents(amount, `${label} amount`, {
      allowZero: isDeposit,
    });
    if (parsed.error !== undefined) nextErrors.amount = parsed.error;
    if (nextErrors.date || parsed.error !== undefined) {
      refuse(nextErrors);
      return;
    }

    const isRetry = withdrawalSaveId.pending() !== null;
    setSaving(true);
    setFormError(null);
    const values = { amountCents: parsed.cents, note: note.trim() || null };
    try {
      if (isDeposit) {
        const input = { businessDate: date, ...values };
        if (entry) await updateJournalDeposit(entry.id, input);
        else await createJournalDeposit(ledger.id, input);
      } else {
        const input = { withdrawnOn: date, ...values };
        if (entry) await updateJournalWithdrawal(entry.id, input);
        else {
          await createJournalWithdrawal(ledger.id, {
            clientGeneratedId: withdrawalSaveId.current(),
            ...input,
          });
        }
      }
      if (!mounted.current) {
        onLate('success', {
          title: `${label} saved`,
          text: `${formatMoney(parsed.cents)} for ${formatDate(date)} is in the ${ledger.name} ledger.`,
        });
        return;
      }
      onSaved(
        `${label} ${formatMoney(parsed.cents)} was ${entry ? 'updated' : 'recorded'}.`,
        day && !entry && isShort(day) ? [day] : [],
      );
    } catch (error) {
      setSaving(false);
      const refusal = refusalOf(error);
      const ifClosed = entryProblem(error, {
        kind,
        isEdit: entry !== undefined,
        isRetry,
        closedLedger: ledger.name,
      });
      if (!mounted.current) {
        onLate('danger', ifClosed);
        return;
      }
      if (!refusal || isRetry) onDoubt(ifClosed);
      if (isDeposit && refusal?.status === 409) {
        setFormError({
          title: 'Nothing was saved this time',
          text: `${ledger.name} already has a deposit for ${formatDate(date)}. The existing deposit was not changed.`,
        });
      } else if (refusal?.status === 400 && refusal.field === 'businessDate') {
        refuse({
          date: 'Choose a closed business day on or after the ledger start date.',
        });
      } else {
        setFormError(
          entryProblem(error, { kind, isEdit: entry !== undefined, isRetry }),
        );
        if (refusal && !isRetry) withdrawalSaveId.renew();
      }
      if (!refusal || refusal.status === 409) {
        onCheckList(!refusal && day && !entry ? [day] : []);
      }
    }
  }

  return (
    <Dialog
      title={`${entry ? 'Edit' : 'Record'} ${kind}`}
      description={`${ledger.name} ledger`}
      busy={saving}
      initialFocusRef={dateRef}
      onClose={onClose}
      onSubmit={save}
      actions={
        <>
          <Button
            onClick={() => {
              if (!saving) onClose();
            }}
          >
            Cancel
          </Button>
          <Button
            kind="primary"
            type="submit"
            busy={saving}
            busyText="Saving…"
          >
            Save {kind}
          </Button>
        </>
      }
    >
      {formError && (
        <Notice tone="danger" title={formError.title}>
          <p>{formError.text}</p>
        </Notice>
      )}
      <Field
        id="journal-entry-date"
        label={isDeposit ? 'Business day' : 'Withdrawal date'}
        required
        help={
          !isDeposit
            ? 'Withdrawals are dated independently of business days.'
            : alreadyRecorded
              ? `${ledger.name} already has a deposit for this business day (already recorded).`
              : 'Only a closed business day on or after the ledger start date can be saved.'
        }
        error={errors.date}
      >
        {(control) => (
          <input
            {...control}
            ref={dateRef}
            type="date"
            min={isDeposit ? ledger.startDate : undefined}
            max={isDeposit ? shopDate() : undefined}
            value={date}
            onChange={(event) => changeDate(event.target.value)}
          />
        )}
      </Field>
      {suggested !== null && (
        <fieldset className="journal-amount-source">
          <legend>Amount source</legend>
          {(
            [
              ['suggested', 'Use suggested amount'],
              ['manual', 'Enter another amount'],
            ] as const
          ).map(([source, text]) => (
            <label key={source} htmlFor={`journal-entry-source-${source}`}>
              <input
                id={`journal-entry-source-${source}`}
                type="radio"
                name="journal-entry-source"
                value={source}
                checked={amountSource === source}
                onChange={() => changeSource(source)}
              />
              {text}
            </label>
          ))}
        </fieldset>
      )}
      <Field
        id="journal-entry-amount"
        label="Amount"
        required
        help={
          <span className="journal-amount-help">
            {showsSuggestion && (
              <span
                className="journal-suggested"
                id="journal-entry-amount-suggested"
              >
                {formatMoney(suggested)} suggested, not saved
              </span>
            )}
            {day?.gcash && <span>{gcashSources(day)}</span>}
            {day && isShort(day) && (
              <span className="gcash-shortfall">{shortfallText(day)}</span>
            )}
            {day?.suggestedAmountCents === null && (
              <span>No suggestion available for this ledger.</span>
            )}
            <span>
              {isDeposit
                ? '₱0.00 is a saved deposit and marks the day as recorded.'
                : 'Must be greater than ₱0.00.'}
            </span>
          </span>
        }
        error={errors.amount}
      >
        {(control) => (
          <AmountInput
            {...control}
            value={amount}
            onChange={(event) => {
              setAmount(event.target.value);
              setAmountSource('manual');
              setErrors((current) => ({ ...current, amount: undefined }));
            }}
          />
        )}
      </Field>
      <Field id="journal-entry-note" label="Note (optional)">
        {(control) => (
          <textarea
            {...control}
            rows={3}
            value={note}
            onChange={(event) => setNote(event.target.value)}
          />
        )}
      </Field>
    </Dialog>
  );
}
