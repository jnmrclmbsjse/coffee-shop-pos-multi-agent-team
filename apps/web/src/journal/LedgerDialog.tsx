import { cents, type JournalLedgerBalance } from '@coffee-shop/shared';
import { useRef, useState, type FormEvent } from 'react';
import { shopDate } from '../reporting/format';
import { isRefusal, saveFailure, type SaveFailure } from '../saving/save-failure';
import { AmountInput } from '../ui/AmountInput';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { Field } from '../ui/Field';
import { formatDate } from '../ui/format';
import { Notice } from '../ui/Notice';
import { SAVING_WARNING, useLeaveWarning } from '../ui/use-leave-warning';
import {
  JournalApiError,
  createJournalLedger,
  updateJournalLedger,
} from './api';
import { amountForInput, currencyToCents } from './domain';

type LedgerErrors = Partial<
  Record<'name' | 'startDate' | 'startingBalance', string>
>;

/** Adds a ledger, or changes the start date and balance of `ledger`. */
export function LedgerDialog({
  ledger,
  onClose,
  onSaved,
}: {
  ledger: JournalLedgerBalance | null;
  onClose: () => void;
  onSaved: (saved: JournalLedgerBalance) => void;
}) {
  const [draft, setDraft] = useState({
    name: ledger?.name ?? '',
    startDate: ledger?.startDate ?? shopDate(),
    startingBalance: ledger ? amountForInput(ledger.startingBalanceCents) : '',
  });
  const [errors, setErrors] = useState<LedgerErrors>({});
  const [formError, setFormError] = useState<SaveFailure | null>(null);
  const [saving, setSaving] = useState(false);
  useLeaveWarning(saving, SAVING_WARNING);
  const firstFieldRef = useRef<HTMLInputElement>(null);

  const notSaved = ledger ? 'Ledger not updated' : 'Ledger not added';

  function change(field: keyof typeof draft, value: string) {
    setDraft((current) => ({ ...current, [field]: value }));
    setErrors((current) => ({ ...current, [field]: undefined }));
    setFormError(null);
  }

  function refuse(nextErrors: LedgerErrors) {
    setErrors(nextErrors);
    const first = (['name', 'startDate', 'startingBalance'] as const).find(
      (field) => nextErrors[field],
    );
    document.getElementById(`journal-ledger-${first}`)?.focus();
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const nextErrors: LedgerErrors = {};
    if (!ledger && !draft.name.trim()) nextErrors.name = 'Enter a ledger name.';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(draft.startDate)) {
      nextErrors.startDate = 'Choose a valid start date.';
    }
    const balance =
      draft.startingBalance.trim() === ''
        ? undefined
        : currencyToCents(draft.startingBalance, 'Starting balance', {
            allowZero: true,
            allowNegative: true,
          });
    if (balance?.error) nextErrors.startingBalance = balance.error;
    if (Object.keys(nextErrors).length) {
      refuse(nextErrors);
      return;
    }

    setSaving(true);
    setFormError(null);
    try {
      const saved = ledger
        ? await updateJournalLedger(ledger.id, {
            startDate: draft.startDate,
            startingBalanceCents: balance?.cents ?? cents(0),
          })
        : await createJournalLedger({
            name: draft.name.trim(),
            startDate: draft.startDate,
            ...(balance?.cents !== undefined
              ? { startingBalanceCents: balance.cents }
              : {}),
          });
      onSaved(saved);
    } catch (error) {
      setSaving(false);
      if (
        error instanceof JournalApiError &&
        error.reason === 'START_DATE_AFTER_RECORDED_DEPOSIT'
      ) {
        refuse({
          startDate: error.businessDate
            ? `A deposit is already recorded for ${formatDate(error.businessDate)}. Choose that date or earlier, or delete that deposit first.`
            : 'A deposit is already recorded before this date. Choose an earlier date, or delete that deposit first.',
        });
      } else if (
        !ledger &&
        error instanceof JournalApiError &&
        error.status === 409
      ) {
        setFormError({
          title: notSaved,
          text: `A ledger named “${draft.name.trim()}” already exists. Names must be unique, regardless of letter case.`,
        });
      } else {
        const failure = saveFailure(error, 'ledger', { place: 'the ledgers' });
        setFormError(
          isRefusal(error) ? { ...failure, title: notSaved } : failure,
        );
      }
    }
  }

  return (
    <Dialog
      title={ledger ? `Change ${ledger.name} start date` : 'Add ledger'}
      description={
        ledger
          ? 'Closed days before the start date stop showing as outstanding. Recorded deposits and withdrawals are kept.'
          : 'Create a manual set-aside fund ledger.'
      }
      busy={saving}
      initialFocusRef={firstFieldRef}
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
            {ledger ? 'Save changes' : 'Add ledger'}
          </Button>
        </>
      }
    >
      {formError && (
        <Notice tone="danger" title={formError.title}>
          <p>{formError.text}</p>
        </Notice>
      )}
      {!ledger && (
        <Field
          id="journal-ledger-name"
          label="Ledger name"
          required
          help="Names must be unique, regardless of letter case."
          error={errors.name}
        >
          {(control) => (
            <input
              {...control}
              ref={firstFieldRef}
              value={draft.name}
              onChange={(event) => change('name', event.target.value)}
            />
          )}
        </Field>
      )}
      <div className="ui-form-grid">
        <Field
          id="journal-ledger-startDate"
          label="Start date"
          required
          help={
            ledger && 'The first business day you will record for this ledger.'
          }
          error={errors.startDate}
        >
          {(control) => (
            <input
              {...control}
              ref={ledger ? firstFieldRef : undefined}
              type="date"
              value={draft.startDate}
              onChange={(event) => change('startDate', event.target.value)}
            />
          )}
        </Field>
        <Field
          id="journal-ledger-startingBalance"
          label={ledger ? 'Starting balance' : 'Starting balance (optional)'}
          help={
            ledger
              ? 'Money already set aside before the start date. Leave empty for ₱0.00.'
              : 'Leave empty to start at ₱0.00.'
          }
          error={errors.startingBalance}
        >
          {(control) => (
            <AmountInput
              {...control}
              value={draft.startingBalance}
              onChange={(event) =>
                change('startingBalance', event.target.value)
              }
            />
          )}
        </Field>
      </div>
    </Dialog>
  );
}
