import {
  type CashAlert,
  type CupsAlert,
  type CupsAlertDay,
  type JournalAlert,
  type LaterStockChange,
  type PaydayAlert,
  type RestockStatusResult,
  type RestockStatusRow,
  SALARY_ALERT_DAYS,
  type SalaryAlert,
} from '@coffee-shop/shared';
import { cutoffContaining, previousCutoff } from '../compensation/domain';
import { getBuyList } from '../inventory/api';
import {
  buyOf,
  itemName,
  OLD_COUNT_WORDS,
  oldCount,
  restockLists,
} from '../inventory/restock-lists';
import { shopDate } from '../reporting/format';
import { formatDayAndMonth, formatMoney } from '../ui/format';
import {
  getCashAlert,
  getCupsAlert,
  getJournalAlert,
  getPaydayAlert,
  getSalaryAlert,
} from './api';

export interface AttentionItem {
  lines: string[];
  /** Good to know, below the others and less strong. */
  quietLines?: string[];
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

/** The other lines of a longer alert are folded. */
export const MAX_OPEN_LINES = 3;
const MAX_BUY_NAMES = 5;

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
    lastDay && `${formatDayAndMonth(lastClosedDay.businessDate)}: ${lastDay}`,
    ...recentDays.uncountedDates.map(
      (date) => `${formatDayAndMonth(date)}: cash was not counted`,
    ),
    allDays &&
      `${daysBetween(from, to)} days to ${formatDayAndMonth(to)}: ${allDays}`,
  ].filter((line) => line !== '');
  // Many days without a count must not fold the money away.
  if (allDays && lines.length > MAX_OPEN_LINES) {
    lines.splice(MAX_OPEN_LINES - 1, 0, ...lines.splice(-1));
  }
  return lines.length > 0
    ? { lines, to: `/reports?from=${from}&to=${to}#daily-reconciliation`, action: 'Open report' }
    : null;
}

const itemCount = (count: number) =>
  count === 1 ? '1 item' : `${count} items`;

const direction = (gapQty: number) =>
  `${Math.abs(gapQty)} ${gapQty < 0 ? 'short' : 'over'}`;

const cupName = ({ itemName: name, size }: { itemName: string; size: string | null }) =>
  size ? `${name} ${size}` : name;

const LATER_CHANGE_WORDS: Record<LaterStockChange, string> = {
  SALE_ENTERED: 'a sale was entered later',
  SALE_VOIDED: 'a sale was voided later',
  DELIVERY: 'a delivery was entered or changed later',
  WASTAGE: 'wastage was entered or changed later',
};

/** A gap at the count that is gone now, right or not (ADR 0035). */
function explainedCupLines({ businessDate, explained = [] }: CupsAlertDay) {
  const date = formatDayAndMonth(businessDate);
  return explained.map((item) => {
    const { atCount, newCountGapQty, phase, change } = item;
    const opening = phase === 'open' ? 'opening ' : '';
    const gap = `${cupName(item)}: ${direction(atCount.gapQty)} at`;
    const changed = change
      ? LATER_CHANGE_WORDS[change]
      : 'something was changed later';
    const now = `No gap now: ${changed}. Check that it is right.`;
    const newCount = newCountGapQty
      ? `, ${direction(newCountGapQty)} at the new count. ${now}`
      : '. The new count has no gap.';
    return {
      businessDate,
      difference: Math.abs(atCount.gapQty),
      words: atCount.isEarlierCount
        ? `${gap} an earlier ${opening}count on ${date}${newCount}`
        : `${gap} the ${opening}count on ${date}. ${now}`,
    };
  });
}

function cupLines(day: CupsAlertDay) {
  const { businessDate, withoutNumber } = day;
  const date = formatDayAndMonth(businessDate);
  const line = (order: number, words: string, difference = 0) => ({
    businessDate,
    order,
    difference,
    words,
  });
  const lines = day.items.map((item) => {
    const { phase, state, gapQty, atCount, newCountGapQty } = item;
    const when = phase === 'open' ? `at opening on ${date}` : `on ${date}`;
    const gapAtCount =
      atCount &&
      `${direction(atCount.gapQty)} at ${atCount.isEarlierCount ? 'an earlier' : 'the'} count`;
    let before = gapAtCount ? `, ${gapAtCount}` : '';
    // Three numbers in one sentence are hard to read.
    if (gapAtCount && newCountGapQty !== undefined) {
      const atNewCount = newCountGapQty ? direction(newCountGapQty) : 'no gap';
      before = `. It was ${gapAtCount}, then ${atNewCount} at the new count.`;
    }
    if (gapQty === null) {
      const counted =
        state === 'HALF_COUNTED'
          ? 'half counted'
          : state === 'NOT_COUNTED'
            ? 'not counted'
            : 'cannot be checked yet';
      return line(3, `${cupName(item)}: ${counted} ${when}${before}`);
    }
    return line(
      gapQty < 0 ? 1 : 2,
      `${cupName(item)}: ${direction(gapQty)} ${when}${before}`,
      Math.abs(gapQty),
    );
  });
  if (withoutNumber > 0) {
    lines.push(
      line(4, `${date}: ${itemCount(withoutNumber)} cannot be checked yet`),
    );
  }
  return lines;
}

