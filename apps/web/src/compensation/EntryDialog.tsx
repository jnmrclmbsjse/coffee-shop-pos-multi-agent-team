import {
  addMoney,
  ALLOWANCE_DESCRIPTION_PRESETS,
  cents,
  CompensationAdjustmentKind,
  type DailyGrossSalesSuggestion,
  type StaffCompensationEntry,
  type StaffMember,
  type UnconfirmedDrawerSalary,
} from '@coffee-shop/shared';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useReady } from '../gcash/use-ready';
import { shopDate } from '../reporting/format';
import {
  isRefusal,
  newEntryFailure,
  saveFailure,
  type SaveFailure,
} from '../saving/save-failure';
import { AmountInput } from '../ui/AmountInput';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { ErrorSummary } from '../ui/ErrorSummary';
import { Field } from '../ui/Field';
import { formatDate, formatMoney } from '../ui/format';
import { Notice } from '../ui/Notice';
import { useMounted } from '../ui/use-mounted';
import { SAVING_WARNING, useLeaveWarning } from '../ui/use-leave-warning';
import {
  CompensationApiError,
  createCompensationEntry,
  getDailyGrossSuggestion,
  listCompensationAdjustments,
  listCompensationEntries,
  updateCompensationEntry,
} from './api';
import {
  adjustmentAmountToCents,
  amountForInput,
  currencyToCents,
  formatCommissionRate,
} from './money';
import { StaffOptions } from './StaffOptions';
import { usePaySaveReminder } from './pay-reminders';
import { useDaySave } from './use-day-save';

/** What a save or delete ended with after its window was closed by Back. */
export interface LateResult {
  tone: 'success' | 'danger';
  title: string;
  message: string;
  takeFocus?: boolean;
}

interface EntryDraft {
  id?: string;
  staffMemberId: string;
  staffMemberDisplayName: string;
  workDate: string;
  salary: string;
  commission: string;
  personalCommission: string;
  includeLoadAllowance: boolean;
  loadAllowanceAmount: string;
}

type DraftField =
  | 'staffMemberId'
  | 'workDate'
  | 'salary'
  | 'commission'
  | 'personalCommission'
  | 'loadAllowanceAmount';
type DraftErrors = Partial<Record<DraftField, string>>;
type GrossState =
  | { status: 'loading' }
  | { status: 'ready'; suggestion: DailyGrossSalesSuggestion }
  | { status: 'error' };
type SuggestionFlags = {
  salary: boolean;
  commission: boolean;
  personalCommission: boolean;
};

const NO_SUGGESTIONS: SuggestionFlags = {
  salary: false,
  commission: false,
  personalCommission: false,
};

const EMPTY_DRAFT: EntryDraft = {
  staffMemberId: '',
  staffMemberDisplayName: '',
  workDate: '',
  salary: '',
  commission: '',
  personalCommission: '',
  includeLoadAllowance: false,
  loadAllowanceAmount: '',
};

const FIELD_ORDER: readonly DraftField[] = [
  'staffMemberId',
  'workDate',
  'salary',
  'commission',
  'personalCommission',
  'loadAllowanceAmount',
];

function draftOf(entry: StaffCompensationEntry): EntryDraft {
  return {
    ...EMPTY_DRAFT,
    id: entry.id,
    staffMemberId: entry.staffMemberId,
    staffMemberDisplayName: entry.staffMemberDisplayName,
    workDate: entry.workDate,
    salary: amountForInput(entry.salaryCents),
    commission: amountForInput(entry.commissionCents),
    personalCommission: amountForInput(entry.personalCommissionCents),
  };
}

/** Empty without a base salary, or while the staff list is not there yet. */
function baseSalaryText(staff: readonly StaffMember[], id: string): string {
  const base = staff.find((member) => member.id === id)?.baseSalaryCents ?? null;
  return base === null ? '' : amountForInput(base);
}

