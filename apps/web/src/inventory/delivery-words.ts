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
export function sizeOfOne(item: MeasuredItem | undefined): number | null {
  if (!item?.baseUnit || !item.unit || MEASURE.test(item.unit)) return null;
  const isPiece =
    item.baseUnit === StockBaseUnit.PIECE &&
    item.countMethod !== CountMethod.LEVEL;
  return item.fullSize ?? (isPiece ? 1 : null);
}

export interface EntryPack {
  packName: string | null;
  /** Null when the amount is in the unit of the item. */
  baseUnit: StockBaseUnit | null;
  /** 12 cartons, or 12,500 ml when it does not divide. */
  size: number;
  /** Undefined for an item that the page does not know. */
  sizeUnit: string | undefined;
  /** What one of `sizeUnit` holds, in ml, g or pieces. */
  sizeOfUnit: number;
  /** A sealed bag of an item that is counted in bags. */
  isOneItem: boolean;
}

export interface ItemPack extends EntryPack {
  baseUnit: StockBaseUnit;
  /** In ml, g or pieces. */
  packSize: number;
  sizeUnit: string;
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
  pack: EntryPack | null,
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
  pack: EntryPack | null = null,
): string {
  const unit = sizeUnitWord(pack?.sizeUnit, packSize);
  return `${NUMBER.format(packs)} ${packWord(pack?.packName, packs)} of ${NUMBER.format(packSize)}${unit && ` ${unit}`}`;
}

/** Empty for pieces, which the words of a pack leave out. */
function sizeUnitWord(unit: string | undefined, size: number): string {
  const word = unit === undefined ? '' : unitWord(unit, size);
  return /^pieces?$/.test(word) ? '' : word;
}

const NUMBER_WORD = String.raw`\d{1,3}(?:,\d{3})+|\d+`;
const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The owner's name for a pack can have a comma or " of " in it. */
function packPattern(packName: string | null | undefined): RegExp {
  const names = packName
    ? [packWord(packName, 1), packWord(packName, 2)].map(escaped)
    : [];
  const name = [...names, String.raw`[^\s,][^,]*?`].join('|');
  return new RegExp(
    `(^|, )((${NUMBER_WORD}) (${name}) of (${NUMBER_WORD})(?: ([^,]+))?)(?:, |$)`,
  );
}

/** The text without these words, or null when it does not have them. */
export function withoutWords(text: string, words: string): string | null {
  const found = new RegExp(
    `(^|[^\\w.,]|\\D[.,])${escaped(words)}(?!\\w|[.,]\\d)`,
  ).exec(text);
  if (!found) return null;
  return [
    text.slice(0, found.index + found[1]!.length).replace(/[\s,]+$/, ''),
    text.slice(found.index + found[0].length).replace(/^[\s,]+/, ''),
  ]
    .filter(Boolean)
    .join(', ');
}

export interface ReasonPacks {
  /** `2 cases of 12 cartons` */
  words: string;
  /** Where and how a form writes them. A person can type the same. */
  isFromForm: boolean;
  /** The words are in the unit of the entry, but give another amount. */
  isOtherAmount: boolean;
  /** Null when the words do not give exactly the saved amount. */
  entered: {
    packs: number;
    size: number;
    pack: EntryPack;
    /** The rest of the reason. */
    ownWords: string;
  } | null;
}

/** The packs of an entry. They are saved only as words in its reason. */
export function packsInReason(
  { reason, quantity, baseUnit = null }: StockMovementListItem,
  item: MeasuredItem | undefined,
): ReasonPacks | null {
  const found = packPattern(item?.packName).exec(reason ?? '');
  if (!found) return null;
  const [all, before, words, packsText, name, sizeText, unit = ''] = found;
  const packs = Number(packsText!.replaceAll(',', ''));
  const size = Number(sizeText!.replaceAll(',', ''));
  const one = item?.baseUnit === baseUnit ? sizeOfOne(item) : null;
  const units: { sizeUnit: string | undefined; sizeOfUnit: number }[] =
    baseUnit === null
      ? [{ sizeUnit: item?.unit, sizeOfUnit: 1 }]
      : [{ sizeUnit: UNIT_OF_BASE[baseUnit], sizeOfUnit: 1 }];
  if (baseUnit !== null && one !== null) {
    units.push({ sizeUnit: item!.unit, sizeOfUnit: one });
  }
  const known = units.filter(
    ({ sizeUnit }) =>
      unit === sizeUnitWord(sizeUnit, size) ||
      // Packs of an item without a size are saved without a unit.
      (unit === '' && baseUnit === null),
  );
  const isFirst = before === '';
  const exact = isFirst
    ? known.find(
        ({ sizeOfUnit }) =>
          quantity > 0 && packs * size * sizeOfUnit === quantity,
      )
    : undefined;
  const isItemPack =
    item?.packName != null && packWord(item.packName, packs) === name;
  return {
    words: words!,
    // One unknown word is a unit with another name now. More words are a note.
    isFromForm: isFirst && (known.length > 0 || !/\s/.test(unit)),
    isOtherAmount: isFirst && known.length > 0 && !exact,
    entered: exact
      ? {
          packs,
          size,
          ownWords: reason!.slice(all.length),
          pack: {
            ...exact,
            packName: isItemPack
              ? item.packName!
              : name === packWord(null, packs)
                ? null
                : name!,
            baseUnit,
            size,
            isOneItem: size * exact.sizeOfUnit === one,
          },
        }
      : null,
  };
}

/** The longest reason that the forms save. The API has no limit. */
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
