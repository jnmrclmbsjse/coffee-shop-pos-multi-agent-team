import { describe, expect, it } from 'vitest';
import { CountMethod, StockLevel } from './domain.js';
import {
  NO_ITEM_SIZES,
  StockBaseUnit,
  type SizedItem,
} from './item-sizes.js';
import {
  ANY_DIFFERENCE_PARTS,
  carriedForwardParts,
  counterStockParts,
  expectedStockParts,
  gapNeedsReason,
  guideSizes,
  ingredientUseParts,
  MAX_EXACT_BASE_UNITS,
  nearestStockLevel,
  quarterOfFullParts,
  restockNeed,
  stockGapParts,
  stockLevelParts,
  storageStockParts,
  suggestStock,
  toStockParts,
  totalStockParts,
  type CountedStock,
  type StockChanges,
  type StockSuggestion,
} from './stock-guide.js';

const cups: SizedItem = {
  countMethod: CountMethod.QUANTITY,
  ...NO_ITEM_SIZES,
  baseUnit: StockBaseUnit.PIECE,
};
const bottle: SizedItem = {
  countMethod: CountMethod.LEVEL,
  ...NO_ITEM_SIZES,
  baseUnit: StockBaseUnit.ML,
  fullSize: 360,
  packName: 'can',
  packSize: 360,
};
const bag: SizedItem = {
  ...bottle,
  baseUnit: StockBaseUnit.G,
  fullSize: 1000,
  packName: 'bag',
  packSize: 1000,
};
const milk: SizedItem = {
  countMethod: CountMethod.QUANTITY,
  ...NO_ITEM_SIZES,
  baseUnit: StockBaseUnit.ML,
  fullSize: 1000,
  openOneMeasured: true,
};

const sizesOf = (item: SizedItem) => guideSizes(item)!;
const counted = (changes: Partial<CountedStock>): CountedStock => ({
  quantity: null,
  level: null,
  storageQuarters: null,
  ...changes,
});
const total = (item: SizedItem, changes: Partial<CountedStock>) =>
  totalStockParts(sizesOf(item), counted(changes));
const drinks = (drinksSold: number, amount: number | null, servings = 1) => ({
  drinksSold,
  servings,
  amountParts: amount === null ? null : toStockParts(amount),
});
const changes = (overrides: Partial<StockChanges> = {}): StockChanges => ({
  startingParts: null,
  storageQuarters: 0,
  newStockParts: 0,
  wastageParts: 0,
  uses: [],
  soldDrinkWithoutList: false,
  ...overrides,
});
function suggested(item: SizedItem, overrides: Partial<StockChanges>) {
  const result = suggestStock(item, changes(overrides));
  if (result.status !== 'SUGGESTED') throw new Error(result.reason);
  return result satisfies StockSuggestion;
}

describe('expected stock', () => {
  it('Expected_RefillFromStorage_LeavesGapZero', () => {
    const expected = expectedStockParts({
      startingParts: total(cups, { quantity: 10, storageQuarters: 400 }),
      newStockParts: 0,
      wastageParts: 0,
      usedParts: ingredientUseParts([drinks(25, 1)]),
    });

    expect(expected).toBe(toStockParts(85));
    expect(
      stockGapParts(
        total(cups, { quantity: 35, storageQuarters: 200 }),
        expected,
      ),
    ).toBe(0);
  });

  it('Expected_NewStockAndWastage_ChangeTotalOnce', () => {
    expect(
      expectedStockParts({
        startingParts: toStockParts(100),
        newStockParts: toStockParts(50),
        wastageParts: toStockParts(3),
        usedParts: toStockParts(25),
      }),
    ).toBe(toStockParts(122));
  });

  it('Expected_BuyOneTakeOne_UsesEveryServing', () => {
    expect(ingredientUseParts([drinks(2, 35, 2)])).toBe(toStockParts(140));
    expect(ingredientUseParts([drinks(2, 1, 2)])).toBe(toStockParts(4));
  });

  it('Expected_SalesExceedStock_StaysNegativeInRecord', () => {
    const suggestion = suggested(bottle, {
      startingParts: toStockParts(70),
      uses: [drinks(3, 35)],
    });

    expect(suggestion).toMatchObject({
      expectedParts: toStockParts(-35),
      belowZero: true,
      level: StockLevel.EMPTY,
      storageQuarters: 0,
    });
    expect(carriedForwardParts(sizesOf(bottle), suggestion, 0)).toBe(0);
  });

  it('has no expected number without a starting point', () => {
    expect(
      expectedStockParts({
        startingParts: null,
        newStockParts: 0,
        wastageParts: 0,
        usedParts: 0,
      }),
    ).toBeNull();
    expect(stockGapParts(100, null)).toBeNull();
    expect(stockGapParts(null, 100)).toBeNull();
  });
});

