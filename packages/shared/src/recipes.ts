import { shiftIsoDate } from './alerts.js';
import { CountMethod } from './domain.js';
import {
  MAX_ITEM_SIZE,
  type MissingSize,
  missingSizes,
  type SizedItem,
  StockBaseUnit,
} from './item-sizes.js';
import {
  type IngredientUse,
  ingredientUseParts,
  PARTS_PER_BASE_UNIT,
  toStockParts,
} from './stock-guide.js';

export enum RecipeUse {
  AMOUNT = 'AMOUNT',
  NOT_USED = 'NOT_USED',
  /** The drink uses it, and nobody has measured how much yet. */
  AMOUNT_MISSING = 'AMOUNT_MISSING',
}

/** What one drink of a size uses of one stock item. */
export type RecipeAmount =
  | { use: RecipeUse.AMOUNT; amountParts: number; unit: StockBaseUnit }
  | { use: RecipeUse.NOT_USED | RecipeUse.AMOUNT_MISSING };

export type RecipeLine = RecipeAmount & { inventoryItemId: string };

/** The recipe of one size, from its first business date on. */
export interface RecipeVersion {
  startsOn: string;
  /** Counts the saves of the drink. The higher one is newer. */
  number: number;
  lines: RecipeLine[];
  /** The owner said so, for the whole product. An empty list alone says nothing. */
  usesNoIngredients: boolean;
}

export const RECIPE_AMOUNT_MESSAGE =
  'Enter a number from 0.1 to 1,000,000, with one decimal at most.';

/** The amount for one drink as parts, or null when it is not a valid amount. */
export function recipeAmountParts(amount: number): number | null {
  const oneDecimal = Math.round(amount * 10) / 10 === amount;
  return oneDecimal && amount > 0 && amount <= MAX_ITEM_SIZE
    ? toStockParts(amount)
    : null;
}

export function recipeAmount(amountParts: number): number {
  return amountParts / PARTS_PER_BASE_UNIT;
}

/** A counted item without sizes counts single pieces, as in the stock guide. */
export function recipeUnit(
  item: Pick<SizedItem, 'baseUnit' | 'countMethod'>,
): StockBaseUnit | null {
  if (item.baseUnit !== null) return item.baseUnit;
  return item.countMethod === CountMethod.QUANTITY ? StockBaseUnit.PIECE : null;
}

/** A stock item as the recipes see it. */
export interface RecipeItem {
  unit: StockBaseUnit | null;
  /** Compared with sales, or the cup or lid of a drink size. */
  isPackaging: boolean;
  missingSizes: MissingSize[];
}

export function recipeItem(item: SizedItem, isPackaging: boolean): RecipeItem {
  return { unit: recipeUnit(item), isPackaging, missingSizes: missingSizes(item) };
}

/** Why an item cannot be saved in a recipe. */
export function recipeItemProblem(
  item: RecipeItem,
): 'PACKAGING' | 'SIZE_MISSING' | null {
  if (item.isPackaging) return 'PACKAGING';
  return item.missingSizes.length > 0 ? 'SIZE_MISSING' : null;
}

/**
 * Null when the amount is not known. 35 g is not 35 ml, so after a change of
 * unit the amount must be entered again.
 */
export function usableAmountParts(
  line: RecipeAmount,
  item: Pick<RecipeItem, 'unit'>,
): number | null {
  return line.use === RecipeUse.AMOUNT && line.unit === item.unit
    ? line.amountParts
    : null;
}

/**
 * A recipe is for whole business days. So it starts after the newest day that
 * was opened, also when that day is already closed, and never before today.
 */
export function recipeStartDate({
  today,
  newestBusinessDate,
}: {
  today: string;
  newestBusinessDate: string | null;
}): string {
  if (newestBusinessDate === null) return today;
  const dayAfter = shiftIsoDate(newestBusinessDate, 1);
  return dayAfter > today ? dayAfter : today;
}

/** The recipe that was valid on a business date, whatever was saved later. */
export function recipeOn(
  versions: readonly RecipeVersion[],
  businessDate: string,
): RecipeVersion | null {
  let valid: RecipeVersion | null = null;
  for (const version of versions) {
    if (version.startsOn > businessDate) continue;
    if (valid === null || version.number > valid.number) valid = version;
  }
  return valid;
}

/**
 * The lines of one size. A size that was switched off while the recipe changed
 * does not know a newer ingredient, so its amount is missing. Only the newest
 * save of the drink counts: what it does not name was removed again.
 *
 * `otherSizes` must include sizes that are off now. One of them can hold the
 * newest save.
 */
export function completeLines(
  version: RecipeVersion,
  otherSizes: readonly RecipeVersion[],
): RecipeLine[] {
  // An empty list is "no ingredient list", which says more.
  if (version.lines.length === 0) return [];
  const named = new Set(version.lines.map((line) => line.inventoryItemId));
  const newest = Math.max(version.number, ...otherSizes.map(({ number }) => number));
  const later = otherSizes
    .filter(({ number }) => number === newest && number > version.number)
    .flatMap(({ lines }) => lines.map((line) => line.inventoryItemId))
    .filter((itemId) => !named.has(itemId));
  return [
    ...version.lines,
    ...[...new Set(later)].map((inventoryItemId) => ({
      inventoryItemId,
      use: RecipeUse.AMOUNT_MISSING as const,
    })),
  ];
}

