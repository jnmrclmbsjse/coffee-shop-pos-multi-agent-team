import { CountMethod, StockLevel } from './domain.js';
import { missingSizes, type SizedItem } from './item-sizes.js';

/**
 * Amounts are whole 240ths of a base unit (piece, ml or g), called parts. Every
 * level, a quarter of a pack and a tenth of a unit are then exact.
 */
export const PARTS_PER_BASE_UNIT = 240;

/** The largest amount that stays exact. Anything larger is refused. */
export const MAX_EXACT_BASE_UNITS = Math.floor(
  Number.MAX_SAFE_INTEGER / PARTS_PER_BASE_UNIT,
);

/** The smallest gap there is: a reason is asked for any difference. */
export const ANY_DIFFERENCE_PARTS = 1;

const QUARTER = PARTS_PER_BASE_UNIT / 4;

const LEVEL_PARTS: Record<StockLevel, number> = {
  EMPTY: 0,
  LOW: 30,
  QUARTER: 60,
  ONE_THIRD: 80,
  HALF: 120,
  TWO_THIRDS: 160,
  THREE_QUARTERS: 180,
  FULL: 240,
};

function exact(parts: number): number {
  if (!Number.isSafeInteger(parts)) {
    throw new RangeError('This stock amount is too large or not exact');
  }
  return parts;
}

/** Base units as parts. Takes whole units and tenths. */
export function toStockParts(baseUnits: number): number {
  const tenths = Math.round(baseUnits * 10);
  if (tenths / 10 !== baseUnits) {
    throw new RangeError('A stock amount has at most one decimal');
  }
  return exact(tenths * (PARTS_PER_BASE_UNIT / 10));
}

export function stockLevelParts(level: StockLevel, fullSize: number): number {
  return exact(LEVEL_PARTS[level] * fullSize);
}

/** The nearest level. Halfway between two levels, the lower one. */
export function nearestStockLevel(parts: number, fullSize: number): StockLevel {
  let nearest = StockLevel.EMPTY;
  let distance = Infinity;
  for (const level of Object.values(StockLevel)) {
    const away = Math.abs(parts - stockLevelParts(level, fullSize));
    if (away < distance) {
      nearest = level;
      distance = away;
    }
  }
  return nearest;
}

export interface GuideSizes {
  countMethod: CountMethod;
  measuresOpenOne: boolean;
  fullSize: number;
  /** What one unit of the storage answer holds: a pack, or the counted thing. */
  storageUnitSize: number;
}

/** Null while a size is missing. `missingSizes` says which. */
export function guideSizes(item: SizedItem): GuideSizes | null {
  if (missingSizes(item).length > 0) return null;
  const isLevel = item.countMethod === CountMethod.LEVEL;
  const fullSize = item.fullSize ?? 1;
  return {
    countMethod: item.countMethod,
    measuresOpenOne: isLevel || item.openOneMeasured,
    fullSize,
    storageUnitSize: isLevel || item.storageByPack ? item.packSize! : fullSize,
  };
}

/** The answers for one item. Null means "not counted", which is not zero. */
export interface CountedStock {
  quantity: number | null;
  /** How full the open one is. */
  level: StockLevel | null;
  storageQuarters: number | null;
}

export function counterStockParts(
  sizes: GuideSizes,
  { quantity, level }: Pick<CountedStock, 'quantity' | 'level'>,
): number | null {
  let parts = 0;
  if (sizes.countMethod === CountMethod.QUANTITY) {
    if (quantity === null) return null;
    parts = exact(quantity * sizes.fullSize * PARTS_PER_BASE_UNIT);
  }
  if (sizes.measuresOpenOne) {
    if (level === null) return null;
    parts = exact(parts + stockLevelParts(level, sizes.fullSize));
  }
  return parts;
}

export function storageStockParts(
  sizes: GuideSizes,
  storageQuarters: number | null,
): number | null {
  if (storageQuarters === null) return null;
  return exact(storageQuarters * sizes.storageUnitSize * QUARTER);
}

