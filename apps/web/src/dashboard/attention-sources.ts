import {
  type CashAlert,
  type CupsAlert,
  type JournalAlert,
  type PaydayAlert,
  type RestockStatusResult,
  SALARY_ALERT_DAYS,
  type SalaryAlert,
} from '@coffee-shop/shared';
import { getRestockStatus } from '../inventory/api';
import { hasLists, itemName, restockLists } from '../inventory/restock-lists';
import { formatDate, formatMoney } from '../ui/format';
import {
  getCashAlert,
  getCupsAlert,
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
const MAX_CUP_LINES = 5;
const MAX_BUY_NAMES = 5;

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

/** Days without a count first, then the largest shortage. */
export function cupsItem({ days }: CupsAlert): AttentionItem | null {
  const lines = days
    .flatMap(({ businessDate, items }) => {
      const day = dayAndMonth(businessDate);
      if (items === null) {
        const words = `${day}: cups were not counted`;
        return [{ businessDate, order: 0, difference: 0, words }];
      }
      return items
        .filter(({ gapQty }) => gapQty !== 0)
        .map(({ itemName: name, size, gapQty }) => {
          const item = size ? `${name} ${size}` : name;
          if (gapQty === null) {
            const words = `${item}: not counted on ${day}`;
            return { businessDate, order: 3, difference: 0, words };
          }
          const isShort = gapQty < 0;
          const difference = Math.abs(gapQty);
          return {
            businessDate,
            order: isShort ? 1 : 2,
            difference,
            words: `${item}: ${difference} ${isShort ? 'short' : 'over'} on ${day}`,
          };
        });
    })
    .sort(
      (left, right) =>
        left.order - right.order ||
        right.difference - left.difference ||
        right.businessDate.localeCompare(left.businessDate),
    );
  const [first] = lines;
  if (!first) return null;
  const more = lines.length - MAX_CUP_LINES;
  return {
    lines: [
      ...lines.slice(0, MAX_CUP_LINES).map(({ words }) => words),
      ...(more > 0 ? [`and ${more} more`] : []),
    ],
    to: `/reports/daily-inventory?date=${first.businessDate}`,
    action: 'Open gaps',
  };
}

export function buyItem({
  hasCount,
  rows,
}: RestockStatusResult): AttentionItem | null {
  const link = { to: '/buy-list', action: 'Buy list' };
  if (!hasCount) {
    return { lines: ['No stock count has been saved yet'], ...link };
  }
  const { buy, unknown } = restockLists(rows);
  const names = buy.slice(0, MAX_BUY_NAMES).map(itemName);
  const more = buy.length - names.length;
  if (more > 0) names.push(`and ${more} more`);
  const items = unknown.length === 1 ? 'item' : 'items';
  const lines = [
    names.join(', '),
    unknown.length > 0 && `${unknown.length} ${items} cannot be worked out yet`,
  ].filter((line): line is string => Boolean(line));
  return lines.length > 0 ? { lines, ...link } : null;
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

/** Goes between cash and what to buy, once the API answers `/alerts/cups`. */
export const CUPS_SOURCE: AttentionSource = {
  id: 'cups',
  label: 'Cups and lids',
  subject: 'cups and lids',
  checked: 'cups and lids',
  check: async () => cupsItem(await getCupsAlert()),
};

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
    id: 'buy',
    label: 'Buy',
    subject: 'what to buy',
    checked: 'stock',
    check: async () => {
      const stock = await getRestockStatus();
      if (!hasLists(stock)) throw new Error('This server has no Buy list');
      return buyItem(stock);
    },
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

/** Goes away once cups and lids have a row of their own. */
const NOT_CHECKED_YET = ' Cups and lids are not checked here yet.';

export function checkedWords(sources: readonly AttentionSource[]): string {
  const names = sources.map((source) => source.checked);
  const checksCups = sources.some((source) => source.id === CUPS_SOURCE.id);
  const checked = `Checked: ${names.slice(0, -1).join(', ')}, and ${names.at(-1)}.`;
  return checksCups ? checked : checked + NOT_CHECKED_YET;
}