describe('stock on hand', () => {
  it('Fractions_ThirdOfThousand_AddsBackExactly', () => {
    const third = stockLevelParts(StockLevel.ONE_THIRD, 1000);
    expect(third * 3).toBe(toStockParts(1000));

    const can = sizesOf({ ...bottle, packSize: 355 });
    expect(storageStockParts(can, 1)! * 4).toBe(toStockParts(355));
    expect(storageStockParts(can, 1)! / toStockParts(1)).toBe(88.75);
  });

  it('OnHand_StorageBlank_IsNotZero', () => {
    const blank = total(cups, { quantity: 27 });
    expect(blank).toBeNull();
    expect(stockGapParts(blank, toStockParts(27))).toBeNull();
    expect(total(cups, { quantity: 27, storageQuarters: 0 })).toBe(
      toStockParts(27),
    );
  });

  it('is not known while the counter is blank', () => {
    expect(total(cups, { storageQuarters: 40 })).toBeNull();
    expect(total(bottle, { storageQuarters: 4 })).toBeNull();
    expect(total(milk, { quantity: 3, storageQuarters: 0 })).toBeNull();
  });

  it('adds the open carton to the full ones', () => {
    expect(
      total(milk, {
        quantity: 2,
        level: StockLevel.HALF,
        storageQuarters: 12,
      }),
    ).toBe(toStockParts(5500));
  });

  it('counts storage in packs when the item says so', () => {
    const straws: SizedItem = {
      ...cups,
      packName: 'pack',
      packSize: 100,
    };
    expect(total(straws, { quantity: 20, storageQuarters: 12 })).toBe(
      toStockParts(23),
    );
    expect(
      total({ ...straws, storageByPack: true }, {
        quantity: 20,
        storageQuarters: 9,
      }),
    ).toBe(toStockParts(245));
  });

  it('gives no amounts for an item whose sizes are not complete', () => {
    expect(guideSizes({ ...bottle, fullSize: null })).toBeNull();
    expect(guideSizes({ ...bottle, packSize: null })).toBeNull();
    expect(guideSizes({ ...milk, fullSize: null })).toBeNull();
  });
});

