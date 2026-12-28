import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type RefObject,
} from 'react';
import { Link } from 'react-router-dom';
import {
  cents,
  DayType,
  type DayClosing,
  type CurrentOpenBusinessDay,
  type OpenBusinessDayInput,
  type InventoryStaffOption,
  type MoneyCents,
  type PackagingReconciliationRow,
  type TradingDayClosingSummary,
} from '@coffee-shop/shared';
import { hasWaitedEnough } from '../connection/fetch-answer';
import {
  defaultStaffSelection,
  useSignedInStaffMemberId,
} from '../auth/signed-in-staff';
import { getClosingCountSheet } from '../inventory/api';
import { ClosedDayGaps } from '../inventory/ClosedDayGaps';
import { StaffPageHeading } from '../staff/StaffPageHeading';
import { useStaffWorkspaceBusinessDay } from '../staff/StaffWorkspace';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { ChoiceGroup } from '../ui/ChoiceGroup';
import { Dialog } from '../ui/Dialog';
import { Field } from '../ui/Field';
import { shopDate } from '../reporting/format';
import { MoneyInput } from '../ui/MoneyInput';
import { formatDate, formatDateTime, formatMoney, formatTime } from '../ui/format';
import {
  TradingDayApiError,
  closeBusinessDay,
  getClosingSummary,
  getCurrentBusinessDay,
  getLatestClosing,
  listActiveTradingDayStaff,
  openBusinessDay,
} from './api';
import '../staff/pos-page.css';
import './trading-day.css';

const DAY_TYPES = [
  { value: DayType.NORMAL, label: 'Normal day' },
  { value: DayType.PEAK, label: 'Peak day' },
] as const;

interface OpenFieldErrors {
  businessDate?: string;
  dayType?: string;
  openingFloat?: string;
  openedBy?: string;
}

interface CloseFieldErrors {
  actualCash?: string;
  closedBy?: string;
}

const EMPTY_CLOSING_SUMMARY: TradingDayClosingSummary = {
  isOpen: false,
  businessDate: null,
  openingFloatCents: null,
  cashSalesCents: null,
  onlineSalesCents: null,
  grossSalesCents: null,
  cashTipsCents: null,
  cashInCents: null,
  cashOutCents: null,
  cashExpensesCents: null,
  outstandingChangeCents: null,
  expectedCashCents: null,
  packaging: [],
  hasClosingStockCount: false,
};

function useDocumentTitle(title: string) {
  useEffect(() => {
    document.title = `${title} · UCM Coffee Studio`;
  }, [title]);
}

/** The server said no. After any other error the change may be stored. */
function isRefusal(error: unknown): error is TradingDayApiError {
  return error instanceof TradingDayApiError && error.status < 500;
}

function apiMessages(error: unknown, fallback: string): string[] {
  if (error instanceof TradingDayApiError && error.messages.length > 0) {
    return error.messages;
  }
  return [fallback];
}

function isValidBusinessDate(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 1 || month < 1 || month > 12 || day < 1) return false;
  const leapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const daysInMonth = [
    31,
    leapYear ? 29 : 28,
    31,
    30,
    31,
    30,
    31,
    31,
    30,
    31,
    30,
    31,
  ];
  return day <= daysInMonth[month - 1]!;
}

function parsePesosToCents(value: string): MoneyCents | null {
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(value.trim());
  if (!match) return null;
  const pesos = Number(match[1]);
  const centavos = Number((match[2] ?? '').padEnd(2, '0') || '0');
  const total = pesos * 100 + centavos;
  return Number.isSafeInteger(total) ? cents(total) : null;
}

function dayTypeLabel(value: DayType): string {
  return value === DayType.PEAK ? 'Peak day' : 'Normal day';
}

function LoadingState({ label }: { label: string }) {
  return (
    <div className="staff-inventory-loading" aria-live="polite">
      <span>{label}</span>
      <div aria-hidden="true" />
      <div aria-hidden="true" />
      <div aria-hidden="true" />
    </div>
  );
}

function LoadError({
  messages,
  onRetry,
}: {
  messages: string[];
  onRetry: () => void;
}) {
  return (
    <div className="staff-inventory-blocking" role="alert">
      {messages.map((message) => (
        <p key={message}>{message}</p>
      ))}
      <Button onClick={onRetry}>Try again</Button>
    </div>
  );
}

function FormMessages({ messages }: { messages: string[] }) {
  if (messages.length === 0) return null;
  return (
    <div className="pos-note is-danger" role="alert">
      {messages.map((message) => (
        <p key={message}>{message}</p>
      ))}
    </div>
  );
}

