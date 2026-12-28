import { stockGap } from '@coffee-shop/shared';
import type { CupsAlertDay, StockGapsReport } from '@coffee-shop/shared';

/**
 * What the owner should see of one closed day, from its saved gaps. When a later
 * record moved the expected number, the gap is the one with the new number: the
 * missing cup of a forgotten sale is not missing any more. Null when there is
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
      .map((row) =>
        row.laterExpectedQty === null
          ? row
          : { ...row, gapQty: stockGap(row.countedQty, row.laterExpectedQty) },
      );
  const opening = rowsOf('open') ?? [];
  const closingRows = rowsOf('close');
  const closing = closingRows ?? [];
  const isCounted = ({ state }: { state: string }) => state !== 'NOT_COUNTED';
  const hadCups =
    comparesNow && comparedIds.size > 0 && closingRows?.length !== 0;

  let uncounted: CupsAlertDay['uncounted'] = null;
  if (!closing.some(isCounted)) {
    if (opening.some(isCounted)) uncounted = 'CLOSING';
    else if (hadCups) uncounted = 'DAY';
  }

  const items = [
    ...opening
      .filter(({ gapQty }) => gapQty)
      .map((row) => ({ ...row, phase: 'open' as const })),
    ...(uncounted ? [] : closing)
      .filter(({ state, gapQty }) => state !== 'COUNTED' || gapQty)
      .filter((row) => comparesNow || isCounted(row))
      .map((row) => ({ ...row, phase: 'close' as const })),
  ].map(({ itemName, size, phase, state, gapQty }) => ({
    itemName,
    size,
    phase,
    state,
    gapQty,
  }));
  const withoutNumber = closing.filter(
    ({ state, gapQty }) => state === 'COUNTED' && gapQty === null,
  ).length;
  return uncounted || withoutNumber > 0 || items.length > 0
    ? { businessDate, uncounted, withoutNumber, items }
    : null;
}