export interface SoldLine {
  /** The date of the business day, not of the clock. */
  businessDate: string;
  quantity: number;
  /** Drinks handed over for each one sold, as saved with the sale. */
  servings: number;
}

/** Can go straight into the `uses` of the stock guide. */
export interface UsedIngredient extends IngredientUse {
  inventoryItemId: string;
  /** Null when the amount is not known. `reason` says why. */
  usedParts: number | null;
  reason: 'AMOUNT_MISSING' | 'UNIT_CHANGED' | null;
}

export type IngredientsUsed =
  | { status: 'LISTED'; ingredients: UsedIngredient[] }
  | { status: 'NO_INGREDIENT_LIST' }
  | { status: 'USES_NO_INGREDIENTS' };

function reasonUnknown(
  line: RecipeAmount,
  amountParts: number | null,
): UsedIngredient['reason'] {
  if (amountParts !== null) return null;
  return line.use === RecipeUse.AMOUNT ? 'UNIT_CHANGED' : 'AMOUNT_MISSING';
}

/**
 * The ingredients that one sold line used. Cups and lids are left out, because
 * the drink size subtracts them.
 *
 * `otherSizes` holds the versions of each other size of the drink, also of the
 * sizes that are off. They tell which ingredients this size does not know yet.
 */
export function ingredientsUsed(
  sold: SoldLine,
  versions: readonly RecipeVersion[],
  otherSizes: readonly (readonly RecipeVersion[])[],
  items: ReadonlyMap<string, RecipeItem>,
): IngredientsUsed {
  const recipe = recipeOn(versions, sold.businessDate);
  if (recipe?.usesNoIngredients) return { status: 'USES_NO_INGREDIENTS' };
  if (recipe === null || recipe.lines.length === 0) {
    return { status: 'NO_INGREDIENT_LIST' };
  }
  const others = otherSizes.flatMap(
    (size) => recipeOn(size, sold.businessDate) ?? [],
  );
  const ingredients = completeLines(recipe, others).flatMap((line): UsedIngredient[] => {
    const item = items.get(line.inventoryItemId);
    if (item === undefined) {
      throw new Error(`Stock item ${line.inventoryItemId} was not loaded`);
    }
    if (line.use === RecipeUse.NOT_USED || item.isPackaging) return [];
    const amountParts = usableAmountParts(line, item);
    const use: IngredientUse = {
      drinksSold: sold.quantity,
      servings: sold.servings,
      amountParts,
    };
    return [
      {
        inventoryItemId: line.inventoryItemId,
        ...use,
        usedParts: ingredientUseParts([use]),
        reason: reasonUnknown(line, amountParts),
      },
    ];
  });
  return { status: 'LISTED', ingredients };
}

/** `GET /recipes/products/:productId` */
export interface ProductRecipe {
  productId: string;
  productName: string;
  /** 0 before the first save. A save names the number it was based on. */
  number: number;
  saveId: string | null;
  /** When the newest recipe starts. Null before the first save. */
  startsOn: string | null;
  /** When a recipe starts that is saved now. */
  nextStartsOn: string;
  usesNoIngredients: boolean;
  /** The active sizes, in the order of the menu. */
  sizes: ProductRecipeSize[];
}

export interface ProductRecipeSize {
  id: string;
  name: string;
  /** Null when this size has no recipe yet. */
  lines: RecipeLine[] | null;
}

/** `GET /recipes/ingredients`: every stock item, also inactive ones. */
export interface RecipeIngredient extends RecipeItem {
  id: string;
  name: string;
  active: boolean;
}

/** `GET /recipes/products`: the active products and what their recipes miss. */
export interface RecipeTask {
  productId: string;
  productName: string;
  /** Then nothing else is left to do for it. */
  usesNoIngredients: boolean;
  /** At least one active size has no ingredient list. */
  noList: boolean;
  /** At least one amount of an active size is missing. */
  amountMissing: boolean;
  /** At least one active size has a list, so another drink can copy it. */
  canCopy: boolean;
}

export interface SaveRecipeLine {
  inventoryItemId: string;
  use: RecipeUse;
  /** Only with AMOUNT: for one drink, and the unit that was on the screen. */
  amount?: number;
  unit?: StockBaseUnit;
}

/** `POST /recipes/products/:productId` */
export interface SaveRecipeInput {
  clientGeneratedId: string;
  basedOnNumber: number;
  /** Only for a product without ingredients, so then every list is empty. */
  usesNoIngredients: boolean;
  /** Every active size of the drink, once. */
  sizes: { sizeId: string; lines: SaveRecipeLine[] }[];
}

export interface SavedRecipe {
  id: string;
  number: number;
  startsOn: string;
}
