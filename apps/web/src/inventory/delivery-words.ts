import {
  CountMethod,
  StockBaseUnit,
  type StockItemSizes,
  type StockMovementHistoryEntry,
  type StockMovementListItem,
} from '@coffee-shop/shared';
import { formatDate, formatDateTime } from '../ui/format';
import { packWord } from './stock-words';

const NUMBER = new Intl.NumberFormat('en-PH', { maximumFractionDigits: 2 });

/** For a count. A delivery has `largestMovementAmount`. */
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

export type MeasuredItem = Partial<StockItemSizes> & {
  unit?: string;
  countMethod?: CountMethod;
};

const MEASURE = /^(ml|cl|l|g|kg|oz|lbs?|(milli)?lit(er|re)s?|(kilo)?grams?)$/i;

/**
 * What one carton, bag or cup holds. Null when it is not known, and for an item
 * that is itself counted in ml or g.
 */
function sizeOfOne(item: MeasuredItem | undefined): number | null {
  if (!item?.baseUnit || !item.unit || MEASURE.test(item.unit)) return null;
  const isPiece =
    item.baseUnit === StockBaseUnit.PIECE &&
    item.countMethod !== CountMethod.LEVEL;
  return item.fullSize ?? (isPiece ? 1 : null);
}

export interface ItemPack {
  packName: string | null;
  baseUnit: StockBaseUnit;
  /** In ml, g or pieces. */
  packSize: number;
  /** The same in `sizeUnit`: 12 cartons, or 12,500 ml when it does not divide. */
  size: number;
  sizeUnit: string;
  /** What one of `sizeUnit` holds, in ml, g or pieces. */
  sizeOfUnit: number;
  /** A sealed bag of an item that is counted in bags. */
  isOneItem: boolean;
}

/** The pack of an item, when the owner entered its size. */
export function packOf(item: MeasuredItem | undefined): ItemPack | null {
  if (!item?.packSize || !item.baseUnit) return null;
  const { packSize, baseUnit } = item;
  const one = sizeOfOne(item);
  const inItems = one !== null && packSize > one && packSize % one === 0;
  const isOneItem = packSize === one;
  const hasItemName =
    packWord(item.packName, 1).toLowerCase() ===
    unitWord(item.unit ?? '', 1).toLowerCase();
  return {
    // `2 cartons of 12 cartons` is not clear, so that pack has no name.
    packName: hasItemName && !isOneItem ? null : (item.packName ?? null),
    baseUnit,
    packSize,
    size: inItems ? packSize / one : packSize,
    sizeUnit: inItems ? item.unit! : UNIT_OF_BASE[baseUnit],
    sizeOfUnit: inItems ? one : 1,
    isOneItem,
  };
}

/** `24 cartons` for 24,000 ml, or `24,500 ml` when it does not divide. */
export function savedAmountWords(
  quantity: number,
  baseUnit: StockBaseUnit | null | undefined,
  item: MeasuredItem | undefined,
): string {
  const one = item?.baseUnit === baseUnit ? sizeOfOne(item) : null;
  return baseUnit && one !== null && quantity % one === 0
    ? amountWords(quantity / one, item!.unit)
    : amountWords(quantity, amountUnit(baseUnit, item?.unit));
}

/** `2 cases of 12 cartons = 24 cartons`. `size` is what was typed. */
export function enteredWords(
  packs: number,
  size: number,
  pack: ItemPack | null,
  item: MeasuredItem | undefined,
): string {
  const words = packWords(packs, size, pack);
  if (pack?.isOneItem && size === pack.size) return words;
  const total = packs * size * (pack?.sizeOfUnit ?? 1);
  return `${words} = ${savedAmountWords(total, pack?.baseUnit, item)}`;
}

/** `4 packs of 50`, or `2 cases of 12 cartons`. */
export function packWords(
  packs: number,
  packSize: number,
  pack: ItemPack | null = null,
): string {
  const word = pack ? unitWord(pack.sizeUnit, packSize) : 'pieces';
  const unit = /^pieces?$/.test(word) ? '' : ` ${word}`;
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