function focusField(form: HTMLFormElement, name: string) {
  const field = form.elements.namedItem(name);
  if (field instanceof HTMLElement) {
    field.focus();
  } else if (field instanceof RadioNodeList) {
    const firstOption = field.item(0);
    if (firstOption instanceof HTMLElement) firstOption.focus();
  }
}

/** Without a date, the server chose its own. */
function isDayAsSent(
  day: CurrentOpenBusinessDay,
  sent: Omit<OpenBusinessDayInput, 'businessDate'> & { businessDate?: string },
  openedBy: string | undefined,
): boolean {
  return (
    (sent.businessDate === undefined ||
      day.businessDate === sent.businessDate) &&
    day.dayType === sent.dayType &&
    day.openingFloatCents === sent.openingFloatCents &&
    day.openedByDisplayName === openedBy
  );
}

function OpenDaySummary({ day }: { day: CurrentOpenBusinessDay }) {
  return (
    <section
      className="pos-panel staff-day-open-summary"
      aria-labelledby="day-open-title"
    >
      <div className="pos-panel-head">
        <h2 id="day-open-title">
          {day.businessDate
            ? formatDate(day.businessDate)
            : 'Business date unavailable'}
        </h2>
        <Badge tone="success">Day open</Badge>
        <p className="pos-help">
          Take orders and record cash against this day; close it at end of
          shift.
        </p>
      </div>
      <dl className="pos-facts staff-day-summary-list">
        <div>
          <dt>Day type</dt>
          <dd>{day.dayType ? dayTypeLabel(day.dayType) : '— unavailable'}</dd>
        </div>
        <div>
          <dt>Cash float</dt>
          <dd>
            {day.openingFloatCents === null
              ? '— unavailable'
              : formatMoney(day.openingFloatCents)}
          </dd>
        </div>
        <div>
          <dt>Opened by</dt>
          <dd>{day.openedByDisplayName || '— unavailable'}</dd>
        </div>
        <div>
          <dt>Opened at</dt>
          <dd>{day.openedAt ? formatTime(day.openedAt) : '— unavailable'}</dd>
        </div>
      </dl>
    </section>
  );
}

