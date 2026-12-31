import { describe, expect, it } from 'vitest';
import { CountMethod, StockLevel } from './domain.js';
import {
  type GuideInput,
  type GuideItem,
  type GuideStart,
  ingredientLine,
  ingredientsOfDrinks,
  type SoldDrink,
} from './ingredient-guide.js';
import { NO_ITEM_SIZES, StockBaseUnit } from './item-sizes.js';
import { recipeItem, type RecipeLine, RecipeUse } from './recipes.js';
import {
  nearestStockLevel,
  PARTS_PER_BASE_UNIT,
  type SavedCount,
  toStockParts,
} from './stock-guide.js';

const bottle: GuideItem = {
  ...NO_ITEM_SIZES,
  unit: 'bottle',
  countMethod: CountMethod.LEVEL,
  baseUnit: StockBaseUnit.ML,
  fullSize: 360,
  packName: 'can',
  packSize: 360,
};
const bag: GuideItem = {
  ...bottle,
  unit: 'bag',
  baseUnit: StockBaseUnit.G,
  fullSize: 1000,
  packName: 'bag',
  packSize: 1000,
};
const milk: GuideItem = {
  ...NO_ITEM_SIZES,
  unit: 'carton',
  countMethod: CountMethod.QUANTITY,
  baseUnit: StockBaseUnit.ML,
  fullSize: 1000,
  openOneMeasured: true,
};
const straw: GuideItem = {
  ...NO_ITEM_SIZES,
  unit: 'pcs',
  countMethod: CountMethod.QUANTITY,
};

const counted = (answers: Partial<SavedCount>): SavedCount => ({
  quantity: null,
  level: null,
  storageQuarters: 0,
  storageByPack: true,
  openOneMeasured: true,
  ...answers,
});
const start = (answers: Partial<GuideStart>): GuideStart => ({
  ...counted(answers),
  accepted: null,
  drinks: [],
  ...answers,
});
const used = (amount: number | null, drinksSold = 1, productName = 'Latte') => ({
  drinksSold,
  servings: 1,
  amountParts: amount === null ? null : toStockParts(amount),
  usedParts: null,
  reason: amount === null ? ('AMOUNT_MISSING' as const) : null,
  inventoryItemId: 'item',
  productName,
});
const line = (item: GuideItem, input: Partial<GuideInput> = {}) =>
  ingredientLine(item, {
    isInRecipe: true,
    start: start({ level: StockLevel.FULL }),
    movements: [],
    uses: [],
    withoutList: [],
    counted: null,
    ...input,
  });
const units = (parts: number | null) =>
  parts === null ? null : parts / PARTS_PER_BASE_UNIT;