describe('suggestion', () => {
  it('Expected_TwoDrinksFromFullBottle_SuggestsThreeQuarters', () => {
    const suggestion = suggested(bottle, {
      startingParts: toStockParts(360),
      uses: [drinks(2, 35)],
    });

    expect(suggestion).toMatchObject({
      expectedParts: toStockParts(290),
      belowZero: false,
      quantity: null,
      level: StockLevel.THREE_QUARTERS,
      storageQuarters: 0,
    });
  });

  it('Suggestion_MilkCartons_SplitsFullAndOpen', () => {
    expect(
      suggested(milk, {
        startingParts: toStockParts(10_000),
        uses: [drinks(2, 150)],
      }),
    ).toMatchObject({
      expectedParts: toStockParts(9700),
      quantity: 9,
      level: StockLevel.TWO_THIRDS,
      storageQuarters: 0,
    });
  });

  it('Suggestion_OpenOneCannotCoverSales_TakesPacksFromStorage', () => {
    const suggestion = suggested(bottle, {
      startingParts: toStockParts(430),
      storageQuarters: 4,
      uses: [drinks(3, 35)],
    });

    expect(suggestion).toMatchObject({
      expectedParts: toStockParts(325),
      level: StockLevel.FULL,
      storageQuarters: 0,
    });
    const otherSplit = sizesOf({ ...bottle, packSize: 325 });
    expect(
      stockGapParts(
        totalStockParts(
          otherSplit,
          counted({ level: StockLevel.EMPTY, storageQuarters: 4 }),
        ),
        suggestion.expectedParts,
      ),
    ).toBe(0);
  });

  it('leaves storage alone while the open one covers the sales', () => {
    expect(
      suggested(bottle, {
        startingParts: toStockParts(360 + 720),
        storageQuarters: 8,
        uses: [drinks(2, 35)],
      }),
    ).toMatchObject({ level: StockLevel.THREE_QUARTERS, storageQuarters: 8 });
  });

  it('puts new stock in storage, because only one is open', () => {
    expect(
      suggested(bag, {
        startingParts: toStockParts(2500),
        storageQuarters: 8,
        newStockParts: toStockParts(3000),
      }),
    ).toMatchObject({ level: StockLevel.HALF, storageQuarters: 20 });
  });

  it('leaves the rest of a large pack in storage', () => {
    // A 1,000 ml pack fills a 360 ml bottle and keeps three quarters.
    expect(
      suggested({ ...bottle, packSize: 1000 }, {
        startingParts: toStockParts(1000),
        storageQuarters: 4,
        uses: [drinks(1, 35)],
      }),
    ).toMatchObject({
      counterParts: toStockParts(215),
      storageQuarters: 3,
    });
  });

  it('Suggestion_SmallSalesAcceptedForTenDays_StillGoesDown', () => {
    const sizes = sizesOf(bag);
    let startingParts = toStockParts(1000);
    let firstLevel: StockLevel | null = null;
    for (let day = 0; day < 10; day += 1) {
      const suggestion = suggested(bag, {
        startingParts,
        uses: [drinks(2, 30)],
      });
      firstLevel ??= suggestion.level;
      startingParts = carriedForwardParts(sizes, suggestion, 0);
    }

    expect(firstLevel).toBe(StockLevel.FULL);
    expect(startingParts).toBe(toStockParts(400));
  });

  it('carries the exact open amount forward with the storage staff counted', () => {
    const suggestion = suggested(bag, {
      startingParts: toStockParts(2000),
      storageQuarters: 4,
      uses: [drinks(2, 30)],
    });

    expect(carriedForwardParts(sizesOf(bag), suggestion, 8)).toBe(
      toStockParts(2940),
    );
  });

  it('Suggestion_SizeOrAmountMissing_GivesReasonAndNoNumber', () => {
    const start = { startingParts: toStockParts(360) };

    expect(
      suggestStock({ ...bottle, fullSize: null }, changes(start)),
    ).toEqual({ status: 'NONE', reason: 'SIZE_MISSING' });
    expect(
      suggestStock({ ...cups, baseUnit: null }, changes(start)),
    ).toEqual({ status: 'NONE', reason: 'SIZE_MISSING' });
    expect(
      suggestStock(
        bottle,
        changes({ ...start, uses: [drinks(1, 35), drinks(1, null)] }),
      ),
    ).toEqual({ status: 'NONE', reason: 'AMOUNT_MISSING' });
    expect(suggestStock(bottle, changes())).toEqual({
      status: 'NONE',
      reason: 'NO_STARTING_POINT',
    });
    expect(
      suggestStock(bottle, changes({ ...start, storageQuarters: null })),
    ).toEqual({ status: 'NONE', reason: 'NO_STARTING_POINT' });
    expect(
      suggested(bottle, { ...start, uses: [drinks(2, 35)] }).level,
    ).toBe(StockLevel.THREE_QUARTERS);
  });

  it('Suggestion_SoldDrinkWithoutList_SaysMayBeTooHigh', () => {
    const suggestion = suggested(bottle, {
      startingParts: toStockParts(360),
      uses: [drinks(2, 35)],
      soldDrinkWithoutList: true,
    });

    expect(suggestion).toMatchObject({
      level: StockLevel.THREE_QUARTERS,
      mayBeTooHigh: true,
    });
    expect(
      gapNeedsReason(
        toStockParts(-180),
        quarterOfFullParts(sizesOf(bottle)),
        suggestion.mayBeTooHigh,
      ),
    ).toBe(false);
  });

  it('always splits the exact expected amount, with nothing below zero', () => {
    for (const packSize of [100, 355, 360, 1000]) {
      for (let storageQuarters = 0; storageQuarters <= 9; storageQuarters += 1) {
        for (let left = 0; left <= 3000; left += 35) {
          const item = { ...bottle, packSize };
          const suggestion = suggested(item, {
            startingParts: toStockParts(left),
            storageQuarters,
          });
          const inStorage = storageStockParts(
            sizesOf(item),
            suggestion.storageQuarters,
          )!;

          expect(suggestion.storageQuarters).toBeGreaterThanOrEqual(0);
          expect(suggestion.counterParts).toBeGreaterThanOrEqual(0);
          expect(suggestion.counterParts + inStorage).toBe(toStockParts(left));
        }
      }
    }
  });

  it.each([
    [0, StockLevel.EMPTY],
    [22, StockLevel.EMPTY],
    [23, StockLevel.LOW],
    [45, StockLevel.LOW],
    [90, StockLevel.QUARTER],
    [120, StockLevel.ONE_THIRD],
    [315, StockLevel.THREE_QUARTERS],
    [316, StockLevel.FULL],
    [900, StockLevel.FULL],
  ])('shows %s of 360 ml as %s', (amount, level) => {
    expect(nearestStockLevel(toStockParts(amount), 360)).toBe(level);
  });
});

describe('a reason for a gap', () => {
  const quarter = quarterOfFullParts(sizesOf(bottle));

  it('Gap_HalfChosenAfterSuggestion_AsksForReason', () => {
    const gap = stockGapParts(
      total(bottle, { level: StockLevel.HALF, storageQuarters: 0 }),
      toStockParts(290),
    )!;

    expect(gap).toBe(toStockParts(-110));
    expect(gapNeedsReason(gap, quarter)).toBe(true);
  });

  it('Gap_ExactlyOneQuarter_AsksForReason', () => {
    for (const side of [-1, 1]) {
      expect(gapNeedsReason(toStockParts(side * 90), quarter)).toBe(true);
      expect(gapNeedsReason(toStockParts(side * 89), quarter)).toBe(false);
    }
  });

  it('is asked for any difference in cups, and never for none', () => {
    expect(gapNeedsReason(toStockParts(-1), ANY_DIFFERENCE_PARTS)).toBe(true);
    expect(gapNeedsReason(0, ANY_DIFFERENCE_PARTS)).toBe(false);
    expect(gapNeedsReason(null, ANY_DIFFERENCE_PARTS)).toBe(false);
  });
});