export function OpenBusinessDayPage() {
  useDocumentTitle('Open business day');
  const { setBusinessDay } = useStaffWorkspaceBusinessDay();
  const [day, setDay] = useState<CurrentOpenBusinessDay | null>(null);
  const [staff, setStaff] = useState<InventoryStaffOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadVersion, setLoadVersion] = useState(0);
  const [loadMessages, setLoadMessages] = useState<string[]>([]);
  const [chosenDate, setChosenDate] = useState<string | null>(null);
  // Read on every render, so filling in the form updates a date left from yesterday.
  const businessDate = chosenDate ?? shopDate();
  const [dayType, setDayType] = useState<DayType | ''>('');
  const [openingFloat, setOpeningFloat] = useState('');
  const [openedBy, setOpenedBy] = useState('');
  const [fieldErrors, setFieldErrors] = useState<OpenFieldErrors>({});
  const [formMessages, setFormMessages] = useState<string[]>([]);
  const [hasOtherValues, setHasOtherValues] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const signedInStaffMemberId = useSignedInStaffMemberId();

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadMessages([]);

    async function load() {
      try {
        const currentDay = await getCurrentBusinessDay();
        const activeStaff = currentDay.isOpen
          ? []
          : await listActiveTradingDayStaff();
        if (!cancelled) {
          setDay(currentDay);
          setBusinessDay(currentDay);
          setStaff(activeStaff);
          setOpenedBy(
            defaultStaffSelection(activeStaff, signedInStaffMemberId),
          );
        }
      } catch (error) {
        if (!cancelled) {
          setLoadMessages(
            apiMessages(error, 'The opening screen could not be loaded. Try again.'),
          );
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    void load();
    return () => {
      cancelled = true;
    };
  }, [loadVersion, setBusinessDay, signedInStaffMemberId]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isSubmitting) return;

    const parsedFloat = parsePesosToCents(openingFloat);
    const nextErrors: OpenFieldErrors = {};
    if (!businessDate) {
      nextErrors.businessDate = 'Choose a business date.';
    } else if (!isValidBusinessDate(businessDate)) {
      nextErrors.businessDate = 'Enter a valid business date.';
    }
    if (!dayType) nextErrors.dayType = 'Choose Normal day or Peak day.';
    if (!openingFloat.trim()) {
      nextErrors.openingFloat = 'Enter the opening cash float.';
    } else if (openingFloat.trim().startsWith('-')) {
      nextErrors.openingFloat = 'Opening cash float cannot be negative.';
    } else if (parsedFloat === null) {
      nextErrors.openingFloat =
        'Enter a valid amount in pesos with up to two centavos digits.';
    }
    if (!openedBy) {
      nextErrors.openedBy = 'Choose the staff member opening the day.';
    }

    setFieldErrors(nextErrors);
    setFormMessages([]);
    const firstError = (
      ['businessDate', 'dayType', 'openingFloat', 'openedBy'] as const
    ).find((name) => nextErrors[name]);
    if (firstError) {
      focusField(event.currentTarget, firstError);
      return;
    }
    if (!dayType || parsedFloat === null) return;

    setIsSubmitting(true);
    const sent = {
      businessDate,
      dayType,
      openingFloatCents: parsedFloat,
      openedByStaffMemberId: openedBy,
    };
    try {
      const openedDay = await openBusinessDay(sent);
      setDay(openedDay);
      setBusinessDay(openedDay);
    } catch (error) {
      // An earlier try can have opened the day without a reply. So can another
      // till, with other values.
      const current =
        !hasWaitedEnough(error) && (!isRefusal(error) || error.status === 409)
          ? await getCurrentBusinessDay().catch(() => null)
          : null;
      if (current?.isOpen) {
        const opener = staff.find(({ id }) => id === openedBy)?.displayName;
        setHasOtherValues(!isDayAsSent(current, sent, opener));
        setDay(current);
        setBusinessDay(current);
        return;
      }
      setFormMessages(
        isRefusal(error)
          ? error.messages
          : [
              'We could not confirm that the business day was opened. Tap Open day again: it will not be opened twice.',
            ],
      );
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <main id="staff-main" className="staff-inventory-workspace staff-inventory-screen pos-page">
      <StaffPageHeading
        title="Open business day"
        description="Start the day everything else anchors on: orders, cash, and counts."
      />

      {loading ? (
        <LoadingState label="Loading the business day…" />
      ) : loadMessages.length > 0 ? (
        <LoadError
          messages={loadMessages}
          onRetry={() => setLoadVersion((version) => version + 1)}
        />
      ) : day?.isOpen ? (
        <div className="pos-stack">
          {hasOtherValues && (
            <p className="pos-note is-warning" role="alert">
              A day was already open with other values. Check the date and the
              float.
            </p>
          )}
          <OpenDaySummary day={day} />
        </div>
      ) : (
        <form
          className="pos-panel pos-stack staff-open-day-form"
          noValidate
          onSubmit={handleSubmit}
        >
          <div className="pos-form-grid">
            <Field
              id="businessDate"
              label="Business date"
              required
              error={fieldErrors.businessDate}
            >
              {(control) => (
                <input
                  {...control}
                  name="businessDate"
                  type="date"
                  required
                  value={businessDate}
                  disabled={isSubmitting}
                  onChange={(event) => {
                    setChosenDate(event.target.value);
                    setFieldErrors((errors) => ({
                      ...errors,
                      businessDate: undefined,
                    }));
                  }}
                />
              )}
            </Field>

            <ChoiceGroup
              name="dayType"
              legend="Day type"
              choices={DAY_TYPES}
              value={dayType}
              required
              disabled={isSubmitting}
              error={fieldErrors.dayType}
              onChange={(value) => {
                setDayType(value);
                setFieldErrors((errors) => ({ ...errors, dayType: undefined }));
              }}
            />

            <Field
              id="openingFloat"
              label="Opening cash float"
              required
              error={fieldErrors.openingFloat}
            >
              {(control) => (
                <MoneyInput
                  {...control}
                  name="openingFloat"
                  required
                  placeholder="0.00"
                  value={openingFloat}
                  disabled={isSubmitting}
                  onChange={(event) => {
                    setOpeningFloat(event.target.value);
                    setFieldErrors((errors) => ({
                      ...errors,
                      openingFloat: undefined,
                    }));
                  }}
                />
              )}
            </Field>

            <Field
              id="openedBy"
              label="Opened by"
              required
              error={fieldErrors.openedBy}
            >
              {(control) => (
                <select
                  {...control}
                  name="openedBy"
                  required
                  value={openedBy}
                  disabled={isSubmitting}
                  onChange={(event) => {
                    setOpenedBy(event.target.value);
                    setFieldErrors((errors) => ({
                      ...errors,
                      openedBy: undefined,
                    }));
                  }}
                >
                  <option value="">Choose active staff</option>
                  {staff.map((member) => (
                    <option key={member.id} value={member.id}>
                      {member.displayName}
                    </option>
                  ))}
                </select>
              )}
            </Field>
          </div>

          <FormMessages messages={formMessages} />
          <div className="pos-actions">
            <Button kind="primary" type="submit" busy={isSubmitting}>
              {isSubmitting ? 'Opening day…' : 'Open day'}
            </Button>
          </div>
        </form>
      )}
    </main>
  );
}

function quantityText(value: number): string {
  return new Intl.NumberFormat('en-PH', {
    maximumFractionDigits: 0,
  }).format(value);
}

