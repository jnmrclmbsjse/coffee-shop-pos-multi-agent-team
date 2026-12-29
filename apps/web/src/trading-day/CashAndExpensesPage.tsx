import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { Link } from 'react-router-dom';
import {
  CashMovementKind,
  CashMovementPurpose,
  cents,
  MAX_AMOUNT_CENTS,
  pesosInText,
  type AmendCashMovementInput,
  type CashMovement,
  type CreateCashMovementInput,
  type CurrentOpenBusinessDay,
  type InventoryStaffOption,
  type MoneyCents,
  type TradingDayClosingSummary,
} from '@coffee-shop/shared';
import { hasWaitedEnough } from '../connection/fetch-answer';
import {
  defaultStaffSelection,
  useSignedInStaffMemberId,
} from '../auth/signed-in-staff';
import { ExpenseEntryForm } from '../expenses/ExpenseEntryForm';
import { amountProblem, expenseDetail } from '../expenses/expense-text';
import { ChoiceCards } from '../gcash/ChoiceCards';
import { GcashSwapForm } from '../gcash/GcashSwapForm';
import { LateButton } from '../gcash/LateButton';
import {
  ENTRY_TYPES,
  entryTypeName,
  entryTypeOf,
  isSwap,
  movementName,
  swapDetail,
  type EntryType,
} from '../gcash/entry-types';
import {
  useSingleTap,
  type TapPlace,
} from '../gcash/use-ready';
import {
  DayChangeNote,
  inOtherDay,
  isOtherDayRefusal,
  savedBeforeClose,
  type DayChange,
  type EntryDay,
} from '../saving/entry-day';
import {
  NOT_CONFIRMED_ID,
  bringIntoView,
  notConfirmedMessage,
  useSaveId,
  type EntryLookup,
} from '../saving/save-id';
import {
  useUnconfirmedMark,
  type UnconfirmedKind,
} from '../saving/unconfirmed-mark';
import { StaffPageHeading } from '../staff/StaffPageHeading';
import {
  dayKeyOf,
  useStaffWorkspaceBusinessDay,
  type TillBusinessDay,
} from '../staff/StaffWorkspace';
import { Badge } from '../ui/Badge';
import { Button, buttonClass } from '../ui/Button';
import { Field } from '../ui/Field';
import { MoneyInput } from '../ui/MoneyInput';
import { shopDate } from '../reporting/format';
import { formatDate, formatMoney, formatTime } from '../ui/format';
import { useLeaveWarning } from '../ui/use-leave-warning';
import {
  TradingDayApiError,
  amendCashMovement,
  getCurrentBusinessDay,
  getCurrentCashMovements,
  getClosingSummary,
  listActiveTradingDayStaff,
  recordCashMovement,
  gotNoAnswer,
} from './api';
import '../staff/pos-page.css';
import './cash.css';

const AMOUNT_NOT_CLEAR = `Enter an amount from ₱0.01 to ${pesosInText(MAX_AMOUNT_CENTS)} with up to two decimal places.`;
const LEAVE_WARNING =
  'This entry may not be saved yet. If you leave, check the list before you record it again. Leave this page?';
/** After the page was closed or left, so only the list can tell. */
const LEFT_UNCONFIRMED: Partial<Record<UnconfirmedKind, string>> = {
  entry:
    'An earlier entry may not be saved. Check the list before you record it again.',
  correction:
    'An earlier correction may not be saved. Check the list before you correct the entry again.',
};
/** The list on the page does not have that day. */
const LEFT_ON_EARLIER_DAY: Partial<Record<UnconfirmedKind, string>> = {
  entry:
    'An entry from an earlier day may not be saved. Do not record it again. Ask the owner to check that day.',
  correction:
    'A correction from an earlier day may not be saved. Ask the owner to check that day.',
};
/** After a reopening, the day of the save can be a later one. */
const LEFT_ON_ANOTHER_DAY: Partial<Record<UnconfirmedKind, string>> = {
  entry:
    'An entry from another day may not be saved. Do not record it again. Ask the owner to check that day.',
  correction:
    'A correction from another day may not be saved. Ask the owner to check that day.',
};
const LEFT_BEFORE_CLOSE =
  'Your last entry may not be saved, and the day is closed now. Ask the owner to check that day.';
const FIRST_TRY_SAVED =
  'Your first try was saved, so your later change was not. Check the entry in the list. To change it, use Amend.';

const CORRECTION_NOT_KNOWN =
  'We could not confirm the correction. Check the list before you correct this entry again.';
const FOLLOW_RETRY_MS = 5_000;

interface FieldErrors {
  amount?: string;
  reason?: string;
  recordedBy?: string;
}

function hasSameValues(
  stored: CashMovement,
  sent: CreateCashMovementInput | AmendCashMovementInput,
): boolean {
  return (
    stored.kind === sent.kind &&
    stored.amountCents === sent.amountCents &&
    stored.description === sent.description &&
    stored.recordedByStaffMemberId === (sent.recordedByStaffMemberId ?? null)
  );
}

interface AmendmentDraft {
  kind: EntryType;
  amount: string;
  reason: string;
}

interface AmendmentReview {
  amountCents: MoneyCents;
  kind: CashMovementKind;
  description: string;
}

/** Cash in or out for any other reason. It uses the fields of this page. */
function isDrawerKind(
  type: EntryType | null,
): type is CashMovementKind.CASH_IN | CashMovementKind.CASH_OUT {
  return type === 'CASH_IN' || type === 'CASH_OUT';
}

export function parseCashAmount(value: string): MoneyCents | null {
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(value.trim());
  if (!match) return null;

  const wholeCents = Number(match[1]) * 100;
  const fractionalCents = Number((match[2] ?? '').padEnd(2, '0') || '0');
  const amountCents = wholeCents + fractionalCents;
  if (!Number.isSafeInteger(amountCents) || amountCents < 1) return null;
  return cents(amountCents);
}

function dayTypeLabel(day: CurrentOpenBusinessDay): string {
  return day.dayType === 'PEAK' ? 'Peak day' : 'Normal day';
}

function serverFieldErrors({
  messages,
  reason,
}: TradingDayApiError): FieldErrors {
  if (reason === 'AMOUNT_TOO_LARGE') return { amount: messages.join(' ') };
  const errors: FieldErrors = {};
  for (const message of messages) {
    if (message.startsWith('The amount')) {
      errors.amount = message;
    } else if (message.includes('amountCents')) {
      errors.amount = AMOUNT_NOT_CLEAR;
    } else if (message.includes('description')) {
      errors.reason = 'Enter a reason.';
    } else if (message.toLowerCase().includes('staff')) {
      errors.recordedBy = message;
    }
  }
  return errors;
}

/** The fields of the chosen type start below the screen of a tablet. */
function showAmount(id: string) {
  requestAnimationFrame(() =>
    document
      .getElementById(id)
      ?.parentElement?.scrollIntoView?.({ block: 'nearest' }),
  );
}