/** One line for all days without a count, so that they never hide a shortage. */
function uncountedLines(days: CupsAlertDay[]) {
  const uncounted = days
    .filter((day) => day.uncounted)
    .sort((left, right) => right.businessDate.localeCompare(left.businessDate));
  const [last] = uncounted;
  if (!last) return [];
  const { businessDate } = last;
  const date = formatDayAndMonth(businessDate);
  // A day without any count has no closing count either.
  const when = uncounted.some((day) => day.uncounted === 'CLOSING')
    ? ' at closing'
    : '';
  const words =
    uncounted.length === 1
      ? `${date}: cups were not counted${when}`
      : `Cups were not counted${when} on ${uncounted.length} days, last on ${date}`;
  return [{ businessDate, order: 0, difference: 0, words }];
}

/**
 * Days without a count first, then the largest shortage. The link opens the day
 * of the first gap: the report of a day without a count has none to show. That
 * gap is always one of the first two lines, so it is never folded.
 */
export function cupsItem({ days }: CupsAlert): AttentionItem | null {
  const lines = [...uncountedLines(days), ...days.flatMap(cupLines)].sort(
    (left, right) =>
      left.order - right.order ||
      right.difference - left.difference ||
      right.businessDate.localeCompare(left.businessDate),
  );
  const quietLines = days
    .flatMap(explainedCupLines)
    .sort(
      (left, right) =>
        right.difference - left.difference ||
        right.businessDate.localeCompare(left.businessDate),
    );
  const first =
    lines.find(({ difference }) => difference) ?? lines[0] ?? quietLines[0];
  if (!first) return null;
  const { businessDate } = first;
  return {
    lines: lines.map(({ words }) => words),
    ...(quietLines.length > 0 && {
      quietLines: quietLines.map(({ words }) => words),
    }),
    to: `/reports/daily-inventory?date=${businessDate}#cup-gaps`,
    action: `Open ${formatDayAndMonth(businessDate)}`,
  };
}

/** Up to five names in all, what ran out on its own line. */
function buyLines(rows: RestockStatusRow[]): string[] {
  const urgent = rows.filter((row) => buyOf(row)?.status === 'URGENT');
  const others = rows.filter((row) => !urgent.includes(row));
  const named = (items: RestockStatusRow[], room: number) => {
    const names = items
      .slice(0, room)
      .map((row) => `${itemName(row)}${row.estimate ? ' (estimate)' : ''}`);
    const more = items.length - names.length;
    if (names.length === 0) return more > 0 ? `${more} more to buy, not urgent` : '';
    return [...names, ...(more > 0 ? [`and ${more} more on the Buy list`] : [])].join(', ');
  };
  const urgentNames = named(urgent, MAX_BUY_NAMES);
  const room = Math.max(0, MAX_BUY_NAMES - urgent.length);
  const otherNames = named(others, room);
  return [
    urgentNames && `Urgent: ${urgentNames}`,
    otherNames && (room > 0 ? `Not urgent: ${otherNames}` : otherNames),
  ].filter(Boolean);
}

export function buyItem(
  result: RestockStatusResult,
  today = shopDate(),
): AttentionItem | null {
  const link = { to: '/buy-list', action: 'Buy list' };
  if (!result.hasCount) {
    return { lines: ['No stock count has been saved yet'], ...link };
  }
  const { buy, unknown } = restockLists(result.rows);
  const old = oldCount(result, today);
  const oldWords =
    old &&
    (old.all ? old.words : `${itemCount(old.rows.length)} ${OLD_COUNT_WORDS}`);
  const lines = [
    ...(oldWords ? [oldWords] : []),
    ...buyLines(buy),
    ...(unknown.length > 0
      ? [`Cannot tell yet for ${itemCount(unknown.length)}`]
      : []),
  ];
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
  // A payday pays the half month before the one that it is in.
  const paid = previousCutoff(cutoffContaining(payday.date));
  return {
    lines: [`${formatDayAndMonth(payday.date)}, ${when}`],
    to: `/compensation?day=${paid.to}`,
    action: 'Open Compensation',
  };
}

export function salaryItem({ days }: SalaryAlert): AttentionItem | null {
  const [oldest] = days;
  if (!oldest) return null;
  const lines = days.map(({ businessDate, staff }) => {
    const names = staff.map(({ displayName, isActive }) =>
      isActive ? displayName : `${displayName} (No longer active)`,
    );
    return `${formatDayAndMonth(businessDate)}: no salary recorded${
      names.length > 0 ? ` for ${names.join(', ')}` : ''
    }`;
  });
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
    id: 'cups',
    label: 'Cups and lids',
    subject: 'cups and lids',
    checked: 'cups and lids',
    check: async () => cupsItem(await getCupsAlert()),
  },
  {
    id: 'buy',
    label: 'Buy',
    subject: 'what to buy',
    checked: 'stock',
    check: async () => buyItem(await getBuyList()),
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

export function checkedWords(sources: readonly AttentionSource[]): string {
  const names = sources.map((source) => source.checked);
  return `Checked: ${names.slice(0, -1).join(', ')}, and ${names.at(-1)}.`;
}