type ItemSizes = Record<string, string | null>;

/** The closing summary has no sizes, and cups of each size share a name. */
function nameWithSize(id: string, name: string, sizes: ItemSizes): string {
  return sizes[id] ? `${name} · ${sizes[id]}` : name;
}

type PackagingFigure = Pick<
  PackagingReconciliationRow,
  | 'inventoryItemId'
  | 'itemName'
  | 'basis'
  | 'closingCount'
  | 'expectedQty'
  | 'actualQty'
  | 'varianceQty'
> & { expectedAfterCount?: boolean };

function countsStorage(row: PackagingFigure): boolean {
  return row.basis === 'COUNTER_AND_STORAGE';
}

/** Counted, but no earlier full count gives an expected number. */
function hasNothingToCompare(row: PackagingFigure): boolean {
  return (
    countsStorage(row) &&
    !row.expectedAfterCount &&
    row.expectedQty === null &&
    row.actualQty !== null
  );
}

function packagingExpected(row: PackagingFigure): string {
  if (row.expectedAfterCount) return '— shown after the count';
  if (row.expectedQty !== null) return quantityText(row.expectedQty);
  return countsStorage(row) ? '— no full count yet' : '— no opening count';
}

function packagingActual(
  row: PackagingFigure,
  hasClosingCount: boolean,
): string {
  if (row.actualQty !== null) return quantityText(row.actualQty);
  const count = countsStorage(row) ? row.closingCount : null;
  if (count && count.counterQty !== null) return '— storage not counted';
  if (count && count.storageQty !== null) return '— counter not counted';
  return hasClosingCount ? '— not in count' : '— no closing count';
}

function packagingVariance(row: PackagingFigure): string {
  if (row.varianceQty === null) {
    if (row.expectedAfterCount) return '— needs closing count';
    if (countsStorage(row)) {
      return hasNothingToCompare(row)
        ? '— no full count to compare'
        : '— needs counter and storage';
    }
    if (row.expectedQty === null && row.actualQty === null) {
      return '— needs both counts';
    }
    return row.expectedQty === null
      ? '— needs opening count'
      : '— needs closing count';
  }
  if (row.varianceQty === 0) return '0 Balanced';
  return row.varianceQty < 0
    ? `▾ Short ${quantityText(Math.abs(row.varianceQty))}`
    : `▴ Over ${quantityText(row.varianceQty)}`;
}

function moneyTerm(
  value: MoneyCents | null,
  direction?: 'plus' | 'minus',
): string {
  if (value === null) return '— unavailable';
  const sign = direction === 'plus' ? '+' : direction === 'minus' ? '−' : '';
  return `${sign}${formatMoney(value)}`;
}

type CashSummaryValues = Pick<
  TradingDayClosingSummary,
  | 'openingFloatCents'
  | 'cashSalesCents'
  | 'onlineSalesCents'
  | 'cashTipsCents'
  | 'cashInCents'
  | 'cashOutCents'
  | 'cashExpensesCents'
  | 'outstandingChangeCents'
  | 'expectedCashCents'
>;

function CashSummary({
  summary,
  openingLabel = 'Cash float',
}: {
  summary: CashSummaryValues;
  openingLabel?: string;
}) {
  const rows: Array<{
    label: string;
    value: MoneyCents | null;
    direction?: 'plus' | 'minus';
    note?: string;
    className?: string;
  }> = [
    { label: openingLabel, value: summary.openingFloatCents },
    { label: 'Cash sales', value: summary.cashSalesCents },
    {
      label: 'Online sales (excluded)',
      value: summary.onlineSalesCents,
      note: 'Does not contribute to expected cash.',
      className: 'excluded',
    },
    { label: 'Cash tips', value: summary.cashTipsCents, direction: 'plus' },
    { label: 'Cash added to drawer', value: summary.cashInCents, direction: 'plus' },
    { label: 'Cash taken from drawer', value: summary.cashOutCents, direction: 'minus' },
    {
      label: 'Expenses (cash)',
      value: summary.cashExpensesCents,
      direction: 'minus',
    },
    {
      label: 'Change owed (still in drawer)',
      value: summary.outstandingChangeCents,
      direction: 'plus',
      note: 'This money is still in the drawer and will be counted.',
      className: 'change-owed',
    },
  ];

  return (
    <section className="pos-panel" aria-labelledby="cash-summary-title">
      <div className="pos-panel-head">
        <h2 id="cash-summary-title">Cash summary</h2>
        <p className="pos-help">Online sales are excluded from expected drawer cash.</p>
      </div>
      <dl className="pos-amounts staff-cash-summary">
        {rows.map((row) => (
          <div className={row.className} key={row.label}>
            <dt>
              {row.label}
              {row.note && <small>{row.note}</small>}
            </dt>
            <dd>{moneyTerm(row.value, row.direction)}</dd>
          </div>
        ))}
        <div className="total">
          <dt>Expected cash</dt>
          <dd>{moneyTerm(summary.expectedCashCents)}</dd>
        </div>
      </dl>
    </section>
  );
}