function serverValidationErrors(error: CompensationApiError): DraftErrors {
  if (error.status !== 400) return {};
  const messages = error.messages.join(' ').toLowerCase();
  const next: DraftErrors = {};
  if (error.field === 'staffMemberId' || messages.includes('staffmemberid')) {
    next.staffMemberId = 'Choose a valid staff member.';
  }
  if (error.field === 'workDate' || messages.includes('workdate')) {
    next.workDate = 'Choose a valid work date.';
  }
  if (error.field === 'salaryCents' || messages.includes('salarycents')) {
    next.salary = 'Enter a valid, non-negative salary amount.';
  }
  if (error.field === 'commissionCents' || messages.includes('commissioncents')) {
    next.commission = 'Enter a valid, non-negative commission amount.';
  }
  if (
    error.field === 'loadAllowance.amountCents' ||
    messages.includes('loadallowance.amountcents')
  ) {
    next.loadAllowanceAmount = 'Enter a valid load allowance amount.';
  }
  return next;
}

function personalRateHelp(draft: EntryDraft, gross: GrossState | null): string {
  if (draft.id) return 'PHP, up to 2 decimal places. Zero is allowed.';
  if (!draft.staffMemberId) {
    return 'Choose a staff member to see their personal rate.';
  }
  if (gross?.status !== 'ready') return 'Checking the personal rate…';
  const rate = gross.suggestion.personalCommissionRateCents;
  return rate === null
    ? 'No personal rate'
    : `${formatCommissionRate(rate)} per ₱1,000`;
}

