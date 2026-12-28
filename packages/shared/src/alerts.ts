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

/** Cup and lid gaps, newest day first. A day without a gap can be left out. */
export interface CupsAlert {
  days: {
    businessDate: string;
    /** Null when no cups were counted that day. */
    items:
      | {
          itemName: string;
          size: string | null;
          /** Below zero is short. Null when this item was not counted. */
          gapQty: number | null;
        }[]
      | null;
  }[];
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

/** Paydays are the 15th and the last day of the month. */
export function upcomingPayday(today: string): UpcomingPayday | null {
  const [year, month, day] = today.split('-').map(Number) as [
    number,
    number,
    number,
  ];
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const daysAway = (day <= 15 ? 15 : lastDay) - day;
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