function focusFirstError(form: HTMLFormElement, errors: FieldErrors) {
  const firstName = (['amount', 'reason', 'recordedBy'] as const)
    .find((name) => errors[name]);
  const field = firstName ? form.elements.namedItem(firstName) : null;
  if (field instanceof HTMLElement) field.focus();
}

function validateMovementFields(
  amount: string,
  reason: string,
  replacedCents?: number,
): {
  amountCents: MoneyCents | null;
  errors: FieldErrors;
} {
  const amountCents = parseCashAmount(amount);
  const errors: FieldErrors = {};
  if (amountCents === null) errors.amount = AMOUNT_NOT_CLEAR;
  else {
    const problem = amountProblem(amountCents, { replacedCents });
    if (problem) errors.amount = problem;
  }
  if (!reason.trim()) {
    errors.reason = 'Enter a reason.';
  }
  return { amountCents, errors };
}

export function CashMovementDetail({ movement }: { movement: CashMovement }) {
  if (movement.kind === CashMovementKind.EXPENSE) {
    return <span>{expenseDetail(movement)}</span>;
  }
  if (isSwap(movement)) return <span>{swapDetail(movement)}</span>;
  return <span>{movement.description}</span>;
}

function entryReference(id: string): string {
  const compactId = /^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(id)
    ? `${id.slice(0, 8)}…${id.slice(-4)}`
    : id;
  return `Entry ${compactId}`;
}

function inputAmount(amountCents: MoneyCents): string {
  return `${Math.floor(amountCents / 100)}.${String(amountCents % 100).padStart(2, '0')}`;
}

function movementCategory(movement: CashMovement): string {
  if (movement.kind !== CashMovementKind.EXPENSE) return 'Not applicable';
  return movement.category || 'None';
}

function chainPosition(
  movement: CashMovement,
  movementsById: Map<string, CashMovement>,
): string | null {
  if (!movement.amendsCashMovementId && !movement.supersededByCashMovementId) {
    return null;
  }

  let position = 0;
  let current = movement;
  const visited = new Set([current.id]);
  while (current.amendsCashMovementId) {
    const previous = movementsById.get(current.amendsCashMovementId);
    if (!previous || visited.has(previous.id)) break;
    visited.add(previous.id);
    current = previous;
    position += 1;
  }

  let correctionCount = position;
  current = movement;
  while (current.supersededByCashMovementId) {
    const next = movementsById.get(current.supersededByCashMovementId);
    if (!next || visited.has(next.id)) break;
    visited.add(next.id);
    current = next;
    correctionCount += 1;
  }

  return position === 0
    ? 'Original'
    : `Correction ${position} of ${correctionCount}`;
}

function movementLinkCopy(
  movement: CashMovement,
  movementsById: Map<string, CashMovement>,
): string {
  const parts: string[] = [];
  if (movement.amendsCashMovementId) {
    parts.push(`Corrects ${entryReference(movement.amendsCashMovementId)}.`);
  }
  if (movement.supersededByCashMovementId) {
    const correction = movementsById.get(movement.supersededByCashMovementId);
    const correctionSummary = correction
      ? ` to ${formatMoney(correction.amountCents)} ${movementName(correction)}`
      : '';
    parts.push(
      `${movement.amendsCashMovementId ? 'Corrected again by' : 'Corrected by'} ${entryReference(movement.supersededByCashMovementId)}${correctionSummary}.`,
    );
  } else if (movement.amendsCashMovementId) {
    parts.push(
      `Effective amount: ${formatMoney(movement.amountCents)} ${movementName(movement)}.`,
    );
  }
  return parts.join(' ');
}

