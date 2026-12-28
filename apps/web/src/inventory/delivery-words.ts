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

const MEASURE_WORD =
  '(?:mls?|cl|l|g|kgs?|kilos?|oz|lbs?|(?:milli)?lit(?:er|re)s?|(?:kilo)?grams?)';
const MEASURE = new RegExp(`^${MEASURE_WORD}$`, 'i');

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
  /** 12 cartons, or 12,500 ml when it does not divide. 0 when not known. */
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

/** For a saved entry, whose item may not be in the list of the page. */
export function entryAmountWords(
  quantity: number,
  baseUnit: StockBaseUnit | null | undefined,
  item: MeasuredItem | undefined,
): string {
  const words = savedAmountWords(quantity, baseUnit, item);
  return quantity > 0 && amountUnit(baseUnit, item?.unit) === undefined
    ? `${words} (unit not known)`
    : words;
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
const toNumber = (text: string) => Number(text.replaceAll(',', ''));
const isSameWord = (a: string, b: string) =>
  a.toLowerCase() === b.toLowerCase();

/** Packs that a person can name in a note, for an item with another pack. */
const COMMON_PACKS = [
  'bag',
  'box',
  'bundle',
  'carton',
  'case',
  'crate',
  'pack',
  'packet',
  'roll',
  'sack',
  'sleeve',
  'tray',
];
/** `big ` in `10 big boxes`, but not `from the ` in `5 from the box`. */
const PACK_KIND = String.raw`(?:(?!(?:an?|the|of|out|from|in|on|with|per|and|or|for|to)\b)[^\s,\d]+ ){0,2}`;
/** The name of a pack that the item had before. */
const OLD_PACK = String.raw`(?!(?:of|out|from) )(?:(?! (?:of|out|from) )[^,])+?`;

export interface ReasonPacks {
  /** `2 cases of 12 cartons` */
  words: string;
  /** The reason without those words. */
  rest: string;
  packs: number;
  /** Null when the words are not in a unit of this entry. */
  pack: EntryPack | null;
  /** The words give exactly the amount. */
  isExact: boolean;
  /** Written as the forms do: first, and apart from other words. */
  isFromForm: boolean;
}

/**
 * The packs that a reason names. An entry saves its packs only as these words,
 * and a person can type the same ones. `3 out of 50 cracked` and `1 bottle of
 * 750 ml` are notes, not packs.
 */
export function packsInReason(
  {
    reason,
    quantity,
    baseUnit = null,
  }: Pick<StockMovementListItem, 'reason' | 'quantity' | 'baseUnit'>,
  item: MeasuredItem | undefined,
  packNames = [item?.packName],
): ReasonPacks | null {
  const text = reason ?? '';
  const one = item?.baseUnit === baseUnit ? sizeOfOne(item) : null;
  const units: { sizeUnit: string | undefined; sizeOfUnit: number }[] =
    baseUnit === null
      ? [{ sizeUnit: item?.unit, sizeOfUnit: 1 }]
      : [{ sizeUnit: UNIT_OF_BASE[baseUnit], sizeOfUnit: 1 }];
  if (baseUnit !== null && one !== null) {
    units.push({ sizeUnit: item!.unit, sizeOfUnit: one });
  }
  const wordsOf = (unit: string | undefined) => [
    sizeUnitWord(unit, 1),
    sizeUnitWord(unit, 2),
  ];
  const both = (name: string | null | undefined) => [packWord(name, 1), packWord(name, 2)];
  const isItemUnit = (name: string) =>
    item?.unit !== undefined &&
    isSameWord(unitWord(item.unit, 1), packWord(name, 1));
  // The owner's name for a pack can have a comma or " of " in it.
  // A pack with the name of the item itself is saved as "packs".
  const isUnnamed = packOf(item)?.packName === null;
  const names = packNames
    .filter((name) => name != null && !(isUnnamed && isItemUnit(name)))
    .flatMap(both)
    .map(escaped);
  // `2 boxes of 50` are 2, for an item that is itself counted in boxes.
  const common = COMMON_PACKS.filter((name) => !isItemUnit(name)).flatMap(both);
  const knownName = [...names, `${PACK_KIND}(?:${common.join('|')})`].join('|');
  const unitWords = units
    .flatMap(({ sizeUnit }) => wordsOf(sizeUnit))
    .filter(Boolean)
    .map(escaped);
  const unitPart = unitWords.length ? `(?: (${unitWords.join('|')}))?` : '()';
  const find = (lead: string, name: string) =>
    new RegExp(
      `(${lead})((${NUMBER_WORD}) (${name}) of (${NUMBER_WORD})${unitPart})(?!\\w|[.,]\\d| ${MEASURE_WORD}\\b)`,
      'i',
    ).exec(text);

  const first = find('^', OLD_PACK);
  const asSaved = first && read(first);
  if (asSaved?.isExact) return asSaved;
  const found = find('^|[^\\w.,]|\\D[.,]', knownName);
  return found && read(found);

  function read(found: RegExpExecArray): ReasonPacks {
    const [, lead, words, packsText, name, sizeText, unit = ''] = found;
    const before = text.slice(0, found.index + lead!.length);
    const after = text.slice(before.length + words!.length);
    const isInBrackets = before.endsWith('(') && after.startsWith(')');
    const packs = toNumber(packsText!);
    const size = toNumber(sizeText!);
    const known = units.filter(
      ({ sizeUnit }) =>
        wordsOf(sizeUnit).some((word) => isSameWord(word, unit)) ||
        // Packs of an item without a size are saved without a unit.
        (unit === '' && baseUnit === null),
    );
    const exact = known.find(
      ({ sizeOfUnit }) => packs * size * sizeOfUnit === quantity,
    );
    const inUnit = exact ?? known[0];
    const isItemPack =
      item?.packName != null &&
      isSameWord(packWord(item.packName, packs), name!);
    return {
      words: words!,
      rest: [
        (isInBrackets ? before.slice(0, -1) : before).replace(/[\s,]+$/, ''),
        (isInBrackets ? after.slice(1) : after).replace(/^[\s,]+/, ''),
      ]
        .filter(Boolean)
        .join(', '),
      packs,
      pack: inUnit
        ? {
            ...inUnit,
            packName: isItemPack
              ? item.packName!
              : isSameWord(name!, packWord(null, packs))
                ? null
                : name!,
            baseUnit,
            size,
            isOneItem: size * inUnit.sizeOfUnit === one,
          }
        : null,
      isExact: exact !== undefined,
      isFromForm: before === '' && /^(, |$)/.test(after),
    };
  }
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