function PackagingSummary({
  rows,
  hasClosingStockCount,
}: {
  rows: PackagingFigure[];
  hasClosingStockCount: boolean;
}) {
  return (
    <section className="pos-panel" aria-labelledby="packaging-title">
      <div className="pos-panel-head">
        <h2 id="packaging-title">Cup / lid balance</h2>
        <p className="pos-help">Unknown counts are labelled separately from recorded zeroes.</p>
      </div>
      {rows.length === 0 ? (
        <div className="pos-help staff-packaging-empty">
          No cup or lid items are marked for reconciliation.
        </div>
      ) : (
        <div className="pos-table-wrap staff-packaging-table">
            <table className="pos-table">
              <caption className="sr-only">
                Expected and actual cup and lid balances
              </caption>
              <thead>
                <tr>
                  <th scope="col">Item</th>
                  <th className="num" scope="col">
                    Expected
                  </th>
                  <th className="num" scope="col">
                    Actual
                  </th>
                  <th className="num" scope="col">
                    Var
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.inventoryItemId}>
                    <th scope="row">{row.itemName}</th>
                    <td className={row.expectedQty === null ? 'num unknown' : 'num'}>
                      {packagingExpected(row)}
                    </td>
                    <td className={row.actualQty === null ? 'num unknown' : 'num'}>
                      {packagingActual(row, hasClosingStockCount)}
                    </td>
                    <td
                      className={`num ${
                        row.varianceQty === null
                          ? 'unknown'
                          : row.varianceQty < 0
                            ? 'variance-short'
                            : row.varianceQty > 0
                              ? 'variance-over'
                              : 'variance-balanced'
                      }`}
                    >
                      {row.varianceQty === null && !hasNothingToCompare(row)
                        ? '— needs count'
                        : packagingVariance(row)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
      )}
    </section>
  );
}

function LatestClosingPanel({
  closing,
  sizes,
}: {
  closing: DayClosing & { businessDate: string };
  sizes: ItemSizes;
}) {
  return (
    <section className="pos-stack" aria-labelledby="last-closing-title">
      <div className="pos-panel-head">
        <h2 id="last-closing-title">Last closed day</h2>
        <p className="pos-help">This is the stored closing record and cannot be changed.</p>
      </div>
      <dl className="pos-facts staff-day-summary-list">
        <div>
          <dt>Business date</dt>
          <dd>{formatDate(closing.businessDate)}</dd>
        </div>
        <div>
          <dt>Closed by</dt>
          <dd>{closing.closedByNameSnapshot}</dd>
        </div>
        <div>
          <dt>Closed at</dt>
          <dd>{formatDateTime(closing.closedAt)}</dd>
        </div>
      </dl>
      <div className="staff-close-layout">
        <ClosedDayGaps
          lines={closing.lines.map((line) => ({
            ...line,
            itemNameSnapshot: nameWithSize(
              line.inventoryItemId,
              line.itemNameSnapshot,
              sizes,
            ),
          }))}
        />
        <CashSummary summary={closing} openingLabel="Opening float" />
      </div>
      <dl className="pos-facts staff-day-summary-list">
        <div>
          <dt>Actual cash counted</dt>
          <dd>{formatMoney(closing.actualCashCents)}</dd>
        </div>
        <div>
          <dt>Discrepancy</dt>
          <dd>
            <strong className={discrepancyClass(closing.varianceCents)}>
              {discrepancyText(closing.varianceCents, '')}
            </strong>
          </dd>
        </div>
        <div>
          <dt>Discrepancy reason</dt>
          <dd>{closing.varianceReason ?? '—'}</dd>
        </div>
      </dl>
    </section>
  );
}

function discrepancyText(value: MoneyCents | null, input: string): string {
  if (value === null) {
    return input.trim()
      ? '— enter a valid cash count'
      : '— enter actual cash count';
  }
  if (value === 0) return `${formatMoney(value)} Balanced`;
  return value < 0
    ? `▾ Short ${formatMoney(cents(Math.abs(value)))}`
    : `▴ Over ${formatMoney(value)}`;
}

function discrepancyClass(value: MoneyCents | null): string {
  if (value === null) return 'pending';
  if (value < 0) return 'short';
  if (value > 0) return 'over';
  return 'balanced';
}

