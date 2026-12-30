import type {
  LaterStockChange,
  StockCountPhase,
  StockGapRow,
} from './domain.js';
import { addMoney, cents, type MoneyCents } from './money.js';

/** How long before payday the owner is reminded. */
export const PAYDAY_REMINDER_DAYS = 3;
/** One day not recorded is normal: the owner may record it tomorrow. */
export const JOURNAL_ALERT_MINIMUM_DAYS = 2;
export const CASH_ALERT_DAYS = 7;
export const SALARY_ALERT_DAYS = 15;

export interface CashAlert {
  /** A null variance means that nobody counted the cash. */
  lastClosedDay: {
    businessDate: string;
    varianceCents: MoneyCents | null;
  } | null;
  /** The calendar days that end on the last closed day. */
  recentDays: {
    from: string;
    to: string;
    shortCents: MoneyCents;
    overCents: MoneyCents;
    /** Newest first. These days are in neither sum. */
    uncountedDates: string[];
  } | null;
}

export interface UpcomingPayday {
  date: string;
  /** Zero on payday itself. */
  daysAway: number;
}

export interface PaydayAlert {
  payday: UpcomingPayday | null;
}

export interface DayWithoutSalary {
  businessDate: string;
  /** Scheduled people without a record. Empty when no schedule says who worked. */
  staff: { displayName: string; isActive: boolean }[];
}

export interface SalaryAlert {
  days: DayWithoutSalary[];
}

export interface JournalAlertLedger {
  ledgerId: string;
  name: string;
  daysNotRecorded: number;
}

export interface JournalAlert {
  ledgers: JournalAlertLedger[];
}

/** Days with a gap in cups and lids, or without a count of them. */
export interface CupsAlert {
  days: CupsAlertDay[];
}

export interface CupsAlertDay {
  businessDate: string;
  /** No cups were counted that day, or none at closing. */
  uncounted: 'DAY' | 'CLOSING' | null;
  /** Counted items with no earlier full count to compare with. */
  withoutNumber: number;
  /** Below zero is short. Null when the item was not fully counted. */
  items: (Pick<StockGapRow, 'itemName' | 'size' | 'state' | 'gapQty'> & {
    phase: StockCountPhase;
    /** Set when the gap was larger at the count, or the other way round. */
    atCount?: GapAtCount;
    /**
     * Set when `atCount` is of an earlier count, and this one is not `gapQty`.
     * Zero when only a later entry made the gap of now.
     */
    newCountGapQty?: number;
  })[];
  /**
   * Gaps at a count that are gone now. The owner still hears of them: a later
   * entry can also hide a cup that is really missing.
   */
  explained?: (Pick<StockGapRow, 'itemName' | 'size'> & {
    phase: StockCountPhase;
    atCount: GapAtCount;
    /**
     * Set when `atCount` is of an earlier count, and the new count had a gap too
     * that is gone now.
     */
    newCountGapQty?: number;
    /** Null when more than one kind of entry changed, or when it is not certain. */
    change: LaterStockChange | null;
  })[];
}

export interface GapAtCount {
  /** Never zero. */
  gapQty: number;
  /** Of a count that a new count of the same day replaced. */
  isEarlierCount: boolean;
}

export function shiftIsoDate(isoDate: string, days: number): string {
  const date = new Date(`${isoDate}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export function sumShortAndOver(variances: readonly MoneyCents[]): {
  shortCents: MoneyCents;
  overCents: MoneyCents;
} {
  return {
    shortCents: addMoney(
      ...variances.filter((value) => value < 0).map((value) => cents(-value)),
    ),
    overCents: addMoney(...variances.filter((value) => value > 0)),
  };
}

/** The 5th pays the 16th to the month end. The 20th pays the 1st to the 15th. */
const PAYDAYS = [5, 20] as const;

/** The next payday, once it is close enough for a reminder. */
export function upcomingPayday(today: string): UpcomingPayday | null {
  const [year, month, day] = today.split('-').map(Number) as [
    number,
    number,
    number,
  ];
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const daysAway =
    (PAYDAYS.find((payday) => payday >= day) ?? daysInMonth + PAYDAYS[0]) - day;
  return daysAway <= PAYDAY_REMINDER_DAYS
    ? { date: shiftIsoDate(today, daysAway), daysAway }
    : null;
}

export function daysWithoutSalary({
  closedDates,
  records,
  scheduled,
}: {
  closedDates: readonly string[];
  records: readonly { workDate: string; staffMemberId: string }[];
  scheduled: ReadonlyMap<
    string,
    readonly {
      staffMemberId: string;
      displayName: string;
      isActive: boolean;
    }[]
  >;
}): DayWithoutSalary[] {
  const recorded = new Map<string, Set<string>>();
  for (const { workDate, staffMemberId } of records) {
    const people = recorded.get(workDate) ?? new Set<string>();
    recorded.set(workDate, people.add(staffMemberId));
  }

  return [...closedDates].sort().flatMap((businessDate) => {
    const people = recorded.get(businessDate);
    const staff = (scheduled.get(businessDate) ?? [])
      .filter((person) => !people?.has(person.staffMemberId))
      .map(({ displayName, isActive }) => ({ displayName, isActive }));
    return !people || staff.length > 0
      ? [{ businessDate, staff }]
      : [];
  });
}