/** Counter plus storage. Null until both are counted. */
export function totalStockParts(
  sizes: GuideSizes,
  counted: CountedStock,
): number | null {
  const counter = counterStockParts(sizes, counted);
  const storage = storageStockParts(sizes, counted.storageQuarters);
  if (counter === null || storage === null) return null;
  return exact(counter + storage);
}

export interface IngredientUse {
  drinksSold: number;
  servings: number;
  /** From the recipe, for one serving. Null means "amount missing". */
  amountParts: number | null;
}

/** Null when a recipe has no amount for this ingredient yet. */
export function ingredientUseParts(uses: IngredientUse[]): number | null {
  let total = 0;
  for (const { drinksSold, servings, amountParts } of uses) {
    if (amountParts === null) return null;
    total = exact(total + exact(drinksSold * servings * amountParts));
  }
  return total;
}

/** What should be left. Below zero is kept: it shows that something is wrong. */
export function expectedStockParts({
  startingParts,
  newStockParts,
  wastageParts,
  usedParts,
}: {
  startingParts: number | null;
  newStockParts: number;
  wastageParts: number;
  usedParts: number | null;
}): number | null {
  if (startingParts === null || usedParts === null) return null;
  return exact(
    exact(startingParts + newStockParts) - exact(wastageParts + usedParts),
  );
}

/** Above zero is more than expected, below zero is short. */
export function stockGapParts(
  totalParts: number | null,
  expectedParts: number | null,
): number | null {
  if (totalParts === null || expectedParts === null) return null;
  return exact(totalParts - expectedParts);
}

export function quarterOfFullParts(sizes: GuideSizes): number {
  return exact(sizes.fullSize * QUARTER);
}

/** `limitParts` is where a reason starts to be asked, for short and for over. */
export function gapNeedsReason(
  gapParts: number | null,
  limitParts: number,
  mayBeTooHigh = false,
): boolean {
  return (
    gapParts !== null &&
    gapParts !== 0 &&
    !mayBeTooHigh &&
    Math.abs(gapParts) >= limitParts
  );
}

export interface StockChanges {
  startingParts: number | null;
  /** The storage answer of the count at the starting point. */
  storageQuarters: number | null;
  newStockParts: number;
  wastageParts: number;
  uses: IngredientUse[];
  /** A drink was sold whose ingredients are not listed yet. */
  soldDrinkWithoutList: boolean;
}

export interface StockSuggestion {
  status: 'SUGGESTED';
  /** The exact number for the record. It can be below zero. */
  expectedParts: number;
  belowZero: boolean;
  /** What to show. The nearest answers, so they need not add up exactly. */
  quantity: number | null;
  level: StockLevel | null;
  storageQuarters: number;
  /** The exact amount behind the counter answer, never below zero. */
  counterParts: number;
  mayBeTooHigh: boolean;
}

export interface NoStockSuggestion {
  status: 'NONE';
  reason: 'SIZE_MISSING' | 'AMOUNT_MISSING' | 'NO_STARTING_POINT';
}

export function suggestStock(
  item: SizedItem,
  changes: StockChanges,
): StockSuggestion | NoStockSuggestion {
  const sizes = guideSizes(item);
  if (sizes === null || item.baseUnit === null) {
    return { status: 'NONE', reason: 'SIZE_MISSING' };
  }
  const usedParts = ingredientUseParts(changes.uses);
  if (usedParts === null) return { status: 'NONE', reason: 'AMOUNT_MISSING' };
  const expectedParts = expectedStockParts({ ...changes, usedParts });
  if (expectedParts === null || changes.storageQuarters === null) {
    return { status: 'NONE', reason: 'NO_STARTING_POINT' };
  }

  const split = splitStock(
    sizes,
    Math.max(0, expectedParts),
    changes.storageQuarters,
  );
  return {
    status: 'SUGGESTED',
    expectedParts,
    belowZero: expectedParts < 0,
    ...nearestCounterAnswer(sizes, split.counterParts),
    ...split,
    mayBeTooHigh: changes.soldDrinkWithoutList,
  };
}

/**
 * Storage stays as it was last counted. Packs leave it when the counter would
 * go below zero, and go into it when more than one would be open.
 */
