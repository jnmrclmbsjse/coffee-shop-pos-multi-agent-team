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
  atMostMoney,
  BUSINESS_DATE_OUT_OF_RANGE,
  cents,
  CloseRefusal,
  DayType,
  MAX_AMOUNT_CENTS,
  type CloseBusinessDayInputWithScreen,
  type DayClosing,
  type CurrentOpenBusinessDay,
  type OpenBusinessDayInput,
  type InventoryStaffOption,
  type MoneyCents,
  type PackagingReconciliationRow,
  type TradingDayClosingSummary,
  type TradingDayClosingSummaryWithReopening,
} from '@coffee-shop/shared';
import { hasWaitedEnough } from '../connection/fetch-answer';
import {
  defaultStaffSelection,
  useSignedInStaffMemberId,
} from '../auth/signed-in-staff';
import { getClosingCountSheet } from '../inventory/api';
import { ClosedDayGaps } from '../inventory/ClosedDayGaps';
import { readCountDraft } from '../inventory/count-draft';
import {
  getOrder,
  listParkedOrders,
  OrderCaptureApiError,
} from '../orders/api';
import type { RemoveOrderOutcome } from '../orders/RemoveOrderDialog';
import { StaffPageHeading } from '../staff/StaffPageHeading';
import {
  dayKeyOf,
  useStaffWorkspaceBusinessDay,
} from '../staff/StaffWorkspace';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { ChoiceGroup } from '../ui/ChoiceGroup';
import { Dialog } from '../ui/Dialog';
import { Field } from '../ui/Field';
import { shopDate } from '../reporting/format';
import { MoneyInput } from '../ui/MoneyInput';
import {
  formatDate,
  formatDateTime,
  formatFullDate,
  formatMoney,
  formatTime,
} from '../ui/format';
import { useLeaveWarning } from '../ui/use-leave-warning';
import {
  TradingDayApiError,
  closeBusinessDay,
  getClosingSummary,
  getCurrentBusinessDay,
  getLatestClosing,
  gotNoAnswer,
  listActiveTradingDayStaff,
  openBusinessDay,
} from './api';
import { UnpaidOrders, type UnpaidOrder } from './UnpaidOrders';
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

const EMPTY_CLOSING_SUMMARY: TradingDayClosingSummaryWithReopening = {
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
  reopeningId: null,
  closingCountCutOffAt: null,
};

function useDocumentTitle(title: string) {
  useEffect(() => {
    document.title = `${title} · UCM Coffee Studio`;
  }, [title]);
}

function apiMessages(error: unknown, fallback: string): string[] {
  if (error instanceof TradingDayApiError && error.messages.length > 0) {
    return error.messages;
  }
  return [fallback];
}

/** How many days back a missed day can be opened. The server decides. */
const MISSED_DAY_LIMIT = 7;

