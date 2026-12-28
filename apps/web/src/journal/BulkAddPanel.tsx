import type {
  CreateJournalDepositInput,
  JournalMissingDay,
} from '@coffee-shop/shared';
import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from 'react';
import { AmountInput } from '../ui/AmountInput';
import { Button } from '../ui/Button';
import { EmptyState } from '../ui/DataTable';
import { formatDate, formatMoney } from '../ui/format';
import { Loading, Notice } from '../ui/Notice';
import { Panel } from '../ui/Panel';
import { SAVING_WARNING, useLeaveWarning } from '../ui/use-leave-warning';
import {
  JournalApiError,
  createJournalDepositsBulk,
  journalErrorText,
} from './api';
import { amountForInput, currencyToCents } from './domain';

export type BulkRowState = {
  selected: boolean;
  /**
   * Kept as a string so an empty field stays distinguishable from a typed `0`
   * (ADR 0018 §6). A `0` here is a real, savable ₱0 deposit.
   */
  amount: string;
  /** True once the administrator has typed over the server's suggestion. */
  dirty: boolean;
};

type BulkRowStates = Record<string, BulkRowState>;
type BulkRowErrors = Record<string, string>;

function defaultRowState(day: JournalMissingDay): BulkRowState {
  // `null` means the ledger offers no suggestion at all, so there is nothing to
  // prefill and nothing to tick on the administrator's behalf. A `0` suggestion
  // is a real suggestion and is prefilled and ticked like any other.
  const hasSuggestion = day.suggestedAmountCents !== null;
  return {
    selected: hasSuggestion,
    amount: hasSuggestion ? amountForInput(day.suggestedAmountCents!) : '',
    dirty: false,
  };
}

/**
 * Carry forward whatever the administrator has already ticked or typed, keyed by
 * business date. The list is refetched after every save and after a conflict, so
 * keying by array index would silently move amounts between days. A row that was
 * not typed over follows the server's new suggestion and keeps its tick.
 */
function mergeRowStates(
  days: readonly JournalMissingDay[],
  current: BulkRowStates,
): BulkRowStates {
  const next: BulkRowStates = {};
  for (const day of days) {
    const row = current[day.businessDate];
    const fresh = defaultRowState(day);
    if (!row) next[day.businessDate] = fresh;
    else
      next[day.businessDate] = row.dirty
        ? row
        : { ...fresh, selected: row.selected };
  }
  return next;
}

function suggestionLabel(day: JournalMissingDay, dirty: boolean): string {
  if (day.suggestedAmountCents === null) return 'No suggestion available';
  const amount = formatMoney(day.suggestedAmountCents);
  return dirty
    ? `Your amount replaces the ${amount} suggestion`
    : `${amount} suggested, not saved`;
}

const BulkAddRow = memo(function BulkAddRow({
  day,
  state,
  error,
  disabled,
  onToggle,
  onChangeAmount,
  onUseSuggestion,
}: {
  day: JournalMissingDay;
  state: BulkRowState;
  error?: string;
  disabled: boolean;
  onToggle: (businessDate: string, selected: boolean) => void;
  onChangeAmount: (businessDate: string, amount: string) => void;
  onUseSuggestion: (businessDate: string) => void;
}) {
  const amountId = `journal-bulk-amount-${day.businessDate}`;
  const errorId = `${amountId}-error`;
  const suggestionId = `${amountId}-suggestion`;
  const hasSuggestion = day.suggestedAmountCents !== null;
  const showChip = hasSuggestion && !state.dirty;

  return (
    <div className="journal-bulk-row">
      <label className="journal-bulk-check">
        <input
          type="checkbox"
          checked={state.selected}
          disabled={disabled}
          aria-label={`Include ${formatDate(day.businessDate)}`}
          onChange={(event) => onToggle(day.businessDate, event.target.checked)}
        />
        <span>{formatDate(day.businessDate)}</span>
      </label>
      <div className="journal-bulk-day">
        <strong>Gross {formatMoney(day.grossSalesCents)}</strong>
        {showChip ? (
          <span className="journal-suggested" id={suggestionId}>
            {suggestionLabel(day, false)}
          </span>
        ) : hasSuggestion ? (
          <span id={suggestionId}>
            {suggestionLabel(day, true)}{' '}
            <button
              className="journal-text-button"
              type="button"
              disabled={disabled}
              onClick={() => onUseSuggestion(day.businessDate)}
            >
              Use suggestion
            </button>
          </span>
        ) : (
          <span id={suggestionId}>
            {suggestionLabel(day, false)}
          </span>
        )}
      </div>
      <div className="journal-bulk-amount">
        <label htmlFor={amountId}>Deposit amount</label>
        <AmountInput
          id={amountId}
          value={state.amount}
          disabled={disabled}
          aria-label={`Deposit amount for ${formatDate(day.businessDate)}`}
          aria-invalid={Boolean(error)}
          aria-describedby={error ? `${suggestionId} ${errorId}` : suggestionId}
          onChange={(event) =>
            onChangeAmount(day.businessDate, event.target.value)
          }
        />
        {error && (
          <p className="ui-field-error" id={errorId} role="alert">
            {error}
          </p>
        )}
      </div>
    </div>
  );
});

