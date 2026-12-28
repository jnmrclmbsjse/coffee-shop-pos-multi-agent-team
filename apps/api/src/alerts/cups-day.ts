import type { CupsAlertDay, StockGapsReport } from '@coffee-shop/shared';

/**
 * What the owner should see of one closed day, from its saved gaps. Null when
 * there is nothing. `comparedSince` is the day the shop got its first cup or lid
 * to compare, null when it has none.
 *
 * An item that only the opening count skipped is left out: the closing count
 * then compares with the last full count before it, so nothing is lost.
 */
export function cupsDay(
  { businessDate, counts }: StockGapsReport,
  comparedSince: string | null,
): CupsAlertDay | null {
  const rowsOf = (wanted: 'open' | 'close') =>
    counts.find(({ phase }) => phase === wanted)?.rows;
  const opening = rowsOf('open') ?? [];
  const closingRows = rowsOf('close');
  const closing = closingRows ?? [];
  const isCounted = ({ state }: { state: string }) => state !== 'NOT_COUNTED';
  const hadCups =
    comparedSince !== null &&
    comparedSince <= businessDate &&
    closingRows?.length !== 0;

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
