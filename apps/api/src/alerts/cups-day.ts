import { stockGap } from '@coffee-shop/shared';
import type {
  CupsAlertDay,
  GapAtCount,
  StockGapRow,
  StockGapsReport,
} from '@coffee-shop/shared';

type AlertRow = StockGapRow & {
  atCount?: GapAtCount;
  /** Of the newest count, as it was when staff saved it. */
  savedGapQty: number | null;
};

/**
 * The gap of now, beside the largest one that staff counted. That one is left out
 * when the gap of now says as much.
 */
function withGapOfNow(row: StockGapRow): AlertRow {
  const gapQty =
    row.laterExpectedQty === null
      ? row.gapQty
      : stockGap(row.countedQty, row.laterExpectedQty);
  const atCount = [
    { gapQty: row.gapQty ?? 0, isEarlierCount: false },
    { gapQty: row.earlierCountGapQty ?? 0, isEarlierCount: true },
  ].reduce((one, other) =>
    Math.abs(other.gapQty) > Math.abs(one.gapQty) ? other : one,
  );
  const now = gapQty ?? 0;
  const alertRow = { ...row, gapQty, savedGapQty: row.gapQty };
  const isInGapOfNow =
    Math.sign(atCount.gapQty) === Math.sign(now) &&
    Math.abs(atCount.gapQty) <= Math.abs(now);
  return atCount.gapQty === 0 || isInGapOfNow
    ? alertRow
    : { ...alertRow, atCount };
}

/**
 * What the owner should see of one closed day, from its saved gaps. When a later
 * record moved the expected number, the gap is the one with the new number. A gap
 * that is gone that way is "explained", never left out: the later record can be
 * right, or it can hide a cup that is missing (ADR 0035). Null when there is
 * nothing. `comparedIds` are the cups and lids that the closing of this
 * day compared. An item compared since then gets no line for this day. A shop
 * that compares none any more is not told that a day or an item has no count.
 *
 * An item that only the opening count skipped is left out: the closing count
 * then compares with the last full count before it, so nothing is lost.
 */
export function cupsDay(
  { businessDate, counts }: Pick<StockGapsReport, 'businessDate' | 'counts'>,
  comparedIds: ReadonlySet<string>,
  comparesNow: boolean,
): CupsAlertDay | null {
  const rowsOf = (wanted: 'open' | 'close') =>
    counts
      .find(({ phase }) => phase === wanted)
      ?.rows.filter(({ inventoryItemId }) => comparedIds.has(inventoryItemId))
      .map(withGapOfNow);
  const opening = rowsOf('open') ?? [];
  const closingRows = rowsOf('close');
  const closing = closingRows ?? [];
  const isCounted = ({ state }: { state: string }) => state !== 'NOT_COUNTED';
  // The gap of an earlier count stays when the new count has no number.
  const hasGap = ({ gapQty, atCount }: AlertRow) =>
    gapQty === null ? atCount !== undefined : gapQty !== 0;
  const hadCups =
    comparesNow && comparedIds.size > 0 && closingRows?.length !== 0;

  let uncounted: CupsAlertDay['uncounted'] = null;
  if (!closing.some(isCounted)) {
    if (opening.some(isCounted)) uncounted = 'CLOSING';
    else if (hadCups) uncounted = 'DAY';
  }

  const items = [
    ...opening
      .filter(hasGap)
      .map((row) => ({ ...row, phase: 'open' as const })),
    ...closing
      .filter(
        (row) =>
          hasGap(row) ||
          (row.state !== 'COUNTED' &&
            !uncounted &&
            (comparesNow || isCounted(row))),
      )
      .map((row) => ({ ...row, phase: 'close' as const })),
  ].map(({ itemName, size, phase, state, gapQty, savedGapQty, atCount }) => ({
    itemName,
    size,
    phase,
    state,
    gapQty,
    ...(atCount && { atCount }),
    ...(atCount?.isEarlierCount &&
      savedGapQty !== null &&
      savedGapQty !== gapQty && { newCountGapQty: savedGapQty }),
  }));
  const explained = [
    ...opening.map((row) => ({ ...row, phase: 'open' as const })),
    ...closing.map((row) => ({ ...row, phase: 'close' as const })),
  ].flatMap((row) => {
    const { itemName, size, phase, gapQty, savedGapQty, atCount } = row;
    if (gapQty !== 0 || !atCount) return [];
    return [
      {
        itemName,
        size,
        phase,
        atCount,
        ...(atCount.isEarlierCount &&
          savedGapQty && { newCountGapQty: savedGapQty }),
        change: row.laterChange ?? null,
      },
    ];
  });
  const withoutNumber = closing.filter(
    ({ state, gapQty }) => state === 'COUNTED' && gapQty === null,
  ).length;
  return uncounted || withoutNumber > 0 || items.length + explained.length > 0
    ? {
        businessDate,
        uncounted,
        withoutNumber,
        items,
        ...(explained.length > 0 && { explained }),
      }
    : null;
}
