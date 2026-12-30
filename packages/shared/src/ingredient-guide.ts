import type { CounterStock, SuggestionResponse } from './closing-suggestions.js';
import type { StockLevel } from './domain.js';
import {
  missingSizes,
  type SizedItem,
  sizeOfOne,
  StockBaseUnit,
} from './item-sizes.js';
import { MAX_DATABASE_INTEGER } from './limits.js';
import {
  ingredientsUsed,
  type RecipeItem,
  recipeUnit,
  type RecipeVersion,
  type SoldLine,
  type UsedIngredient,
} from './recipes.js';
import {
  type GuideSizes,
  ingredientUseParts,
  levelStepParts,
  PARTS_PER_BASE_UNIT,
  type SavedCount,
  sizesForCount,
  type StartingCount,
  startingStockParts,
  StockAmountTooLargeError,
  stockGapParts,
  type StockSuggestion,
  storageStockParts,
  suggestStock,
  toStockParts,
  totalStockParts,
} from './stock-guide.js';

/** The guide for ingredients, beside the real count (ADR 0038). */

export type GuideItem = SizedItem & { unit: string };

/** Why there is no expected amount. */
export type NoGuideReason =
  | 'SIZE_MISSING'
  | 'NOT_IN_RECIPE'
  | 'NO_STARTING_POINT'
  | 'AMOUNT_MISSING'
  | 'UNIT_CHANGED'
  | 'MOVEMENT_UNIT'
  | 'AMOUNT_TOO_LARGE';

export interface SoldDrink extends SoldLine {
  productName: string;
  versions: readonly RecipeVersion[];
  /** Of each other size of the drink, also of the sizes that are off. */
  otherSizes: readonly (readonly RecipeVersion[])[];
  /** On the day that is compared. Then its earlier sales took nothing either. */
  usesNoIngredientsNow: boolean;
}

export type DrinkUse = UsedIngredient & { productName: string };

/**
 * The ingredients of the sold drinks, by stock item. This is the one place that
 * decides which products make every expected amount "may be too high".
 */
export function ingredientsOfDrinks(
  drinks: readonly SoldDrink[],
  items: ReadonlyMap<string, RecipeItem>,
): { usesOf: Map<string, DrinkUse[]>; withoutList: string[] } {
  const usesOf = new Map<string, DrinkUse[]>();
  const withoutList = new Set<string>();
  for (const drink of drinks) {
    const { productName, versions, otherSizes, usesNoIngredientsNow, ...sold } = drink;
    const used = ingredientsUsed(sold, versions, otherSizes, items);
    if (used.status === 'USES_NO_INGREDIENTS') continue;
    if (used.status === 'NO_INGREDIENT_LIST') {
      if (!usesNoIngredientsNow) withoutList.add(productName);
      continue;
    }
    for (const ingredient of used.ingredients) {
      const uses = usesOf.get(ingredient.inventoryItemId) ?? [];
      uses.push({ ...ingredient, productName });
      usesOf.set(ingredient.inventoryItemId, uses);
    }
  }
  return { usesOf, withoutList: [...withoutList].sort() };
}

export interface GuideStart extends StartingCount {
  /** Drinks that made the exact amount behind `accepted` "may be too high". */
  drinks: string[];
}

export interface GuideMovement {
  /** A delivery. Otherwise wastage. */
  isNewStock: boolean;
  quantity: number;
  /** Null: in the unit of the item, one by one. */
  baseUnit: StockBaseUnit | null;
}

/** Everything about one item since its starting point. */
export interface GuideInput {
  isInRecipe: boolean;
  start: GuideStart | null;
  movements: GuideMovement[];
  uses: DrinkUse[];
  withoutList: string[];
  /** The answers of the count that is compared. Null when nobody counted it. */
  counted: ComparedCount | null;
}

/** With the exact amount behind an accepted suggestion, when there is one. */
export type ComparedCount = SavedCount & Partial<Pick<StartingCount, 'accepted'>>;

interface ExpectedAmount {
  startingParts: number;
  newStockParts: number;
  wastageParts: number;
  usedParts: number;
  /** Can be below zero: more was used than there was. */
  expectedParts: number;
  /** The nearest answers, and the exact amount behind the counter answer. */
  suggestion: Pick<
    StockSuggestion,
    'quantity' | 'level' | 'storageQuarters' | 'counterParts'
  >;
  reason: null;
}
type NoExpectedAmount = {
  [Key in Exclude<keyof ExpectedAmount, 'reason'>]: null;
} & { reason: NoGuideReason };

