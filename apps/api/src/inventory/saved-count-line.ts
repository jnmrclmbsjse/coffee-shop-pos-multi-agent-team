import type {
  SavedCount,
  SavedCountLine,
  StockBaseUnit,
  StockLevel,
  StockPlacesCount,
} from '@coffee-shop/shared';
import {
  counterStockParts,
  MAX_DATABASE_INTEGER,
  savedLineParts,
  savedLineSizes,
  StockBaseUnit as SharedBaseUnit,
  stockPieces,
  storageStockParts,
} from '@coffee-shop/shared';
import type { Prisma } from '@prisma/client';

/** How a line was counted, and the sizes of the item at that time. */
export const countedSizesSelect = {
  storageByPack: true,
  openOneMeasured: true,
  baseUnit: true,
  fullSize: true,
  packName: true,
  packSize: true,
} satisfies Prisma.StockCountLineSelect;

export const countAnswersSelect = {
  quantity: true,
  level: true,
  openLevel: true,
  storageQuarters: true,
} satisfies Prisma.StockCountLineSelect;

export const savedLineSelect = {
  ...countAnswersSelect,
  ...countedSizesSelect,
} satisfies Prisma.StockCountLineSelect;

export type StoredCountLine = Prisma.StockCountLineGetPayload<{
  select: typeof savedLineSelect;
}>;

/** What staff did with a suggestion, and the exact amount behind it (ADR 0041). */
export const suggestionSelect = {
  acceptedCounterParts: true,
  acceptedFullSize: true,
  suggestionResponse: true,
  suggestedQuantity: true,
  suggestedLevel: true,
} satisfies Prisma.StockCountLineSelect;

export type StoredSuggestion = Prisma.StockCountLineGetPayload<{
  select: typeof suggestionSelect;
}>;

/** A stored line for the calculation, with the sizes that it was counted with. */
export function toSavedLine(line: StoredCountLine): SavedCountLine {
  return {
    quantity: line.quantity,
    level: (line.level ?? line.openLevel ?? null) as StockLevel | null,
    storageQuarters: line.storageQuarters,
    sizes:
      line.storageByPack == null
        ? null
        : {
            storageByPack: line.storageByPack,
            openOneMeasured: line.openOneMeasured ?? false,
            baseUnit: line.baseUnit as StockBaseUnit | null,
            fullSize: line.fullSize,
            packName: line.packName,
            packSize: line.packSize,
          },
  };
}

/** The answers of a stored line, to read with the sizes of today. */
export function toAnswers(line: StoredCountLine): SavedCount {
  const { quantity, level, storageQuarters } = toSavedLine(line);
  return {
    quantity,
    level,
    storageQuarters,
    storageByPack: line.storageByPack ?? false,
    openOneMeasured: line.openOneMeasured ?? false,
  };
}

/**
 * Null, so "not known", for a number that no column can hold. The counts and
 * the closing of the day must not fail because of it.
 */
export const storablePieces = (pieces: number | null): number | null =>
  pieces !== null && Math.abs(pieces) > MAX_DATABASE_INTEGER ? null : pieces;

/**
 * A saved line of a cup or lid in whole pieces. An item that was once counted in
 * another way can have an amount that is not whole pieces. The comparison and
 * the closing record have no place for that, so it is "not known".
 */
export function linePieces(line: StoredCountLine): StockPlacesCount {
  const saved = toSavedLine(line);
  const sizes = savedLineSizes(saved);
  const isInPieces =
    (saved.sizes?.baseUnit ?? SharedBaseUnit.PIECE) === SharedBaseUnit.PIECE;
  if (sizes === null || !isInPieces) {
    return { counterQty: null, storageQty: null, totalQty: null };
  }
  const whole = (parts: number | null) => {
    const pieces = stockPieces(parts);
    return Number.isInteger(pieces) ? storablePieces(pieces) : null;
  };
  return {
    counterQty: whole(counterStockParts(sizes, saved)),
    storageQty: whole(storageStockParts(sizes, saved.storageQuarters)),
    totalQty: whole(savedLineParts(saved)),
  };
}