function CloseDiscrepancyDialog({
  cashDiscrepancy,
  actualCash,
  packaging,
  hasClosingStockCount,
  busy,
  returnFocusRef,
  onDismiss,
  onConfirm,
}: {
  cashDiscrepancy: MoneyCents | null;
  actualCash: string;
  packaging: PackagingFigure[];
  hasClosingStockCount: boolean;
  busy: boolean;
  returnFocusRef: RefObject<HTMLButtonElement | null>;
  onDismiss: () => void;
  onConfirm: () => void;
}) {
  return (
    <Dialog
      title="Close the day with these discrepancies?"
      description="These discrepancies will be recorded with the close and visible to administrators in the daily reconciliation and cup / lid reports."
      busy={busy}
      returnFocusRef={returnFocusRef}
      onClose={onDismiss}
      actions={
        <>
          <Button busy={busy} onClick={onDismiss}>
            Go back
          </Button>
          <Button kind="primary" busy={busy} onClick={onConfirm}>
            {busy ? 'Closing day…' : 'Close day anyway'}
          </Button>
        </>
      }
    >
        <ul className="close-confirm-list">
          {cashDiscrepancy !== null && cashDiscrepancy !== 0 && (
            <li>
              <p className="close-confirm-entry-name">Cash in drawer</p>
              <dl className="close-confirm-entry-figures">
                <div>
                  <dt>Balance</dt>
                  <dd className={discrepancyClass(cashDiscrepancy)}>
                    {discrepancyText(cashDiscrepancy, actualCash)}
                  </dd>
                </div>
              </dl>
            </li>
          )}
          {packaging.map((row) => (
            <li key={row.inventoryItemId}>
              <p className="close-confirm-entry-name">{row.itemName}</p>
              <dl className="close-confirm-entry-figures">
                <div>
                  <dt>Expected</dt>
                  <dd className={row.expectedQty === null ? 'unknown' : undefined}>
                    {packagingExpected(row)}
                  </dd>
                </div>
                <div>
                  <dt>Actual</dt>
                  <dd className={row.actualQty === null ? 'unknown' : undefined}>
                    {packagingActual(row, hasClosingStockCount)}
                  </dd>
                </div>
                <div>
                  <dt>Balance</dt>
                  <dd
                    className={
                      row.varianceQty === null
                        ? 'unknown'
                        : row.varianceQty < 0
                          ? 'variance-short'
                          : 'variance-over'
                    }
                  >
                    {packagingVariance(row)}
                  </dd>
                </div>
              </dl>
            </li>
          ))}
        </ul>
    </Dialog>
  );
}

