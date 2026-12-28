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
import { Notice } from '../catalog/components';
import { BulkTotal } from '../gcash/BulkTotal';
import {
  bulkTotalText,
  gcashSources,
  isShort,
  isWrongAmount,
  shortfallText,
  useOwnDays,
} from '../gcash/bulk-total';
import { formatBusinessDate, formatMoney } from '../reporting/format';
import { saveFailure, type SaveFailure } from '../saving/save-failure';
import { JournalApiError, createJournalDepositsBulk } from './api';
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
 * keying by array index would silently move amounts between days. An amount that
 * nobody typed follows the suggestion.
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
    else if (row.dirty) next[day.businessDate] = row;
    else {
      next[day.businessDate] = {
        ...fresh,
        selected: row.amount && fresh.amount ? row.selected : fresh.selected,
      };
    }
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
  const shortfall = shortfallText(day);
  const isWrong = state.selected && isWrongAmount(state.amount);
  // An empty field is only marked: it is empty for a moment while it is changed.
  const message =
    isWrong && state.amount.trim()
      ? 'Enter the amount without commas, such as 1000.50.'
      : error;

  return (
    <div className="journal-bulk-row">
      <label className="journal-bulk-check">
        <input
          type="checkbox"
          checked={state.selected}
          disabled={disabled}
          aria-label={`Include ${formatBusinessDate(day.businessDate)}`}
          onChange={(event) => onToggle(day.businessDate, event.target.checked)}
        />
        <span>{formatBusinessDate(day.businessDate)}</span>
      </label>
      <div className="journal-bulk-day">
        <strong>
          {gcashSources(day) ?? `Gross ${formatMoney(day.grossSalesCents)}`}
        </strong>
        {showChip ? (
          <span className="compensation-suggested" id={suggestionId}>
            {suggestionLabel(day, false)}
          </span>
        ) : hasSuggestion ? (
          <span className="journal-bulk-overridden" id={suggestionId}>
            {suggestionLabel(day, true)}{' '}
            <button
              className="table-action"
              type="button"
              disabled={disabled}
              onClick={() => onUseSuggestion(day.businessDate)}
            >
              Use suggestion
            </button>
          </span>
        ) : (
          <span className="journal-no-suggestion" id={suggestionId}>
            {suggestionLabel(day, false)}
          </span>
        )}
        {shortfall && <span className="gcash-shortfall">{shortfall}</span>}
      </div>
      <div className="journal-bulk-amount">
        <label htmlFor={amountId}>Deposit amount</label>
        <div className="journal-money-input">
          <span aria-hidden="true">₱</span>
          <input
            id={amountId}
            inputMode="decimal"
            value={state.amount}
            disabled={disabled}
            aria-label={`Deposit amount for ${formatBusinessDate(day.businessDate)}`}
            aria-invalid={Boolean(error) || isWrong}
            aria-describedby={[suggestionId, message ? errorId : '']
              .filter(Boolean)
              .join(' ')}
            onChange={(event) =>
              onChangeAmount(day.businessDate, event.target.value)
            }
          />
        </div>
        {message && (
          <p className="catalog-field-error" id={errorId}>
            {message}
          </p>
        )}
      </div>
    </div>
  );
});

type BulkAddPanelProps = {
  ledgerId: string;
  ledgerName: string;
  startDate: string;
  days: JournalMissingDay[] | null;
  loading: boolean;
  loadError: string;
  onRefresh: () => void;
  /** `shortDays`: the saved days that still need a withdrawal. */
  onSaved: (savedCount: number, shortDays: JournalMissingDay[]) => void;
  /** The answer got lost, so nobody knows whether these days were saved. */
  onUnconfirmed: (shortDays: JournalMissingDay[]) => void;
};

/** Ticks, amounts and totals belong to one ledger. */
export function BulkAddPanel(props: BulkAddPanelProps) {
  const days = useOwnDays(props.ledgerId, props.days, props.loading);
  return <LedgerBulkAdd key={props.ledgerId} {...props} days={days} />;
}

