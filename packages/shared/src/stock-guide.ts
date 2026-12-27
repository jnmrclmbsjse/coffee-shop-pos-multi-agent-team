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

export class StockAmountError extends RangeError {}

function exact(parts: number): number {
  if (!Number.isSafeInteger(parts)) {
    throw new StockAmountError('This stock amount is too large or not exact');
  }
  return parts;
}

/** Base units as parts. Takes whole units and tenths. */
export function toStockParts(baseUnits: number): number {
  const tenths = Math.round(baseUnits * 10);
  if (tenths / 10 !== baseUnits) {
    throw new StockAmountError('A stock amount has at most one decimal');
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

/** The sizes to read a count with. Kept with a count, its total never changes. */
export interface GuideSizes {
  countMethod: CountMethod;
  measuresOpenOne: boolean;
  fullSize: number;
  storageByPack: boolean;
  /** What one unit of the storage answer holds: a pack, or the counted thing. */
  storageUnitSize: number;
}

/** Null while a size is missing. `missingSizes` says which. */
export function guideSizes(item: SizedItem): GuideSizes | null {
  if (missingSizes(item).length > 0) return null;
  const isLevel = item.countMethod === CountMethod.LEVEL;
  const fullSize = item.fullSize ?? 1;
  const storageByPack = isLevel || item.storageByPack;
  return {
    countMethod: item.countMethod,
    measuresOpenOne: isLevel || item.openOneMeasured,
    fullSize,
    storageByPack,
    storageUnitSize: storageByPack ? item.packSize! : fullSize,
  };
}

/** The answers for one item. Null means "not counted", which is not zero. */
export interface CountedStock {
  quantity: number | null;
  /** How full the open one is. */
  level: StockLevel | null;
  storageQuarters: number | null;
}

/** The answers as they were saved, with what one of the storage answer was. */
export interface SavedCount extends CountedStock {
  storageByPack: boolean;
}

/**
 * Today's sizes, with storage read in the unit it was counted in. 100 pieces
 * stay 100 pieces after a switch to packs, and a full one stays a full one.
 */
function sizesForCount(
  item: SizedItem,
  { storageByPack }: Pick<SavedCount, 'storageByPack'>,
): GuideSizes | null {
  return guideSizes({ ...item, storageByPack });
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

export interface StartingCount extends SavedCount {
  /**
   * After "Looks right": the exact amount behind the suggestion, and the size of
   * a full one at that time. Null after a changed answer.
   */
  accepted: { counterParts: number; fullSize: number } | null;
}

/**
 * What the next expected number starts from. An accepted suggestion keeps its
 * exact amount, so small sales still add up while the level looks the same.
 * After a change of size only the answer that staff saw still means something.
 */
export function startingStockParts(
  item: SizedItem,
  start: StartingCount,
): number | null {
  const sizes = sizesForCount(item, start);
  if (sizes === null) return null;
  const { accepted } = start;
  if (accepted === null || accepted.fullSize !== sizes.fullSize) {
    return totalStockParts(sizes, start);
  }
  const storage = storageStockParts(sizes, start.storageQuarters);
  return storage === null ? null : exact(accepted.counterParts + storage);
}

export interface StockChanges {
  /** The newest full count. Null when there is none. */
  start: StartingCount | null;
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
  /** In the unit that storage is counted in today. */
  storageQuarters: number;
  /** The exact amount behind the counter answer, never below zero. */
  counterParts: number;
  mayBeTooHigh: boolean;
}

export interface NoStockAnswer<Reason extends string> {
  status: 'NONE';
  reason: Reason | 'SIZE_MISSING' | 'AMOUNT_TOO_LARGE';
}

/** One item with an impossible amount gets a reason, and the list still loads. */
function forOneItem<Answer>(
  work: () => Answer,
): Answer | NoStockAnswer<never> {
  try {
    return work();
  } catch (error) {
    if (!(error instanceof StockAmountError)) throw error;
    return { status: 'NONE', reason: 'AMOUNT_TOO_LARGE' };
  }
}

export type SuggestionAnswer =
  | StockSuggestion
  | NoStockAnswer<'AMOUNT_MISSING' | 'NO_STARTING_POINT'>;

export function suggestStock(
  item: SizedItem,
  changes: StockChanges,
): SuggestionAnswer {
  return forOneItem((): SuggestionAnswer => {
    const { start } = changes;
    const sizes = guideSizes(item);
    const startSizes = start && sizesForCount(item, start);
    if (sizes === null || (start !== null && startSizes === null)) {
      return { status: 'NONE', reason: 'SIZE_MISSING' };
    }
    const usedParts = ingredientUseParts(changes.uses);
    if (usedParts === null) return { status: 'NONE', reason: 'AMOUNT_MISSING' };
    const storedParts =
      startSizes && storageStockParts(startSizes, start!.storageQuarters);
    const expectedParts = expectedStockParts({
      startingParts: start && startingStockParts(item, start),
      newStockParts: changes.newStockParts,
      wastageParts: changes.wastageParts,
      usedParts,
    });
    if (expectedParts === null || storedParts === null) {
      return { status: 'NONE', reason: 'NO_STARTING_POINT' };
    }

    const split = splitStock(sizes, {
      totalParts: Math.max(0, expectedParts),
      storedParts,
      newStockParts: changes.newStockParts,
    });
    return {
      status: 'SUGGESTED',
      expectedParts,
      belowZero: expectedParts < 0,
      ...nearestCounterAnswer(sizes, split.counterParts),
      ...split,
      mayBeTooHigh: changes.soldDrinkWithoutList,
    };
  });
}

/**
 * New stock goes to storage. Sales and wastage come from the counter first, and
 * whole packs leave storage when the counter cannot cover them. What does not
 * fit in the open one stays in storage, in quarter packs.
 */
function splitStock(
  sizes: GuideSizes,
  {
    totalParts,
    storedParts,
    newStockParts,
  }: { totalParts: number; storedParts: number; newStockParts: number },
): { storageQuarters: number; counterParts: number } {
  const quarterParts = sizes.storageUnitSize * QUARTER;
  const packParts = quarterParts * 4;
  let storageQuarters =
    storageAnswer(sizes, storedParts) +
    Math.floor(newStockParts / packParts) * 4;
  const counter = () => exact(totalParts - exact(storageQuarters * quarterParts));

  if (counter() < 0) {
    const packs = Math.ceil(-counter() / packParts);
    storageQuarters = Math.max(0, storageQuarters - packs * 4);
  }
  const over = counter() - sizes.fullSize * PARTS_PER_BASE_UNIT;
  if (sizes.countMethod === CountMethod.LEVEL && over > 0) {
    storageQuarters += Math.min(
      Math.ceil(over / quarterParts),
      Math.floor(counter() / quarterParts),
    );
  }
  return { storageQuarters, counterParts: counter() };
}

/** The largest storage answer staff can give today for this amount. */
function storageAnswer(sizes: GuideSizes, storedParts: number): number {
  const quarterParts = sizes.storageUnitSize * QUARTER;
  return sizes.storageByPack
    ? Math.floor(storedParts / quarterParts)
    : Math.floor(storedParts / (quarterParts * 4)) * 4;
}

function nearestCounterAnswer(
  { countMethod, measuresOpenOne, fullSize }: GuideSizes,
  counterParts: number,
): Pick<StockSuggestion, 'quantity' | 'level'> {
  if (countMethod === CountMethod.LEVEL) {
    return { quantity: null, level: nearestStockLevel(counterParts, fullSize) };
  }
  const fullParts = fullSize * PARTS_PER_BASE_UNIT;
  const quantity = Math.floor(counterParts / fullParts);
  const rest = counterParts % fullParts;
  if (measuresOpenOne) {
    return { quantity, level: nearestStockLevel(rest, fullSize) };
  }
  return { quantity: rest * 2 > fullParts ? quantity + 1 : quantity, level: null };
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
  status: 'KNOWN';
  counterParts: number;
  storageParts: number;
  totalParts: number;
  targetParts: number | null;
  belowTarget: boolean;
  /**
   * The counter is below the target and storage has some. For a how-full item
   * only when the open one is empty: nobody tops up a half bag.
   */
  refill: boolean;
  /** Counter and storage together cannot reach the target, or storage is low. */
  buy: boolean;
}

export type RestockAnswer = RestockNeed | NoStockAnswer<'HALF_COUNTED'>;

export function restockNeed(
  item: SizedItem,
  counted: SavedCount,
  target: StockTarget | null,
): RestockAnswer {
  return forOneItem((): RestockAnswer => {
    const sizes = sizesForCount(item, counted);
    if (sizes === null) return { status: 'NONE', reason: 'SIZE_MISSING' };
    const counterParts = counterStockParts(sizes, counted);
    const storageParts = storageStockParts(sizes, counted.storageQuarters);
    if (counterParts === null || storageParts === null) {
      return { status: 'NONE', reason: 'HALF_COUNTED' };
    }

    const totalParts = exact(counterParts + storageParts);
    const targetParts = target && targetStockParts(sizes, target);
    const belowTarget = targetParts !== null && totalParts < targetParts;
    return {
      status: 'KNOWN',
      counterParts,
      storageParts,
      totalParts,
      targetParts,
      belowTarget,
      refill:
        targetParts !== null &&
        counterParts < targetParts &&
        storageParts > 0 &&
        (item.countMethod !== CountMethod.LEVEL || counterParts === 0),
      buy: belowTarget || storageIsLow(item, counted),
    };
  });
}

/**
 * Below the owner's "buy more" limit, which is in today's storage unit. Needs
 * sizes only when storage was counted in the other unit; false without them.
 */
export function storageIsLow(
  item: SizedItem,
  counted: Pick<SavedCount, 'storageQuarters' | 'storageByPack'>,
): boolean {
  const limit = item.buyWhenStorageBelow;
  if (limit === null || counted.storageQuarters === null) return false;
  const sameUnit =
    item.countMethod === CountMethod.LEVEL ||
    item.storageByPack === counted.storageByPack;
  if (sameUnit) return counted.storageQuarters < limit * 4;

  const today = guideSizes(item);
  const then = sizesForCount(item, counted);
  if (today === null || then === null) return false;
  return (
    storageStockParts(then, counted.storageQuarters)! <
    storageStockParts(today, limit * 4)!
  );
}