export function EntryDialog({
  entry,
  start,
  staff,
  onClose,
  onSaved,
  onLate,
  onCheckList,
}: {
  /** Null adds a new record. */
  entry: StaffCompensationEntry | null;
  /** A new record opens with the person and day of this confirmed salary. */
  start?: UnconfirmedDrawerSalary;
  staff: readonly StaffMember[];
  onClose: () => void;
  onSaved: (saved: StaffCompensationEntry, message: string) => void;
  onLate: (result: LateResult) => void;
  /** The list on the page may be old: nobody knows whether this was saved. */
  onCheckList: () => void;
}) {
  const mounted = useMounted();
  const [draft, setDraft] = useState<EntryDraft>(() =>
    entry
      ? draftOf(entry)
      : {
          ...EMPTY_DRAFT,
          staffMemberId: start?.staffMemberId ?? '',
          staffMemberDisplayName: start?.staffMemberName ?? '',
          workDate: start?.businessDate ?? shopDate(),
        },
  );
  const ready = useReady();
  const [errors, setErrors] = useState<DraftErrors>({});
  const [modalError, setModalError] = useState<SaveFailure | null>(null);
  const [conflict, setConflict] = useState('');
  const [found, setFound] = useState<StaffCompensationEntry>();
  /** Add record was pressed before the sales check came back. */
  const [pressedEarly, setPressedEarly] = useState(false);
  const [gross, setGross] = useState<GrossState | null>(null);
  /** The amounts that still show the suggestion. */
  const [suggestionSource, setSuggestionSource] = useState(NO_SUGGESTIONS);
  /** The amounts typed by hand, which a late suggestion must not replace. */
  const suggestionDirtyRef = useRef(NO_SUGGESTIONS);
  const [duplicateLoadAllowance, setDuplicateLoadAllowance] = useState(false);
  // The commission before the last "Split in 2", kept so the split can be
  // undone. Cleared whenever the commission changes any other way.
  const [commissionBeforeSplit, setCommissionBeforeSplit] = useState<
    string | null
  >(null);
  const [saving, setSaving] = useState(false);
  // Another tab is safe: the page then says how the save ended.
  useLeaveWarning(saving, SAVING_WARNING, { isOtherTabSafe: true });
  const reminder = usePaySaveReminder('daily record');
  const daySave = useDaySave();
  const staffRef = useRef<HTMLSelectElement>(null);
  const salaryRef = useRef<HTMLInputElement>(null);
  const loadAllowanceCheckboxRef = useRef<HTMLInputElement>(null);
  const loadAllowanceAmountRef = useRef<HTMLInputElement>(null);

  // The staff list can come after the window opened.
  useEffect(() => {
    if (
      !start ||
      draft.id ||
      draft.staffMemberId !== start.staffMemberId ||
      draft.salary !== '' ||
      suggestionDirtyRef.current.salary
    ) {
      return;
    }
    const salary = baseSalaryText(staff, start.staffMemberId);
    if (!salary) return;
    setDraft((current) => ({ ...current, salary }));
    setSuggestionSource((source) => ({ ...source, salary: true }));
    setErrors((current) => {
      const next = { ...current };
      delete next.salary;
      return next;
    });
  }, [staff]);

  useEffect(() => {
    if (draft.id || !/^\d{4}-\d{2}-\d{2}$/.test(draft.workDate)) {
      setGross(null);
      return;
    }

    let current = true;
    const requestedWorkDate = draft.workDate;
    setGross({ status: 'loading' });
    setSuggestionSource((source) => ({
      ...source,
      commission: false,
      personalCommission: false,
    }));
    const requestedStaffMemberId = draft.staffMemberId;
    void (
      requestedStaffMemberId
        ? getDailyGrossSuggestion(requestedWorkDate, requestedStaffMemberId)
        : getDailyGrossSuggestion(requestedWorkDate)
    )
      .then((suggestion) => {
        if (!current) return;
        setGross({ status: 'ready', suggestion });
        const commissionIsDirty = suggestionDirtyRef.current.commission;
        const personalCommissionIsDirty =
          suggestionDirtyRef.current.personalCommission;
        setDraft((currentDraft) =>
          !currentDraft.id &&
          currentDraft.workDate === requestedWorkDate &&
          currentDraft.staffMemberId === requestedStaffMemberId
            ? {
                ...currentDraft,
                ...(!commissionIsDirty
                  ? {
                      commission: amountForInput(
                        suggestion.suggestedCommissionCents,
                      ),
                    }
                  : {}),
                ...(!personalCommissionIsDirty
                  ? {
                      personalCommission: amountForInput(
                        suggestion.suggestedPersonalCommissionCents ?? cents(0),
                      ),
                    }
                  : {}),
              }
            : currentDraft,
        );
        setSuggestionSource((source) => ({
          ...source,
          commission: !commissionIsDirty,
          personalCommission: !personalCommissionIsDirty,
        }));
        setErrors((currentErrors) => {
          const next = { ...currentErrors };
          if (!commissionIsDirty) delete next.commission;
          if (!personalCommissionIsDirty) delete next.personalCommission;
          return next;
        });
      })
      .catch(() => {
        if (current) setGross({ status: 'error' });
      });

    return () => {
      current = false;
    };
  }, [draft.id, draft.workDate, draft.staffMemberId]);

  useEffect(() => {
    if (
      draft.id ||
      !draft.includeLoadAllowance ||
      !draft.staffMemberId ||
      !/^\d{4}-\d{2}-\d{2}$/.test(draft.workDate)
    ) {
      setDuplicateLoadAllowance(false);
      return;
    }

    let current = true;
    const loadAllowanceDescription = ALLOWANCE_DESCRIPTION_PRESETS[0]
      .trim()
      .toLocaleLowerCase('en-US');
    void listCompensationAdjustments({
      staffMemberId: draft.staffMemberId,
      from: draft.workDate,
      to: draft.workDate,
    })
      .then((adjustments) => {
        if (!current) return;
        setDuplicateLoadAllowance(
          adjustments.some(
            (adjustment) =>
              adjustment.kind === CompensationAdjustmentKind.ALLOWANCE &&
              adjustment.description.trim().toLocaleLowerCase('en-US') ===
                loadAllowanceDescription,
          ),
        );
      })
      .catch(() => {
        if (current) setDuplicateLoadAllowance(false);
      });

    return () => {
      current = false;
    };
  }, [
    draft.id,
    draft.includeLoadAllowance,
    draft.staffMemberId,
    draft.workDate,
  ]);

  const salaryResult = currencyToCents(draft.salary, 'Salary');
  const commissionResult = currencyToCents(draft.commission, 'Commission');
  const personalCommissionResult = currencyToCents(
    draft.personalCommission,
    'Personal commission',
  );
  const previewTotal =
    salaryResult.cents !== undefined &&
    commissionResult.cents !== undefined &&
    personalCommissionResult.cents !== undefined
      ? addMoney(
          salaryResult.cents,
          commissionResult.cents,
          personalCommissionResult.cents,
        )
      : null;
  const hasPersonalRate =
    gross?.status === 'ready' &&
    gross.suggestion.personalCommissionRateCents !== null;
  const stillChecking = pressedEarly && gross?.status === 'loading';
  const existing =
    conflict &&
    found?.staffMemberId === draft.staffMemberId &&
    found.workDate === draft.workDate
      ? found
      : undefined;
  const isStart =
    start !== undefined &&
    !draft.id &&
    draft.staffMemberId === start.staffMemberId &&
    draft.workDate === start.businessDate;

  function openExisting(found: StaffCompensationEntry) {
    suggestionDirtyRef.current = NO_SUGGESTIONS;
    setSuggestionSource(NO_SUGGESTIONS);
    setCommissionBeforeSplit(null);
    setDraft(draftOf(found));
    daySave.renew();
    setErrors({});
    setModalError(null);
    setConflict('');
    salaryRef.current?.focus();
  }

  function showErrors(next: DraftErrors) {
    setErrors(next);
    const first = FIELD_ORDER.find((field) => next[field]);
    if (first) document.getElementById(`compensation-${first}`)?.focus();
  }

  // Staff on duty share the shop commission by hand (story #503 scope notes);
  // this halves the current amount, rounding down to the centavo.
  function splitCommission() {
    if (commissionResult.cents === undefined) return;
    const before = draft.commission;
    changeDraft(
      'commission',
      amountForInput(cents(Math.floor(commissionResult.cents / 2))),
    );
    setCommissionBeforeSplit(before);
  }

  function undoCommissionSplit() {
    if (commissionBeforeSplit === null) return;
    changeDraft('commission', commissionBeforeSplit);
  }

  function changeDraft(field: DraftField, value: string) {
    if (
      field === 'commission' ||
      field === 'staffMemberId' ||
      field === 'workDate'
    ) {
      setCommissionBeforeSplit(null);
    }
    if (field === 'staffMemberId') {
      const selected = staff.find((member) => member.id === value);
      const salary = baseSalaryText(staff, value);
      const commissionSuggestion =
        gross?.status === 'ready'
          ? amountForInput(gross.suggestion.suggestedCommissionCents)
          : draft.commission;
      suggestionDirtyRef.current = NO_SUGGESTIONS;
      setSuggestionSource({
        salary: salary !== '',
        commission: gross?.status === 'ready',
        // The loaded suggestion belongs to the previous staff member's rate;
        // the effect refetches for the new one and fills this field.
        personalCommission: false,
      });
      setDraft({
        ...draft,
        staffMemberId: value,
        staffMemberDisplayName: selected?.displayName ?? '',
        salary,
        commission: commissionSuggestion,
        personalCommission: '',
      });
    } else if (field === 'workDate') {
      suggestionDirtyRef.current = NO_SUGGESTIONS;
      setSuggestionSource((source) => ({
        ...source,
        commission: false,
        personalCommission: false,
      }));
      setDraft({
        ...draft,
        workDate: value,
        commission: '',
        personalCommission: '',
      });
    } else {
      if (field === 'salary' || field === 'commission' || field === 'personalCommission') {
        suggestionDirtyRef.current = {
          ...suggestionDirtyRef.current,
          [field]: true,
        };
        setSuggestionSource((current) => ({ ...current, [field]: false }));
      }
      setDraft({ ...draft, [field]: value });
    }
    setErrors((current) => {
      const next = { ...current };
      delete next[field];
      return next;
    });
    // An earlier try can still be saved, so that stays said.
    if (!daySave.isPending()) setModalError(null);
    setConflict('');
    setPressedEarly(false);
  }

  function toggleLoadAllowance(checked: boolean) {
    if (draft.id) return;
    setDraft({
      ...draft,
      includeLoadAllowance: checked,
      loadAllowanceAmount: checked ? draft.loadAllowanceAmount : '',
    });
    setErrors((current) => {
      const next = { ...current };
      delete next.loadAllowanceAmount;
      return next;
    });
    setDuplicateLoadAllowance(false);
    if (!daySave.isPending()) setModalError(null);
    setConflict('');
    requestAnimationFrame(() => {
      if (checked) loadAllowanceAmountRef.current?.focus();
      else loadAllowanceCheckboxRef.current?.focus();
    });
  }

  function validateDraft(): DraftErrors {
    const next: DraftErrors = {};
    if (!draft.id) {
      if (!draft.staffMemberId) {
        next.staffMemberId = 'Choose a staff member.';
      }
      if (!draft.workDate) next.workDate = 'Choose a work date.';
      else if (!/^\d{4}-\d{2}-\d{2}$/.test(draft.workDate)) {
        next.workDate = 'Choose a valid work date.';
      } else if (draft.workDate > shopDate()) {
        next.workDate = 'Choose today or an earlier date.';
      }
    }
    if (salaryResult.error) next.salary = salaryResult.error;
    if (commissionResult.error) next.commission = commissionResult.error;
    if (personalCommissionResult.error) {
      next.personalCommission = personalCommissionResult.error;
    }
    if (!draft.id && draft.includeLoadAllowance) {
      const loadAllowanceResult = adjustmentAmountToCents(
        draft.loadAllowanceAmount,
      );
      if (loadAllowanceResult.error) {
        next.loadAllowanceAmount = loadAllowanceResult.error;
      }
    }
    return next;
  }

  async function saveEntry(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving || (start && !ready)) return;
    const nextErrors = validateDraft();
    if (gross?.status === 'loading') {
      // The check fills these, so an empty one is not the person's mistake.
      const waiting = (['commission', 'personalCommission'] as const).filter(
        (field) => draft[field].trim() === '',
      );
      for (const field of waiting) delete nextErrors[field];
      if (waiting.length) {
        setPressedEarly(true);
        showErrors(nextErrors);
        return;
      }
    }
    if (Object.keys(nextErrors).length) {
      showErrors(nextErrors);
      return;
    }
    const isRetry = daySave.isPending();
    setSaving(true);
    setModalError(null);
    setConflict('');
    try {
      const amounts = {
        salaryCents: salaryResult.cents!,
        commissionCents: commissionResult.cents!,
        personalCommissionCents: personalCommissionResult.cents!,
      };
      const loadAllowanceResult = draft.includeLoadAllowance
        ? adjustmentAmountToCents(draft.loadAllowanceAmount)
        : undefined;
      reminder.started([draft.workDate]);
      const saved = draft.id
        ? await updateCompensationEntry(draft.id, amounts)
        : await createCompensationEntry({
            clientGeneratedId: daySave.idFor(draft.workDate),
            staffMemberId: draft.staffMemberId,
            workDate: draft.workDate,
            ...amounts,
            ...(loadAllowanceResult?.cents !== undefined
              ? { loadAllowance: { amountCents: loadAllowanceResult.cents } }
              : {}),
          });
      const allowanceNotice =
        !draft.id && loadAllowanceResult?.cents !== undefined
          ? ` A ${formatMoney(loadAllowanceResult.cents)} load allowance was also recorded.`
          : '';
      const message = `${saved.staffMemberDisplayName}'s ${formatDate(saved.workDate)} record was ${draft.id ? 'updated' : 'added'}. Daily total: ${formatMoney(saved.dailyTotalCents)}.${allowanceNotice}`;
      reminder.ended();
      if (mounted.current) onSaved(saved, message);
      else onLate({ tone: 'success', title: 'Daily record saved', message });
    } catch (error) {
      reminder.ended(error);
      setSaving(false);
      const conflictText =
        error instanceof CompensationApiError &&
        error.status === 409 &&
        error.reason !== 'ALREADY_SAVED_DIFFERENTLY' &&
        error.reason !== 'SAVED_ENTRY_REMOVED'
          ? `Nothing was changed. ${draft.staffMemberDisplayName} already has a record for ${formatDate(draft.workDate)}.${draft.includeLoadAllowance ? ' No load allowance was recorded either.' : ''}`
          : '';
      const serverErrors =
        error instanceof CompensationApiError && !isRetry
          ? serverValidationErrors(error)
          : {};
      const isRefused = isRefusal(error);
      const failure = draft.id
        ? saveFailure(error, 'daily record', {
            place: `the daily records for ${formatDate(draft.workDate)}`,
          })
        : draft.includeLoadAllowance && isRefused && !isRetry
          ? saveFailure(error, 'daily record', {
              refused:
                'Nothing was recorded. The daily record and the load allowance are saved together, so neither was saved. Try again.',
            })
          : newEntryFailure(error, 'daily record', {
              isRetry,
              isWindowOpen: mounted.current,
              place: `the daily records for ${daySave.daysText()}`,
            });
      if (!isRefused || isRetry || conflictText) onCheckList();
      if (isRefused && !isRetry) daySave.renew();
      if (!mounted.current) {
        onLate({
          tone: 'danger',
          title: failure.title,
          message: `${draft.staffMemberDisplayName}, ${formatDate(draft.workDate)}: ${conflictText || Object.values(serverErrors).join(' ') || failure.text}`,
        });
      } else if (conflictText) {
        setConflict(conflictText);
        // The lists on the page can be filtered, or older than the record.
        void listCompensationEntries({
          staffMemberId: draft.staffMemberId,
          from: draft.workDate,
          to: draft.workDate,
        }).then(
          ([record]) => setFound(record),
          () => undefined,
        );
      } else if (Object.keys(serverErrors).length) showErrors(serverErrors);
      else setModalError(failure);
    }
  }

  return (
    <Dialog
      title={draft.id ? 'Edit daily record' : 'Add daily record'}
      description={
        draft.id
          ? 'Update the amounts for this record.'
          : isStart
            ? `No daily record for ${start.staffMemberName} on ${formatDate(start.businessDate)} yet. The ${formatMoney(start.amountCents)} is money taken. This form is for what ${start.staffMemberName} earned. If ${start.staffMemberName} did not work that day, choose Cancel.${start.dayIsOpen ? ' Commission is from the sales so far. Check it again after the day closes.' : ''}`
            : 'Record salary and commission for one work date.'
      }
      busy={saving}
      // It opened by itself, so a phone must not put its keyboard over it.
      initialFocusRef={start ? undefined : entry ? salaryRef : staffRef}
      onClose={onClose}
      onSubmit={saveEntry}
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
            {draft.id ? 'Save changes' : 'Add record'}
          </Button>
        </>
      }
    >
      <ErrorSummary
        title="Fix the following"
        items={FIELD_ORDER.flatMap((field) => {
          const message = errors[field];
          return message ? [{ id: `compensation-${field}`, message }] : [];
        })}
      />
      {stillChecking && (
        <Notice
          tone="danger"
          title="Still checking sales for this date. Try again in a moment."
          takeFocus={Object.keys(errors).length === 0}
        />
      )}
      {modalError && (
        <Notice tone="danger" title={modalError.title} takeFocus>
          <p>{modalError.text}</p>
        </Notice>
      )}
      {conflict && (
        <div className="compensation-conflict">
          <Notice tone="danger" title="A record already exists" takeFocus>
            <p>{conflict}</p>
            {existing && (
              <Button onClick={() => openExisting(existing)}>
                Open the existing record
              </Button>
            )}
          </Notice>
        </div>
      )}
      {draft.id ? (
        <dl className="compensation-fixed-context">
          <div>
            <dt>Staff member</dt>
            <dd>{draft.staffMemberDisplayName}</dd>
          </div>
          <div>
            <dt>Work date</dt>
            <dd>{formatDate(draft.workDate)}</dd>
          </div>
        </dl>
      ) : (
        <div className="ui-form-grid">
          <Field
            id="compensation-staffMemberId"
            label="Staff member"
            required
            error={errors.staffMemberId}
          >
            {(control) => (
              <select
                {...control}
                ref={staffRef}
                value={draft.staffMemberId}
                onChange={(event) =>
                  changeDraft('staffMemberId', event.target.value)
                }
              >
                <option value="">Choose a staff member</option>
                {start &&
                  !staff.some(({ id }) => id === start.staffMemberId) && (
                    <option value={start.staffMemberId}>
                      {start.staffMemberName}
                      {start.staffMemberIsActive ? '' : ' (No longer active)'}
                    </option>
                  )}
                <StaffOptions staff={staff} />
              </select>
            )}
          </Field>
          <Field
            id="compensation-workDate"
            label="Work date"
            required
            help="Today or earlier."
            error={errors.workDate}
          >
            {(control) => (
              <input
                {...control}
                type="date"
                max={shopDate()}
                value={draft.workDate}
                onChange={(event) => changeDraft('workDate', event.target.value)}
              />
            )}
          </Field>
        </div>
      )}

      {!draft.id && gross && (
        <div className="compensation-gross" role="status" aria-live="polite">
          <div>
            <strong>Gross sales for this date</strong>
            <p>
              All completed sales for this business date. Commission suggestion:
              ₱50 for every full ₱1,000.
            </p>
            {gross.status === 'ready' && !gross.suggestion.hasBusinessDay && (
              <p className="compensation-gross-note">
                No business day on this date
              </p>
            )}
            {gross.status === 'error' && (
              <Notice tone="danger" title="Gross sales unavailable">
                <p>
                  Sales for this date could not be loaded. The commission
                  suggestion is unavailable. Enter the commission by hand.
                </p>
              </Notice>
            )}
          </div>
          <strong className="num">
            {gross.status === 'loading'
              ? 'Checking…'
              : gross.status === 'ready'
                ? formatMoney(gross.suggestion.grossSalesCents)
                : 'Unavailable'}
          </strong>
        </div>
      )}

      <div className="ui-form-grid">
        <Field
          id="compensation-salary"
          label="Salary amount"
          required
          help={
            <>
              PHP, up to 2 decimal places. Zero is allowed.
              {suggestionSource.salary && (
                <span
                  className="compensation-suggested"
                  id="compensation-salary-suggested"
                >
                  From base salary
                </span>
              )}
            </>
          }
          error={errors.salary}
        >
          {(control) => (
            <AmountInput
              {...control}
              ref={salaryRef}
              value={draft.salary}
              onChange={(event) => changeDraft('salary', event.target.value)}
            />
          )}
        </Field>
        <div>
          <Field
            id="compensation-commission"
            label="Commission amount"
            required
            help={
              <>
                PHP, up to 2 decimal places. Zero is allowed.
                {suggestionSource.commission && (
                  <span
                    className="compensation-suggested"
                    id="compensation-commission-suggested"
                  >
                    Suggested from gross sales
                  </span>
                )}
              </>
            }
            error={errors.commission}
          >
            {(control) => (
              <AmountInput
                {...control}
                value={draft.commission}
                onChange={(event) =>
                  changeDraft('commission', event.target.value)
                }
              />
            )}
          </Field>
          {!draft.id && (
            <div className="compensation-split">
              <Button
                disabled={
                  commissionResult.cents === undefined ||
                  commissionResult.cents === 0
                }
                onClick={splitCommission}
              >
                Split in 2
              </Button>
              {commissionBeforeSplit !== null && (
                <>
                  <span role="status">Split from ₱{commissionBeforeSplit}</span>
                  <Button onClick={undoCommissionSplit}>Undo</Button>
                </>
              )}
            </div>
          )}
        </div>
        <Field
          id="compensation-personalCommission"
          label="Personal commission"
          required
          help={
            <>
              <span>{personalRateHelp(draft, gross)}</span>
              {suggestionSource.personalCommission && hasPersonalRate && (
                <span className="compensation-suggested">
                  Suggested from personal rate
                </span>
              )}
            </>
          }
          error={errors.personalCommission}
        >
          {(control) => (
            <AmountInput
              {...control}
              value={draft.personalCommission}
              onChange={(event) =>
                changeDraft('personalCommission', event.target.value)
              }
            />
          )}
        </Field>
      </div>

      <div className="compensation-total" aria-live="polite">
        <div>
          <strong>Daily total</strong>
          <p>
            Computed from salary + commission + personal commission. Not
            editable.
          </p>
        </div>
        <strong className="num">
          {previewTotal === null ? 'Not available' : formatMoney(previewTotal)}
        </strong>
      </div>

      {!draft.id && (
        <div className="compensation-load-allowance">
          <label>
            <input
              ref={loadAllowanceCheckboxRef}
              id="compensation-loadAllowance"
              type="checkbox"
              checked={draft.includeLoadAllowance}
              onChange={(event) => toggleLoadAllowance(event.target.checked)}
            />
            <span>
              <strong>Include load allowance</strong>
              <small>
                Recorded as a separate allowance dated the work date. Not
                included in the daily total.
              </small>
            </span>
          </label>
          {draft.includeLoadAllowance && (
            <Field
              id="compensation-loadAllowanceAmount"
              label="Load allowance amount"
              help="Positive pesos, up to two decimal places. Minimum ₱0.01."
              error={errors.loadAllowanceAmount}
            >
              {(control) => (
                <AmountInput
                  {...control}
                  ref={loadAllowanceAmountRef}
                  value={draft.loadAllowanceAmount}
                  onChange={(event) =>
                    changeDraft('loadAllowanceAmount', event.target.value)
                  }
                />
              )}
            </Field>
          )}
          {draft.includeLoadAllowance && duplicateLoadAllowance && (
            <p
              className="compensation-duplicate-warning"
              role="status"
              aria-live="polite"
            >
              {draft.staffMemberDisplayName} already has a Load allowance for{' '}
              {formatDate(draft.workDate)}. Saving adds a second one.
            </p>
          )}
        </div>
      )}
    </Dialog>
  );
}