describe('what should be left of an ingredient, beside the count', () => {
  it('Expected_TwoDrinksFromFullBottle_SuggestsThreeQuarters', () => {
    const result = line(bottle, {
      uses: [used(35, 2)],
      counted: counted({ level: StockLevel.HALF }),
    });

    expect(units(result.expectedParts)).toBe(290);
    expect(result.suggestion).toEqual({
      quantity: null,
      level: StockLevel.THREE_QUARTERS,
      storageQuarters: 0,
      counterParts: toStockParts(290),
    });
    expect(units(result.countedParts)).toBe(180);
    expect(result.isGap).toBe(true);
    // The next day starts from half.
    expect(result.carriedCounterParts).toBeNull();
  });

  it('Expected_RefillFromStorage_LeavesGapZero', () => {
    const result = line(milk, {
      start: start({ quantity: 2, level: StockLevel.HALF, storageQuarters: 40, storageByPack: false }),
      counted: counted({ quantity: 6, level: StockLevel.HALF, storageQuarters: 24, storageByPack: false }),
    });

    expect(result.countedParts).toBe(result.expectedParts);
    expect(result.isGap).toBe(false);
  });

  it('Expected_NewStockAndWastage_ChangeTotalOnce', () => {
    const result = line(straw, {
      start: start({ quantity: 100, storageByPack: false }),
      uses: [used(1, 25)],
      movements: [
        { isNewStock: true, quantity: 50, baseUnit: null },
        { isNewStock: false, quantity: 3, baseUnit: StockBaseUnit.PIECE },
      ],
    });

    expect(units(result.newStockParts)).toBe(50);
    expect(units(result.wastageParts)).toBe(3);
    expect(units(result.expectedParts)).toBe(122);
  });

  it('Expected_SalesExceedStock_StaysNegativeInRecord', () => {
    const result = line(bottle, {
      start: start({ level: StockLevel.LOW }),
      uses: [used(35, 3)],
      counted: counted({ level: StockLevel.EMPTY }),
    });

    expect(units(result.expectedParts)).toBe(-60);
    expect(result.suggestion?.level).toBe(StockLevel.EMPTY);
    expect(result.isGap).toBe(true);
  });

  it('starts at zero after an expected amount just below zero', () => {
    const result = line(bottle, {
      start: start({ level: StockLevel.LOW }),
      uses: [used(35, 2)],
      counted: counted({ level: StockLevel.EMPTY }),
    });

    expect(units(result.expectedParts)).toBe(-25);
    expect(result.isGap).toBe(false);
    expect(result.carriedCounterParts).toBe(0);
  });

  it('OnHand_StorageBlank_IsNotZero', () => {
    const result = line(bottle, {
      counted: counted({ level: StockLevel.HALF, storageQuarters: null }),
    });

    expect(result.countedParts).toBeNull();
    expect(result.isGap).toBeNull();
    expect(units(result.expectedParts)).toBe(360);
  });

  it('reads an entry in the unit of the item: whole ones, or ml', () => {
    const delivered = (item: GuideItem, baseUnit: StockBaseUnit | null) =>
      line(item, {
        movements: [{ isNewStock: true, quantity: 2, baseUnit }],
      });

    expect(units(delivered(bottle, null).newStockParts)).toBe(720);
    expect(units(delivered(bottle, StockBaseUnit.ML).newStockParts)).toBe(2);
    expect(
      units(delivered({ ...bottle, unit: 'ml' }, null).newStockParts),
    ).toBe(2);
    expect(delivered(bottle, StockBaseUnit.G)).toMatchObject({
      expectedParts: null,
      reason: 'MOVEMENT_UNIT',
    });
    expect(delivered({ ...bottle, unit: 'oz' }, null).reason).toBe(
      'MOVEMENT_UNIT',
    );
  });
});

describe('an item without a number', () => {
  it('Suggestion_SizeOrAmountMissing_GivesReasonAndNoNumber', () => {
    const answers = { counted: counted({ level: StockLevel.HALF }) };
    expect(line({ ...bottle, packName: null, packSize: null }, answers)).toMatchObject({
      reason: 'SIZE_MISSING',
      expectedParts: null,
      suggestion: null,
      countedParts: null,
      isGap: null,
    });

    const missing = line(bottle, {
      ...answers,
      uses: [used(null, 1, 'Mocha'), used(20), used(null, 3, 'Mocha')],
    });
    expect(missing).toMatchObject({
      reason: 'AMOUNT_MISSING',
      drinks: ['Mocha'],
      expectedParts: null,
      usedParts: null,
    });
    // What staff counted is still known.
    expect(units(missing.countedParts)).toBe(180);
  });

  it('says that the unit changed, and starts only from a full count', () => {
    expect(
      line(bottle, {
        uses: [{ ...used(null, 1, 'Mocha'), reason: 'UNIT_CHANGED' }],
      }),
    ).toMatchObject({ reason: 'UNIT_CHANGED', drinks: ['Mocha'] });
    expect(line(bottle, { start: null }).reason).toBe('NO_STARTING_POINT');
    // The item was counted by number then, and by level now.
    expect(
      line(bottle, { start: start({ quantity: 3 }) }).reason,
    ).toBe('NO_STARTING_POINT');
  });

  it('gives no number for an item that no recipe uses', () => {
    expect(line(straw, { isInRecipe: false }).reason).toBe('NOT_IN_RECIPE');
  });

  it('marks an impossible amount without failing', () => {
    const result = line(
      { ...milk, fullSize: 1_000_000 },
      {
        start: start({
          quantity: 2_000_000_000,
          level: StockLevel.EMPTY,
          storageByPack: false,
        }),
      },
    );
    expect(result).toMatchObject({ reason: 'AMOUNT_TOO_LARGE', expectedParts: null });
  });

  it('gives no number for a suggestion that is too large to save', () => {
    const expected = (quantity: number) =>
      line(
        { ...milk, fullSize: 1 },
        { start: start({ quantity, level: StockLevel.EMPTY, storageByPack: false }) },
      );
    expect(expected(2_147_483_647).suggestion?.quantity).toBe(2_147_483_647);
    expect(expected(2_147_483_648)).toMatchObject({
      reason: 'AMOUNT_TOO_LARGE',
      expectedParts: null,
    });
  });
});

