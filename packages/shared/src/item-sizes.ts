import { isShotParts, SHOT_AMOUNT_MESSAGE } from './coffee-shots.js';
import { CountMethod } from './domain.js';
import { MAX_STOCK_COUNT } from './limits.js';

/** What the amounts of an item are measured in. */
export enum StockBaseUnit {
  PIECE = 'PIECE',
  ML = 'ML',
  G = 'G',
}

/** Sizes are whole base units. The database has the same limits. */
export const MAX_ITEM_SIZE = 1_000_000;
export const MAX_PACK_NAME_LENGTH = 30;

/**
 * Bigger than any delivery, so it is a typing mistake. One case of milk is
 * already 12,000 ml.
 */
export function largestMovementAmount(
  baseUnit: StockBaseUnit | null | undefined,
): number {
  return baseUnit === StockBaseUnit.ML || baseUnit === StockBaseUnit.G
    ? 100_000_000
    : MAX_STOCK_COUNT;
}

export interface StockItemSizes {
  baseUnit: StockBaseUnit | null;
  // What a full one holds: the bottle or bag of a how-full item, or one of the
  // things a counted item counts. Empty for a counted piece means 1.
  fullSize: number | null;
  packName: string | null;
  packSize: number | null;
  // For counted items. How-full items always count sealed packs in storage.
  storageByPack: boolean;
  // For counted items. How-full items always say how full the open one is.
  openOneMeasured: boolean;
  // In whole packs or pieces, the same as storage is counted.
  buyWhenStorageBelow: number | null;
  // For coffee only: what one shot uses. Older answers of the API leave it out.
  shotParts?: number | null;
}

export const NO_ITEM_SIZES: Readonly<StockItemSizes> = {
  baseUnit: null,
  fullSize: null,
  packName: null,
  packSize: null,
  storageByPack: false,
  openOneMeasured: false,
  buyWhenStorageBelow: null,
  shotParts: null,
};

export type SizedItem = StockItemSizes & { countMethod: CountMethod };

export interface ItemSizeProblem {
  field: keyof StockItemSizes;
  reason: string;
  message: string;
}

export interface ItemSizeRulesInput extends SizedItem {
  // Compared with sales, as cups and lids are.
  reconciled: boolean;
}

/** Everything that stops these sizes from being saved. Sizes may be incomplete. */
export function itemSizeProblems(
  sizes: ItemSizeRulesInput,
): ItemSizeProblem[] {
  const problems: ItemSizeProblem[] = [];
  const add = (
    field: keyof StockItemSizes,
    reason: string,
    message: string,
  ) => problems.push({ field, reason, message });

  for (const field of ['fullSize', 'packSize', 'buyWhenStorageBelow'] as const) {
    const value = sizes[field];
    if (
      value !== null &&
      (!Number.isInteger(value) || value < 1 || value > MAX_ITEM_SIZE)
    ) {
      add(
        field,
        'NOT_A_VALID_AMOUNT',
        'Enter a whole number from 1 to 1,000,000.',
      );
    }
  }
  const shotParts = sizes.shotParts ?? null;
  if (shotParts !== null && !isShotParts(shotParts)) {
    add('shotParts', 'NOT_A_VALID_SHOT', SHOT_AMOUNT_MESSAGE);
  } else if (
    shotParts !== null &&
    sizes.baseUnit !== StockBaseUnit.G &&
    sizes.baseUnit !== StockBaseUnit.ML
  ) {
    add(
      'shotParts',
      'SHOT_NEEDS_A_MEASURE',
      'Only an item measured in g or ml can have a coffee shot amount.',
    );
  }
  if (sizes.reconciled) addComparedProblems(sizes, add);
  if (
    sizes.baseUnit === null &&
    (sizes.fullSize !== null || sizes.packSize !== null)
  ) {
    add(
      'baseUnit',
      'BASE_UNIT_REQUIRED',
      'Choose what this item is measured in.',
    );
  }
  if (sizes.packName !== null && sizes.packName.length > MAX_PACK_NAME_LENGTH) {
    add(
      'packName',
      'PACK_NAME_TOO_LONG',
      `Use a shorter pack name, ${MAX_PACK_NAME_LENGTH} letters at most.`,
    );
  }
  const isBlank = sizes.packName?.trim() === '';
  if (isBlank || (sizes.packSize !== null && sizes.packName === null)) {
    add(
      'packName',
      'PACK_NAME_REQUIRED',
      'Choose a pack name, for example can.',
    );
  }
  if (
    sizes.packSize === null &&
    ((sizes.packName !== null && !isBlank) ||
      (sizes.storageByPack && !sizes.reconciled))
  ) {
    add('packSize', 'PACK_SIZE_REQUIRED', 'Enter how much one pack holds.');
  }
  if (sizes.openOneMeasured && sizes.fullSize === null && !sizes.reconciled) {
    add('fullSize', 'FULL_SIZE_REQUIRED', 'Enter how much a full one holds.');
  }
  return problems;
}

/** The comparison with sales is in pieces, at the counter and in storage. */
function addComparedProblems(
  sizes: StockItemSizes,
  add: (field: keyof StockItemSizes, reason: string, message: string) => void,
): void {
  const reason = 'COMPARED_IN_PIECES';
  if (sizes.baseUnit !== null && sizes.baseUnit !== StockBaseUnit.PIECE) {
    add(
      'baseUnit',
      reason,
      'Cups and lids are compared with sales in pieces. Choose Pieces.',
    );
  }
  if (sizes.fullSize !== null && sizes.fullSize !== 1) {
    add(
      'fullSize',
      reason,
      'Cups and lids are compared one by one. Leave this empty.',
    );
  }
  if (sizes.storageByPack) {
    add(
      'storageByPack',
      reason,
      'Cups and lids are compared in pieces. Count storage by pieces.',
    );
  }
  if (sizes.openOneMeasured) {
    add(
      'openOneMeasured',
      reason,
      'Cups and lids are compared in pieces. Turn off "how full the open one is".',
    );
  }
}

export type MissingSize = 'BASE_UNIT' | 'FULL_SIZE' | 'PACK_SIZE';

/** The sizes without which the counter and the storage cannot be added up. */
export function missingSizes(item: SizedItem): MissingSize[] {
  const isLevel = item.countMethod === CountMethod.LEVEL;
  const countsPieces =
    item.baseUnit === null || item.baseUnit === StockBaseUnit.PIECE;
  const missing: MissingSize[] = [];
  if (isLevel && item.baseUnit === null) missing.push('BASE_UNIT');
  if (
    item.fullSize === null &&
    (isLevel || item.openOneMeasured || !countsPieces)
  ) {
    missing.push('FULL_SIZE');
  }
  if (item.packSize === null && (isLevel || item.storageByPack)) {
    missing.push('PACK_SIZE');
  }
  return missing;
}

/** An item as the forms know it. Older answers of the API have no sizes. */
export type MeasuredItem = Partial<StockItemSizes> & {
  unit?: string;
  countMethod?: CountMethod;
};

/** The words for ml, g and other measures, as part of a pattern. */
export const MEASURE_WORD =
  '(?:mls?|cl|l|g|kgs?|kilos?|oz|lbs?|(?:milli)?lit(?:er|re)s?|(?:kilo)?grams?)';
const MEASURE = new RegExp(`^${MEASURE_WORD}$`, 'i');

export const isMeasure = (unit: string) => MEASURE.test(unit.trim());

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
