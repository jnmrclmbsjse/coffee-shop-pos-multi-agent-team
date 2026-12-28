import {
  type CashAlert,
  type JournalAlert,
  type PaydayAlert,
  SALARY_ALERT_DAYS,
  type SalaryAlert,
} from '@coffee-shop/shared';
import { formatDate, formatMoney } from '../ui/format';
import {
  getCashAlert,
  getJournalAlert,
  getPaydayAlert,
  getSalaryAlert,
} from './api';

export interface AttentionItem {
  lines: string[];
  to: string;
  /** What the link opens, in a few words. */
  action: string;
}

export interface AttentionSource {
  id: string;
  label: string;
  /** Completes "Could not check …". */
  subject: string;
  /** Names it in the list of what was checked. */
  checked: string;
  /** Resolves to null when there is nothing to report. */
  check: () => Promise<AttentionItem | null>;
}

const MAX_SALARY_DAYS = 5;

/** `26 Dec`. */
function dayAndMonth(isoDate: string): string {
  return formatDate(isoDate).replace(/ \d{4}$/, '');
}

function differenceWords(shortCents: number, overCents: number): string {
  return [
    shortCents > 0 && `${formatMoney(shortCents)} short`,
    overCents > 0 && `${formatMoney(overCents)} over`,
  ]
    .filter(Boolean)
    .join(', ');
}

function daysBetween(from: string, to: string): number {
  return (Date.parse(to) - Date.parse(from)) / 86_400_000 + 1;
}

export function cashItem({
  lastClosedDay,
  recentDays,
}: CashAlert): AttentionItem | null {
  if (!lastClosedDay || !recentDays) return null;
  const variance = lastClosedDay.varianceCents ?? 0;
  const lastDay = differenceWords(-variance, variance);
  const { from, to } = recentDays;
  const allDays = differenceWords(recentDays.shortCents, recentDays.overCents);
  const lines = [
    lastDay && `${dayAndMonth(lastClosedDay.businessDate)}: ${lastDay}`,
    ...recentDays.uncountedDates.map(
      (date) => `${dayAndMonth(date)}: cash was not counted`,
    ),
    allDays &&
      `${daysBetween(from, to)} days to ${dayAndMonth(to)}: ${allDays}`,
  ].filter(Boolean);
  return lines.length > 0
    ? { lines, to: `/reports?from=${from}&to=${to}`, action: 'Open report' }
    : null;
}

export function paydayItem({ payday }: PaydayAlert): AttentionItem | null {
  if (!payday) return null;
  const when =
    payday.daysAway === 0
      ? 'today'
      : payday.daysAway === 1
        ? 'tomorrow'
        : `in ${payday.daysAway} days`;
  return {
    lines: [`${dayAndMonth(payday.date)}, ${when}`],
    to: `/compensation?day=${payday.date}`,
    action: 'Open Compensation',
  };
}

export function salaryItem({ days }: SalaryAlert): AttentionItem | null {
  const [oldest] = days;
  if (!oldest) return null;
  const lines = days.slice(0, MAX_SALARY_DAYS).map(({ businessDate, staff }) => {
    const names = staff.map(({ displayName, isActive }) =>
      isActive ? displayName : `${displayName} (No longer active)`,
    );
    return `${dayAndMonth(businessDate)}: no salary recorded${
      names.length > 0 ? ` for ${names.join(', ')}` : ''
    }`;
  });
  const more = days.length - lines.length;
  if (more > 0) {
    lines.push(
      `${more} more ${more === 1 ? 'day' : 'days'} with no salary recorded`,
    );
  }
  return {
    lines,
    to: `/compensation?day=${oldest.businessDate}`,
    action: 'Record salary',
  };
}

export function journalItem({ ledgers }: JournalAlert): AttentionItem | null {
  const [first] = ledgers;
  if (!first) return null;
  return {
    lines: ledgers.map(
      (ledger) => `${ledger.name}: ${ledger.daysNotRecorded} days not recorded`,
    ),
    to: `/journal?ledger=${first.ledgerId}`,
    action: 'Record deposits',
  };
}

/** Most serious first. A new alert is one more entry here. */
export const ATTENTION_SOURCES: readonly AttentionSource[] = [
  {
    id: 'cash',
    label: 'Cash',
    subject: 'cash',
    checked: 'cash',
    check: async () => cashItem(await getCashAlert()),
  },
  {
    id: 'payday',
    label: 'Payday',
    subject: 'payday',
    checked: 'payday',
    check: async () => paydayItem(await getPaydayAlert()),
  },
  {
    id: 'salary',
    label: 'Salary',
    subject: 'salary',
    checked: `salary for the last ${SALARY_ALERT_DAYS} days`,
    check: async () => salaryItem(await getSalaryAlert()),
  },
  {
    id: 'journal',
    label: 'Journal',
    subject: 'the Journal',
    checked: 'the Journal',
    check: async () => journalItem(await getJournalAlert()),
  },
];

/** Goes away once cups and stock have rows of their own. */
const NOT_CHECKED_YET = 'Cups and stock are not checked here yet.';

export function checkedWords(sources: readonly AttentionSource[]): string {
  const names = sources.map((source) => source.checked);
  return `Checked: ${names.slice(0, -1).join(', ')}, and ${names.at(-1)}. ${NOT_CHECKED_YET}`;
}