function LedgerBulkAdd({
  ledgerId,
  ledgerName,
  startDate,
  days,
  loading,
  loadError,
  onRefresh,
  onSaved,
  onUnconfirmed,
}: BulkAddPanelProps) {
  const [rows, setRows] = useState<BulkRowStates>({});
  const [errors, setErrors] = useState<BulkRowErrors>({});
  const [formError, setFormError] = useState<SaveFailure | null>(null);
  const [conflict, setConflict] = useState('');
  const [unconfirmed, setUnconfirmed] = useState(false);
  /** After a save, this list is old until the page brings the next one. */
  const [oldDays, setOldDays] = useState<JournalMissingDay[] | null>(null);
  const waiting = days !== null && days === oldDays;
  const [saving, setSaving] = useState(false);
  const selectAllRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setRows((current) => mergeRowStates(days ?? [], current));
    setErrors({});
  }, [days]);

  const toggleRow = useCallback((businessDate: string, selected: boolean) => {
    setRows((current) => {
      const row = current[businessDate];
      if (!row) return current;
      return { ...current, [businessDate]: { ...row, selected } };
    });
    setConflict('');
    setFormError(null);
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
    setConflict('');
    setFormError(null);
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
    () => [...(days ?? [])].sort((left, right) =>
      right.businessDate.localeCompare(left.businessDate),
    ),
    [days],
  );
  const rowOf = (day: JournalMissingDay) =>
    rows[day.businessDate] ?? defaultRowState(day);
  const selectedDays = visibleDays.filter((day) => rowOf(day).selected);
  const total = bulkTotalText(
    selectedDays.map((day) => ({ day, amount: rowOf(day).amount })),
    visibleDays,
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
    setConflict('');
    setFormError(null);
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving || waiting) return;
    setConflict('');
    setFormError(null);
    setUnconfirmed(false);

    if (selectedDays.length === 0) {
      setFormError({
        title: 'Deposits not saved',
        text: 'Tick at least one business day to save.',
      });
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
      setOldDays(days);
      onSaved(deposits.length, selectedDays.filter(isShort));
    } catch (error) {
      if (error instanceof JournalApiError && error.status === 409) {
        // One transaction server-side: a day recorded between the page load and
        // the save rolls the whole batch back, so nothing at all was written.
        setConflict(
          'Nothing was saved this time. One of these days already has a deposit.',
        );
        setOldDays(days);
        onRefresh();
      } else if (error instanceof JournalApiError && error.status < 500) {
        setFormError(saveFailure(error, 'deposits', { isPlural: true }));
      } else {
        // The list can show what was saved: such a day is no longer in it.
        setUnconfirmed(true);
        onUnconfirmed(selectedDays.filter(isShort));
        setOldDays(days);
        onRefresh();
      }
    } finally {
      setSaving(false);
    }
  }

  if (loadError) {
    return (
      <div className="journal-bulk-panel">
        <Notice tone="danger" title="Missing days could not be loaded">
          <p>{loadError}</p>
          <button className="catalog-button small" type="button" onClick={onRefresh}>
            Try again
          </button>
        </Notice>
      </div>
    );
  }

  return (
    <div className="journal-bulk-panel">
      <div className="journal-panel-head">
        <div>
          <h3>Bulk add deposits</h3>
          <p>
            Closed business days on or after{' '}
            {formatBusinessDate(startDate)} with no recorded deposit in{' '}
            {ledgerName}. Saving is all or nothing.
          </p>
        </div>
        <button
          className="catalog-button"
          type="button"
          disabled={loading || saving}
          onClick={onRefresh}
        >
          Refresh list
        </button>
      </div>

      {conflict && (
        <Notice tone="danger" title="Check the list before you save again">
          <p>{conflict}</p>
        </Notice>
      )}
      {formError && (
        <Notice tone="danger" title={formError.title}>
          <p>{formError.text}</p>
        </Notice>
      )}

      {unconfirmed && (
        <Notice tone="danger" title="Check the list before you save again">
          <p>
            We could not confirm that these deposits were saved. The list is
            loaded again: a day that was saved is no longer in it.
          </p>
        </Notice>
      )}

      {days === null ? (
        <div className="journal-state-panel" aria-live="polite">
          <span className="spinner spinner-dark" aria-hidden="true" />
          <h3>Loading business days</h3>
          <p>Getting closed days with no recorded deposit.</p>
        </div>
      ) : visibleDays.length === 0 ? (
        <div className="catalog-empty journal-empty">
          <h3>No deposits to add</h3>
          <p>Every eligible closed business day has a recorded deposit.</p>
        </div>
      ) : (
        <form className="journal-bulk-form" noValidate onSubmit={save}>
          <fieldset className="journal-bulk-fieldset" disabled={saving}>
            <legend className="sr-only">
              Closed business days with no recorded deposit
            </legend>
            <div className="journal-bulk-header">
              <label>
                <input
                  ref={selectAllRef}
                  type="checkbox"
                  checked={allSelected}
                  onChange={(event) => toggleAll(event.target.checked)}
                />
                Select all
              </label>
              <span className="results-meta" aria-live="polite">
                {selectedDays.length} of {visibleDays.length} selected
              </span>
              <BulkTotal total={total} announced />
            </div>
            <div className="journal-bulk-rows">
              {visibleDays.map((day) => (
                <BulkAddRow
                  key={day.businessDate}
                  day={day}
                  state={rowOf(day)}
                  error={errors[day.businessDate]}
                  disabled={saving}
                  onToggle={toggleRow}
                  onChangeAmount={changeAmount}
                  onUseSuggestion={useSuggestion}
                />
              ))}
            </div>
          </fieldset>
          <div className="journal-bulk-actions gcash-bulk-end">
            <span>
              {selectedDays.length}{' '}
              {selectedDays.length === 1 ? 'day' : 'days'} selected
            </span>
            <BulkTotal total={total} />
            <button
              className="catalog-button primary"
              type="submit"
              disabled={saving || waiting || selectedDays.length === 0}
              aria-busy={saving}
            >
              {saving ? 'Saving selected deposits…' : 'Save selected deposits'}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