function missedDayLimits(today: string) {
  const earliest = new Date(`${today}T00:00:00Z`);
  earliest.setUTCDate(earliest.getUTCDate() - MISSED_DAY_LIMIT);
  return { earliest: earliest.toISOString().slice(0, 10), latest: today };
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
  sent: OpenBusinessDayInput,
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
  const { businessDay: tillDay, setBusinessDay } =
    useStaffWorkspaceBusinessDay();
  const [day, setDay] = useState<CurrentOpenBusinessDay | null>(null);
  const [staff, setStaff] = useState<InventoryStaffOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadVersion, setLoadVersion] = useState(0);
  const [loadMessages, setLoadMessages] = useState<string[]>([]);
  const [chosenDate, setChosenDate] = useState<string | null>(null);
  // Read on every render, so filling in the form updates a date left from yesterday.
  const today = shopDate();
  const businessDate = chosenDate ?? today;
  /** From a refusal, when the clock of this device was wrong. */
  const [serverLimits, setServerLimits] =
    useState<ReturnType<typeof missedDayLimits> | null>(null);
  const dateLimits = serverLimits ?? missedDayLimits(today);
  const isMissedDay =
    isValidBusinessDate(businessDate) &&
    businessDate >= dateLimits.earliest &&
    businessDate < dateLimits.latest;
  const [dayType, setDayType] = useState<DayType | ''>('');
  const [openingFloat, setOpeningFloat] = useState('');
  const [openedBy, setOpenedBy] = useState('');
  const [fieldErrors, setFieldErrors] = useState<OpenFieldErrors>({});
  const [formMessages, setFormMessages] = useState<string[]>([]);
  const [hasOtherValues, setHasOtherValues] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const dateRef = useRef<HTMLInputElement>(null);
  const dateWasRefusedRef = useRef(false);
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

  // Another till opened, closed or reopened a day while this page was open.
  const tillDayKey = dayKeyOf(tillDay);
  useEffect(() => {
    if (loading || isSubmitting || tillDay === null || day === null) return;
    if (tillDay.isOpen) {
      if (tillDayKey === dayKeyOf(day)) return;
      setDay(tillDay);
      setHasOtherValues(false);
      setFormMessages([]);
    } else if (day.isOpen) {
      setLoadVersion((version) => version + 1);
    }
  }, [tillDayKey, loading, isSubmitting]);

  // The field takes focus only after the save has ended.
  useEffect(() => {
    if (isSubmitting || !dateWasRefusedRef.current) return;
    dateWasRefusedRef.current = false;
    dateRef.current?.focus();
  }, [isSubmitting]);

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
    } else if (parsedFloat > MAX_AMOUNT_CENTS) {
      nextErrors.openingFloat = atMostMoney('The float');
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
    const sent: OpenBusinessDayInput = {
      // Left out, the server uses its own date, which is always right.
      ...(chosenDate === null || chosenDate === today
        ? {}
        : { businessDate: chosenDate }),
      dayType,
      openingFloatCents: parsedFloat,
      openedByStaffMemberId: openedBy,
    };
    try {
      const openedDay = await openBusinessDay(sent);
      setDay(openedDay);
      setBusinessDay(openedDay);
    } catch (error) {
      await showWhyNotOpened(error, sent);
    } finally {
      setIsSubmitting(false);
    }
  }

  async function showWhyNotOpened(
    error: unknown,
    sent: OpenBusinessDayInput,
  ) {
    const { code, details, messages, status } =
      error instanceof TradingDayApiError
        ? error
        : new TradingDayApiError(0, []);
    if (code === BUSINESS_DATE_OUT_OF_RANGE) {
      setServerLimits({
        earliest: String(details.earliestDate),
        latest: String(details.latestDate),
      });
      setFieldErrors({ businessDate: messages[0] });
      dateWasRefusedRef.current = true;
      return;
    }
    const isUnsure = gotNoAnswer(error);
    if (!hasWaitedEnough(error) && (isUnsure || status === 409)) {
      // This try, or another till, may have opened the day.
      const current = await getCurrentBusinessDay().catch(() => null);
      if (current?.isOpen) {
        const opener = staff.find(({ id }) => id === sent.openedByStaffMemberId);
        setHasOtherValues(!isDayAsSent(current, sent, opener?.displayName));
        setDay(current);
        setBusinessDay(current);
        return;
      }
    }
    setFormMessages(
      isUnsure
        ? [
            'We could not confirm that the day was opened. Tap Open day again: it will not be opened twice.',
          ]
        : apiMessages(error, 'The business day could not be opened. Try again.'),
    );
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
              help={
                isMissedDay && (
                  <span className="open-day-missed" role="status">
                    This is not today. Orders and cash go into{' '}
                    {formatFullDate(businessDate)}. Use an earlier date only for
                    a day you missed.
                  </span>
                )
              }
            >
              {(control) => (
                <input
                  {...control}
                  ref={dateRef}
                  name="businessDate"
                  type="date"
                  min={dateLimits.earliest}
                  max={dateLimits.latest}
                  required
                  value={businessDate}
                  disabled={isSubmitting}
                  onChange={(event) => {
                    setChosenDate(event.target.value);
                    setFormMessages([]);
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
  // Tips go below zero when a tip of an earlier day was given back.
  const sign = direction === 'plus' && value >= 0 ? '+' : direction === 'minus' ? '−' : '';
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
  notice,
  noticeRef,
}: {
  summary: CashSummaryValues;
  openingLabel?: string;
  /** Why the expected cash is not what it was. */
  notice?: string | null;
  noticeRef?: RefObject<HTMLParagraphElement | null>;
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
      {notice && (
        <p
          className="pos-note is-warning"
          ref={noticeRef}
          role="alert"
          tabIndex={-1}
        >
          {notice}
        </p>
      )}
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
            <table className="pos-table is-cards" role="table">
              <caption className="sr-only">
                Expected and actual cup and lid balances
              </caption>
              <thead role="rowgroup">
                <tr role="row">
                  <th scope="col" role="columnheader">Item</th>
                  <th className="num" scope="col" role="columnheader">
                    Expected
                  </th>
                  <th className="num" scope="col" role="columnheader">
                    Actual
                  </th>
                  <th className="num" scope="col" role="columnheader">
                    Var
                  </th>
                </tr>
              </thead>
              <tbody role="rowgroup">
                {rows.map((row) => (
                  <tr role="row" key={row.inventoryItemId}>
                    <th scope="row" role="rowheader">{row.itemName}</th>
                    <td
                      role="cell"
                      data-label="Expected"
                      className={row.expectedQty === null ? 'num unknown' : 'num'}
                    >
                      {packagingExpected(row)}
                    </td>
                    <td
                      role="cell"
                      data-label="Actual"
                      className={row.actualQty === null ? 'num unknown' : 'num'}
                    >
                      {packagingActual(row, hasClosingStockCount)}
                    </td>
                    <td
                      role="cell"
                      data-label="Var"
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

/** Which count of cups and lids the closing of a reopened day uses. */
function ReopenedDayCount({
  summary: { countAgain, closingCountCutOffAt, isCountedAgain },
  isRefused,
}: {
  summary: TradingDayClosingSummaryWithReopening;
  /** The refusal says what to do before the day can close. */
  isRefused: boolean;
}) {
  // An older server does not send the time.
  const time = closingCountCutOffAt
    ? formatDateTime(closingCountCutOffAt)
    : null;
  const label = 'Closing count of a reopened day';
  if (countAgain === null) {
    return isCountedAgain && time ? (
      <aside className="pos-note" aria-label={label}>
        <strong>Cups and lids were counted again at {time}.</strong>{' '}
        <span>
          {!isRefused && 'Close the day now. '}If somebody enters a sale, a
          delivery or wastage after this count, the numbers below can be wrong.
          Then close the day, ask the owner to open it again, and count again.
        </span>
      </aside>
    ) : null;
  }
  const canCountAgain = countAgain?.laterBusinessDate === null;
  const link = <Link to="/pos/closing">Check the closing count.</Link>;
  if (countAgain?.correctedSince) {
    return (
      <aside className="pos-note is-warning" aria-label={label}>
        <strong>The closing count was corrected.</strong>{' '}
        <span>
          {canCountAgain &&
            `Count again only if somebody entered a sale, a delivery or wastage since ${time}. `}
          {link}
        </span>
      </aside>
    );
  }
  return (
    <aside className="pos-note is-warning" aria-label={label}>
      <strong>Check the closing count of cups and lids.</strong>{' '}
      <span>
        {time ? `The count from ${time}` : 'The saved count'} is used again
        unless you {canCountAgain && 'count again or '}correct it.{' '}
        {canCountAgain &&
          'Count again if somebody entered a sale, a delivery or wastage since: enter what is there now. '}
        Correct it only if a number in it is wrong: enter what was there at{' '}
        {time ?? 'the time of that count'}. {link}
      </span>
    </aside>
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
        <p className="pos-help">These are the saved figures. Staff cannot change them.</p>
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
            itemNameSnapshot: line.size
              ? `${line.itemNameSnapshot} · ${line.size}`
              : nameWithSize(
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

/** Always asks, because staff cannot take a closing back. */
function CloseDayDialog({
  businessDate,
  cashDiscrepancy,
  actualCash,
  packaging,
  hasClosingStockCount,
  hasUnfinishedCount,
  busy,
  returnFocusRef,
  onDismiss,
  onConfirm,
}: {
  businessDate: string | null;
  cashDiscrepancy: MoneyCents | null;
  actualCash: string;
  packaging: PackagingFigure[];
  hasClosingStockCount: boolean;
  /** The server cannot see a count that was not submitted. */
  hasUnfinishedCount: boolean;
  busy: boolean;
  returnFocusRef: RefObject<HTMLButtonElement | null>;
  onDismiss: () => void;
  onConfirm: () => void;
}) {
  const hasDiscrepancy =
    (cashDiscrepancy !== null && cashDiscrepancy !== 0) || packaging.length > 0;
  const date = businessDate ? formatFullDate(businessDate) : 'the business day';
  return (
    <Dialog
      title={
        hasDiscrepancy
          ? `Close ${date} with these discrepancies?`
          : `Close ${date}?`
      }
      description={
        hasDiscrepancy
          ? 'These discrepancies will be recorded with the close and visible to administrators in the daily reconciliation and cup / lid reports.'
          : undefined
      }
      busy={busy}
      returnFocusRef={returnFocusRef}
      onClose={onDismiss}
      actions={
        <>
          <Button busy={busy} onClick={onDismiss}>
            Go back
          </Button>
          <Button kind="primary" busy={busy} onClick={onConfirm}>
            {busy
              ? 'Closing day…'
              : hasDiscrepancy
                ? 'Close day anyway'
                : 'Close day'}
          </Button>
        </>
      }
    >
      {hasUnfinishedCount && (
        <p className="close-confirm-warning">
          You have an unfinished closing count on this device. Submit it first,
          or its numbers are not used.
        </p>
      )}
      <p className="close-confirm-note">
        After you close, staff cannot change this day. Only an admin can reopen
        it.
      </p>
      {hasDiscrepancy && (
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
      )}
    </Dialog>
  );
}

interface LoadedFigures {
  next: TradingDayClosingSummaryWithReopening;
  /** Null when the list did not load. */
  parked: UnpaidOrder[] | null;
}

/** As long as it took before to hear of another open day. */
const CLOSING_SHOWN_MS = 60_000;

export function CloseBusinessDayPage() {
  useDocumentTitle('Close business day');
  const {
    businessDay,
    clearBusinessDay,
    refreshBusinessDay,
    retryBusinessDay,
  } = useStaffWorkspaceBusinessDay();
  const dayKey = dayKeyOf(businessDay);
  const [summary, setSummary] =
    useState<TradingDayClosingSummaryWithReopening | null>(null);
  const [unpaidOrders, setUnpaidOrders] = useState<UnpaidOrder[]>([]);
  /** The figures on the screen are out of date until new ones have loaded. */
  const [figures, setFigures] = useState<'current' | 'loading' | 'failed'>(
    'current',
  );
  const [cashNotice, setCashNotice] = useState<string | null>(null);
  const [pageNotice, setPageNotice] = useState<{
    text: string;
    tone: 'warning' | 'success';
  } | null>(null);
  /** The close that got no answer: the day can be closed already. */
  const [unconfirmed, setUnconfirmed] =
    useState<CloseBusinessDayInputWithScreen | null>(null);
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
  const [focusTargets, setFocusTargets] = useState<
    Array<RefObject<HTMLElement | null>>
  >([]);
  const [closedMessage, setClosedMessage] = useState<string | null>(null);
  const [latestClosing, setLatestClosing] = useState<
    (DayClosing & { businessDate: string }) | null
  >(null);
  const [latestLoading, setLatestLoading] = useState(false);
  const [latestMessages, setLatestMessages] = useState<string[]>([]);
  const [latestVersion, setLatestVersion] = useState(0);
  /** The closing stays for a while, although another day is open by now. */
  const [otherDayIsOpen, setOtherDayIsOpen] = useState(false);
  const clientGeneratedId = useRef<string | null>(null);
  /** Every close this page sent, to know its own closing from another till's. */
  const sentIdsRef = useRef(new Set<string>());
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const closeSuccessRef = useRef<HTMLElement>(null);
  const unpaidHeadingRef = useRef<HTMLHeadingElement>(null);
  const cashNoticeRef = useRef<HTMLParagraphElement>(null);
  const pageNoticeRef = useRef<HTMLParagraphElement>(null);
  const figuresFailedRef = useRef<HTMLDivElement>(null);
  const mainHeadingRef = useRef<HTMLHeadingElement>(null);
  /** The closing on the screen is the answer to a close, not a later read. */
  const latestIsAnswerRef = useRef(false);
  const signedInStaffMemberId = useSignedInStaffMemberId();

  /** The day in the header of the till. It asks only once a minute. */
  const headerRef = useRef({ businessDay, refreshBusinessDay });
  headerRef.current = { businessDay, refreshBusinessDay };
  const mayBeClosedRef = useRef(false);
  mayBeClosedRef.current = isSubmitting || unconfirmed !== null;
  useEffect(
    () => () => {
      if (mayBeClosedRef.current) headerRef.current.refreshBusinessDay();
    },
    [],
  );

  const canClose = figures === 'current' && unpaidOrders.length === 0;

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
        const [activeStaff, parked] = closingSummary.isOpen
          ? await Promise.all([
              listActiveTradingDayStaff(),
              // The server checks again, so a list that fails blocks nothing.
              listParkedOrders().catch(() => []),
            ])
          : [[], []];
        if (!cancelled) {
          setSummary(closingSummary);
          setUnpaidOrders(parked);
          setStaff(activeStaff);
          setClosedBy(
            defaultStaffSelection(activeStaff, signedInStaffMemberId),
          );
          const header = headerRef.current.businessDay;
          if (header && header.isOpen !== closingSummary.isOpen) {
            headerRef.current.refreshBusinessDay();
          }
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
    if (summary === null || summary.isOpen || latestIsAnswerRef.current) return;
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

  // Another till can close this day, or open another one.
  useEffect(() => {
    if (summary === null) return;
    if (summary.isOpen) {
      if (!businessDay || isSubmitting || figures === 'loading') return;
      const { businessDate, reopening } = businessDay;
      const isOnScreen =
        businessDate === summary.businessDate &&
        // Some answers do not say whether the day was reopened.
        (reopening === undefined ||
          (reopening?.id ?? null) === (summary.reopeningId ?? null));
      if (isOnScreen) return;
      setConfirmOpen(false);
      void loadFigures(unconfirmed);
      return;
    }
    if (dayKey === null || otherDayIsOpen) return;
    showOpenDay();
  }, [dayKey]);

  useEffect(() => {
    if (!otherDayIsOpen) return;
    const timer = window.setTimeout(showOpenDay, CLOSING_SHOWN_MS);
    return () => window.clearTimeout(timer);
  }, [otherDayIsOpen]);

  function showOpenDay() {
    setOtherDayIsOpen(false);
    latestIsAnswerRef.current = false;
    setClosedMessage(null);
    setLatestClosing(null);
    // The cash was counted for the close before.
    setActualCash('');
    setVarianceReason('');
    setLoadVersion((version) => version + 1);
  }

  useLeaveWarning(
    isSubmitting || unconfirmed !== null,
    'The day may not be closed yet. If you leave, open this page again to check. Leave this page?',
  );

  // An effect, so it runs after a window has closed and given its focus back.
  useEffect(() => {
    const target = focusTargets.find(({ current }) => current)?.current;
    target?.focus();
    target?.scrollIntoView?.({ block: 'center' });
  }, [focusTargets]);

  /** Moves the focus to the first of these that is there after the render. */
  function focusSoon(...targets: Array<RefObject<HTMLElement | null>>) {
    setFocusTargets(targets);
  }

  function resetAttemptId() {
    clientGeneratedId.current = null;
  }

  function dismissConfirmation() {
    if (isSubmitting) return;
    setConfirmOpen(false);
  }

  function showClosed(
    closing: DayClosing & { businessDate: string },
    till: 'this' | 'another',
    isOtherDayOpen = false,
  ) {
    latestIsAnswerRef.current = true;
    setLatestClosing(closing);
    setClosedMessage(
      till === 'this'
        ? 'Business day closed.'
        : 'This day was already closed on another till. These are the figures it saved.',
    );
    setUnconfirmed(null);
    setPageNotice(null);
    setSummary(EMPTY_CLOSING_SUMMARY);
    setOtherDayIsOpen(isOtherDayOpen);
    // First, so the header does not go on with the closed day if no answer comes.
    clearBusinessDay();
    if (isOtherDayOpen) retryBusinessDay();
    focusSoon(closeSuccessRef);
  }

  /** A closing with an ID this page did not send came from another till. */
  function showAnswer(
    closing: DayClosing,
    sent: CloseBusinessDayInputWithScreen,
    isOtherDayOpen = false,
  ) {
    showClosed(
      { ...closing, businessDate: sent.businessDate! },
      sentIdsRef.current.has(closing.id) ? 'this' : 'another',
      isOtherDayOpen,
    );
  }

  /** The day `sent` was for is not the open day any more. */
  async function showClosedElsewhere(
    sent: CloseBusinessDayInputWithScreen,
    isOtherDayOpen = false,
  ): Promise<boolean> {
    const latest = (await getLatestClosing().catch(() => null))?.closing;
    if (!latest || latest.businessDate !== sent.businessDate) return false;
    showClosed(
      latest,
      sentIdsRef.current.has(latest.id) ? 'this' : 'another',
      isOtherDayOpen,
    );
    return true;
  }

  function showFigures(
    next: TradingDayClosingSummaryWithReopening,
    parked: UnpaidOrder[] | null,
  ) {
    const isSameDay =
      next.isOpen &&
      next.businessDate === summary?.businessDate &&
      (next.reopeningId ?? null) === (summary?.reopeningId ?? null);
    if (parked) setUnpaidOrders(parked);
    setSummary(next);
    setFigures('current');
    if (isSameDay) return;
    // The cash was counted for another day.
    setActualCash('');
    setVarianceReason('');
    setFieldErrors({});
    setFormMessages([]);
    setCashNotice(null);
    setUnconfirmed(null);
    resetAttemptId();
    retryBusinessDay();
    if (!next.isOpen) {
      // The last closed day can be a later one, so the text names this day.
      if (summary?.businessDate) {
        setClosedMessage(
          `${formatFullDate(summary.businessDate)} was closed on another till.`,
        );
      }
      focusSoon(closeSuccessRef);
      return;
    }
    const date = formatDate(next.businessDate ?? '');
    setPageNotice({
      tone: 'warning',
      text: `${
        next.businessDate === summary?.businessDate
          ? `${date} was closed and opened again.`
          : `The open day is now ${date}.`
      } These are its figures. Count the cash for this day.`,
    });
    focusSoon(pageNoticeRef);
  }

  /**
   * Loads the figures again. Close day stays off until they are on the screen.
   * `sent` is a close without an answer: when its day is no longer
   * open, a repeat with the same ID only reads what was saved.
   */
  async function loadFigures(
    sent: CloseBusinessDayInputWithScreen | null,
  ): Promise<LoadedFigures | null> {
    setFigures('loading');
    try {
      const [next, parked] = await Promise.all([
        getClosingSummary(),
        listParkedOrders().catch(() => null),
      ]);
      // A day that is open again is not over, whatever that close has saved.
      const isOver =
        !next.isOpen || next.businessDate !== sent?.businessDate;
      if (sent && isOver) {
        try {
          showAnswer(await closeBusinessDay(sent), sent, next.isOpen);
          setFigures('current');
          return { next, parked };
        } catch (error) {
          if (gotNoAnswer(error)) throw error;
        }
        if (await showClosedElsewhere(sent, next.isOpen)) {
          setFigures('current');
          return { next, parked };
        }
      }
      showFigures(next, parked);
      return { next, parked };
    } catch {
      setFigures('failed');
      focusSoon(figuresFailedRef);
      return null;
    }
  }

  /** For a person who waits to close: Close day comes into view when it is on. */
  async function checkFigures(sent: CloseBusinessDayInputWithScreen | null) {
    const next = (await loadFigures(sent))?.next;
    const isSameDay =
      next?.isOpen &&
      next.businessDate === summary?.businessDate &&
      (next.reopeningId ?? null) === (summary?.reopeningId ?? null);
    if (isSameDay) focusSoon(closeButtonRef);
  }

  async function showWhyNotClosed(
    error: unknown,
    sent: CloseBusinessDayInputWithScreen,
  ) {
    if (gotNoAnswer(error)) {
      setUnconfirmed(sent);
      if (hasWaitedEnough(error)) {
        setFigures('failed');
        focusSoon(figuresFailedRef);
        return;
      }
      await checkFigures(sent);
      return;
    }
    setUnconfirmed(null);
    const { code, details, messages, status } = error as TradingDayApiError;
    if (code === CloseRefusal.PARKED_ORDERS) {
      setUnpaidOrders((details.parkedOrders as UnpaidOrder[]) ?? []);
      if (await loadFigures(null)) focusSoon(unpaidHeadingRef, closeButtonRef);
      return;
    }
    if (code === CloseRefusal.EXPECTED_CASH_CHANGED) {
      setCashNotice(messages[0]!);
      if (await loadFigures(null)) focusSoon(pageNoticeRef, cashNoticeRef);
      return;
    }
    if (code === CloseRefusal.OTHER_DAY_OPEN) {
      await loadFigures(null);
      return;
    }
    if (status === 409 && (await showClosedElsewhere(sent))) return;
    setFormMessages(
      messages.length > 0
        ? messages
        : ['The business day could not be closed. Try again.'],
    );
    if (await loadFigures(null)) focusSoon(pageNoticeRef, closeButtonRef);
  }

  async function performClose(validActualCashCents: MoneyCents) {
    if (isSubmitting || !summary) return;
    clientGeneratedId.current ??= globalThis.crypto.randomUUID();
    sentIdsRef.current.add(clientGeneratedId.current);
    const input: CloseBusinessDayInputWithScreen = {
      clientGeneratedId: clientGeneratedId.current,
      actualCashCents: validActualCashCents,
      varianceReason: varianceReason.trim() || null,
      closedByStaffMemberId: closedBy,
      businessDate: summary.businessDate,
      reopeningId: summary.reopeningId ?? null,
      ...(summary.expectedCashCents === null
        ? {}
        : { expectedCashCents: summary.expectedCashCents }),
    };
    setIsSubmitting(true);
    let failure: unknown = null;
    try {
      showAnswer(await closeBusinessDay(input), input);
    } catch (error) {
      failure = error;
    }
    setConfirmOpen(false);
    setIsSubmitting(false);
    if (failure !== null) await showWhyNotClosed(failure, input);
  }

  function finishRemoval(
    order: UnpaidOrder,
    outcome: RemoveOrderOutcome,
    text: string,
  ) {
    if (outcome !== 'unknown') {
      setUnpaidOrders((current) =>
        current.filter(
          ({ clientGeneratedId: id }) => id !== order.clientGeneratedId,
        ),
      );
    }
    setPageNotice({ text, tone: outcome === 'removed' ? 'success' : 'warning' });
    const reading = loadFigures(unconfirmed);
    if (outcome === 'unknown') void nameOutcome(order, text, reading);
  }

  /** Once the list has loaded without the order, says what became of it. */
  async function nameOutcome(
    { clientGeneratedId: id, dayOrderNumber }: UnpaidOrder,
    unsureText: string,
    reading: Promise<LoadedFigures | null>,
  ) {
    const parked = (await reading)?.parked;
    if (!parked || parked.some((order) => order.clientGeneratedId === id)) return;
    const became = await getOrder(id).then(
      () => 'was paid',
      (error) =>
        error instanceof OrderCaptureApiError && error.status === 404
          ? 'is removed'
          : 'is no longer on the list',
    );
    setPageNotice((current) =>
      current?.text === unsureText
        ? {
            text: `Order #${dayOrderNumber} ${became}.`,
            tone: became === 'is removed' ? 'success' : 'warning',
          }
        : current,
    );
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isSubmitting || !canClose) return;

    const nextErrors: CloseFieldErrors = {};
    if (!actualCash.trim()) {
      nextErrors.actualCash = 'Enter the actual cash counted.';
    } else if (actualCash.trim().startsWith('-')) {
      nextErrors.actualCash = 'Actual cash counted cannot be negative.';
    } else if (actualCashCents === null) {
      nextErrors.actualCash =
        'Enter a valid amount in pesos with up to two centavos digits.';
    } else if (actualCashCents > MAX_AMOUNT_CENTS) {
      nextErrors.actualCash = atMostMoney('The cash counted');
    }
    if (!closedBy) nextErrors.closedBy = 'Choose the staff member closing the day.';

    setFieldErrors(nextErrors);
    setFormMessages([]);
    setPageNotice(null);
    setCashNotice(null);
    const firstError = (['actualCash', 'closedBy'] as const).find(
      (name) => nextErrors[name],
    );
    if (firstError) {
      focusField(event.currentTarget, firstError);
      return;
    }
    if (actualCashCents === null) return;
    setConfirmOpen(true);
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
          <div aria-live="polite" aria-atomic="true">
            {pageNotice && (
              <p
                className={`pos-note is-${pageNotice.tone}`}
                ref={pageNoticeRef}
                tabIndex={-1}
              >
                {pageNotice.text}
              </p>
            )}
          </div>
          <UnpaidOrders
            orders={unpaidOrders}
            headingRef={unpaidHeadingRef}
            fallbackFocusRef={mainHeadingRef}
            onRemoveFinish={finishRemoval}
          />
          {!summary.hasClosingStockCount && (
            <aside className="pos-note is-warning staff-closing-advisory" aria-label="Closing count advisory">
              <strong>No closing count submitted yet.</strong>{' '}
              <span>
                Cup and lid variances cannot be finalized.{' '}
                <Link to="/pos/closing">Do the closing count.</Link>
              </span>
            </aside>
          )}

          {/* First the answer to the close, or this note says to close it now. */}
          {summary.reopeningId &&
            summary.hasClosingStockCount &&
            !(unconfirmed && figures !== 'current') && (
              <ReopenedDayCount
                summary={summary}
                isRefused={formMessages.length > 0}
              />
            )}

          <div className="staff-close-layout">
            <PackagingSummary
              rows={packaging}
              hasClosingStockCount={summary.hasClosingStockCount}
            />
            <CashSummary
              summary={summary}
              notice={cashNotice}
              noticeRef={cashNoticeRef}
            />
          </div>

          <form
            className="pos-panel pos-stack staff-close-day-form"
            noValidate
            onSubmit={handleSubmit}
          >
            <div className="pos-panel-head">
              <h2 ref={mainHeadingRef} tabIndex={-1}>
                Count and close
              </h2>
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

            <FormMessages
              messages={
                unconfirmed && !isSubmitting && figures === 'current'
                  ? [
                      'We could not confirm that the day was closed. Check the figures, then tap Close day again. It will not be closed twice.',
                    ]
                  : formMessages
              }
            />
            {figures === 'failed' && (
              <div
                className="pos-note is-danger close-figures-failed"
                ref={figuresFailedRef}
                role="alert"
                tabIndex={-1}
              >
                <p>
                  {unconfirmed
                    ? 'We could not confirm that the day was closed. Check again before you do anything else.'
                    : 'The new figures could not be loaded. Load them before you close the day.'}
                </p>
                <Button onClick={() => void checkFigures(unconfirmed)}>
                  {unconfirmed ? 'Check again' : 'Load the figures again'}
                </Button>
              </div>
            )}
            {unpaidOrders.length > 0 && (
              <p className="pos-help" id="close-day-blocked">
                Pay or remove the unpaid orders at the top of this page first.
              </p>
            )}
            <div className="pos-actions">
              <Button
                ref={closeButtonRef}
                disabled={!canClose}
                aria-describedby={
                  unpaidOrders.length > 0 ? 'close-day-blocked' : undefined
                }
                kind="primary"
                type="submit"
                busy={isSubmitting}
                aria-haspopup="dialog"
                aria-expanded={confirmOpen}
              >
                {isSubmitting
                  ? 'Closing day…'
                  : figures === 'loading'
                    ? 'Loading figures…'
                    : 'Close day'}
              </Button>
            </div>
          </form>
          {confirmOpen && (
            <CloseDayDialog
              businessDate={summary.businessDate}
              hasUnfinishedCount={
                readCountDraft('close')?.businessDate === summary.businessDate
              }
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
