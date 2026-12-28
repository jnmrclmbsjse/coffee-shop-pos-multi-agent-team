import type {
  ClosingPackagingRow,
  DayClosingLine,
  PackagingReconciliationRow,
} from '@coffee-shop/shared';

/**
 * The rows for the Close Day screen. Staff see an expected number only after
 * they counted that item (ADR 0035). What it is made of is left out too, as it
 * gives the number away.
 */
export function withoutUncountedExpected(
  rows: PackagingReconciliationRow[],
): ClosingPackagingRow[] {
  return rows.map((row) =>
    row.expectedQty === null || row.actualQty !== null
      ? row
      : {
          inventoryItemId: row.inventoryItemId,
          itemName: row.itemName,
          expectedQty: null,
          actualQty: null,
          varianceQty: null,
          expectedAfterCount: true,
        },
  );
}

/**
 * The lines of a closed day for staff: the difference alone. Last night's total
 * is close to the next expected number (ADR 0035).
 */
export function differencesOnly(lines: DayClosingLine[]): DayClosingLine[] {
  return lines.map((line) => ({
    id: line.id,
    dayClosingId: line.dayClosingId,
    inventoryItemId: line.inventoryItemId,
    itemNameSnapshot: line.itemNameSnapshot,
    size: line.size,
    expectedQty: null,
    actualQty: null,
    varianceQty: line.varianceQty,
  }));
}