function CashMovementLedger({
  otherDay,
  movements,
  selectedMovementId,
  amendDisabled,
  amendDisabledBy,
  onAmend,
}: {
  /** The date of the entries, when that is not today. */
  otherDay: string | null;
  movements: CashMovement[];
  selectedMovementId: string | null;
  amendDisabled: boolean;
  /** The ID of the message that says why. */
  amendDisabledBy?: string;
  onAmend: (movement: CashMovement) => void;
}) {
  const movementsById = new Map(
    movements.map((movement) => [movement.id, movement]),
  );
  return (
    <section className="staff-cash-ledger" aria-labelledby="cash-ledger-title">
      <div className="pos-panel-head">
        <h2 id="cash-ledger-title">
          {otherDay ? `Entries of ${formatDate(otherDay)}` : "Today's entries"}
        </h2>
        <Badge>{movements.length} {movements.length === 1 ? 'entry' : 'entries'}</Badge>
        <p className="pos-help">Newest recorded entry first. Every entry remains in the ledger.</p>
      </div>
      {movements.length === 0 ? (
        <div className="pos-empty staff-cash-empty" role="status">
          <h3>No cash entries yet</h3>
          <p>Cash movements and expenses recorded for this business day will appear here.</p>
        </div>
      ) : (
        <div
          className="pos-table-wrap staff-cash-table-wrap"
          role="region"
          aria-label="Current business day cash entries"
          tabIndex={0}
        >
          <table className="pos-table is-cards" role="table">
            <thead role="rowgroup">
              <tr role="row">
                <th scope="col" role="columnheader">Type</th>
                <th className="num" scope="col" role="columnheader">Amount</th>
                <th scope="col" role="columnheader">Detail</th>
                <th scope="col" role="columnheader">By</th>
                <th scope="col" role="columnheader">Time</th>
                <th scope="col" role="columnheader">Record status</th>
                <th scope="col" role="columnheader">Action</th>
              </tr>
            </thead>
            <tbody role="rowgroup">
              {movements.map((movement) => {
                const isSuperseded = movement.supersededByCashMovementId !== null;
                const linkCopy = movementLinkCopy(movement, movementsById);
                const position = chainPosition(movement, movementsById);
                const actionNoteId = `cash-amend-note-${movement.id}`;
                const actionNote = isSuperseded
                  ? `Already corrected by ${entryReference(movement.supersededByCashMovementId!)}.`
                  : selectedMovementId === movement.id
                    ? 'Amendment in progress.'
                    : '';
                const rowLabel = `${movementName(movement)} ${formatMoney(movement.amountCents)}. ${isSuperseded ? 'Superseded' : 'Effective'}. ${linkCopy}`;
                return (
                <tr
                  role="row"
                  key={movement.id}
                  className={isSuperseded ? 'staff-cash-row-superseded' : movement.amendsCashMovementId ? 'staff-cash-row-correction' : undefined}
                >
                  <th scope="row" role="rowheader" aria-label={rowLabel}>
                    <span className="staff-cash-kind" data-kind={movement.kind}>
                      <span aria-hidden="true">
                        {movement.kind === CashMovementKind.CASH_IN ? '+' : '−'}
                      </span>
                      {movementName(movement)}
                    </span>
                    {position && <span className="staff-cash-chain-position">{position}</span>}
                  </th>
                  <td role="cell" data-label="Amount" className="num staff-cash-amount">{formatMoney(movement.amountCents)}</td>
                  <td role="cell" data-label="Detail" className="staff-cash-detail">
                    <CashMovementDetail movement={movement} />
                  </td>
                  <td role="cell" data-label="By">{movement.recordedByNameSnapshot ?? 'Unattributed'}</td>
                  <td role="cell" data-label="Time" className="staff-cash-time">{formatTime(movement.recordedAt)}</td>
                  <td role="cell" data-label="Record status" className="is-whole-row">
                    <Badge tone={isSuperseded ? 'neutral' : 'success'}>
                      {isSuperseded ? 'Superseded' : 'Effective'}
                    </Badge>
                    {linkCopy && <span className="staff-cash-link-copy">{linkCopy}</span>}
                  </td>
                  <td role="cell" className="is-whole-row">
                    <Button
                      className="staff-cash-row-action"
                      disabled={Boolean(actionNote) || amendDisabled}
                      aria-describedby={actionNote ? actionNoteId : amendDisabledBy}
                      aria-label={actionNote ? undefined : `Amend ${movementName(movement)} ${formatMoney(movement.amountCents)}, ${isSwap(movement) ? swapDetail(movement) : movement.description || expenseDetail(movement)}`}
                      onClick={() => onAmend(movement)}
                    >
                      Amend
                    </Button>
                    {actionNote && <span className="staff-cash-action-note" id={actionNoteId}>{actionNote}</span>}
                  </td>
                </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function MovementValues(movement: CashMovement) {
  const { kind, amountCents, description, category, salaryStaffName } = movement;
  return (
    <dl className="pos-facts">
      <div><dt>Type</dt><dd>{movementName(movement)}</dd></div>
      {isSwap(movement) && <div><dt>Swap</dt><dd>{swapDetail({ kind, description: '' })}</dd></div>}
      <div><dt>Amount</dt><dd>{formatMoney(amountCents)}</dd></div>
      <div><dt>Description</dt><dd>{description || 'None'}</dd></div>
      <div><dt>Category</dt><dd>{kind === CashMovementKind.EXPENSE ? category || 'None' : 'Not applicable'}</dd></div>
      {salaryStaffName && <div><dt>Who took it</dt><dd>{salaryStaffName}</dd></div>}
    </dl>
  );
}

function NotConfirmed({ button }: { button: string }) {
  return (
    <div id={NOT_CONFIRMED_ID} className="pos-note is-danger" role="alert" ref={bringIntoView}>
      <p>{notConfirmedMessage(button)}</p>
    </div>
  );
}

function cancelLabel(isUnconfirmed: boolean): string {
  return isUnconfirmed ? 'Cancel' : 'Cancel, record nothing';
}

function AmendmentEditor({
  target,
  draft,
  fieldErrors,
  formRef,
  announcement,
  message,
  onDraftChange,
  onKindChange,
  onSubmit,
  onCancel,
  expenseForm,
  swapForm,
  kindDisabled,
  isUnconfirmed,
}: {
  target: CashMovement;
  draft: AmendmentDraft;
  fieldErrors: FieldErrors;
  formRef: RefObject<HTMLFormElement | null>;
  announcement: string;
  message: string;
  onDraftChange: (changes: Partial<AmendmentDraft>) => void;
  onKindChange: (kind: EntryType, place: TapPlace) => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  onCancel: () => void;
  /** Takes the place of the other fields when the correct type is Expense. */
  expenseForm: ReactNode;
  swapForm: ReactNode;
  kindDisabled: boolean;
  isUnconfirmed: boolean;
}) {
  const ownForm =
    draft.kind === 'EXPENSE' ? expenseForm : draft.kind === 'GCASH_SWAP' ? swapForm : null;
  return (
    <section className="pos-panel pos-stack staff-cash-entry-panel" aria-labelledby="cash-amend-title">
      <header>
        <h2 id="cash-amend-title" tabIndex={-1}>Amend entry</h2>
        <p className="pos-help">Enter the corrected values in full.</p>
      </header>
      {isUnconfirmed && <NotConfirmed button="Review correction and then Confirm correction" />}
      <div className="staff-cash-original" aria-labelledby="cash-original-title">
        <h3 id="cash-original-title">Original entry, {entryReference(target.id)}</h3>
        <MovementValues {...target} />
      </div>
      <form ref={formRef} className="pos-stack" noValidate onSubmit={onSubmit}>
        <ChoiceCards
          legend="What happened?"
          choices={ENTRY_TYPES}
          value={draft.kind}
          disabled={kindDisabled}
          onChange={onKindChange}
        />

        {!ownForm && <>
        <Field
          id="cash-amend-amount"
          label="Correct amount"
          required
          help={!fieldErrors.amount && 'Enter a positive peso amount. Direction comes from the type.'}
          error={fieldErrors.amount}
        >
          {(control) => (
            <MoneyInput
              {...control}
              name="amount"
              required
              value={draft.amount}
              onChange={(event) => onDraftChange({ amount: event.target.value })}
            />
          )}
        </Field>

        <Field
          id="cash-amend-reason"
          label="Correct description"
          required
          error={fieldErrors.reason}
        >
          {(control) => (
            <textarea
              {...control}
              name="reason"
              rows={2}
              required
              value={draft.reason}
              onChange={(event) => onDraftChange({ reason: event.target.value })}
            />
          )}
        </Field>

        <span className="sr-only" role="status" aria-live="polite">{announcement}</span>
        <p className="pos-note"><strong>The original stays visible.</strong> This records one linked correction. It does not edit or delete {entryReference(target.id)}.</p>
        {message && <div className="pos-note is-danger" role="alert" ref={bringIntoView}><p>{message}</p></div>}
        <div className="pos-actions">
          <Button kind="primary" type="submit">Review correction</Button>
          <Button onClick={onCancel}>{cancelLabel(isUnconfirmed)}</Button>
        </div>
        </>}
      </form>
      {ownForm}
    </section>
  );
}

function ReviewValue({
  label,
  value,
  changed,
}: {
  label: string;
  value: string;
  changed?: boolean;
}) {
  return (
    <div className={changed ? 'changed' : undefined}>
      <dt>{label}</dt>
      <dd>{value}</dd>
      <span>{changed === undefined ? 'Recorded value' : changed ? 'Changed' : 'Unchanged'}</span>
    </div>
  );
}

function AmendmentReviewPanel({
  target,
  review,
  isSubmitting,
  isUnconfirmed,
  message,
  onConfirm,
  onEdit,
  onCancel,
  onRefresh,
}: {
  target: CashMovement;
  review: AmendmentReview;
  isSubmitting: boolean;
  isUnconfirmed: boolean;
  message: string;
  onConfirm: () => void;
  onEdit: () => void;
  onCancel: () => void;
  onRefresh: (() => void) | null;
}) {
  const originalCategory = movementCategory(target);
  return (
    <section className="pos-panel pos-stack staff-cash-review" aria-labelledby="cash-review-title">
      <header>
        <h2 id="cash-review-title" tabIndex={-1}>Review correction</h2>
        <p className="pos-help" role="status">{isUnconfirmed ? 'The correction may already be recorded.' : 'Nothing has been recorded yet.'} Compare both records before confirming.</p>
      </header>
      <div className="staff-cash-compare-grid">
        <section aria-labelledby="cash-review-original-title">
          <h3 id="cash-review-original-title">Original, {entryReference(target.id)}</h3>
          <dl>
            <ReviewValue label="Type" value={movementName(target)} />
            <ReviewValue label="Amount" value={formatMoney(target.amountCents)} />
            <ReviewValue label="Description" value={target.description || 'None'} />
            <ReviewValue label="Category" value={originalCategory} />
          </dl>
        </section>
        <section className="proposed" aria-labelledby="cash-review-proposed-title">
          <h3 id="cash-review-proposed-title">Proposed correction</h3>
          <dl>
            <ReviewValue label="Type" value={entryTypeName(review.kind)} changed={entryTypeOf(target) !== review.kind} />
            <ReviewValue label="Amount" value={formatMoney(review.amountCents)} changed={target.amountCents !== review.amountCents} />
            <ReviewValue label="Description" value={review.description} changed={target.description !== review.description} />
            <ReviewValue label="Category" value="Not applicable" changed={originalCategory !== 'Not applicable'} />
          </dl>
        </section>
      </div>
      <p className="pos-note"><strong>Confirm records one correction.</strong> The original stays in the ledger, and only the effective correction counts in totals.</p>
      {isUnconfirmed && !isSubmitting && <NotConfirmed button="Confirm correction" />}
      {message && <div className="pos-note is-danger pos-stack" role="alert" ref={bringIntoView}><p>{message}</p>{onRefresh && <div><Button onClick={onRefresh}>Refresh ledger</Button></div>}</div>}
      <div className="pos-actions">
        <LateButton kind="primary" busy={isSubmitting} onClick={onConfirm}>{isSubmitting ? 'Confirming…' : 'Confirm correction'}</LateButton>
        <Button disabled={isSubmitting} onClick={onEdit}>Edit corrected values</Button>
        <Button disabled={isSubmitting} onClick={onCancel}>{cancelLabel(isUnconfirmed)}</Button>
        {isSubmitting && <span role="status">Recording one correction. Confirmation is locked to prevent duplicates.</span>}
      </div>
    </section>
  );
}

function CashMovementSummary({
  summary,
  error,
}: {
  summary: TradingDayClosingSummary | null;
  error: boolean;
}) {
  if (error || !summary) {
    return (
      <section className="pos-note is-warning staff-cash-effective-summary" role="status">
        <h2>Cash summary unavailable</h2>
        <p>The ledger is still available. The totals will load again after the next save.</p>
      </section>
    );
  }
  const values = [
    ['Cash added to drawer', summary.cashInCents],
    ['Cash taken from drawer', summary.cashOutCents],
    ['Expenses (cash)', summary.cashExpensesCents],
    ['Expected cash', summary.expectedCashCents],
  ] as const;
  return (
    <section className="pos-panel staff-cash-effective-summary" aria-labelledby="cash-effective-summary-title">
      <div className="pos-panel-head">
        <h2 id="cash-effective-summary-title">Effective cash summary</h2>
        <p className="pos-help">Server totals count only the latest effective entry in each correction chain. Cash from GCash swaps is included.</p>
      </div>
      <dl className="pos-facts">
        {values.map(([label, value]) => (
          <div className={label === 'Expected cash' ? 'total' : undefined} key={label}>
            <dt>{label}</dt>
            <dd>{value === null ? 'Unavailable' : formatMoney(value)}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

const askToReopen = (businessDate: string) =>
  `Ask the owner to reopen ${formatDate(businessDate)} if it still needs the correction.`;

function NoOpenDay({
  message,
  closedDuringSubmit,
  lostCorrectionDate,
}: {
  /** What became of a save from before the day closed. */
  message: string;
  closedDuringSubmit: boolean;
  /** The day of a correction that came too late. */
  lostCorrectionDate: string | null;
}) {
  return (
    <section className="staff-inventory-blocking staff-cash-no-day" role="status">
      <h2>No business day is open</h2>
      <p>
        {message
          ? message
          : lostCorrectionDate
          ? `The business day closed before confirmation. No correction was recorded. The recorded close and totals did not change. ${askToReopen(lostCorrectionDate)}`
          : closedDuringSubmit
          ? 'The business day closed before the entry was recorded. No entry was saved.'
          : 'Open a business day before recording cash movements or expenses.'}
      </p>
      <Link className={buttonClass('primary')} to="/pos/open">
        Open business day
      </Link>
    </section>
  );
}

interface DayFigures {
  day: TillBusinessDay;
  movements: CashMovement[];
  staff: InventoryStaffOption[];
  summary: TradingDayClosingSummary | null;
  summaryError: boolean;
}

/** The open day with its entries and totals. */
async function readOpenDay(): Promise<DayFigures> {
  const day = await getCurrentBusinessDay();
  if (!day.isOpen) {
    return { day, movements: [], staff: [], summary: null, summaryError: false };
  }
  const [ledger, staff, summary] = await Promise.all([
    getCurrentCashMovements(),
    listActiveTradingDayStaff(),
    getClosingSummary().catch(() => null),
  ]);
  return {
    // Another day can open between the two answers.
    day: ledger.businessDay.openedAt === day.openedAt ? day : ledger.businessDay,
    movements: ledger.movements,
    staff,
    summary,
    summaryError: summary === null,
  };
}

export function CashAndExpensesPage() {
  const { businessDay: tillDay, setBusinessDay: setWorkspaceBusinessDay } =
    useStaffWorkspaceBusinessDay();
  const [businessDay, setBusinessDay] = useState<CurrentOpenBusinessDay | null>(null);
  const [staff, setStaff] = useState<InventoryStaffOption[]>([]);
  const [movements, setMovements] = useState<CashMovement[]>([]);
  const [cashSummary, setCashSummary] = useState<TradingDayClosingSummary | null>(null);
  const [cashSummaryError, setCashSummaryError] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [loadAttempt, setLoadAttempt] = useState(0);
  /** The till day that the page shows. The header can be ahead of it. */
  const [shownDayKey, setShownDayKey] = useState<string | null>(null);
  /** The day of the open form. It stays while no day is open. */
  const [entryDate, setEntryDate] = useState<string | null>(null);
  const [dayChange, setDayChange] = useState<DayChange | null>(null);
  /** Asks for the open day without waiting for the header. */
  const [followRequest, setFollowRequest] = useState(0);
  const [kind, setKind] = useState<EntryType | null>(null);
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [recordedBy, setRecordedBy] = useState('');
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [formMessage, setFormMessage] = useState('');
  const [successMessage, setSuccessMessage] = useState('');
  /** A save that is in a day that closed since. */
  const [closedDayMessage, setClosedDayMessage] = useState('');
  const [closedDuringSubmit, setClosedDuringSubmit] = useState(false);
  const [closedDuringAmendment, setClosedDuringAmendment] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [amendTarget, setAmendTarget] = useState<CashMovement | null>(null);
  const [amendDraft, setAmendDraft] = useState<AmendmentDraft | null>(null);
  const [amendmentReview, setAmendmentReview] = useState<AmendmentReview | null>(null);
  const [amendAnnouncement, setAmendAnnouncement] = useState('');
  const [amendMessage, setAmendMessage] = useState('');
  const [canRefreshAmendment, setCanRefreshAmendment] = useState(false);
  /** The expense or swap form must stay until its save is confirmed. */
  const [expenseBusy, setExpenseBusy] = useState(false);
  /** Nobody knows if the entry, or the correction, on the page is stored. */
  const [isUnconfirmed, setIsUnconfirmed] = useState(false);
  // Another form would save the same thing again under another id.
  const mustKeepForm = expenseBusy || isUnconfirmed;
  const isSaveUnknown = mustKeepForm || isSubmitting;
  useLeaveWarning(isSaveUnknown, LEAVE_WARNING);
  const { left, dismissLeft } = useUnconfirmedMark(
    'cash',
    isSaveUnknown ? (amendTarget ? 'correction' : 'entry') : null,
    businessDay?.openedAt ?? null,
  );
  const signedInStaffMemberId = useSignedInStaffMemberId();
  const typeTapCounts = useSingleTap();
  const submitInFlight = useRef(false);
  const entrySaveId = useSaveId();
  const correctionSaveId = useSaveId();
  const amendFormRef = useRef<HTMLFormElement>(null);
  const amendmentErrorFocus = useRef<FieldErrors | null>(null);

  useEffect(() => {
    document.title = 'Cash & Expenses · UCM Coffee Studio';
  }, []);

  useEffect(() => {
    if (amendmentReview) {
      document.getElementById('cash-review-title')?.focus();
    } else if (amendTarget) {
      if (amendmentErrorFocus.current && amendFormRef.current) {
        focusFirstError(amendFormRef.current, amendmentErrorFocus.current);
        amendmentErrorFocus.current = null;
      } else {
        document.getElementById('cash-amend-title')?.focus();
      }
    }
  }, [amendTarget, amendmentReview]);

  function showDay({ day, movements, summary, summaryError }: DayFigures) {
    setBusinessDay(day);
    setWorkspaceBusinessDay(day);
    setShownDayKey(dayKeyOf(day));
    setMovements(movements);
    setCashSummary(summary);
    setCashSummaryError(summaryError);
    setFollowRequest(0);
    if (!day.isOpen) return;
    setEntryDate(day.businessDate);
    setClosedDuringSubmit(false);
    setClosedDuringAmendment(false);
  }

  useEffect(() => {
    let active = true;
    setIsLoading(true);
    setLoadError('');
    void readOpenDay()
      .then((figures) => {
        if (!active) return;
        showDay(figures);
        setDayChange(null);
        setStaff(figures.staff);
        setRecordedBy(
          defaultStaffSelection(figures.staff, signedInStaffMemberId),
        );
      })
      .catch(() => {
        if (active) setLoadError('Cash and expenses could not be loaded. Try again.');
      })
      .finally(() => {
        if (active) setIsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [loadAttempt, setWorkspaceBusinessDay, signedInStaffMemberId]);

  const isBehindTill = tillDay !== null && dayKeyOf(tillDay) !== shownDayKey;
  const mustFollow =
    !isLoading && !loadError && (isBehindTill || followRequest > 0);

  // Another day can open on another till. An unconfirmed save stays with the
  // day it was for, so the page follows after its answer.
  useEffect(() => {
    if (!mustFollow || isSaveUnknown) return;
    let active = true;
    let timer: number | undefined;
    void readOpenDay()
      .then((figures) => {
        if (active) followDay(figures);
      })
      .catch(() => {
        if (!active) return;
        timer = window.setTimeout(
          () => setFollowRequest((count) => count + 1),
          FOLLOW_RETRY_MS,
        );
      });
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [mustFollow, isSaveUnknown, followRequest, amendTarget]);

  /** Shows the day that is open now, and keeps what is typed. */
  function followDay(figures: DayFigures) {
    const { day, staff: activeStaff } = figures;
    const isOtherDay = day.businessDate !== entryDate;
    showDay(figures);
    if (amendTarget && isOtherDay) loseCorrection();
    if (!day.isOpen) return;
    setStaff(activeStaff);
    setRecordedBy((current) =>
      activeStaff.some(({ id }) => id === current)
        ? current
        : defaultStaffSelection(activeStaff, signedInStaffMemberId),
    );
    if (isOtherDay) {
      setSuccessMessage('');
      setFormMessage((message) =>
        message === CORRECTION_NOT_KNOWN
          ? LEFT_ON_ANOTHER_DAY.correction!
          : message,
      );
    }
    setDayChange((change) =>
      change || (isOtherDay && entryDate)
        ? {
            businessDate: day.businessDate!,
            wasRefused: change?.wasRefused ?? false,
          }
        : null,
    );
  }

  /** The entry to correct is in a day that is closed. */
  function loseCorrection() {
    resetAmendment();
    setClosedDuringAmendment(true);
    setFormMessage(
      `${formatDate(entryDate!)} was closed before you confirmed. No correction was recorded. ${askToReopen(entryDate!)}`,
    );
  }

  function changeKind(nextKind: EntryType, place: TapPlace) {
    if (!typeTapCounts(place)) return;
    setKind(nextKind);
    if (isDrawerKind(nextKind)) showAmount('cash-amount');
    setFieldErrors({});
    clearFormMessages();
  }

  function clearFormMessages() {
    setFormMessage('');
    setSuccessMessage('');
    setClosedDayMessage('');
  }

  function clearAmendMessage() {
    setAmendMessage('');
    setCanRefreshAmendment(false);
  }

  function resetAmendment(message = '') {
    setAmendTarget(null);
    setAmendDraft(null);
    setAmendmentReview(null);
    setAmendAnnouncement('');
    setAmendMessage('');
    setCanRefreshAmendment(false);
    setFieldErrors({});
    setIsUnconfirmed(false);
    correctionSaveId.renew();
    if (message) setSuccessMessage(message);
  }

  function cancelAmendment() {
    if (!isUnconfirmed) {
      resetAmendment('Correction cancelled. Nothing was recorded.');
      return;
    }
    leaveUnconfirmedCorrection();
  }

  function leaveUnconfirmedCorrection() {
    resetAmendment();
    setFormMessage(CORRECTION_NOT_KNOWN);
    void refreshEntries();
  }

  function startAmendment(movement: CashMovement) {
    if (movement.supersededByCashMovementId) return;
    setAmendTarget(movement);
    setAmendDraft({
      kind: entryTypeOf(movement),
      amount: inputAmount(movement.amountCents),
      reason: movement.description,
    });
    setAmendmentReview(null);
    setFieldErrors({});
    clearFormMessages();
    setAmendMessage('');
    setCanRefreshAmendment(false);
  }

  function changeAmendmentDraft(changes: Partial<AmendmentDraft>) {
    setAmendDraft((current) => current ? { ...current, ...changes } : current);
    setFieldErrors((current) => ({
      ...current,
      ...(changes.amount !== undefined ? { amount: undefined } : {}),
      ...(changes.reason !== undefined ? { reason: undefined } : {}),
    }));
    clearAmendMessage();
  }

  function changeAmendmentKind(nextKind: EntryType, place: TapPlace) {
    if (!typeTapCounts(place)) return;
    if (isDrawerKind(nextKind)) showAmount('cash-amend-amount');
    setAmendDraft((current) => current ? { ...current, kind: nextKind } : current);
    setFieldErrors({});
    clearAmendMessage();
    setAmendAnnouncement(`${entryTypeName(nextKind)} selected.`);
  }

  function reviewAmendment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!amendDraft || !isDrawerKind(amendDraft.kind)) return;
    const { amountCents, errors } = validateMovementFields(
      amendDraft.amount,
      amendDraft.reason,
      amendTarget?.amountCents,
    );
    setFieldErrors(errors);
    clearAmendMessage();
    if (amountCents === null || Object.keys(errors).length > 0) {
      focusFirstError(event.currentTarget, errors);
      return;
    }
    setAmendmentReview({
      amountCents,
      kind: amendDraft.kind,
      description: amendDraft.reason.trim(),
    });
  }

  async function confirmAmendment() {
    if (!amendTarget || !amendmentReview || submitInFlight.current) return;
    const isRetry = correctionSaveId.pending() !== null;
    const payload: AmendCashMovementInput = {
      clientGeneratedId: correctionSaveId.current(),
      kind: amendmentReview.kind,
      ...(isSwap(amendTarget) ? { purpose: CashMovementPurpose.ORDINARY } : {}),
      amountCents: amendmentReview.amountCents,
      description: amendmentReview.description,
      ...(defaultStaffSelection(staff, signedInStaffMemberId)
        ? { recordedByStaffMemberId: defaultStaffSelection(staff, signedInStaffMemberId) }
        : {}),
    };
    submitInFlight.current = true;
    setIsSubmitting(true);
    setAmendMessage('');
    setCanRefreshAmendment(false);
    const showRecorded = () => {
      resetAmendment('Correction recorded once. The original remains visible and is now superseded.');
      setLoadAttempt((attempt) => attempt + 1);
    };
    const showSavedDifferently = () => {
      resetAmendment();
      setFormMessage(FIRST_TRY_SAVED);
    };
    try {
      const saved = await amendCashMovement(amendTarget.id, payload);
      if (isRetry && (await isFromClosedDay(saved.id))) {
        return showSavedBeforeClose(saved.amountCents);
      }
      showRecorded();
    } catch (error) {
      if (gotNoAnswer(error)) {
        const entry = hasWaitedEnough(error)
          ? undefined
          : (await findEntry(payload.clientGeneratedId)).entry;
        if (entry && hasSameValues(entry, payload)) return showRecorded();
        if (entry) return showSavedDifferently();
        setIsUnconfirmed(true);
        return;
      }
      if (!(error instanceof TradingDayApiError)) return;
      if (error.reason === 'ALREADY_SAVED_DIFFERENTLY' && error.savedId) {
        if (await isFromClosedDay(error.savedId)) showSavedBeforeClose(null);
        else showSavedDifferently();
        return;
      }
      // The server looks for the earlier try before these, but not before a 400.
      const isStillUnconfirmed = isRetry && ![404, 409].includes(error.status);
      if (!isStillUnconfirmed) {
        setIsUnconfirmed(false);
        correctionSaveId.renew();
      }
      const mappedErrors = serverFieldErrors(error);
      if (error.status === 400 && Object.keys(mappedErrors).length > 0) {
        amendmentErrorFocus.current = mappedErrors;
        setAmendmentReview(null);
        setFieldErrors(mappedErrors);
        setAmendMessage(isStillUnconfirmed
          ? ''
          : 'No correction was recorded. Correct the highlighted fields; the ledger and totals are unchanged.');
      } else if (error.reason) {
        setAmendMessage(error.messages.join(' '));
      } else if (error.status === 409 && error.supersededByCashMovementId) {
        const supersedingEntry = entryReference(error.supersededByCashMovementId);
        resetAmendment(`${entryReference(amendTarget.id)} was already corrected by ${supersedingEntry}. No correction was recorded by this request. The ledger has been refreshed.`);
        setLoadAttempt((attempt) => attempt + 1);
      } else if (error.status === 409) {
        showDayClosed(true);
      } else if (error.status === 404) {
        setAmendMessage('This entry could not be found. No correction was recorded, and the ledger and totals are unchanged.');
        setCanRefreshAmendment(true);
      } else {
        setAmendMessage(isStillUnconfirmed
          ? ''
          : `${error.messages.join(' ')} No correction was recorded.`);
      }
    } finally {
      submitInFlight.current = false;
      setIsSubmitting(false);
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitInFlight.current || !isDrawerKind(kind)) return;
    const form = event.currentTarget;

    const validation = validateMovementFields(amount, reason);
    const amountCents = validation.amountCents;
    const trimmedReason = reason.trim();
    const nextErrors = validation.errors;
    setFieldErrors(nextErrors);
    clearFormMessages();
    if (Object.keys(nextErrors).length > 0 || amountCents === null) {
      focusFirstError(form, nextErrors);
      return;
    }

    const isRetry = entrySaveId.pending() !== null;
    const payload: CreateCashMovementInput = {
      clientGeneratedId: entrySaveId.current(),
      kind,
      amountCents,
      description: trimmedReason,
      ...(recordedBy ? { recordedByStaffMemberId: recordedBy } : {}),
      ...(entryDate && { businessDate: entryDate }),
    };
    const startNextEntry = () => {
      setAmount('');
      setReason('');
      setRecordedBy(defaultStaffSelection(staff, signedInStaffMemberId));
      setFormMessage('');
      setDayChange(null);
      setIsUnconfirmed(false);
      entrySaveId.renew();
    };
    const showRecorded = (where: string) => {
      startNextEntry();
      setSuccessMessage(
        `Entry recorded${inOtherDay(entryDate ?? undefined)}. ${where}`,
      );
    };
    const showSavedDifferently = () => {
      startNextEntry();
      setFormMessage(FIRST_TRY_SAVED);
    };

    submitInFlight.current = true;
    setIsSubmitting(true);
    try {
      const movement = await recordCashMovement(payload);
      if (isRetry) {
        // The first try can be older than the list, or than the open day.
        const { isLoaded, entry } = await findEntry(movement.id);
        if (isLoaded && !entry) {
          startNextEntry();
          return showSavedBeforeClose(movement.amountCents);
        }
        return showRecorded(isLoaded
          ? `It is in ${ledgerName}.`
          : 'The ledger could not be loaded again, so it may not show this entry yet.');
      }
      setMovements((current) => [
        movement,
        ...current.filter((entry) => entry.id !== movement.id),
      ]);
      const summaryResult = await getClosingSummary()
        .then((summary) => ({ summary, error: false }))
        .catch(() => ({ summary: null, error: true }));
      setCashSummary(summaryResult.summary);
      setCashSummaryError(summaryResult.error);
      showRecorded(`It is now the first row in ${ledgerName}.`);
    } catch (error) {
      if (gotNoAnswer(error)) {
        const entry = hasWaitedEnough(error)
          ? undefined
          : (await findEntry(payload.clientGeneratedId)).entry;
        if (entry && hasSameValues(entry, payload)) {
          return showRecorded(`It is in ${ledgerName}.`);
        }
        if (entry) return showSavedDifferently();
        setIsUnconfirmed(true);
        return;
      }
      if (!(error instanceof TradingDayApiError)) return;
      if (error.reason === 'ALREADY_SAVED_DIFFERENTLY' && error.savedId) {
        const isClosed = await isFromClosedDay(error.savedId);
        showSavedDifferently();
        if (isClosed) showSavedBeforeClose(null);
        return;
      }
      // The server looks for the earlier try before a 409, but not before a 400.
      const isStillUnconfirmed = isRetry && error.status !== 409;
      if (!isStillUnconfirmed) {
        setIsUnconfirmed(false);
        entrySaveId.renew();
      }
      if (isOtherDayRefusal(error, entryDay)) return;
      const mappedErrors = serverFieldErrors(error);
      if (error.reason && !mappedErrors.amount) {
        setFormMessage(error.messages.join(' '));
      } else if (Object.keys(mappedErrors).length > 0) {
        setFieldErrors(mappedErrors);
        requestAnimationFrame(() => focusFirstError(form, mappedErrors));
      } else if (
        error.status === 409 ||
        error.messages.some((message) => message.toLowerCase().includes('no business day'))
      ) {
        showDayClosed(false);
      } else if (!isStillUnconfirmed) {
        setFormMessage(error.messages.join(' '));
      }
    } finally {
      submitInFlight.current = false;
      setIsSubmitting(false);
    }
  }

  /** Loads the entries and totals again without taking the open form away. */
  async function refreshEntries(): Promise<CashMovement[] | null> {
    const [ledger, summary] = await Promise.allSettled([
      getCurrentCashMovements(),
      getClosingSummary(),
    ]);
    const openDate =
      ledger.status === 'fulfilled' && ledger.value.businessDay.businessDate;
    if (openDate !== false && openDate !== entryDate) {
      // These are not the entries of the day on the page.
      setFollowRequest((count) => count + 1);
    } else {
      if (ledger.status === 'fulfilled') setMovements(ledger.value.movements);
      setCashSummary(summary.status === 'fulfilled' ? summary.value : null);
      setCashSummaryError(summary.status === 'rejected');
    }
    return ledger.status === 'fulfilled' ? ledger.value.movements : null;
  }

  /** An entry has the id of its save, so the list can show that it arrived. */
  async function findEntry(id: string): Promise<EntryLookup> {
    const entries = await refreshEntries();
    return {
      isLoaded: entries !== null,
      entry: entries?.find((entry) => entry.id === id),
    };
  }

  /** The entry is stored, but the list of the open day does not have it. */
  async function isFromClosedDay(id: string): Promise<boolean> {
    const { isLoaded, entry } = await findEntry(id);
    return isLoaded && !entry;
  }

  /** Loads the day too: it can be closed, or another one can be open. */
  function showSavedBeforeClose(amountCents: number | null) {
    resetAmendment();
    clearFormMessages();
    setClosedDayMessage(savedBeforeClose(entryDate!, amountCents));
    setLoadAttempt((attempt) => attempt + 1);
  }

  function showDayClosed(duringAmendment: boolean) {
    setFormMessage('');
    if (duringAmendment) loseCorrection();
    else setClosedDuringSubmit(true);
    setFollowRequest((count) => count + 1);
  }

  /** The same for the entry, the expense and the swap. */
  const entryDay: EntryDay | undefined = entryDate
    ? {
        businessDate: entryDate,
        change: dayChange,
        onOtherDay: (businessDate) => {
          setDayChange({ businessDate, wasRefused: true });
          setFollowRequest((count) => count + 1);
        },
      }
    : undefined;
  const isToday = entryDate === shopDate();
  const ledgerName = isToday ? "today's ledger" : 'the list';

  // Without an open day, the panel above the hidden form says it.
  const messages = businessDay?.isOpen && (
    <>
      {isUnconfirmed && !isSubmitting && <NotConfirmed button="Record entry" />}
      {!isUnconfirmed && formMessage && <div className="pos-note is-danger" role="alert" ref={bringIntoView}><p>{formMessage}</p></div>}
      {closedDayMessage && <div className="pos-note is-warning" role="alert" ref={bringIntoView}><p>{closedDayMessage}</p></div>}
      {successMessage && <div className="pos-note is-success" role="status"><p>{successMessage}</p></div>}
    </>
  );

  return (
    <main id="staff-main" className="staff-inventory-workspace staff-inventory-screen pos-page">
      <StaffPageHeading
        title="Cash & Expenses"
        description="Record permanent drawer movements, then review the current business day ledger."
      />

      {loadError ? (
        <div className="staff-inventory-blocking" role="alert">
          <p>{loadError}</p>
          <Button onClick={() => setLoadAttempt((attempt) => attempt + 1)}>
            Try again
          </Button>
        </div>
      ) : isLoading || businessDay === null ? (
        <div className="staff-inventory-loading" aria-live="polite">
          <span>Loading cash and expenses…</span>
          <div aria-hidden="true" />
          <div aria-hidden="true" />
          <div aria-hidden="true" />
        </div>
      ) : (
        <>
        {!businessDay.isOpen && (
          <NoOpenDay
            message={
              closedDuringAmendment
                ? ''
                : closedDayMessage || formMessage || (left ? LEFT_BEFORE_CLOSE : '')
            }
            closedDuringSubmit={closedDuringSubmit}
            lostCorrectionDate={closedDuringAmendment ? entryDate : null}
          />
        )}
        {entryDate && (
        // Kept while no day is open, with what is typed for the next one.
        <div
          className="pos-stack"
          style={businessDay.isOpen ? undefined : { display: 'none' }}
        >
          {left && (
            <div className="pos-note is-danger pos-stack" role="alert">
              <p>
                {left.openedAt === businessDay.openedAt
                  ? LEFT_UNCONFIRMED[left.kind]
                  : (tillDay?.reopening
                      ? LEFT_ON_ANOTHER_DAY
                      : LEFT_ON_EARLIER_DAY)[left.kind]}
              </p>
              <div><Button onClick={dismissLeft}>Dismiss</Button></div>
            </div>
          )}
          <section className="pos-note staff-cash-day-context" aria-labelledby="cash-day-context-title">
            <div>
              <span id="cash-day-context-title">This entry will be written to</span>
              <strong>{formatDate(entryDate)}</strong>
            </div>
            <Badge>{dayTypeLabel(businessDay)}</Badge>
          </section>

          <CashMovementSummary
            summary={cashSummary}
            error={cashSummaryError}
          />

          <div className={`staff-cash-layout${amendmentReview ? ' is-reviewing' : ''}`}>
            {amendTarget && amendDraft ? (
              amendmentReview ? (
                <AmendmentReviewPanel
                  target={amendTarget}
                  review={amendmentReview}
                  isSubmitting={isSubmitting}
                  isUnconfirmed={isUnconfirmed}
                  message={amendMessage}
                  onConfirm={() => void confirmAmendment()}
                  onEdit={() => {
                    setAmendmentReview(null);
                    clearAmendMessage();
                  }}
                  onCancel={cancelAmendment}
                  onRefresh={canRefreshAmendment ? () => {
                    resetAmendment();
                    setLoadAttempt((attempt) => attempt + 1);
                  } : null}
                />
              ) : (
                <AmendmentEditor
                  target={amendTarget}
                  draft={amendDraft}
                  fieldErrors={fieldErrors}
                  formRef={amendFormRef}
                  announcement={amendAnnouncement}
                  message={amendMessage}
                  onDraftChange={changeAmendmentDraft}
                  onKindChange={changeAmendmentKind}
                  onSubmit={reviewAmendment}
                  onCancel={cancelAmendment}
                  kindDisabled={mustKeepForm}
                  isUnconfirmed={isUnconfirmed}
                  expenseForm={
                    <ExpenseEntryForm
                      key={amendTarget.id}
                      staff={staff}
                      correcting={amendTarget}
                      onChanged={() => void refreshEntries()}
                      findEntry={findEntry}
                      onSavedBeforeClose={showSavedBeforeClose}
                      onDayClosed={() => showDayClosed(true)}
                      onClose={(wasUnconfirmed) =>
                        wasUnconfirmed
                          ? leaveUnconfirmedCorrection()
                          : resetAmendment()
                      }
                      onBusyChange={setExpenseBusy}
                    />
                  }
                  swapForm={
                    <GcashSwapForm
                      key={amendTarget.id}
                      staff={staff}
                      correcting={amendTarget}
                      onChanged={() => void refreshEntries()}
                      findEntry={findEntry}
                      onSavedBeforeClose={showSavedBeforeClose}
                      onDayClosed={() => showDayClosed(true)}
                      onClose={(wasUnconfirmed) =>
                        wasUnconfirmed
                          ? leaveUnconfirmedCorrection()
                          : resetAmendment()
                      }
                      onBusyChange={setExpenseBusy}
                    />
                  }
                />
              )
            ) : (
            <section className="pos-panel pos-stack staff-cash-entry-panel" aria-labelledby="cash-entry-title">
              <header>
                <h2 id="cash-entry-title">Record an entry</h2>
                <p className="pos-help">Entries are permanent.</p>
              </header>
              <form className="pos-stack" noValidate onSubmit={handleSubmit}>
                <ChoiceCards
                  legend="What happened?"
                  choices={ENTRY_TYPES}
                  value={kind}
                  disabled={isSubmitting || mustKeepForm}
                  onChange={changeKind}
                />

                {isDrawerKind(kind) && <>
                <Field
                  id="cash-amount"
                  label="Amount"
                  required
                  help={!fieldErrors.amount && 'Pesos, up to two decimal places.'}
                  error={fieldErrors.amount}
                >
                  {(control) => (
                    <MoneyInput
                      {...control}
                      name="amount"
                      required
                      placeholder="0.00"
                      value={amount}
                      disabled={isSubmitting}
                      onChange={(changeEvent) => {
                        setAmount(changeEvent.target.value);
                        setFieldErrors((current) => ({ ...current, amount: undefined }));
                        clearFormMessages();
                      }}
                    />
                  )}
                </Field>

                <Field
                  id="cash-reason"
                  label="Reason"
                  required
                  error={fieldErrors.reason}
                >
                  {(control) => (
                    <textarea
                      {...control}
                      name="reason"
                      rows={2}
                      required
                      placeholder="What was this entry for?"
                      value={reason}
                      disabled={isSubmitting}
                      onChange={(changeEvent) => {
                        setReason(changeEvent.target.value);
                        setFieldErrors((current) => ({ ...current, reason: undefined }));
                        clearFormMessages();
                      }}
                    />
                  )}
                </Field>

                <Field
                  id="cash-recorded-by"
                  label={<>Recorded by <span className="pos-optional">(optional)</span></>}
                  error={fieldErrors.recordedBy}
                >
                  {(control) => (
                    <select
                      {...control}
                      name="recordedBy"
                      value={recordedBy}
                      disabled={isSubmitting}
                      onChange={(changeEvent) => {
                        setRecordedBy(changeEvent.target.value);
                        setFieldErrors((current) => ({ ...current, recordedBy: undefined }));
                        clearFormMessages();
                      }}
                    >
                      <option value="">No one (Unattributed)</option>
                      {staff.map((member) => <option key={member.id} value={member.id}>{member.displayName}</option>)}
                    </select>
                  )}
                </Field>

                <p className="pos-note"><strong>Permanent record.</strong> Check the amount and reason before recording. To fix a mistake, use Amend.</p>
                {messages}
                <DayChangeNote day={entryDay} isEmpty={!amount.trim() && !reason.trim()} />
                <div className="pos-actions">
                  <Button kind="primary" type="submit" busy={isSubmitting}>
                    {isSubmitting ? 'Recording…' : 'Record entry'}
                  </Button>
                  {isSubmitting && <span role="status">Recording one entry. The form is locked to prevent duplicates.</span>}
                </div>
                </>}
              </form>
              {!isDrawerKind(kind) && messages}
              {kind === 'GCASH_SWAP' && (
                <GcashSwapForm
                  staff={staff}
                  day={entryDay}
                  onChanged={() => {
                    clearFormMessages();
                    setDayChange(null);
                    void refreshEntries();
                  }}
                  findEntry={findEntry}
                  onSavedBeforeClose={showSavedBeforeClose}
                  onDayClosed={() => showDayClosed(false)}
                  onBusyChange={setExpenseBusy}
                />
              )}
              {kind === 'EXPENSE' && (
                <ExpenseEntryForm
                  staff={staff}
                  day={entryDay}
                  onChanged={() => {
                    clearFormMessages();
                    setDayChange(null);
                    void refreshEntries();
                  }}
                  findEntry={findEntry}
                  onSavedBeforeClose={showSavedBeforeClose}
                  onDayClosed={() => showDayClosed(false)}
                  onBusyChange={setExpenseBusy}
                />
              )}
            </section>
            )}
            <CashMovementLedger
              otherDay={isToday ? null : entryDate}
              movements={movements}
              selectedMovementId={amendTarget?.id ?? null}
              amendDisabled={isSubmitting || mustKeepForm}
              amendDisabledBy={mustKeepForm ? NOT_CONFIRMED_ID : undefined}
              onAmend={startAmendment}
            />
          </div>
        </div>
        )}
        </>
      )}
    </main>
  );
}