describe('a difference that the count can show', () => {
  /** One full bag, with this much left by the recipes. */
  const compare = (left: number, level: StockLevel) =>
    line(bag, {
      uses: [used(1000 - left)],
      counted: counted({ level }),
    });

  it('is at least one step of the level', () => {
    // From three-quarters to full is 250 g.
    expect(compare(751, StockLevel.FULL).isGap).toBe(false);
    expect(compare(750, StockLevel.FULL).isGap).toBe(true);
    expect(compare(940, StockLevel.FULL).isGap).toBe(false);
    // Two-thirds and three-quarters look the same. Half does not.
    expect(compare(750, StockLevel.TWO_THIRDS).isGap).toBe(false);
    expect(compare(500, StockLevel.TWO_THIRDS).isGap).toBe(true);
    expect(compare(124, StockLevel.EMPTY).isGap).toBe(false);
    expect(compare(125, StockLevel.EMPTY).isGap).toBe(true);
  });

  it('is one whole piece for an item that is counted by number', () => {
    const straws = (quantity: number) =>
      line(straw, {
        start: start({ quantity: 100, storageByPack: false }),
        uses: [used(0.5, 21)],
        counted: counted({ quantity, storageByPack: false }),
      });
    expect(straws(89).isGap).toBe(false);
    expect(straws(90).isGap).toBe(false);
    expect(straws(91).isGap).toBe(true);
    expect(straws(88).isGap).toBe(true);
  });

  it('is a quarter pack when storage has packs of more than one', () => {
    const inCases: GuideItem = {
      ...milk,
      storageByPack: true,
      packName: 'case',
      packSize: 12_000,
    };
    const cartons = (storageQuarters: number) =>
      line(inCases, {
        start: start({ quantity: 0, level: StockLevel.EMPTY, storageQuarters: 12 }),
        // One carton went from a case to the counter.
        counted: counted({ quantity: 1, level: StockLevel.EMPTY, storageQuarters }),
      });
    expect(cartons(12).isGap).toBe(false);
    expect(cartons(11).isGap).toBe(false);
    expect(cartons(10).isGap).toBe(true);
  });
});

