import {
  StockBaseUnit,
  type StockItemSizes,
  type StockMovementHistoryEntry,
  type StockMovementListItem,
} from '@coffee-shop/shared';
import { formatDate, formatDateTime } from '../ui/format';
import { baseUnitWord, packWord } from './stock-words';

const NUMBER = new Intl.NumberFormat('en-PH', { maximumFractionDigits: 2 });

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

/**
 * `pieces` for the stored `pcs`, and `carton` or `cartons`. A short form such
 * as `btl` or `ml` stays as the owner wrote it.
 */
export function unitWord(unit: string, quantity = 2): string {
  if (/^(pcs?|pieces?)\.?$/i.test(unit)) {
    return quantity === 1 ? 'piece' : 'pieces';
  }
  const isWord = /^[a-z]{3,}$/i.test(unit) && /[aeiou]/i.test(unit);
  return isWord ? packWord(unit, quantity) : unit;
}

/** `200 pieces`, or `200 ml` for an item with another unit. */
export function amountWords(quantity: number, unit: string | undefined): string {
  const amount = NUMBER.format(quantity);
  return unit === undefined ? amount : `${amount} ${unitWord(unit, quantity)}`;
}

const UNIT_OF_BASE: Record<StockBaseUnit, string> = {
  [StockBaseUnit.PIECE]: 'pcs',
  [StockBaseUnit.ML]: 'ml',
  [StockBaseUnit.G]: 'g',
};

/** The unit of a saved amount: its own, or else the unit of the item. */
export function amountUnit(
  baseUnit: StockBaseUnit | null | undefined,
  itemUnit: string | undefined,
): string | undefined {
  return baseUnit ? UNIT_OF_BASE[baseUnit] : itemUnit;
}

export interface ItemPack {
  packName: string | null;
  packSize: number;
  baseUnit: StockBaseUnit;
}

/** The pack of an item, when the owner entered its size. */
export function packOf(
  item: Partial<StockItemSizes> | undefined,
): ItemPack | null {
  return item?.packSize && item.baseUnit
    ? {
        packName: item.packName ?? null,
        packSize: item.packSize,
        baseUnit: item.baseUnit,
      }
    : null;
}

/** `4 packs of 50`, or `2 cases of 12,000 ml`. */
export function packWords(
  packs: number,
  packSize: number,
  pack: ItemPack | null = null,
): string {
  const unit =
    pack && pack.baseUnit !== StockBaseUnit.PIECE
      ? ` ${baseUnitWord(pack.baseUnit, packSize)}`
      : '';
  return `${NUMBER.format(packs)} ${packWord(pack?.packName, packs)} of ${NUMBER.format(packSize)}${unit}`;
}

/** The same as the MaxLength of `reason` in the API. */
export const LONGEST_REASON = 120;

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
