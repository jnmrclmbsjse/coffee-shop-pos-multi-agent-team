import { StockGapReason } from './domain.js';
import { STORAGE_QUARTERS_PER_UNIT } from './stock.js';

/** What staff can answer, in the order of the buttons: the usual ones first. */
export const STOCK_GAP_REASONS = {
  short: [
    StockGapReason.DAMAGED,
    StockGapReason.SPILLED_OR_REMADE,
    StockGapReason.UNKNOWN,
    StockGapReason.EXTRA_GIVEN,
    StockGapReason.USED_BY_STAFF,
    StockGapReason.ORDER_CHANGED,
    StockGapReason.EARLIER_COUNT_WRONG,
    StockGapReason.OTHER,
  ],
  over: [
    StockGapReason.DELIVERY_NOT_RECORDED,
    StockGapReason.DRINK_NOT_MADE,
    StockGapReason.EARLIER_COUNT_WRONG,
    StockGapReason.UNKNOWN,
    StockGapReason.OTHER,
  ],
} as const;

/** The reasons that can explain this gap. None when there is no gap. */
export function reasonsForGap(gapQty: number | null): readonly StockGapReason[] {
  if (gapQty === null || gapQty === 0) return [];
  return gapQty < 0 ? STOCK_GAP_REASONS.short : STOCK_GAP_REASONS.over;
}

/** Counter plus storage, as staff type them for a cup or lid: by piece. */
export function countedPieces({
  quantity,
  storageQuarters,
}: {
  quantity: number;
  storageQuarters: number;
}): number {
  return quantity + storageQuarters / STORAGE_QUARTERS_PER_UNIT;
}

/** Above zero is more than expected, below zero is short. In pieces. */
export function stockGap(
  countedQty: number | null,
  expectedQty: number | null,
): number | null {
  if (countedQty === null || expectedQty === null) return null;
  return countedQty - expectedQty;
}
