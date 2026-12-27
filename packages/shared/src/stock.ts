/** Storage is stored in quarters of a unit, so a part-used pack is exact. */
export const STORAGE_QUARTERS_PER_UNIT = 4;

/** The two answers staff give for one item. Null means "not counted". */
export interface CountedBoxes {
  quantity: number | null;
  storageQuarters: number | null;
}

/**
 * Counter plus storage for an item counted by number. Null until both are
 * counted: a blank box is not zero.
 */
export function countedTotal({
  quantity,
  storageQuarters,
}: CountedBoxes): number | null {
  if (quantity === null || storageQuarters === null) return null;
  return quantity + storageQuarters / STORAGE_QUARTERS_PER_UNIT;
}

/** What should be left. Below zero is kept: it shows that something is wrong. */
export function expectedStock({
  startingQty,
  deliveriesQty,
  wastageQty,
  soldQty,
}: {
  startingQty: number | null;
  deliveriesQty: number;
  wastageQty: number;
  soldQty: number;
}): number | null {
  if (startingQty === null) return null;
  return startingQty + deliveriesQty - wastageQty - soldQty;
}

/** Above zero is more than expected, below zero is short. */
export function stockGap(
  actualQty: number | null,
  expectedQty: number | null,
): number | null {
  if (actualQty === null || expectedQty === null) return null;
  return actualQty - expectedQty;
}

/** `11` quarters is "2¾". */
export function formatStorageQuarters(quarters: number): string {
  const whole = Math.floor(quarters / STORAGE_QUARTERS_PER_UNIT);
  const part = ['', '¼', '½', '¾'][quarters % STORAGE_QUARTERS_PER_UNIT]!;
  if (part === '') return String(whole);
  return whole === 0 ? part : `${whole}${part}`;
}