export function MissingDaysFailure({
  message,
  onRetry,
}: {
  message: string;
  onRetry: () => void;
}) {
  return (
    <Notice tone="danger" title="Missing days could not be loaded">
      <p>{message}</p>
      <Button onClick={onRetry}>Try again</Button>
    </Notice>
  );
}

export function BulkAddPanel({
  ledgerId,
  ledgerName,
  startDate,
  days,
  loading,
  loadError,
  onRefresh,
  onSaved,
}: {
  ledgerId: string;
  ledgerName: string;
  startDate: string;
  days: JournalMissingDay[] | null;
  loading: boolean;
  loadError: string;
  onRefresh: () => void;
  onSaved: (savedCount: number) => void;
}) {
  const [rows, setRows] = useState<BulkRowStates>({});
  const [errors, setErrors] = useState<BulkRowErrors>({});
  const [formError, setFormError] = useState('');
  const [conflict, setConflict] = useState(false);
  const [saving, setSaving] = useState(false);
  /** Saved days, which stay in `days` until the page has the new list. */
  const [savedDays, setSavedDays] = useState<readonly string[]>([]);
  const selectAllRef = useRef<HTMLInputElement>(null);
  useLeaveWarning(
    saving ||
      Object.entries(rows).some(
        ([day, row]) => row.dirty && !savedDays.includes(day),
      ),
    saving
      ? SAVING_WARNING
      : 'Leave Bulk add without saving? The amounts you typed will be lost.',
  );

  useEffect(() => {
    setRows((current) => mergeRowStates(days ?? [], current));
    setErrors({});
    setSavedDays([]);
  }, [days]);

  const toggleRow = useCallback((businessDate: string, selected: boolean) => {
    setRows((current) => {
      const row = current[businessDate];
      if (!row) return current;
      return { ...current, [businessDate]: { ...row, selected } };
    });
    setConflict(false);
    setFormError('');
  }, []);

  const changeAmount = useCallback((businessDate: string, amount: string) => {
    setRows((current) => {
      const row = current[businessDate];
      if (!row) return current;
      return { ...current, [businessDate]: { ...row, amount, dirty: true } };
    });
    setErrors((current) => {
      if (!(businessDate in current)) return current;
      const next = { ...current };
      delete next[businessDate];
      return next;
    });
    setConflict(false);
    setFormError('');
  }, []);

  const useSuggestion = useCallback(
    (businessDate: string) => {
      const day = days?.find((entry) => entry.businessDate === businessDate);
      if (!day || day.suggestedAmountCents === null) return;
      setRows((current) => {
        const row = current[businessDate];
        if (!row) return current;
        return {
          ...current,
          [businessDate]: {
            ...row,
            amount: amountForInput(day.suggestedAmountCents!),
            dirty: false,
          },
        };
      });
      setErrors((current) => {
        if (!(businessDate in current)) return current;
        const next = { ...current };
        delete next[businessDate];
        return next;
      });
    },
    [days],
  );

  // Missing-day payloads are not an ordering contract. Keep the operator's
  // most recent catch-up work at the top even if an API or fixture returns an
  // older-first list.
  const visibleDays = useMemo(
    () =>
      (days ?? [])
        .filter((day) => !savedDays.includes(day.businessDate))
        .sort((left, right) =>
          right.businessDate.localeCompare(left.businessDate),
        ),
    [days, savedDays],
  );
  const selectedDays = visibleDays.filter(
    (day) => rows[day.businessDate]?.selected,
  );
  const allSelected =
    visibleDays.length > 0 && selectedDays.length === visibleDays.length;

  useEffect(() => {
    if (selectAllRef.current) {
      selectAllRef.current.indeterminate =
        selectedDays.length > 0 && !allSelected;
    }
  }, [allSelected, selectedDays.length]);

  function toggleAll(selected: boolean) {
    setRows((current) => {
      const next: BulkRowStates = { ...current };
      for (const day of visibleDays) {
        const row = next[day.businessDate];
        if (row) next[day.businessDate] = { ...row, selected };
      }
      return next;
    });
    setConflict(false);
    setFormError('');
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    setConflict(false);
    setFormError('');

    if (selectedDays.length === 0) {
      setFormError('Tick at least one business day to save.');
      return;
    }

    const nextErrors: BulkRowErrors = {};
    const deposits: CreateJournalDepositInput[] = [];
    for (const day of selectedDays) {
      const amount = currencyToCents(
        rows[day.businessDate]!.amount,
        'Deposit amount',
        { allowZero: true },
      );
      if (amount.error !== undefined) {
        nextErrors[day.businessDate] = amount.error;
        continue;
      }
      // Unticked days never reach here: the server has no concept of a skipped
      // day, so they are simply absent from the payload (ADR 0018 §6). A ticked
      // row holding `0` is a real ₱0 deposit and is sent.
      deposits.push({
        businessDate: day.businessDate,
        amountCents: amount.cents,
      });
    }

    if (Object.keys(nextErrors).length) {
      setErrors(nextErrors);
      const first = selectedDays.find((day) => nextErrors[day.businessDate]);
      if (first) {
        requestAnimationFrame(() =>
          document
            .getElementById(`journal-bulk-amount-${first.businessDate}`)
            ?.focus(),
        );
      }
      return;
    }

    setSaving(true);
    try {
      await createJournalDepositsBulk(ledgerId, { deposits });
      setSavedDays(deposits.map((deposit) => deposit.businessDate));
      onSaved(deposits.length);
    } catch (error) {
      if (error instanceof JournalApiError && error.status === 409) {
        // One transaction server-side: a day recorded between the page load and
        // the save rolls the whole batch back, so nothing at all was written.
        setConflict(true);
        onRefresh();
      } else {
        setFormError(
          journalErrorText(
            error,
            'The selected deposits could not be saved. Try again.',
          ),
        );
      }
    } finally {
      setSaving(false);
    }
  }

  if (loadError && days === null) {
    return <MissingDaysFailure message={loadError} onRetry={onRefresh} />;
  }

  return (
    <Panel
      className="journal-bulk-panel"
      title="Bulk add deposits"
      help={`Closed business days on or after ${formatDate(startDate)} with no recorded deposit in ${ledgerName}. Saving is all or nothing.`}
      actions={
        <Button busy={loading} disabled={saving} onClick={onRefresh}>
          Refresh list
        </Button>
      }
    >
      {(loadError || conflict || formError) && (
        <div className="journal-bulk-message">
          {loadError && (
            <MissingDaysFailure message={loadError} onRetry={onRefresh} />
          )}
          {conflict && (
            <Notice tone="danger" title="Nothing was saved">
              <p>
                Another deposit was recorded for one of the selected business
                days, so nothing at all was saved.
                {!loading &&
                  !loadError &&
                  ' The list below has been refreshed. Review your selections and save again.'}
              </p>
            </Notice>
          )}
          {formError && (
            <Notice tone="danger" title="Deposits not saved">
              <p>{formError}</p>
            </Notice>
          )}
        </div>
      )}

      {days === null ? (
        <Loading label="Loading business days…" />
      ) : visibleDays.length === 0 ? (
        <EmptyState title="No deposits to add">
          <p>Every eligible closed business day has a recorded deposit.</p>
        </EmptyState>
      ) : (
        <form noValidate onSubmit={save}>
          <fieldset className="journal-bulk-fieldset" disabled={saving}>
            <legend className="sr-only">
              Closed business days with no recorded deposit
            </legend>
            <div className="journal-bulk-header">
              <label className="journal-bulk-check">
                <input
                  ref={selectAllRef}
                  type="checkbox"
                  checked={allSelected}
                  onChange={(event) => toggleAll(event.target.checked)}
                />
                <span>Select all</span>
              </label>
              <span aria-live="polite">
                {selectedDays.length} of {visibleDays.length} selected
              </span>
            </div>
            {visibleDays.map((day) => (
              <BulkAddRow
                key={day.businessDate}
                day={day}
                state={rows[day.businessDate] ?? defaultRowState(day)}
                error={errors[day.businessDate]}
                disabled={saving}
                onToggle={toggleRow}
                onChangeAmount={changeAmount}
                onUseSuggestion={useSuggestion}
              />
            ))}
          </fieldset>
          <div className="journal-bulk-actions">
            <Button
              kind="primary"
              type="submit"
              busy={saving}
              disabled={selectedDays.length === 0}
            >
              Save selected deposits
            </Button>
          </div>
        </form>
      )}
    </Panel>
  );
}
