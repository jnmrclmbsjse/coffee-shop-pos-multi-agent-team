import { describe, expect, it } from 'vitest';
import { CountMethod, StockLevel } from './domain.js';
import {
  NO_ITEM_SIZES,
  StockBaseUnit,
  type SizedItem,
} from './item-sizes.js';
import {
  completeLines,
  ingredientsUsed,
  recipeAmount,
  recipeAmountParts,
  recipeItem,
  recipeItemProblem,
  recipeOn,
  recipeStartDate,
  RecipeUse,
  type RecipeItem,
  type RecipeLine,
  type RecipeVersion,
  type SoldLine,
} from './recipes.js';
import { suggestStock, toStockParts } from './stock-guide.js';

const bottle: SizedItem = {
  ...NO_ITEM_SIZES,
  countMethod: CountMethod.LEVEL,
  baseUnit: StockBaseUnit.ML,
  fullSize: 360,
  packName: 'can',
  packSize: 360,
};
const piece: SizedItem = {
  ...NO_ITEM_SIZES,
  countMethod: CountMethod.QUANTITY,
};

const items = new Map<string, RecipeItem>([
  ['condensed', recipeItem(bottle, false)],
  ['milk', recipeItem(bottle, false)],
  ['straw', recipeItem(piece, false)],
  ['cup', recipeItem(piece, true)],
]);

const ml = (inventoryItemId: string, amount: number): RecipeLine => ({
  inventoryItemId,
  use: RecipeUse.AMOUNT,
  amountParts: toStockParts(amount),
  unit: StockBaseUnit.ML,
});
const version = (
  number: number,
  startsOn: string,
  lines: RecipeLine[],
  usesNoIngredients = false,
): RecipeVersion => ({ number, startsOn, lines, usesNoIngredients });
const sold = (changes: Partial<SoldLine> = {}): SoldLine => ({
  businessDate: '2026-12-27',
  quantity: 2,
  servings: 1,
  shotChange: 0,
  ...changes,
});

const recipes = [
  version(1, '2026-12-20', [ml('condensed', 35)]),
  version(2, '2026-12-28', [ml('condensed', 45)]),
];

/** What is left of one full bottle and nothing in storage. */
function leftInBottle(line: SoldLine): number {
  const used = ingredientsUsed(line, recipes, [], items);
  if (used.status !== 'LISTED') throw new Error('No ingredient list');
  const answer = suggestStock(bottle, {
    start: {
      quantity: null,
      level: StockLevel.FULL,
      storageQuarters: 0,
      storageByPack: true,
      openOneMeasured: true,
      accepted: null,
    },
    newStockParts: 0,
    wastageParts: 0,
    uses: used.ingredients,
    soldDrinkWithoutList: false,
  });
  if (answer.status !== 'SUGGESTED') throw new Error(answer.reason);
  return recipeAmount(answer.expectedParts);
}

describe('The recipe that was valid on a business date', () => {
  it('Recipe_ChangedToday_KeepsEarlierDays', () => {
    expect(leftInBottle(sold({ businessDate: '2026-12-27' }))).toBe(290);
    expect(leftInBottle(sold({ businessDate: '2026-12-28' }))).toBe(270);
  });

  it('takes the newer of two saves that start on the same date', () => {
    const [first, second] = [
      version(1, '2026-12-28', [ml('condensed', 35)]),
      version(2, '2026-12-28', [ml('condensed', 40)]),
    ];

    expect(recipeOn([second, first], '2026-12-30')).toBe(second);
  });

  it('has no recipe before the first one starts', () => {
    expect(
      ingredientsUsed(sold({ businessDate: '2026-12-19' }), recipes, [], items),
    ).toEqual({ status: 'NO_INGREDIENT_LIST' });
  });
});

describe('The ingredients that one sold line used', () => {
  const used = (lines: RecipeLine[], line = sold()) =>
    ingredientsUsed(line, [version(1, '2026-12-01', lines)], [], items);

  it('keeps "uses no ingredients" apart from "nobody made a list"', () => {
    const marked = version(2, '2026-12-27', [], true);
    const on = (businessDate: string, versions = [marked]) =>
      ingredientsUsed(sold({ businessDate }), versions, [], items);

    expect(on('2026-12-27')).toEqual({ status: 'USES_NO_INGREDIENTS' });
    expect(on('2026-12-26')).toEqual({ status: 'NO_INGREDIENT_LIST' });
    expect(on('2026-12-28', [version(3, '2026-12-28', []), marked])).toEqual({
      status: 'NO_INGREDIENT_LIST',
    });
  });

  it('Expected_BuyOneTakeOne_UsesEveryServing', () => {
    expect(used([ml('condensed', 35)], sold({ servings: 2 }))).toEqual({
      status: 'LISTED',
      ingredients: [
        {
          inventoryItemId: 'condensed',
          drinksSold: 2,
          servings: 2,
          amountParts: toStockParts(35),
          changeParts: 0,
          usedParts: toStockParts(140),
          reason: null,
        },
      ],
    });
  });

  it('keeps the other ingredients when one amount is missing', () => {
    const answer = used([
      { inventoryItemId: 'milk', use: RecipeUse.AMOUNT_MISSING },
      ml('condensed', 0.1),
    ]);

    expect(answer).toMatchObject({
      status: 'LISTED',
      ingredients: [
        { inventoryItemId: 'milk', usedParts: null, reason: 'AMOUNT_MISSING' },
        { inventoryItemId: 'condensed', usedParts: 48, reason: null },
      ],
    });
  });

  it('leaves out an ingredient that this size does not use', () => {
    expect(
      used([{ inventoryItemId: 'straw', use: RecipeUse.NOT_USED }]),
    ).toEqual({ status: 'LISTED', ingredients: [] });
  });

  it('does not read 35 ml as 35 g after the item changed its unit', () => {
    const inGrams = new Map([
      ['condensed', recipeItem({ ...bottle, baseUnit: StockBaseUnit.G }, false)],
    ]);

    expect(ingredientsUsed(sold(), recipes, [], inGrams)).toMatchObject({
      ingredients: [{ usedParts: null, reason: 'UNIT_CHANGED' }],
    });
  });

  it('leaves out an item that became a cup or a lid after the save', () => {
    const line: RecipeLine = {
      inventoryItemId: 'cup',
      use: RecipeUse.AMOUNT,
      amountParts: toStockParts(1),
      unit: StockBaseUnit.PIECE,
    };

    expect(used([line])).toEqual({ status: 'LISTED', ingredients: [] });
  });

  it('counts a recipe with no ingredients as no list', () => {
    expect(used([])).toEqual({ status: 'NO_INGREDIENT_LIST' });
  });

  it('stops when a stock item was not loaded', () => {
    expect(() => used([ml('unknown', 1)])).toThrow('unknown was not loaded');
  });
});