describe('a suggestion that staff accepted', () => {
  const accepted = (amount: number, fullSize = 360) => ({
    accepted: { counterParts: toStockParts(amount), fullSize },
  });

  it('has no gap, and keeps the exact amount for the next day', () => {
    const result = line(bottle, {
      uses: [used(35, 2)],
      counted: { ...counted({ level: StockLevel.THREE_QUARTERS }), ...accepted(290) },
    });

    expect(units(result.countedParts)).toBe(290);
    expect(result.isGap).toBe(false);
    expect(units(result.carriedCounterParts)).toBe(290);
  });

  it('has no gap when sales during the count moved it to another level', () => {
    const result = line(bottle, {
      uses: [used(35, 8)],
      // Staff tapped at three-quarters. Six more drinks were sold by the save.
      counted: { ...counted({ level: StockLevel.THREE_QUARTERS }), ...accepted(80) },
    });

    expect(result.isGap).toBe(false);
    expect(units(result.carriedCounterParts)).toBe(80);
  });

  it('goes on with the accepted amount after a sale was cancelled since', () => {
    const result = line(bottle, {
      // Five were sold when staff tapped, and one of them was cancelled.
      uses: [used(35, 4)],
      counted: { ...counted({ level: StockLevel.HALF }), ...accepted(185) },
    });

    expect(units(result.expectedParts)).toBe(220);
    expect(result.isGap).toBe(false);
    expect(units(result.carriedCounterParts)).toBe(185);
  });

  it('still shows a gap in the storage that staff counted', () => {
    const result = line(bottle, {
      start: start({ level: StockLevel.FULL, storageQuarters: 12 }),
      uses: [used(35, 2)],
      counted: {
        ...counted({ level: StockLevel.THREE_QUARTERS, storageQuarters: 8 }),
        ...accepted(290),
      },
    });

    expect(result.isGap).toBe(true);
    expect(units(result.countedParts)! - units(result.expectedParts)!).toBe(-360);
  });

  it('counts as the level that staff saw after the size of a full one changed', () => {
    const result = line(
      { ...bottle, fullSize: 400, packSize: 400 },
      {
        uses: [used(35, 2)],
        counted: { ...counted({ level: StockLevel.THREE_QUARTERS }), ...accepted(290) },
      },
    );
    expect(units(result.countedParts)).toBe(300);
  });

  it('is not a full count without storage', () => {
    const result = line(bottle, {
      counted: {
        ...counted({ level: StockLevel.FULL, storageQuarters: null }),
        ...accepted(360),
      },
    });
    expect(result.countedParts).toBeNull();
    expect(result.isGap).toBeNull();
  });
});

describe('what the next day starts from, while staff see no suggestion', () => {
  /** Night after night: use some, count, and start from what was kept. */
  const nights = (
    count: number,
    amount: number,
    chooses: (left: number) => StockLevel,
  ) => {
    const results = [];
    let from = start({ level: StockLevel.FULL });
    for (let night = 0; night < count; night += 1) {
      const level = chooses(1000 - amount * (night + 1));
      const result = line(bag, {
        start: from,
        uses: [used(amount)],
        counted: counted({ level }),
      });
      results.push(result);
      from = start({
        level,
        drinks: result.drinks,
        accepted:
          result.carriedCounterParts === null
            ? null
            : { counterParts: result.carriedCounterParts, fullSize: 1000 },
      });
    }
    return results;
  };

  it('Suggestion_SmallSalesAcceptedForTenDays_StillGoesDown', () => {
    const results = nights(10, 60, (left) =>
      nearestStockLevel(toStockParts(left), 1000),
    );

    expect(results.map(({ isGap }) => isGap)).not.toContain(true);
    expect(units(results.at(-1)!.expectedParts)).toBe(400);
  });

  it('shows a gap when a bag stays "full" for too long', () => {
    const results = nights(6, 60, () => StockLevel.FULL);

    expect(results.map(({ isGap }) => isGap)).toEqual([
      false, false, false, false, true, false,
    ]);
    expect(units(results[4]!.expectedParts)).toBe(700);
    // After the gap, from the answer of staff again.
    expect(units(results[5]!.expectedParts)).toBe(940);
  });

  it('keeps the exact amount beside the storage that staff counted', () => {
    const first = line(bag, {
      start: start({ level: StockLevel.HALF, storageQuarters: 12 }),
      uses: [used(560)],
      counted: counted({ level: StockLevel.FULL, storageQuarters: 8 }),
    });
    expect(units(first.expectedParts)).toBe(2940);
    expect(units(first.carriedCounterParts)).toBe(940);
  });

  it('Size_ChangedAfterCount_DoesNotCreateGap', () => {
    const result = line({ ...bottle, fullSize: 400, packSize: 400 }, {
      start: start({
        level: StockLevel.FULL,
        accepted: { counterParts: toStockParts(350), fullSize: 360 },
      }),
      counted: counted({ level: StockLevel.FULL }),
    });
    expect(units(result.expectedParts)).toBe(400);
    expect(result.isGap).toBe(false);
  });
});

