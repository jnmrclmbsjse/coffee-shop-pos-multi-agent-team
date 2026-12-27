import type {
  StockMovementHistoryEntry,
  StockMovementListItem,
} from '@coffee-shop/shared';
import { formatDate, formatDateTime } from '../ui/format';

const WHOLE_NUMBER = new Intl.NumberFormat('en-PH');

/**
 * Bigger than any delivery, so it is a typing mistake. The same as the @Max of
 * `quantity` in the API's CreateStockMovementDto.
 */
export const LARGEST_AMOUNT = 1_000_000;

/** A whole number of 1 or more, or null. */
export function parseAmount(text: string): number | null {
  const amount = Number(text);
  return text.trim() !== '' && Number.isInteger(amount) && amount >= 1
    ? amount
    : null;
}

/** `pieces` for the stored `pcs`. Other units stay as the owner wrote them. */
export function unitWord(unit: string, quantity = 2): string {
  if (!/^(pcs?|pieces?)\.?$/i.test(unit)) return unit;
  return quantity === 1 ? 'piece' : 'pieces';
}

/** `200 pieces`, or `200 ml` for an item with another unit. */
export function amountWords(quantity: number, unit: string | undefined): string {
  const amount = WHOLE_NUMBER.format(quantity);
  return unit === undefined ? amount : `${amount} ${unitWord(unit, quantity)}`;
}

/** `4 packs of 50`. */
export function packWords(packs: number, packSize: number): string {
  return `${WHOLE_NUMBER.format(packs)} ${packs === 1 ? 'pack' : 'packs'} of ${WHOLE_NUMBER.format(packSize)}`;
}

export function itemLabel(item: { name: string; size: string | null }): string {
  return item.size ? `${item.name} · ${item.size}` : item.name;
}

/** The first and the last day of a month, counted back from the month of `day`. */
export function monthRange(
  day: string,
  monthsBack: number,
): { from: string; to: string } {
  const [year, month] = day.split('-').map(Number);
  const isoDay = (monthIndex: number, date: number) =>
    new Date(Date.UTC(year!, monthIndex, date)).toISOString().slice(0, 10);
  const monthIndex = month! - 1 - monthsBack;
  return { from: isoDay(monthIndex, 1), to: isoDay(monthIndex + 1, 0) };
}

/** `10:45 AM`, with the date when it is not the business day itself. */
export function recordedTime(entry: StockMovementListItem): string {
  const recorded = formatDateTime(entry.recordedAt);
  const sameDay = `${formatDate(entry.businessDate)}, `;
  return recorded.startsWith(sameDay)
    ? recorded.slice(sameDay.length)
    : recorded;
}

/** One entry for each correction chain, as the history route returns them. */
export function toChains(
  movements: StockMovementListItem[],
): StockMovementHistoryEntry[] {
  const byId = new Map(movements.map((movement) => [movement.id, movement]));
  return movements
    .filter((movement) => movement.correctedByStockMovementId === null)
    .map((movement) => {
      const replaced: StockMovementListItem[] = [];
      let older = byId.get(movement.correctsStockMovementId ?? '');
      while (older) {
        replaced.push(older);
        older = byId.get(older.correctsStockMovementId ?? '');
      }
      return { ...movement, canCorrect: true, replaced };
    });
}