export type IngredientLine = (ExpectedAmount | NoExpectedAmount) & {
  /** Why the amount is not known, or may be too high. */
  drinks: string[];
  countedParts: number | null;
  /** Null when there is nothing to compare. */
  isGap: boolean | null;
  /**
   * The exact counter amount for the next start. Null after a gap: the next day
   * then starts from the answer of staff.
   */
  carriedCounterParts: number | null;
};

/** What should be left of one ingredient, compared with one count. */
export function ingredientLine(
  item: GuideItem,
  input: GuideInput,
): IngredientLine {
  const { counted } = input;
  const countedParts = counted && countedPartsOf(item, counted);
  const { drinks, ...expected } = expectedAmount(item, input);
  const gap = stockGapParts(countedParts, expected.expectedParts);
  if (gap === null) {
    return { ...expected, drinks, countedParts, isGap: null, carriedCounterParts: null };
  }

  const sizes = sizesForCount(item, counted!)!;
  const isGap = Math.abs(gap) >= smallestGapParts(sizes, counted!);
  // An accepted amount goes on as it is, also when a sale was cancelled since.
  const amountNow = acceptedFits(item, counted!)
    ? countedParts!
    : Math.max(0, expected.expectedParts!);
  return {
    ...expected,
    drinks,
    countedParts,
    isGap,
    carriedCounterParts: isGap
      ? null
      : amountNow - storageStockParts(sizes, counted!.storageQuarters)!,
  };
}

/** After a change of size, only the answer that staff saw means something. */
const acceptedFits = (
  item: SizedItem,
  { accepted }: Pick<ComparedCount, 'accepted'>,
): boolean => accepted != null && accepted.fullSize === (item.fullSize ?? 1);

/** Read with today's sizes: a full one stays a full one. */
function partsOf(item: SizedItem, counted: SavedCount): number | null {
  const sizes = sizesForCount(item, counted);
  return sizes && totalStockParts(sizes, counted);
}

function countedPartsOf(item: SizedItem, counted: ComparedCount): number | null {
  const { accepted = null } = counted;
  try {
    return partsOf(item, counted) === null
      ? null
      : startingStockParts(item, { ...counted, accepted });
  } catch (error) {
    if (!(error instanceof StockAmountTooLargeError)) throw error;
    return null;
  }
}

/** A smaller difference is only how exact people can answer. */
function smallestGapParts(
  { fullSize, measuresOpenOne, storageByPack, storageUnitSize }: GuideSizes,
  { level }: SavedCount,
): number {
  const counterStep =
    measuresOpenOne && level !== null
      ? levelStepParts(level, fullSize)
      : fullSize * PARTS_PER_BASE_UNIT;
  // A case with one carton taken out has no exact answer in quarters.
  const storageStep =
    storageByPack && storageUnitSize > fullSize
      ? (storageUnitSize * PARTS_PER_BASE_UNIT) / 4
      : 0;
  return Math.max(counterStep, storageStep);
}

function expectedAmount(
  item: GuideItem,
  { isInRecipe, start, movements, uses, withoutList }: GuideInput,
): (ExpectedAmount | NoExpectedAmount) & { drinks: string[] } {
  if (missingSizes(item).length > 0) return noNumber('SIZE_MISSING');
  if (!isInRecipe) return noNumber('NOT_IN_RECIPE');
  if (start === null) return noNumber('NO_STARTING_POINT');
  const unknown = uses.filter(({ amountParts }) => amountParts === null);
  if (unknown.length > 0) {
    return noNumber(
      unknown.some(({ reason }) => reason === 'AMOUNT_MISSING')
        ? 'AMOUNT_MISSING'
        : 'UNIT_CHANGED',
      namesOf(unknown.map(({ productName }) => productName)),
    );
  }

  try {
    const added = { newStockParts: 0, wastageParts: 0 };
    for (const movement of movements) {
      const parts = movementParts(item, movement);
      if (parts === null) return noNumber('MOVEMENT_UNIT');
      added[movement.isNewStock ? 'newStockParts' : 'wastageParts'] += parts;
    }
    // The item is counted in another way now, so the old answers say nothing.
    if (partsOf(item, start) === null) return noNumber('NO_STARTING_POINT');
    const answer = suggestStock(item, {
      start,
      ...added,
      uses,
      soldDrinkWithoutList: withoutList.length > 0,
    });
    if (answer.status === 'NONE') return noNumber(answer.reason);
    const { quantity, level, storageQuarters, counterParts, expectedParts } =
      answer;
    if (Math.max(quantity ?? 0, storageQuarters) > MAX_DATABASE_INTEGER) {
      return noNumber('AMOUNT_TOO_LARGE');
    }
    return {
      startingParts: startingStockParts(item, start)!,
      ...added,
      usedParts: ingredientUseParts(uses)!,
      expectedParts,
      suggestion: { quantity, level, storageQuarters, counterParts },
      reason: null,
      drinks: namesOf([...withoutList, ...(acceptedFits(item, start) ? start.drinks : [])]),
    };
  } catch (error) {
    if (!(error instanceof StockAmountTooLargeError)) throw error;
    return noNumber('AMOUNT_TOO_LARGE');
  }
}