export function CloseBusinessDayPage() {
  useDocumentTitle('Close business day');
  const { clearBusinessDay } = useStaffWorkspaceBusinessDay();
  const [summary, setSummary] = useState<TradingDayClosingSummary | null>(null);
  const [staff, setStaff] = useState<InventoryStaffOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadVersion, setLoadVersion] = useState(0);
  const [loadMessages, setLoadMessages] = useState<string[]>([]);
  const [actualCash, setActualCash] = useState('');
  const [varianceReason, setVarianceReason] = useState('');
  const [closedBy, setClosedBy] = useState('');
  const [sizes, setSizes] = useState<ItemSizes>({});
  const [fieldErrors, setFieldErrors] = useState<CloseFieldErrors>({});
  const [formMessages, setFormMessages] = useState<string[]>([]);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [closedMessage, setClosedMessage] = useState<string | null>(null);
  const [latestClosing, setLatestClosing] = useState<
    (DayClosing & { businessDate: string }) | null
  >(null);
  const [latestLoading, setLatestLoading] = useState(false);
  const [latestMessages, setLatestMessages] = useState<string[]>([]);
  const [latestVersion, setLatestVersion] = useState(0);
  const clientGeneratedId = useRef<string | null>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const closeSuccessRef = useRef<HTMLElement>(null);
  const signedInStaffMemberId = useSignedInStaffMemberId();

  const actualCashCents = useMemo(
    () => parsePesosToCents(actualCash),
    [actualCash],
  );
  const discrepancyCents = useMemo(() => {
    if (actualCashCents === null || summary?.expectedCashCents === null) {
      return null;
    }
    if (summary?.expectedCashCents === undefined) return null;
    return cents(actualCashCents - summary.expectedCashCents);
  }, [actualCashCents, summary?.expectedCashCents]);
  const packaging = useMemo(
    () =>
      summary?.packaging.map((row) => ({
        ...row,
        itemName: nameWithSize(row.inventoryItemId, row.itemName, sizes),
      })) ?? [],
    [summary?.packaging, sizes],
  );
  const packagingDiscrepancies = useMemo(
    () =>
      packaging.filter(
        (row) => row.varianceQty === null || row.varianceQty !== 0,
      ),
    [packaging],
  );

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadMessages([]);

    async function load() {
      try {
        const closingSummary = await getClosingSummary();
        const activeStaff = closingSummary.isOpen
          ? await listActiveTradingDayStaff()
          : [];
        if (!cancelled) {
          setSummary(closingSummary);
          setStaff(activeStaff);
          setClosedBy(
            defaultStaffSelection(activeStaff, signedInStaffMemberId),
          );
        }
        if (closingSummary.isOpen) {
          // Closing the day must not wait for sizes, or fail without them.
          void getClosingCountSheet()
            .then(({ items }) => {
              if (cancelled) return;
              setSizes(
                Object.fromEntries(items.map(({ id, size }) => [id, size])),
              );
            })
            .catch(() => undefined);
        }
      } catch (error) {
        if (!cancelled) {
          setLoadMessages(
            apiMessages(error, 'The closing screen could not be loaded. Try again.'),
          );
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    void load();
    return () => {
      cancelled = true;
    };
  }, [loadVersion, signedInStaffMemberId]);

  useEffect(() => {
    if (summary === null || summary.isOpen) return;
    let cancelled = false;
    setLatestLoading(true);
    setLatestMessages([]);
    void getLatestClosing()
      .then((result) => {
        if (!cancelled) setLatestClosing(result.closing);
      })
      .catch(() => {
        if (!cancelled) {
          setLatestMessages([
            'The last closed day could not be loaded. Try again.',
          ]);
        }
      })
      .finally(() => {
        if (!cancelled) setLatestLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [latestVersion, summary]);

  function resetAttemptId() {
    clientGeneratedId.current = null;
  }

  function dismissConfirmation() {
    if (isSubmitting) return;
    setConfirmOpen(false);
  }

  async function performClose(validActualCashCents: MoneyCents) {
    if (isSubmitting) return;
    const attemptId =
      clientGeneratedId.current ?? globalThis.crypto.randomUUID();
    clientGeneratedId.current = attemptId;
    setIsSubmitting(true);
    try {
      await closeBusinessDay({
        clientGeneratedId: attemptId,
        actualCashCents: validActualCashCents,
        varianceReason: varianceReason.trim() || null,
        closedByStaffMemberId: closedBy,
      });
      setClosedMessage('Business day closed.');
      setSummary(EMPTY_CLOSING_SUMMARY);
      clearBusinessDay();
      queueMicrotask(() => closeSuccessRef.current?.focus());
    } catch (error) {
      if (isRefusal(error) && error.status === 409) {
        // An earlier try without a reply, or another till, can have closed it.
        const current = await getClosingSummary().catch(() => null);
        if (current && !current.isOpen) {
          setClosedMessage(
            'This day was already closed. Check the cash amount below.',
          );
          setSummary(current);
          clearBusinessDay();
          queueMicrotask(() => closeSuccessRef.current?.focus());
          return;
        }
      }
      setFormMessages(
        isRefusal(error)
          ? error.messages
          : [
              'We could not confirm that the business day was closed. Tap Close day again: it will not be closed twice.',
            ],
      );
      queueMicrotask(() => closeButtonRef.current?.focus());
    } finally {
      setConfirmOpen(false);
      setIsSubmitting(false);
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isSubmitting) return;

    const nextErrors: CloseFieldErrors = {};
    if (!actualCash.trim()) {
      nextErrors.actualCash = 'Enter the actual cash counted.';
    } else if (actualCash.trim().startsWith('-')) {
      nextErrors.actualCash = 'Actual cash counted cannot be negative.';
    } else if (actualCashCents === null) {
      nextErrors.actualCash =
        'Enter a valid amount in pesos with up to two centavos digits.';
    }
    if (!closedBy) nextErrors.closedBy = 'Choose the staff member closing the day.';

    setFieldErrors(nextErrors);
    setFormMessages([]);
    const firstError = (['actualCash', 'closedBy'] as const).find(
      (name) => nextErrors[name],
    );
    if (firstError) {
      focusField(event.currentTarget, firstError);
      return;
    }
    if (actualCashCents === null) return;

    const hasCashDiscrepancy =
      discrepancyCents !== null && discrepancyCents !== 0;
    if (hasCashDiscrepancy || packagingDiscrepancies.length > 0) {
      setConfirmOpen(true);
      return;
    }
    await performClose(actualCashCents);
  }

  return (
    <main id="staff-main" className="staff-inventory-workspace staff-inventory-screen pos-page">
      <StaffPageHeading
        title="Close business day"
        description="Review both reconciliations, count the drawer, then close."
      />

      {loading ? (
        <LoadingState label="Loading the closing summary…" />
      ) : loadMessages.length > 0 ? (
        <LoadError
          messages={loadMessages}
          onRetry={() => setLoadVersion((version) => version + 1)}
        />
      ) : !summary?.isOpen ? (
        <div className="pos-stack">
          {closedMessage && (
            <strong
              ref={closeSuccessRef}
              className="staff-close-success"
              tabIndex={-1}
            >
              {closedMessage}
            </strong>
          )}
          {latestLoading ? (
            <LoadingState label="Loading the last closed day…" />
          ) : latestMessages.length > 0 ? (
            <LoadError
              messages={latestMessages}
              onRetry={() => setLatestVersion((version) => version + 1)}
            />
          ) : latestClosing ? (
            <LatestClosingPanel closing={latestClosing} sizes={sizes} />
          ) : (
            <div className="staff-inventory-blocking" role="status">
              <p>No business day is open to close.</p>
            </div>
          )}
        </div>
      ) : (
        <div className="pos-stack">
          {!summary.hasClosingStockCount && (
            <aside className="pos-note is-warning staff-closing-advisory" aria-label="Closing count advisory">
              <strong>No closing count submitted yet.</strong>{' '}
              <span>
                Cup and lid variances cannot be finalized.{' '}
                <Link to="/pos/closing">Do the closing count.</Link>
              </span>
            </aside>
          )}

          <div className="staff-close-layout">
            <PackagingSummary
              rows={packaging}
              hasClosingStockCount={summary.hasClosingStockCount}
            />
            <CashSummary summary={summary} />
          </div>

          <form
            className="pos-panel pos-stack staff-close-day-form"
            noValidate
            onSubmit={handleSubmit}
          >
            <div className="pos-panel-head">
              <h2>Count and close</h2>
              <p className="pos-help">Count the physical cash in the drawer before closing the day.</p>
            </div>
            <div className="pos-form-grid">
              <Field
                id="actualCash"
                label="Actual cash counted"
                required
                error={fieldErrors.actualCash}
              >
                {(control) => (
                  <MoneyInput
                    {...control}
                    name="actualCash"
                    required
                    placeholder="0.00"
                    value={actualCash}
                    disabled={isSubmitting}
                    onChange={(event) => {
                      setActualCash(event.target.value);
                      resetAttemptId();
                      setFieldErrors((errors) => ({
                        ...errors,
                        actualCash: undefined,
                      }));
                    }}
                  />
                )}
              </Field>

              <div className="staff-discrepancy" aria-live="polite">
                <span>Discrepancy</span>
                <strong className={discrepancyClass(discrepancyCents)}>
                  {discrepancyText(discrepancyCents, actualCash)}
                </strong>
                <small>Physical cash counted minus expected cash.</small>
              </div>

              <Field
                id="varianceReason"
                label={
                  <>
                    Discrepancy reason{' '}
                    <span className="pos-optional">(optional)</span>
                  </>
                }
              >
                {(control) => (
                  <textarea
                    {...control}
                    name="varianceReason"
                    rows={2}
                    placeholder="e.g. short by change given, over from tips"
                    value={varianceReason}
                    disabled={isSubmitting}
                    onChange={(event) => {
                      setVarianceReason(event.target.value);
                      resetAttemptId();
                    }}
                  />
                )}
              </Field>

              <Field
                id="closedBy"
                label="Closed by"
                required
                error={fieldErrors.closedBy}
              >
                {(control) => (
                  <select
                    {...control}
                    name="closedBy"
                    required
                    value={closedBy}
                    disabled={isSubmitting}
                    onChange={(event) => {
                      setClosedBy(event.target.value);
                      resetAttemptId();
                      setFieldErrors((errors) => ({
                        ...errors,
                        closedBy: undefined,
                      }));
                    }}
                  >
                    <option value="">Choose active staff</option>
                    {staff.map((member) => (
                      <option key={member.id} value={member.id}>
                        {member.displayName}
                      </option>
                    ))}
                  </select>
                )}
              </Field>
            </div>

            <FormMessages messages={formMessages} />
            <div className="pos-actions">
              <Button
                ref={closeButtonRef}
                kind="primary"
                type="submit"
                busy={isSubmitting}
                aria-haspopup="dialog"
                aria-expanded={confirmOpen}
              >
                {isSubmitting ? 'Closing day…' : 'Close day'}
              </Button>
            </div>
          </form>
          {confirmOpen && (
            <CloseDiscrepancyDialog
              cashDiscrepancy={discrepancyCents}
              actualCash={actualCash}
              packaging={packagingDiscrepancies}
              hasClosingStockCount={summary.hasClosingStockCount}
              busy={isSubmitting}
              returnFocusRef={closeButtonRef}
              onDismiss={dismissConfirmation}
              onConfirm={() => {
                if (actualCashCents !== null) {
                  void performClose(actualCashCents);
                }
              }}
            />
          )}
        </div>
      )}
    </main>
  );
}
