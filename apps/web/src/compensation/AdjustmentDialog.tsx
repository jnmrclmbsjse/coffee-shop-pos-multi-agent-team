import {
  CompensationAdjustmentKind,
  type StaffCompensationAdjustment,
  type StaffMember,
} from '@coffee-shop/shared';
import { useRef, useState, type FormEvent } from 'react';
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
import { formatDate } from '../ui/format';
import { Notice } from '../ui/Notice';
import { useMounted } from '../ui/use-mounted';
import { SAVING_WARNING, useLeaveWarning } from '../ui/use-leave-warning';
import {
  CompensationApiError,
  createCompensationAdjustment,
  updateCompensationAdjustment,
} from './api';
import { adjustmentDescriptionPresets, adjustmentKindLabel } from './domain';
import type { LateResult } from './EntryDialog';
import { adjustmentAmountToCents, amountForInput } from './money';
import { StaffOptions } from './StaffOptions';
import { usePaySaveReminder } from './pay-reminders';
import { useDaySave } from './use-day-save';

interface AdjustmentDraft {
  id?: string;
  staffMemberId: string;
  staffMemberDisplayName: string;
  kind: CompensationAdjustmentKind;
  effectiveDate: string;
  description: string;
  amount: string;
}

type DraftField = 'staffMemberId' | 'effectiveDate' | 'description' | 'amount';
type DraftErrors = Partial<Record<DraftField, string>>;

const EMPTY_DRAFT: AdjustmentDraft = {
  staffMemberId: '',
  staffMemberDisplayName: '',
  kind: CompensationAdjustmentKind.ALLOWANCE,
  effectiveDate: '',
  description: '',
  amount: '',
};

const FIELD_ORDER: readonly DraftField[] = [
  'staffMemberId',
  'effectiveDate',
  'description',
  'amount',
];

function serverValidationErrors(error: CompensationApiError): DraftErrors {
  if (error.status !== 400) return {};
  const messages = error.messages.join(' ').toLowerCase();
  const next: DraftErrors = {};
  if (error.field === 'staffMemberId' || messages.includes('staffmemberid')) {
    next.staffMemberId = 'Choose a valid staff member.';
  }
  if (error.field === 'effectiveDate' || messages.includes('effectivedate')) {
    next.effectiveDate = 'Choose a valid effective date.';
  }
  if (error.field === 'description' || messages.includes('description')) {
    next.description = messages.includes('120')
      ? 'Description must be 120 characters or fewer.'
      : 'Enter a description. Spaces alone are not accepted.';
  }
  if (error.field === 'amountCents' || messages.includes('amountcents')) {
    next.amount = 'Enter a valid positive amount with no more than two decimal places.';
  }
  return next;
}

export function savedAdjustmentText(
  saved: StaffCompensationAdjustment,
  updated: boolean,
): string {
  return `${adjustmentKindLabel(saved.kind)} “${saved.description}” was ${updated ? 'updated' : 'added'} for ${saved.staffMemberDisplayName}.`;
}

/** An edit can move the entry, so it can be on the old day or the new one. */
function daysOf(
  { effectiveDate: before }: StaffCompensationAdjustment,
  { effectiveDate: after }: AdjustmentDraft,
): string {
  return [...new Set([before, after])].map(formatDate).join(' or ');
}

