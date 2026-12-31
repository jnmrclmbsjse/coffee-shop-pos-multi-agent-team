import { CountMethod, StockLevel } from './domain.js';
import {
  missingSizes,
  StockBaseUnit,
  type SizedItem,
  type StockItemSizes,
} from './item-sizes.js';
import { STORAGE_QUARTERS_PER_UNIT } from './stock.js';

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

export class StockAmountTooLargeError extends RangeError {}
/** A mistake in the caller: every stored amount is a whole number of parts. */
export class StockAmountNotExactError extends RangeError {}

function exact(parts: number): number {
  if (Math.abs(parts) > Number.MAX_SAFE_INTEGER) {
    throw new StockAmountTooLargeError('This stock amount is too large');
  }
  if (!Number.isInteger(parts)) {
    throw new StockAmountNotExactError('This stock amount is not exact');
  }
  return parts;
}

/** Base units as parts. Takes whole units and tenths. */
export function toStockParts(baseUnits: number): number {
  const tenths = Math.round(baseUnits * 10);
  if (tenths / 10 !== baseUnits) {
    throw new StockAmountNotExactError('A stock amount has at most one decimal');
  }
  return exact(tenths * (PARTS_PER_BASE_UNIT / 10));
}

/** Parts as pieces, for items that are compared with sales. */
export function stockPieces(parts: number | null): number | null {
  return parts === null ? null : parts / PARTS_PER_BASE_UNIT;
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

const LEVELS_IN_ORDER = Object.values(LEVEL_PARTS).sort((a, b) => a - b);

/**
 * How far off an answer can be: to the level next to it, and the farther one of
 * the two. Two-thirds and three-quarters are hard to tell apart by eye.
 */
function levelStepParts(level: StockLevel, fullSize: number): number {
  const at = LEVELS_IN_ORDER.indexOf(LEVEL_PARTS[level]);
  const neighbours = [LEVELS_IN_ORDER[at - 1], LEVELS_IN_ORDER[at + 1]];
  const step = Math.max(
    ...neighbours.flatMap((parts) =>
      parts === undefined ? [] : [Math.abs(parts - LEVEL_PARTS[level])],
    ),
  );
  return exact(step * fullSize);
}

/** A smaller difference at the counter is only how exact people can answer. */
export function counterStepParts(
  { fullSize, measuresOpenOne }: GuideSizes,
  level: StockLevel | null,
): number {
  return measuresOpenOne && level !== null
    ? levelStepParts(level, fullSize)
    : exact(fullSize * PARTS_PER_BASE_UNIT);
}

/** Higher as an answer that staff can choose, not as an exact amount. */
export function isHigherAnswer(
  one: Pick<CountedStock, 'quantity' | 'level'>,
  other: Pick<CountedStock, 'quantity' | 'level'>,
): boolean {
  const ones = (one.quantity ?? 0) - (other.quantity ?? 0);
  if (ones !== 0) return ones > 0;
  return (
    LEVEL_PARTS[one.level ?? StockLevel.EMPTY] >
    LEVEL_PARTS[other.level ?? StockLevel.EMPTY]
  );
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

/** The answers as they were saved, with what the count screen asked for. */
export interface SavedCount extends CountedStock {
  storageByPack: boolean;
  openOneMeasured: boolean;
}

/**
 * Today's sizes, with storage read in the unit it was counted in. 100 pieces
 * stay 100 pieces after a switch to packs, and a full one stays a full one.
 */
export function sizesForCount(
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

/** The sizes that are saved on a count line. */
export type CountedSizes = Omit<StockItemSizes, 'buyWhenStorageBelow'>;

export interface SavedCountLine extends CountedStock {
  /** Null on a line from before sizes were saved. */
  sizes: CountedSizes | null;
}

const ONE_BY_ONE: Readonly<GuideSizes> = {
  countMethod: CountMethod.QUANTITY,
  measuresOpenOne: false,
  fullSize: 1,
  storageByPack: false,
  storageUnitSize: 1,
};

/**
 * How to read a saved line, never with today's sizes. Before sizes were saved,
 * a counted item was counted one by one in both places.
 */
export function savedLineSizes({
  quantity,
  level,
  sizes,
}: SavedCountLine): GuideSizes | null {
  if (sizes === null) return ONE_BY_ONE;
  return guideSizes({
    ...sizes,
    buyWhenStorageBelow: null,
    countMethod:
      quantity === null && level !== null
        ? CountMethod.LEVEL
        : CountMethod.QUANTITY,
  });
}

/** Counter plus storage of a saved line. Null until both are counted. */
export function savedLineParts(line: SavedCountLine): number | null {
  const sizes = savedLineSizes(line);
  return sizes && totalStockParts(sizes, line);
}

/** The same total as a number of what staff count: cups, bags, cartons. */
export function savedLineCount(line: SavedCountLine): number | null {
  const sizes = savedLineSizes(line);
  const parts = sizes && totalStockParts(sizes, line);
  return parts === null
    ? null
    : parts / (sizes!.fullSize * PARTS_PER_BASE_UNIT);
}

export interface IngredientUse {
  drinksSold: number;
  servings: number;
  /** From the recipe, for one serving. Null means "amount missing". */
  amountParts: number | null;
  /** More or less than the recipe, for each one sold: coffee shots. */
  changeParts?: number;
}

/** Null when a recipe has no amount for this ingredient yet. */
export function ingredientUseParts(uses: IngredientUse[]): number | null {
  let total = 0;
  for (const { drinksSold, servings, amountParts, changeParts = 0 } of uses) {
    if (amountParts === null) return null;
    // One less shot of a drink with half a shot cannot give beans back.
    const partsPerSale = Math.max(0, servings * amountParts + changeParts);
    total = exact(total + exact(drinksSold * partsPerSale));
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
    if (!(error instanceof StockAmountTooLargeError)) throw error;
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

/** Whole packs or single items to buy. To take from storage, also part packs. */
export interface StockAmount {
  quantity: number;
  unit: 'PACK' | 'ITEM';
}

export interface RestockNeed {
  status: 'KNOWN';
  counterParts: number;
  storageParts: number;
  totalParts: number;
  targetParts: number | null;
  belowTarget: boolean;
  /** Why the storage limit cannot be checked, so there may be more to buy. */
  reason: NoRestockReason | null;
  /**
   * What to take from storage: the counter is below the target and storage has
   * some. For a how-full item only when the open one is empty: nobody tops up a
   * half bag. In packs, or in what the counter counts.
   */
  refill: StockAmount | null;
  /** Counter and storage together cannot reach the target, or storage is low. */
  buy: StockAmount | null;
}

export type NoRestockReason = NoStockAnswer<
  'HALF_COUNTED' | 'OPEN_ONE_NOT_ASKED'
>['reason'];

export interface NoRestockNeed {
  status: 'NONE';
  /** OPEN_ONE_NOT_ASKED: the owner turned that question on after the count. */
  reason: NoRestockReason;
  /** The owner's storage limit needs no total, so it still counts. */
  buy: StockAmount | null;
}

/** What the counter alone tells when the total is not known. Needs no size. */
export interface CounterAnswer {
  status: 'COUNTER_ONLY';
  counterEmpty: boolean;
  /** Set when there may be more to buy than `buy` says. */
  reason: NoRestockReason | null;
  refill: StockAmount | null;
  /** No quantity: nothing is left, and how much to buy is not known. */
  buy: BuyAmount | null;
}

export interface BuyAmount extends Omit<StockAmount, 'quantity'> {
  quantity: number | null;
}

export type RestockAnswer = RestockNeed | CounterAnswer | NoRestockNeed;

export function restockNeed(
  sizedItem: SizedItem,
  counted: SavedCount,
  target: StockTarget | null,
): RestockAnswer {
  const item = inWholeItems(sizedItem, counted);
  const answer = forOneItem(() => knownRestockNeed(item, counted, target));
  if (answer.status === 'KNOWN') return answer;
  const shortage = forOneItem(() => ({
    status: 'KNOWN' as const,
    buy: storageShortage(item, counted),
  }));
  const buy = shortage.status === 'KNOWN' ? shortage.buy : null;
  const { reason } = answer;
  return (
    (reason !== 'AMOUNT_TOO_LARGE' &&
      counterAnswer(item, counted, target, buy, reason)) || {
      status: 'NONE',
      reason,
      buy,
    }
  );
}

/**
 * Counter, storage and target are all in cartons: what one holds is not needed.
 * The parts are then parts of a carton. A pack in ml cannot be used with them.
 */
function inWholeItems(
  item: SizedItem,
  { storageByPack }: Pick<SavedCount, 'storageByPack'>,
): SizedItem {
  return item.countMethod === CountMethod.QUANTITY &&
    !storageByPack &&
    missingSizes(item).includes('FULL_SIZE')
    ? { ...item, baseUnit: StockBaseUnit.PIECE, fullSize: 1, packSize: null }
    : item;
}

/** Null when the counter is between empty and the target, or has no target. */
function counterAnswer(
  item: SizedItem,
  counted: SavedCount,
  target: StockTarget | null,
  shortage: StockAmount | null,
  reason: NoRestockReason,
): RestockAnswer | null {
  const { quantity, level, storageQuarters } = counted;
  const isLevel = item.countMethod === CountMethod.LEVEL;
  const goal = isLevel
    ? target?.parLevel && LEVEL_PARTS[target.parLevel]
    : target?.parQty;
  const atCounter = isLevel ? level && LEVEL_PARTS[level] : quantity;
  if (goal == null || atCounter == null) return null;
  const answer = { status: 'COUNTER_ONLY' as const, reason: null, refill: null };
  if (atCounter >= goal) {
    const limitReason = limitNotChecked(item, counted);
    return limitReason
      ? { status: 'NONE', reason: limitReason, buy: null }
      : { ...answer, counterEmpty: false, buy: shortage };
  }

  const mayHaveOpenOne =
    !isLevel && item.openOneMeasured && level !== StockLevel.EMPTY;
  if (atCounter > 0 || mayHaveOpenOne || storageQuarters === null) return null;
  if (storageQuarters === 0) {
    return shortage
      ? { ...answer, counterEmpty: true, reason, buy: shortage }
      : { ...answer, counterEmpty: true, buy: { quantity: null, unit: 'PACK' } };
  }
  const packs = storageQuarters / STORAGE_QUARTERS_PER_UNIT;
  return {
    ...answer,
    counterEmpty: true,
    reason,
    refill: { quantity: Math.min(1, packs), unit: 'PACK' },
    buy: shortage,
  };
}

function knownRestockNeed(
  item: SizedItem,
  counted: SavedCount,
  target: StockTarget | null,
): RestockNeed | NoStockAnswer<NoRestockReason> {
  const sizes = sizesForCount(item, counted);
  if (sizes === null) return { status: 'NONE', reason: 'SIZE_MISSING' };
  const counterParts = counterStockParts(sizes, counted);
  const storageParts = storageStockParts(sizes, counted.storageQuarters);
  if (counterParts === null || storageParts === null) {
    const onlyOpenOneMissing =
      storageParts !== null && counted.quantity !== null;
    return {
      status: 'NONE',
      reason:
        onlyOpenOneMissing && !counted.openOneMeasured
          ? 'OPEN_ONE_NOT_ASKED'
          : 'HALF_COUNTED',
    };
  }

  const totalParts = exact(counterParts + storageParts);
  const targetParts = target && targetStockParts(sizes, target);
  const belowTarget = targetParts !== null && totalParts < targetParts;
  const isLevel = item.countMethod === CountMethod.LEVEL;
  const needsRefill =
    targetParts !== null &&
    counterParts < targetParts &&
    storageParts > 0 &&
    (!isLevel || counterParts === 0);

  const inStorage = counted.storageQuarters! / STORAGE_QUARTERS_PER_UNIT;
  const refill = needsRefill
    ? refillAmount(sizes, inStorage, targetParts - counterParts)
    : null;

  // Not rounded here: only the amount to buy is, or it can be a pack too many.
  const today = guideSizes(item);
  const limitParts =
    today && item.buyWhenStorageBelow !== null
      ? exact(
          item.buyWhenStorageBelow * today.storageUnitSize * PARTS_PER_BASE_UNIT,
        )
      : 0;
  const missingParts = Math.max(
    0,
    belowTarget ? targetParts - totalParts : 0,
    limitParts - storageParts,
  );
  const buy = amountToBuy(item, sizes, missingParts);

  return {
    status: 'KNOWN',
    counterParts,
    storageParts,
    totalParts,
    targetParts,
    belowTarget,
    reason: limitNotChecked(item, counted),
    refill,
    buy,
  };
}

/** Whole packs, or whole items when it is not bought in packs. */
function amountToBuy(
  item: SizedItem,
  { fullSize }: GuideSizes,
  missingParts: number,
): StockAmount | null {
  if (missingParts <= 0) return null;
  const size = item.packSize ?? fullSize;
  return {
    quantity: Math.ceil(missingParts / (size * PARTS_PER_BASE_UNIT)),
    unit: item.packSize === null ? 'ITEM' : 'PACK',
  };
}

/** The two places, as they should be. Never below zero. */
export interface StockPlaces {
  counterParts: number;
  storageParts: number;
}

export interface ExpectedPlaces extends StockPlaces {
  /** What of it has just left storage, because the counter ran out. */
  openedParts: number;
}

export interface PlaceChanges {
  newStockParts: number;
  wastageParts: number;
  usedParts: number;
}

/** Null while a size is missing, or for an amount that is too large. */
function known<Places>(work: () => Places | null): Places | null {
  const answer = forOneItem(() => {
    const places = work();
    return places && { status: 'KNOWN' as const, places };
  });
  return answer?.status === 'KNOWN' ? answer.places : null;
}

/**
 * New stock goes to storage. Sales and wastage come from the counter, and whole
 * packs leave storage when it runs out.
 */
export function placesAfter(
  item: SizedItem,
  start: StockPlaces,
  { newStockParts, wastageParts, usedParts }: PlaceChanges,
): ExpectedPlaces | null {
  return known(() => {
    const sizes = guideSizes(item);
    if (sizes === null) return null;
    const packParts = sizes.storageUnitSize * PARTS_PER_BASE_UNIT;
    const storageParts = exact(start.storageParts + newStockParts);
    const counterParts = exact(
      start.counterParts - exact(wastageParts + usedParts),
    );
    const packs = Math.max(0, Math.ceil(-counterParts / packParts));
    const openedParts = Math.min(storageParts, exact(packs * packParts));
    return {
      counterParts: Math.max(0, counterParts + openedParts),
      storageParts: storageParts - openedParts,
      openedParts,
    };
  });
}

/**
 * A count, with what is expected at that moment for a place that staff left out
 * (ADR 0041). More at the counter than expected came out of storage, unless it is
 * only how exact people can answer. Less in storage than expected went to the
 * counter, for items that staff fill up. A pack that was only just opened by the
 * recipes can still be closed: the place that staff counted shows it.
 */
export function completedCount(
  item: SizedItem,
  counted: SavedCount,
  expected: ExpectedPlaces,
): StockPlaces | null {
  return known(() => {
    const sizes = sizesForCount(item, counted);
    if (sizes === null) return null;
    const { quantity, level, storageQuarters } = counted;
    const fullParts = exact(sizes.fullSize * PARTS_PER_BASE_UNIT);
    const onlyOpenOneMissing =
      quantity !== null && sizes.measuresOpenOne && level === null;
    const counter = onlyOpenOneMissing
      ? exact(quantity * fullParts + (expected.counterParts % fullParts))
      : counterStockParts(sizes, counted);
    const storage = storageStockParts(sizes, storageQuarters);

    const packParts = sizes.storageUnitSize * PARTS_PER_BASE_UNIT;
    const notMovedParts =
      storage === null
        ? expected.counterParts - (counter ?? expected.counterParts)
        : storage - expected.storageParts;
    // The answer of the start and this one can each be an eighth of a full one off.
    const closedPacks = Math.floor((notMovedParts + fullParts / 4) / packParts);
    const closedParts = Math.min(
      expected.openedParts,
      Math.max(0, closedPacks) * packParts,
    );
    const filledUpParts =
      storage !== null && sizes.countMethod === CountMethod.QUANTITY
        ? Math.max(0, expected.storageParts - storage)
        : 0;
    const over = (counter ?? 0) - expected.counterParts;
    const refilledParts = over >= counterStepParts(sizes, level) ? over : 0;
    return {
      counterParts:
        counter ??
        Math.max(0, expected.counterParts - closedParts) + filledUpParts,
      storageParts:
        storage ??
        Math.max(0, expected.storageParts + closedParts - refilledParts),
    };
  });
}

export interface EstimatedStock extends StockPlaces {
  /** The storage that was last counted, with the new stock since then. */
  mostStorageParts: number;
}

export interface EstimatedNeed {
  belowTarget: boolean;
  buy: StockAmount | null;
  /** The storage limit of the owner can still ask for more. */
  storageLimitNotChecked: boolean;
}

/** If the newest count of an item has its storage, and if a count was missed since. */
export type StorageCounted = 'IN_LAST_COUNT' | 'BEFORE_MISSED_COUNT' | 'NO';

/**
 * What to buy when only the expected stock is known (ADR 0041). The total tells
 * about the target. The storage limit is checked when the most and the least that
 * can be in storage give the same answer. Null when nothing can be said.
 */
export function estimatedNeed(
  item: SizedItem,
  { counterParts, storageParts, mostStorageParts }: EstimatedStock,
  target: StockTarget | null,
  storageCounted: StorageCounted,
): EstimatedNeed | null {
  const answer = forOneItem(() => {
    const sizes = guideSizes(item);
    if (sizes === null) return null;
    const totalParts = exact(counterParts + storageParts);
    const targetParts = target && targetStockParts(sizes, target);
    const limitParts =
      item.buyWhenStorageBelow === null
        ? null
        : exact(
            item.buyWhenStorageBelow *
              sizes.storageUnitSize *
              PARTS_PER_BASE_UNIT,
          );
    const isLevel = sizes.countMethod === CountMethod.LEVEL;
    const mostStorage =
      storageCounted === 'NO'
        ? Math.min(totalParts, mostStorageParts)
        : storageParts;
    let leastStorage = mostStorage;
    if (storageCounted === 'NO') {
      // The open one is one full at most. Cartons can all be at the counter.
      leastStorage = isLevel
        ? totalParts - sizes.fullSize * PARTS_PER_BASE_UNIT
        : 0;
    } else if (storageCounted === 'BEFORE_MISSED_COUNT' && !isLevel) {
      // Staff fill the counter up to its target, and no record says so.
      leastStorage = Math.min(storageParts, totalParts - (targetParts ?? 0));
    }
    const isUnderLimit = limitParts !== null && mostStorage < limitParts;
    if (targetParts === null && !isUnderLimit) return null;
    return {
      status: 'ESTIMATED' as const,
      belowTarget: targetParts !== null && totalParts < targetParts,
      buy: amountToBuy(
        item,
        sizes,
        Math.max(
          (targetParts ?? 0) - totalParts,
          isUnderLimit ? limitParts - mostStorage : 0,
        ),
      ),
      storageLimitNotChecked:
        limitParts !== null && !isUnderLimit && leastStorage < limitParts,
    };
  });
  if (answer === null || answer.status === 'NONE') return null;
  const { belowTarget, buy, storageLimitNotChecked } = answer;
  return { belowTarget, buy, storageLimitNotChecked };
}

/**
 * Only what the counter needs: one carton, not the case it is in. Whole packs,
 * and everything that storage has, are said the way storage was counted.
 */
function refillAmount(
  { countMethod, fullSize, storageByPack, storageUnitSize }: GuideSizes,
  inStorage: number,
  missingParts: number,
): StockAmount {
  const unit = storageByPack ? 'PACK' : 'ITEM';
  if (countMethod === CountMethod.LEVEL) {
    return { quantity: Math.min(inStorage, 1), unit };
  }
  const inOneUnit = storageUnitSize / fullSize;
  if (Number.isInteger(inOneUnit)) {
    const items = Math.ceil(missingParts / (fullSize * PARTS_PER_BASE_UNIT));
    if (items < inStorage * inOneUnit && items % inOneUnit !== 0) {
      return { quantity: items, unit: 'ITEM' };
    }
  }
  const units = Math.ceil(missingParts / (storageUnitSize * PARTS_PER_BASE_UNIT));
  return { quantity: Math.min(inStorage, units), unit };
}

/** Why the owner's "buy more" limit cannot be compared with this count. */
function limitNotChecked(
  item: SizedItem,
  counted: Pick<SavedCount, 'storageQuarters' | 'storageByPack'>,
): 'HALF_COUNTED' | 'SIZE_MISSING' | null {
  if (item.buyWhenStorageBelow === null) return null;
  if (counted.storageQuarters === null) return 'HALF_COUNTED';
  // Sizes are needed only when storage was counted in the other unit.
  const isSameUnit =
    item.countMethod === CountMethod.LEVEL ||
    item.storageByPack === counted.storageByPack;
  return isSameUnit || (guideSizes(item) && sizesForCount(item, counted))
    ? null
    : 'SIZE_MISSING';
}

/** What is missing to reach the owner's limit, in today's storage unit. */
function storageShortage(
  item: SizedItem,
  counted: Pick<SavedCount, 'storageQuarters' | 'storageByPack'>,
): StockAmount | null {
  const limit = item.buyWhenStorageBelow;
  if (limit === null || limitNotChecked(item, counted)) return null;
  const isLevel = item.countMethod === CountMethod.LEVEL;
  const unit = isLevel || item.storageByPack ? 'PACK' : 'ITEM';
  const need = (quantity: number): StockAmount | null =>
    quantity > 0 ? { quantity: Math.ceil(quantity), unit } : null;
  const quarters = counted.storageQuarters!;
  if (isLevel || item.storageByPack === counted.storageByPack) {
    return need(limit - quarters / STORAGE_QUARTERS_PER_UNIT);
  }

  const stored = storageStockParts(sizesForCount(item, counted)!, quarters)!;
  const { storageUnitSize } = guideSizes(item)!;
  return need(limit - stored / (storageUnitSize * PARTS_PER_BASE_UNIT));
}

export function storageIsLow(
  item: SizedItem,
  counted: Pick<SavedCount, 'storageQuarters' | 'storageByPack'>,
): boolean {
  return storageShortage(item, counted) !== null;
}
