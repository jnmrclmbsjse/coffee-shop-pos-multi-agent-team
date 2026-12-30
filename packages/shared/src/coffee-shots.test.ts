import { describe, expect, it } from 'vitest';
import { isShotParts, shotAmountParts, shotChangeText } from './coffee-shots.js';
import { CountMethod } from './domain.js';
import {
  itemSizeProblems,
  NO_ITEM_SIZES,
  StockBaseUnit,
  type SizedItem,
} from './item-sizes.js';
import {
  ingredientsUsed,
  recipeItem,
  RecipeUse,
  type RecipeLine,
  type RecipeVersion,
  type SoldLine,
  takesShots,
} from './recipes.js';
import { toStockParts } from './stock-guide.js';

const bag: SizedItem = {
  ...NO_ITEM_SIZES,
  countMethod: CountMethod.LEVEL,
  baseUnit: StockBaseUnit.G,
  fullSize: 1000,
  packName: 'bag',
  packSize: 1000,
};
const beans = { ...bag, shotParts: toStockParts(4.5) };
const items = new Map([
  ['beans', recipeItem(beans, false)],
  ['decaf', recipeItem(beans, false)],
  ['powder', recipeItem(bag, false)],
]);

const grams = (inventoryItemId: string, amount: number): RecipeLine => ({
  inventoryItemId,
  use: RecipeUse.AMOUNT,
  amountParts: toStockParts(amount),
  unit: StockBaseUnit.G,
});
const recipe = (lines: RecipeLine[], startsOn = '2026-12-01'): RecipeVersion => ({
  number: 1,
  startsOn,
  lines,
  usesNoIngredients: false,
});

function gramsUsed(lines: RecipeLine[], sold: Partial<SoldLine>) {
  const used = ingredientsUsed(
    {
      businessDate: '2026-12-30',
      quantity: 1,
      servings: 1,
      shotChange: 0,
      ...sold,
    },
    [recipe(lines)],
    [],
    items,
  );
  if (used.status !== 'LISTED') throw new Error(used.status);
  return Object.fromEntries(
    used.ingredients.map(({ inventoryItemId, usedParts }) => [
      inventoryItemId,
      usedParts === null ? null : usedParts / 240,
    ]),
  );
}

describe('The beans of a drink with fewer or extra shots', () => {
  it.each([
    [-1, 4.5],
    [0, 9],
    [1, 13.5],
    [2, 18],
  ])('with a change of %d uses %d g', (shotChange, expected) => {
    expect(gramsUsed([grams('beans', 9)], { shotChange })).toEqual({
      beans: expected,
    });
  });

  it('counts it for each one sold', () => {
    expect(
      gramsUsed([grams('beans', 9)], { quantity: 3, shotChange: 1 }),
    ).toEqual({ beans: 40.5 });
  });

  it('counts it once for the two drinks of "buy one, take one"', () => {
    expect(
      gramsUsed([grams('beans', 9)], { servings: 2, shotChange: 1 }),
    ).toEqual({ beans: 22.5 });
  });

  it('never uses less than nothing', () => {
    expect(gramsUsed([grams('beans', 3)], { shotChange: -1 })).toEqual({
      beans: 0,
    });
  });

  it('leaves the other ingredients as they are', () => {
    expect(
      gramsUsed([grams('powder', 20), grams('beans', 9)], { shotChange: 2 }),
    ).toEqual({ powder: 20, beans: 18 });
  });

  it.each([
    [[grams('beans', 6), grams('decaf', 9)], { beans: 6, decaf: 13.5 }],
    [[grams('beans', 9), grams('decaf', 9)], { beans: 13.5, decaf: 9 }],
  ])('takes one shot from one kind of beans, not from both', (lines, expected) => {
    expect(gramsUsed(lines, { shotChange: 1 })).toEqual(expected);
  });

  it('gives the shot to the beans whose amount is known', () => {
    const missing: RecipeLine = {
      inventoryItemId: 'decaf',
      use: RecipeUse.AMOUNT_MISSING,
    };
    expect(gramsUsed([missing, grams('beans', 9)], { shotChange: 1 })).toEqual({
      decaf: null,
      beans: 13.5,
    });
  });

  it('does not guess when the recipe has no amount yet', () => {
    const missing: RecipeLine = {
      inventoryItemId: 'beans',
      use: RecipeUse.AMOUNT_MISSING,
    };
    expect(gramsUsed([missing], { shotChange: 1 })).toEqual({ beans: null });
  });
});

describe('Which drinks take shots', () => {
  const shotItems = new Set(['beans']);
  const on = (businessDate: string, versions: RecipeVersion[], others: RecipeVersion[][] = []) =>
    takesShots(businessDate, versions, others, shotItems);

  it('is a drink whose recipe of that day has the beans', () => {
    const latte = [recipe([grams('beans', 9)], '2026-12-31')];
    expect(on('2026-12-30', latte)).toBe(false);
    expect(on('2026-12-31', latte)).toBe(true);
    expect(on('2026-12-31', [recipe([grams('powder', 9)])])).toBe(false);
    expect(on('2026-12-31', [])).toBe(false);
  });

  it('is not a size that does not use them', () => {
    const notUsed: RecipeLine = { inventoryItemId: 'beans', use: RecipeUse.NOT_USED };
    expect(on('2026-12-30', [recipe([notUsed])])).toBe(false);
  });

  it('includes beans that only a newer list of another size names', () => {
    const newer = { ...recipe([grams('beans', 9)]), number: 2 };
    expect(on('2026-12-30', [recipe([grams('powder', 9)])], [[newer]])).toBe(true);
  });
});

describe('What one shot uses', () => {
  it('takes one decimal, from 0.1 to 100', () => {
    expect([0.1, 4.5, 100].map(shotAmountParts)).toEqual([24, 1080, 24_000]);
    for (const wrong of [0, -4.5, 4.55, 100.1, Number.NaN]) {
      expect(shotAmountParts(wrong)).toBeNull();
    }
    expect([24, 1080, 24_000].map(isShotParts)).toEqual([true, true, true]);
    expect([0, 25, 24.5, 24_024].map(isShotParts)).toEqual([false, false, false, false]);
  });

  it('needs an item in g or ml', () => {
    const problems = (changes: object) =>
      itemSizeProblems({ ...beans, reconciled: false, ...changes }).map(
        ({ field, reason }) => [field, reason],
      );
    expect(problems({})).toEqual([]);
    expect(problems({ baseUnit: StockBaseUnit.ML })).toEqual([]);
    expect(problems({ baseUnit: StockBaseUnit.PIECE })).toEqual([
      ['shotParts', 'SHOT_NEEDS_A_MEASURE'],
    ]);
    expect(problems({ shotParts: 7 })).toEqual([['shotParts', 'NOT_A_VALID_SHOT']]);
  });
});

it('says a change in words', () => {
  expect(
    [-1, 0, 1, 2, undefined].map((shotChange) =>
      shotChangeText({ shotChange, quantity: 1 }),
    ),
  ).toEqual([
    '1 less shot',
    null,
    '1 extra shot',
    '2 extra shots',
    null,
  ]);
});

it.each([
  [{ quantity: 2 }, '1 extra shot each'],
  [{ quantity: -2, servings: 1 }, '1 extra shot each'],
  [{ quantity: 1, servings: 2 }, '1 extra shot for both'],
  [{ quantity: 1, servings: 3 }, '1 extra shot for all 3'],
  [{ quantity: 3, servings: 2 }, '1 extra shot per set'],
])('says for which drinks a change is (%o)', (line, text) => {
  expect(shotChangeText({ shotChange: 1, ...line })).toBe(text);
});