function splitStock(
  sizes: GuideSizes,
  totalParts: number,
  lastStorageQuarters: number,
): { storageQuarters: number; counterParts: number } {
  const quarterParts = sizes.storageUnitSize * QUARTER;
  const packParts = quarterParts * 4;
  let storageQuarters = lastStorageQuarters;
  const counter = () => exact(totalParts - storageQuarters * quarterParts);

  if (counter() < 0) {
    const packs = Math.ceil(-counter() / packParts);
    storageQuarters = Math.max(0, storageQuarters - packs * 4);
  }
  const over = counter() - sizes.fullSize * PARTS_PER_BASE_UNIT;
  if (sizes.countMethod === CountMethod.LEVEL && over > 0) {
    const packs = Math.ceil(over / packParts);
    storageQuarters +=
      packs * packParts <= counter()
        ? packs * 4
        : Math.min(
            Math.ceil(over / quarterParts),
            Math.floor(counter() / quarterParts),
          );
  }
  return { storageQuarters, counterParts: counter() };
}

function nearestCounterAnswer(
  { countMethod, measuresOpenOne, fullSize }: GuideSizes,
  counterParts: number,
): Pick<StockSuggestion, 'quantity' | 'level'> {
  if (countMethod === CountMethod.LEVEL) {
    return { quantity: null, level: nearestStockLevel(counterParts, fullSize) };
  }
  const fullParts = fullSize * PARTS_PER_BASE_UNIT;
  if (!measuresOpenOne) {
    return { quantity: Math.round(counterParts / fullParts), level: null };
  }
  return {
    quantity: Math.floor(counterParts / fullParts),
    level: nearestStockLevel(counterParts % fullParts, fullSize),
  };
}

/**
 * The next starting point after "Looks right": the exact amount behind the
 * suggestion, not the level it was shown as, plus the storage that staff
 * counted. After a changed answer, start from `totalStockParts` instead.
 */
export function carriedForwardParts(
  sizes: GuideSizes,
  suggestion: StockSuggestion,
  storageQuarters: number,
): number {
  return exact(
    suggestion.counterParts + storageStockParts(sizes, storageQuarters)!,
  );
}

/** A target as it is stored: a number for counted items, else a level. */
export interface StockTarget {
  parQty: number | null;
  parLevel: StockLevel | null;
}

export function targetStockParts(
  sizes: GuideSizes,
  { parQty, parLevel }: StockTarget,
): number | null {
  if (sizes.countMethod === CountMethod.LEVEL) {
    return parLevel === null
      ? null
      : stockLevelParts(parLevel, sizes.fullSize);
  }
  return parQty === null
    ? null
    : exact(parQty * sizes.fullSize * PARTS_PER_BASE_UNIT);
}

export interface RestockNeed {
  counterParts: number;
  storageParts: number;
  totalParts: number;
  targetParts: number | null;
  belowTarget: boolean;
  /** The counter is below the target and storage has some. */
  refill: boolean;
  /** Counter and storage together cannot reach the target, or storage is low. */
  buy: boolean;
}

/** Null for a half count, and while a size is missing. */
export function restockNeed(
  item: SizedItem,
  counted: CountedStock,
  target: StockTarget | null,
): RestockNeed | null {
  const sizes = guideSizes(item);
  if (sizes === null) return null;
  const counterParts = counterStockParts(sizes, counted);
  const storageParts = storageStockParts(sizes, counted.storageQuarters);
  if (counterParts === null || storageParts === null) return null;

  const totalParts = exact(counterParts + storageParts);
  const targetParts = target && targetStockParts(sizes, target);
  const belowTarget = targetParts !== null && totalParts < targetParts;
  return {
    counterParts,
    storageParts,
    totalParts,
    targetParts,
    belowTarget,
    refill:
      targetParts !== null && counterParts < targetParts && storageParts > 0,
    buy: belowTarget || storageIsLow(item, counted.storageQuarters),
  };
}

/** Below the owner's "buy more" limit. Needs no sizes. */
export function storageIsLow(
  { buyWhenStorageBelow }: Pick<SizedItem, 'buyWhenStorageBelow'>,
  storageQuarters: number | null,
): boolean {
  return (
    buyWhenStorageBelow !== null &&
    storageQuarters !== null &&
    storageQuarters < buyWhenStorageBelow * 4
  );
}
