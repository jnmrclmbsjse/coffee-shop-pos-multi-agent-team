import {
  shiftIsoDate,
  type RestockStatus,
  type RestockStatusResult,
  type RestockStatusRow,
} from '@coffee-shop/shared';
import { shopDate } from '../reporting/format';
import { formatDayAndMonth } from '../ui/format';

const RANK: Record<RestockStatus, number> = {
  URGENT: 0,
  LOW: 1,
  BELOW_PAR: 2,
  ENOUGH: 3,
};

export const itemName = (row: RestockStatusRow) =>
  row.size ? `${row.itemName} ${row.size}` : row.itemName;

export const hasTarget = (row: RestockStatusRow) =>
  row.par !== null || row.parLevel !== null;

/** For an item that nobody counted, what its estimate asks for (ADR 0041). */
export const buyOf = (row: RestockStatusRow) =>
  row.estimate ? row.estimate.buy : row.buy;

/** The app needs one more step before it can say what to buy. */
export const isUnknown = (row: RestockStatusRow) =>
  Boolean(row.reason) || !hasTarget(row);

/** The most pressing first, then what the shop cannot go without. */
function mostPressingFirst(
  rows: RestockStatusRow[],
  statusOf: (row: RestockStatusRow) => RestockStatus = (row) => row.status,
) {
  return rows.sort(
    (left, right) =>
      RANK[statusOf(left)] - RANK[statusOf(right)] ||
      Number(right.critical) - Number(left.critical) ||
      left.itemName.localeCompare(right.itemName),
  );
}

/** One split for Restock, the owner's Buy list and the Dashboard. */
export function restockLists(rows: readonly RestockStatusRow[]) {
  const notToBuy = mostPressingFirst(rows.filter((row) => !buyOf(row)));
  const counted = notToBuy.filter((row) => !row.estimate);
  return {
    refill: mostPressingFirst(
      rows.filter((row) => row.refill),
      (row) => row.refill!.status,
    ),
    buy: mostPressingFirst(
      rows.filter((row) => buyOf(row)),
      (row) => buyOf(row)!.status,
    ),
    // An item to refill can be here too: storage may not be enough.
    unknown: counted.filter(isUnknown),
    /** Only on the owner's list. Nobody counted these. */
    probablyEnough: notToBuy.filter((row) => row.estimate),
    enough: counted.filter((row) => !row.refill && !isUnknown(row)),
  };
}

const OLD_COUNT_DAYS = 3;
export const OLD_COUNT_WORDS = `not counted for ${OLD_COUNT_DAYS} days or more`;

type CountedRow = RestockStatusRow & { countedOn: string };

/** Set when the numbers are too old to say that nothing is needed. */
export type OldCount =
  | { all: true; words: string }
  /** Only some items, the oldest count first. */
  | { all: false; rows: CountedRow[] };

/** Calendar days, also when the shop was closed. */
export function oldCount(
  { rows, selectedCountRecordedAt }: RestockStatusResult,
  today: string,
): OldCount | null {
  const oldestFine = shiftIsoDate(today, 1 - OLD_COUNT_DAYS);
  const counted = rows
    .filter((row): row is CountedRow => row.countedOn !== undefined)
    .sort(
      (left, right) =>
        left.countedOn.localeCompare(right.countedOn) ||
        left.itemName.localeCompare(right.itemName),
    );
  const newest =
    counted.at(-1)?.countedOn ??
    (selectedCountRecordedAt && shopDate(new Date(selectedCountRecordedAt)));
  if (newest && newest < oldestFine) {
    return {
      all: true,
      words: `Last stock count: ${formatDayAndMonth(newest)}. Count again.`,
    };
  }
  const old = counted.filter(({ countedOn }) => countedOn < oldestFine);
  return old.length > 0 ? { all: false, rows: old } : null;
}

/** A server from before the two lists would make every item look enough. */
export const hasLists = ({ rows }: RestockStatusResult) =>
  rows.every((row) => row.refill !== undefined && row.buy !== undefined);