const namesOf = (names: string[]) => [...new Set(names)].sort();

/** Null when the entry is in a unit that the item does not have. */
function movementParts(
  item: GuideItem,
  { quantity, baseUnit }: GuideMovement,
): number | null {
  if (baseUnit !== null) {
    return baseUnit === recipeUnit(item) ? toStockParts(quantity) : null;
  }
  const one =
    item.baseUnit === null || isInBaseUnit(item) ? 1 : sizeOfOne(item);
  return one === null ? null : toStockParts(quantity * one);
}

function isInBaseUnit({ unit, baseUnit }: GuideItem): boolean {
  return (
    (baseUnit === StockBaseUnit.ML && /^(mls?|millilit(er|re)s?)$/i.test(unit)) ||
    (baseUnit === StockBaseUnit.G && /^(g|grams?)$/i.test(unit))
  );
}

function noNumber(
  reason: NoGuideReason,
  drinks: string[] = [],
): NoExpectedAmount & { drinks: string[] } {
  return {
    startingParts: null,
    newStockParts: null,
    wastageParts: null,
    usedParts: null,
    expectedParts: null,
    suggestion: null,
    reason,
    drinks,
  };
}

/** The sizes that the amounts of one line were worked out with. */
export interface GuideLineSizes {
  /** The word of the owner: bottle, bag, pcs. */
  unit: string;
  baseUnit: StockBaseUnit | null;
  fullSize: number | null;
  packName: string | null;
  packSize: number | null;
}

export interface GuideAnswers {
  /** Null for an item without a size: its two places cannot be added up. */
  parts: number | null;
  quantity: number | null;
  /** How full the open one is. */
  level: StockLevel | null;
  storageQuarters: number;
  /** The unit of `storageQuarters`: a pack, or one of what is counted. */
  storageByPack: boolean;
}

/** One ingredient on one closed day. Null fields: there was nothing to compare. */
export interface GuideDayResult extends GuideLineSizes {
  businessDate: string;
  gapParts: number | null;
  isGap: boolean | null;
  mayBeTooHigh: boolean;
  /** Null: staff saw no suggestion, or nobody answered the counter. */
  suggestionResponse?: SuggestionResponse | null;
}

/** Kept with the count, so a later recipe or size does not change it. */
export interface SuggestedAtClosing {
  response: SuggestionResponse;
  /**
   * What the app suggested when the count was saved. Null when it could not be
   * worked out at that moment.
   */
  suggestion: CounterStock | null;
  /** The counter answer that staff saved. */
  saved: CounterStock;
}

export interface IngredientGuideRow extends GuideLineSizes {
  inventoryItemId: string;
  itemName: string;
  expected: (GuideAnswers & { parts: number }) | null;
  reason: NoGuideReason | null;
  /** The number may be too high because of these, or is missing because of them. */
  drinks: string[];
  /** Null unless every place was counted. */
  counted: GuideAnswers | null;
  state: 'COUNTED' | 'HALF_COUNTED' | 'NOT_COUNTED';
  /** The place without an answer, for a half counted item. */
  missingPlace: 'COUNTER' | 'STORAGE' | null;
  /** What staff did with the suggestion at closing. Null when they saw none. */
  suggested?: SuggestedAtClosing | null;
  gapParts: number | null;
  isGap: boolean | null;
  /** The day of the full count that the number starts from. */
  startedOn: string | null;
  /** What the opening count of the day differed from the night before. */
  openingGapParts: number | null;
  openingIsGap: boolean | null;
  /** The closed days up to this one that have a line for the item, oldest first. */
  recent: GuideDayResult[];
}

export type GuideDayState =
  | 'SAVED'
  /** The day was closed before the guide existed. */
  | 'BEFORE_GUIDE'
  /** Saving failed. The day itself was closed. */
  | 'NOT_SAVED';

/** `GET /inventory/ingredient-guide` */
export interface IngredientGuideReport {
  businessDate: string;
  state: GuideDayState | 'NO_DAY' | 'DAY_OPEN';
  rows: IngredientGuideRow[];
  /** The last closed days up to this one, oldest first. */
  days: { businessDate: string; state: GuideDayState }[];
}