describe('A size that was switched off while the recipe changed', () => {
  const first = version(1, '2026-12-01', [ml('milk', 150)]);
  const added = version(2, '2026-12-20', [ml('milk', 150), ml('condensed', 35)]);
  const missing = { inventoryItemId: 'condensed', use: RecipeUse.AMOUNT_MISSING };

  it('misses the amount of an ingredient that came later', () => {
    expect(completeLines(first, [added])).toEqual([ml('milk', 150), missing]);
    // Named by two sizes, and still one ingredient.
    expect(completeLines(first, [added, added])).toHaveLength(2);
  });

  it('does not bring back an ingredient that was removed later', () => {
    const removed = version(3, '2026-12-28', [ml('milk', 150)]);

    expect(completeLines(removed, [added])).toEqual([ml('milk', 150)]);
    expect(completeLines(added, [removed])).toEqual(added.lines);
  });

  it('does not miss an ingredient that was added and removed again', () => {
    const removed = version(3, '2026-12-28', [ml('milk', 150)]);

    expect(completeLines(first, [added, removed])).toEqual(first.lines);
    expect(completeLines(first, [removed, added])).toEqual(first.lines);

    const on = (businessDate: string) =>
      ingredientsUsed(sold({ businessDate }), [first], [[added], [removed]], items);
    expect(on('2026-12-27')).toMatchObject({
      ingredients: [{ inventoryItemId: 'milk' }, { inventoryItemId: 'condensed' }],
    });
    expect((on('2026-12-28') as { ingredients: unknown[] }).ingredients).toHaveLength(1);
  });

  it('keeps an empty list empty', () => {
    expect(completeLines(version(1, '2026-12-01', []), [added])).toEqual([]);
  });

  it('is unknown for the guide from the day of the change, not before', () => {
    const on = (businessDate: string) =>
      ingredientsUsed(sold({ businessDate }), [first], [[added]], items);

    expect(on('2026-12-19')).toMatchObject({
      ingredients: [{ inventoryItemId: 'milk', reason: null }],
    });
    expect(on('2026-12-20')).toMatchObject({
      ingredients: [
        { inventoryItemId: 'milk', reason: null },
        { inventoryItemId: 'condensed', usedParts: null, reason: 'AMOUNT_MISSING' },
      ],
    });
  });
});

describe('The date a recipe starts', () => {
  it.each([
    ['no day was ever opened', null, '2026-12-28'],
    ['the last day was yesterday', '2026-12-27', '2026-12-28'],
    ['today is open, or was closed today', '2026-12-28', '2026-12-29'],
    ['a day with a later date is open', '2026-12-31', '2027-01-01'],
    ['the shop was closed for some days', '2026-12-20', '2026-12-28'],
  ])('when %s', (_, newestBusinessDate, expected) => {
    expect(recipeStartDate({ today: '2026-12-28', newestBusinessDate })).toBe(
      expected,
    );
  });
});

describe('Amounts and items', () => {
  it.each([
    [35, 8400],
    [2.5, 600],
    [0.1, 24],
    [1_000_000, 240_000_000],
  ])('keeps %d exactly', (amount, parts) => {
    expect(recipeAmountParts(amount)).toBe(parts);
    expect(recipeAmount(parts)).toBe(amount);
  });

  it.each([0, -1, 0.05, 2.55, 1_000_000.1, Number.NaN, Infinity])(
    'refuses %d',
    (amount) => {
      expect(recipeAmountParts(amount)).toBeNull();
    },
  );

  it('refuses cups and lids, and an item without its sizes', () => {
    expect(recipeItemProblem(recipeItem(piece, true))).toBe('PACKAGING');
    expect(
      recipeItemProblem(recipeItem({ ...bottle, fullSize: null }, false)),
    ).toBe('SIZE_MISSING');
    expect(recipeItemProblem(recipeItem(bottle, false))).toBeNull();
  });

  it('measures a counted item without sizes in pieces', () => {
    expect(recipeItem(piece, false)).toEqual({
      unit: StockBaseUnit.PIECE,
      isPackaging: false,
      missingSizes: [],
      shotParts: null,
    });
  });
});