describe('target and restock', () => {
  const threeQuarters = { parQty: null, parLevel: StockLevel.THREE_QUARTERS };
  const pieces = (parQty: number) => ({ parQty, parLevel: null });

  it('Target_HalfOpenAndTwoSealedBags_IsNotBelowPar', () => {
    const count = counted({ level: StockLevel.HALF, storageQuarters: 8 });

    expect(totalStockParts(sizesOf(bag), count)).toBe(toStockParts(2500));
    expect(restockNeed(bag, count, threeQuarters)).toMatchObject({
      totalParts: toStockParts(2500),
      targetParts: toStockParts(750),
      belowTarget: false,
      buy: false,
    });
  });

  it('Restock_CounterLowStorageHasSome_SaysRefillNotBuy', () => {
    const count = (quantity: number, storage: number) =>
      counted({ quantity, storageQuarters: storage * 4 });

    expect(restockNeed(cups, count(10, 100), pieces(50))).toMatchObject({
      belowTarget: false,
      refill: true,
      buy: false,
    });
    expect(restockNeed(cups, count(10, 20), pieces(50))).toMatchObject({
      belowTarget: true,
      refill: true,
      buy: true,
    });
    expect(restockNeed(cups, count(10, 0), pieces(50))).toMatchObject({
      refill: false,
      buy: true,
    });
    expect(restockNeed(cups, count(50, 0), pieces(50))).toMatchObject({
      belowTarget: false,
      refill: false,
      buy: false,
    });
  });

  it('says buy when storage is below the limit of the owner', () => {
    const limited = { ...bag, buyWhenStorageBelow: 2 };
    const count = (storageQuarters: number) =>
      counted({ level: StockLevel.FULL, storageQuarters });

    expect(restockNeed(limited, count(7), threeQuarters)).toMatchObject({
      belowTarget: false,
      refill: false,
      buy: true,
    });
    expect(restockNeed(limited, count(8), threeQuarters)?.buy).toBe(false);
    expect(restockNeed(limited, count(7), null)).toMatchObject({
      targetParts: null,
      belowTarget: false,
      buy: true,
    });
  });

  it('works for pieces before the owner enters any size', () => {
    expect(
      restockNeed(
        { ...cups, baseUnit: null },
        counted({ quantity: 10, storageQuarters: 400 }),
        pieces(50),
      ),
    ).toMatchObject({ belowTarget: false, refill: true, buy: false });
  });

  it('gives no answer for a half count or a missing size', () => {
    expect(
      restockNeed(cups, counted({ quantity: 10 }), pieces(50)),
    ).toBeNull();
    expect(
      restockNeed(
        { ...bag, packSize: null },
        counted({ level: StockLevel.HALF, storageQuarters: 8 }),
        threeQuarters,
      ),
    ).toBeNull();
  });
});

describe('exact amounts', () => {
  it('stays exact up to the largest amount and refuses the next one', () => {
    expect(MAX_EXACT_BASE_UNITS).toBe(37_529_996_894_754);
    expect(toStockParts(MAX_EXACT_BASE_UNITS) / 240).toBe(
      MAX_EXACT_BASE_UNITS,
    );
    expect(() => toStockParts(MAX_EXACT_BASE_UNITS + 1)).toThrow(RangeError);
    expect(() => toStockParts(-MAX_EXACT_BASE_UNITS - 1)).toThrow(RangeError);
  });

  it('refuses a total that is not exact any more', () => {
    const half = toStockParts(MAX_EXACT_BASE_UNITS);
    expect(() =>
      expectedStockParts({
        startingParts: half,
        newStockParts: half,
        wastageParts: 0,
        usedParts: 0,
      }),
    ).toThrow(RangeError);
    expect(() =>
      counterStockParts(
        sizesOf({ ...milk, fullSize: 1_000_000, openOneMeasured: false }),
        counted({ quantity: 2_147_483_647 }),
      ),
    ).toThrow(RangeError);
  });

  it('takes tenths and refuses anything finer', () => {
    expect(toStockParts(12.3)).toBe(2952);
    expect(toStockParts(0.1)).toBe(24);
    expect(() => toStockParts(12.34)).toThrow(RangeError);
    expect(() => toStockParts(Number.NaN)).toThrow(RangeError);
  });
});