export function AdjustmentDialog({
  adjustment,
  staff,
  onClose,
  onSaved,
  onDenied,
  onLate,
  onCheckList,
}: {
  /** Null adds a new one. */
  adjustment: StaffCompensationAdjustment | null;
  staff: readonly StaffMember[];
  onClose: () => void;
  onSaved: (saved: StaffCompensationAdjustment) => void;
  onDenied: () => void;
  onLate: (result: LateResult) => void;
  /** The list on the page may be old: nobody knows whether this was saved. */
  onCheckList: () => void;
}) {
  const mounted = useMounted();
  const [draft, setDraft] = useState<AdjustmentDraft>(() =>
    adjustment
      ? {
          id: adjustment.id,
          staffMemberId: adjustment.staffMemberId,
          staffMemberDisplayName: adjustment.staffMemberDisplayName,
          kind: adjustment.kind,
          effectiveDate: adjustment.effectiveDate,
          description: adjustment.description,
          amount: amountForInput(adjustment.amountCents),
        }
      : { ...EMPTY_DRAFT, effectiveDate: shopDate() },
  );
  const [errors, setErrors] = useState<DraftErrors>({});
  const [modalError, setModalError] = useState<SaveFailure | null>(null);
  const [saving, setSaving] = useState(false);
  // Another tab is safe: the page then says how the save ended.
  useLeaveWarning(saving, SAVING_WARNING, { isOtherTabSafe: true });
  const reminder = usePaySaveReminder('adjustment');
  const daySave = useDaySave();
  const staffRef = useRef<HTMLSelectElement>(null);
  const dateRef = useRef<HTMLInputElement>(null);
  const amountResult = adjustmentAmountToCents(draft.amount);
  const presets = adjustmentDescriptionPresets(draft.kind);
  const descriptionLength = draft.description.trim().length;

  function changeDraft(field: DraftField, value: string) {
    setDraft((current) => ({ ...current, [field]: value }));
    setErrors((current) => {
      const next = { ...current };
      delete next[field];
      return next;
    });
    // An earlier try can still be saved, so that stays said.
    if (!daySave.isPending()) setModalError(null);
  }

  function showErrors(next: DraftErrors) {
    setErrors(next);
    const first = FIELD_ORDER.find((field) => next[field]);
    if (first) document.getElementById(`adjustment-${first}`)?.focus();
  }

  function validateDraft(): DraftErrors {
    const next: DraftErrors = {};
    if (!draft.id && !draft.staffMemberId) {
      next.staffMemberId = 'Choose a staff member.';
    }
    if (!draft.effectiveDate) next.effectiveDate = 'Choose an effective date.';
    else if (!/^\d{4}-\d{2}-\d{2}$/.test(draft.effectiveDate)) {
      next.effectiveDate = 'Choose a valid effective date.';
    }
    if (!draft.description.trim()) {
      next.description = 'Enter a description. Spaces alone are not accepted.';
    } else if (draft.description.trim().length > 120) {
      next.description = 'Description must be 120 characters or fewer.';
    }
    if (amountResult.error) next.amount = amountResult.error;
    return next;
  }

  async function saveAdjustment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    const nextErrors = validateDraft();
    if (Object.keys(nextErrors).length) {
      showErrors(nextErrors);
      return;
    }

    const isRetry = daySave.isPending();
    setSaving(true);
    setModalError(null);
    try {
      const editable = {
        effectiveDate: draft.effectiveDate,
        amountCents: amountResult.cents!,
        description: draft.description.trim(),
      };
      reminder.started([
        ...(adjustment ? [adjustment.effectiveDate] : []),
        draft.effectiveDate,
      ]);
      const saved = draft.id
        ? await updateCompensationAdjustment(draft.id, editable)
        : await createCompensationAdjustment({
            clientGeneratedId: daySave.idFor(draft.effectiveDate),
            staffMemberId: draft.staffMemberId,
            kind: draft.kind,
            ...editable,
          });
      reminder.ended();
      if (mounted.current) onSaved(saved);
      else {
        onLate({
          tone: 'success',
          title: 'Adjustment saved',
          message: savedAdjustmentText(saved, Boolean(draft.id)),
        });
      }
    } catch (error) {
      reminder.ended(error);
      setSaving(false);
      if (
        mounted.current &&
        !isRetry &&
        error instanceof CompensationApiError &&
        error.status === 403
      ) {
        onDenied();
        return;
      }
      const serverErrors =
        error instanceof CompensationApiError && !isRetry
          ? serverValidationErrors(error)
          : {};
      const failure = draft.id
        ? saveFailure(error, 'adjustment', {
            place: `the adjustments for ${daysOf(adjustment!, draft)}`,
          })
        : newEntryFailure(error, 'adjustment', {
            isRetry,
            isWindowOpen: mounted.current,
            place: `the adjustments for ${daySave.daysText()}`,
          });
      const isRefused = isRefusal(error);
      if (!isRefused || isRetry) onCheckList();
      if (isRefused && !isRetry) daySave.renew();
      if (!mounted.current) {
        onLate({
          tone: 'danger',
          title: failure.title,
          message: `${adjustmentKindLabel(draft.kind)} “${draft.description.trim()}”: ${Object.values(serverErrors).join(' ') || failure.text}`,
        });
      } else if (Object.keys(serverErrors).length) showErrors(serverErrors);
      else setModalError(failure);
    }
  }

  return (
    <Dialog
      title={draft.id ? 'Edit adjustment' : 'Add adjustment'}
      description={
        draft.id
          ? 'Update this standalone dated item.'
          : 'Record a standalone dated compensation item.'
      }
      busy={saving}
      initialFocusRef={draft.id ? dateRef : staffRef}
      onClose={onClose}
      onSubmit={saveAdjustment}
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
            {draft.id ? 'Save changes' : 'Add adjustment'}
          </Button>
        </>
      }
    >
      <ErrorSummary
        title="Fix the following"
        items={FIELD_ORDER.flatMap((field) => {
          const message = errors[field];
          return message ? [{ id: `adjustment-${field}`, message }] : [];
        })}
      />
      {modalError && (
        <Notice tone="danger" title={modalError.title} takeFocus>
          <p>{modalError.text}</p>
        </Notice>
      )}
      {draft.id ? (
        <dl className="compensation-fixed-context">
          <div>
            <dt>Staff member</dt>
            <dd>{draft.staffMemberDisplayName}</dd>
          </div>
          <div>
            <dt>Kind</dt>
            <dd>{adjustmentKindLabel(draft.kind)}</dd>
          </div>
        </dl>
      ) : (
        <div className="ui-form-grid">
          <Field
            id="adjustment-staffMemberId"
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
                <StaffOptions staff={staff} />
              </select>
            )}
          </Field>
          <fieldset className="adjustment-kind-field">
            <legend>Kind</legend>
            <div>
              {Object.values(CompensationAdjustmentKind).map((kind) => (
                <button
                  className="adjustment-choice"
                  key={kind}
                  type="button"
                  aria-pressed={draft.kind === kind}
                  onClick={() => setDraft((current) => ({ ...current, kind }))}
                >
                  {adjustmentKindLabel(kind)}
                </button>
              ))}
            </div>
          </fieldset>
        </div>
      )}
      <div className="ui-form-grid">
        <Field
          id="adjustment-effectiveDate"
          label="Effective date"
          error={errors.effectiveDate}
        >
          {(control) => (
            <input
              {...control}
              ref={dateRef}
              type="date"
              value={draft.effectiveDate}
              onChange={(event) =>
                changeDraft('effectiveDate', event.target.value)
              }
            />
          )}
        </Field>
        <Field
          id="adjustment-amount"
          label="Amount"
          help="Positive pesos, up to two decimal places. Minimum ₱0.01."
          error={errors.amount}
        >
          {(control) => (
            <AmountInput
              {...control}
              value={draft.amount}
              onChange={(event) => changeDraft('amount', event.target.value)}
            />
          )}
        </Field>
      </div>
      <div className="adjustment-presets" role="group" aria-label="Start from">
        <span className="adjustment-presets-label">Start from</span>
        {presets.length > 0 ? (
          <div>
            {presets.map((preset) => (
              <button
                className="adjustment-choice"
                key={preset}
                type="button"
                aria-pressed={draft.description === preset}
                onClick={() => changeDraft('description', preset)}
              >
                {preset}
              </button>
            ))}
          </div>
        ) : (
          <p>No presets for advances. Type a description.</p>
        )}
      </div>
      <Field
        id="adjustment-description"
        label="Description"
        required
        help={
          <span className="adjustment-description-help">
            <span>Surrounding spaces are removed when saved.</span>
            <span
              className={`adjustment-character-count${descriptionLength > 120 ? ' over' : ''}`}
            >
              {descriptionLength} / 120
            </span>
          </span>
        }
        error={errors.description}
      >
        {(control) => (
          <input
            {...control}
            type="text"
            value={draft.description}
            onChange={(event) => changeDraft('description', event.target.value)}
          />
        )}
      </Field>
    </Dialog>
  );
}