describe('drinks without an ingredient list', () => {
  it('Suggestion_SoldDrinkWithoutList_SaysMayBeTooHigh', () => {
    const result = line(bottle, {
      uses: [used(35, 2)],
      withoutList: ['Croissant'],
      counted: counted({ level: StockLevel.THREE_QUARTERS }),
    });

    expect(units(result.expectedParts)).toBe(290);
    expect(result.drinks).toEqual(['Croissant']);
    expect(result.reason).toBeNull();
  });

  it('stays "may be too high" while the exact amount is carried on', () => {
    const from = start({
      level: StockLevel.THREE_QUARTERS,
      accepted: { counterParts: toStockParts(290), fullSize: 360 },
      drinks: ['Croissant'],
    });

    expect(line(bottle, { start: from }).drinks).toEqual(['Croissant']);
    expect(
      line(bottle, { start: from, withoutList: ['Bagel', 'Croissant'] }).drinks,
    ).toEqual(['Bagel', 'Croissant']);
    // A new start from the answer of staff has nothing to do with older sales.
    expect(
      line(bottle, { start: { ...from, accepted: null } }).drinks,
    ).toEqual([]);
  });
});

describe('the ingredients of all sold drinks', () => {
  const items = new Map([
    ['condensed', recipeItem(bottle, false)],
    ['milk', recipeItem(milk, false)],
  ]);
  const ml = (inventoryItemId: string, amount: number): RecipeLine => ({
    inventoryItemId,
    use: RecipeUse.AMOUNT,
    amountParts: toStockParts(amount),
    unit: StockBaseUnit.ML,
  });
  const sold = (changes: Partial<SoldDrink>): SoldDrink => ({
    productName: 'Latte',
    businessDate: '2026-12-27',
    quantity: 1,
    servings: 1,
    shotChange: 0,
    versions: [
      {
        number: 1,
        startsOn: '2026-12-01',
        lines: [ml('condensed', 35)],
        usesNoIngredients: false,
      },
    ],
    otherSizes: [],
    usesNoIngredientsNow: false,
    ...changes,
  });

  it('adds up by ingredient, and names each drink without a list once', () => {
    const bagel = sold({ productName: 'Bagel', versions: [] });
    const { usesOf, withoutList } = ingredientsOfDrinks(
      [sold({ quantity: 2, servings: 2 }), bagel, bagel, sold({})],
      items,
    );

    expect(usesOf.get('condensed')!.map(({ usedParts }) => units(usedParts))).toEqual(
      [140, 35],
    );
    expect(usesOf.has('milk')).toBe(false);
    expect(withoutList).toEqual(['Bagel']);
  });

  it('ignores a product that uses no ingredients, from the day that this starts', () => {
    const bread = sold({
      productName: 'Bread',
      versions: [
        {
          number: 1,
          startsOn: '2026-12-27',
          lines: [],
          usesNoIngredients: true,
        },
      ],
    });
    const { usesOf, withoutList } = ingredientsOfDrinks([bread], items);
    expect(usesOf.size).toBe(0);
    expect(withoutList).toEqual([]);

    expect(
      ingredientsOfDrinks([{ ...bread, businessDate: '2026-12-26' }], items)
        .withoutList,
    ).toEqual(['Bread']);
  });

  it('drops the doubt about earlier days, but not what a recipe used then', () => {
    const { usesOf, withoutList } = ingredientsOfDrinks(
      [
        sold({ usesNoIngredientsNow: true }),
        sold({ productName: 'Bread', versions: [], usesNoIngredientsNow: true }),
      ],
      items,
    );
    expect(usesOf.get('condensed')).toHaveLength(1);
    expect(withoutList).toEqual([]);
  });

  it('knows an ingredient from a size that is switched off', () => {
    const { usesOf } = ingredientsOfDrinks(
      [
        sold({
          otherSizes: [
            [
              {
                number: 2,
                startsOn: '2026-12-10',
                lines: [ml('condensed', 45), ml('milk', 150)],
                usesNoIngredients: false,
              },
            ],
          ],
        }),
      ],
      items,
    );

    expect(usesOf.get('milk')).toMatchObject([
      { productName: 'Latte', usedParts: null, reason: 'AMOUNT_MISSING' },
    ]);
  });
});
