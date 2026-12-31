import { describe, expect, it } from 'vitest';
import { CountMethod, StockLevel } from './domain.js';
import {
  NO_ITEM_SIZES,
  StockBaseUnit,
  type SizedItem,
} from './item-sizes.js';
import {
  ANY_DIFFERENCE_PARTS,
  counterStockParts,
  completedCount,
  estimatedNeed,
  expectedStockParts,
  gapNeedsReason,
  guideSizes,
  ingredientUseParts,
  isHigherAnswer,
  MAX_EXACT_BASE_UNITS,
  nearestStockLevel,
  placesAfter,
  quarterOfFullParts,
  restockNeed,
  savedLineCount,
  savedLineParts,
  startingStockParts,
  storageIsLow,
  stockGapParts,
  stockLevelParts,
  StockAmountNotExactError,
  StockAmountTooLargeError,
  stockPieces,
  storageStockParts,
  suggestStock,
  toStockParts,
  totalStockParts,
  type CountedStock,
  type StartingCount,
  type StockChanges,
  type StockPlaces,
  type StockSuggestion,
  type StockTarget,
  type StorageCounted,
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
const saved = (answers: Partial<StartingCount>): StartingCount => ({
  ...counted({ storageQuarters: 0 }),
  storageByPack: false,
  openOneMeasured: true,
  accepted: null,
  ...answers,
});
/** A start with an exact amount at the counter, as after "Looks right". */
const exactly = (
  item: SizedItem,
  counterAmount: number,
  storageQuarters = 0,
): StartingCount =>
  saved({
    storageQuarters,
    storageByPack: item.storageByPack,
    accepted: {
      counterParts: toStockParts(counterAmount),
      fullSize: item.fullSize ?? 1,
    },
  });
const changes = (overrides: Partial<StockChanges> = {}): StockChanges => ({
  start: null,
  newStockParts: 0,
  wastageParts: 0,
  uses: [],
  soldDrinkWithoutList: false,
  ...overrides,
});
function need(
  item: SizedItem,
  answers: Partial<StartingCount>,
  target: Parameters<typeof restockNeed>[2],
) {
  const result = restockNeed(item, saved(answers), target);
  if (result.status !== 'KNOWN') throw new Error(JSON.stringify(result));
  return result;
}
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
      start: exactly(bottle, 70),
      uses: [drinks(3, 35)],
    });

    expect(suggestion).toMatchObject({
      expectedParts: toStockParts(-35),
      belowZero: true,
      level: StockLevel.EMPTY,
      storageQuarters: 0,
      counterParts: 0,
    });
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
      start: saved({ level: StockLevel.FULL }),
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
        start: saved({ quantity: 10, level: StockLevel.EMPTY }),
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
      start: exactly(bottle, 70, 4),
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
        start: saved({ level: StockLevel.FULL, storageQuarters: 8 }),
        uses: [drinks(2, 35)],
      }),
    ).toMatchObject({ level: StockLevel.THREE_QUARTERS, storageQuarters: 8 });
  });

  it.each([
    [
      'an empty bottle and 1 can',
      bottle,
      { level: StockLevel.EMPTY },
      360,
      { quantity: null, level: StockLevel.EMPTY, storageQuarters: 4 },
    ],
    [
      'half a 1,000 g bag and one 500 g pack',
      { ...bag, packSize: 500 },
      { level: StockLevel.HALF },
      500,
      { quantity: null, level: StockLevel.HALF, storageQuarters: 4 },
    ],
    [
      'milk, 24 cartons',
      milk,
      { quantity: 2, level: StockLevel.HALF, storageQuarters: 48 },
      24_000,
      { quantity: 2, level: StockLevel.HALF, storageQuarters: 144 },
    ],
    [
      'half a pack, which stays in storage beside a full bag',
      bag,
      { level: StockLevel.FULL },
      500,
      { quantity: null, level: StockLevel.FULL, storageQuarters: 2 },
    ],
  ])(
    'Suggestion_NewStock_GoesToStorage: %s',
    (_, item, answers, newStock, shown) => {
      expect(
        suggested(item, {
          start: saved(answers),
          newStockParts: toStockParts(newStock),
        }),
      ).toMatchObject(shown);
    },
  );

  it('takes wastage from the counter first, then from storage', () => {
    const start = saved({ level: StockLevel.HALF, storageQuarters: 8 });

    expect(
      suggested(bag, { start, wastageParts: toStockParts(250) }),
    ).toMatchObject({ level: StockLevel.QUARTER, storageQuarters: 8 });
    expect(
      suggested(bag, { start, wastageParts: toStockParts(1000) }),
    ).toMatchObject({ level: StockLevel.HALF, storageQuarters: 4 });
  });

  it('leaves the rest of a large pack in storage', () => {
    // A 1,000 ml pack fills a 360 ml bottle and keeps three quarters.
    expect(
      suggested({ ...bottle, packSize: 1000 }, {
        start: saved({ level: StockLevel.EMPTY, storageQuarters: 4 }),
        uses: [drinks(1, 35)],
      }),
    ).toMatchObject({
      counterParts: toStockParts(215),
      storageQuarters: 3,
    });
  });

  it('Suggestion_SmallSalesAcceptedForTenDays_StillGoesDown', () => {
    let start = saved({ level: StockLevel.FULL });
    let firstLevel: StockLevel | null = null;
    for (let day = 0; day < 10; day += 1) {
      const suggestion = suggested(bag, {
        start,
        uses: [drinks(2, 30)],
      });
      firstLevel ??= suggestion.level;
      start = saved({
        level: suggestion.level,
        accepted: { counterParts: suggestion.counterParts, fullSize: 1000 },
      });
    }

    expect(firstLevel).toBe(StockLevel.FULL);
    expect(startingStockParts(bag, start)).toBe(toStockParts(400));
  });

  it('Suggestion_SizeOrAmountMissing_GivesReasonAndNoNumber', () => {
    const start = { start: saved({ level: StockLevel.FULL }) };

    expect(
      suggestStock({ ...bottle, fullSize: null }, changes(start)),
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
      suggestStock(
        bottle,
        changes({
          start: saved({ level: StockLevel.FULL, storageQuarters: null }),
        }),
      ),
    ).toEqual({ status: 'NONE', reason: 'NO_STARTING_POINT' });
    expect(
      suggested(bottle, { ...start, uses: [drinks(2, 35)] }).level,
    ).toBe(StockLevel.THREE_QUARTERS);
  });

  it('Suggestion_SoldDrinkWithoutList_SaysMayBeTooHigh', () => {
    const suggestion = suggested(bottle, {
      start: saved({ level: StockLevel.FULL }),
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

  it('counts an item without a unit as pieces', () => {
    expect(
      suggested({ ...cups, baseUnit: null }, {
        start: saved({ quantity: 10, storageQuarters: 400 }),
        uses: [drinks(25, 1)],
      }),
    ).toMatchObject({ expectedParts: toStockParts(85), storageQuarters: 340 });
  });

  it('shows the lower number when it is halfway between two pieces', () => {
    const carton = { ...milk, openOneMeasured: false };
    const quantity = (amount: number) =>
      suggested(carton, { start: exactly(carton, amount) }).quantity;

    expect(quantity(2500)).toBe(2);
    expect(quantity(2501)).toBe(3);
    expect(quantity(2499)).toBe(2);
  });

  it('always splits the exact expected amount, with nothing below zero', () => {
    for (const packSize of [100, 355, 360, 1000]) {
      const item = { ...bottle, packSize };
      for (let stored = 0; stored <= 9; stored += 1) {
        for (let used = 0; used <= 3000; used += 35) {
          for (const newStock of [0, packSize, 3 * packSize, 35]) {
            const suggestion = suggested(item, {
              start: saved({ level: StockLevel.HALF, storageQuarters: stored }),
              newStockParts: toStockParts(newStock),
              wastageParts: toStockParts(used),
            });
            const inStorage = storageStockParts(
              sizesOf(item),
              suggestion.storageQuarters,
            )!;

            expect(suggestion.storageQuarters).toBeGreaterThanOrEqual(0);
            expect(suggestion.counterParts).toBeGreaterThanOrEqual(0);
            expect(suggestion.counterParts + inStorage).toBe(
              Math.max(0, suggestion.expectedParts),
            );
          }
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

describe('a size that changes after a count', () => {
  const larger = { ...bottle, fullSize: 400 };

  it('Size_ChangedAfterCount_DoesNotCreateGap', () => {
    const full = { level: StockLevel.FULL, storageQuarters: 0 };
    const { expectedParts } = suggested(larger, { start: saved(full) });

    expect(stockGapParts(total(larger, full), expectedParts)).toBe(0);
  });

  it('Size_ChangedAfterCount_KeepsOldCounts', () => {
    const sizesOnTheLine = sizesOf(bottle);
    const answers = counted({ level: StockLevel.FULL, storageQuarters: 4 });

    expect(totalStockParts(sizesOnTheLine, answers)).toBe(toStockParts(720));
    expect(startingStockParts(larger, saved(answers))).toBe(toStockParts(760));
  });

  it('starts from the level that staff saw when the exact amount is old', () => {
    const accepted = { counterParts: toStockParts(290), fullSize: 360 };
    const start = saved({ level: StockLevel.THREE_QUARTERS, accepted });

    expect(startingStockParts(bottle, start)).toBe(toStockParts(290));
    expect(startingStockParts(larger, start)).toBe(toStockParts(300));
  });

  it('keeps 100 pieces as 100 pieces after a switch to packs', () => {
    const byPack: SizedItem = {
      ...cups,
      packName: 'pack',
      packSize: 40,
      storageByPack: true,
    };
    const pieces = saved({ quantity: 5, storageQuarters: 400 });

    expect(startingStockParts(byPack, pieces)).toBe(toStockParts(105));
    expect(suggested(byPack, { start: pieces })).toMatchObject({
      expectedParts: toStockParts(105),
      quantity: 5,
      storageQuarters: 10,
    });
    expect(
      need(byPack, pieces, { parQty: 105, parLevel: null }),
    ).toMatchObject({ belowTarget: false });
  });

  it('reads packs as packs after a switch to pieces', () => {
    const byPiece: SizedItem = { ...cups, packName: 'pack', packSize: 40 };
    const packs = saved({
      quantity: 5,
      storageQuarters: 9,
      storageByPack: true,
    });

    expect(suggested(byPiece, { start: packs })).toMatchObject({
      expectedParts: toStockParts(95),
      quantity: 5,
      storageQuarters: 360,
    });
    expect(
      restockNeed(
        { ...byPiece, packName: null, packSize: null },
        packs,
        null,
      ),
    ).toEqual({ status: 'NONE', reason: 'SIZE_MISSING', buy: null });
  });
});

describe('target and restock', () => {
  const threeQuarters = { parQty: null, parLevel: StockLevel.THREE_QUARTERS };
  const pieces = (parQty: number) => ({ parQty, parLevel: null });

  it('Target_HalfOpenAndTwoSealedBags_IsNotBelowPar', () => {
    expect(
      need(bag, { level: StockLevel.HALF, storageQuarters: 8 }, threeQuarters),
    ).toMatchObject({
      totalParts: toStockParts(2500),
      targetParts: toStockParts(750),
      belowTarget: false,
      refill: null,
      buy: null,
    });
  });

  it('says refill for a how-full item only when the open one is empty', () => {
    const answer = (level: StockLevel, storageQuarters: number) =>
      need(bag, { level, storageQuarters }, threeQuarters);

    expect(answer(StockLevel.EMPTY, 8)).toMatchObject({
      refill: { quantity: 1, unit: 'PACK' },
      buy: null,
    });
    expect(answer(StockLevel.LOW, 8).refill).toBeNull();
    expect(answer(StockLevel.EMPTY, 0)).toMatchObject({
      refill: null,
      buy: { quantity: 1, unit: 'PACK' },
    });
    expect(answer(StockLevel.EMPTY, 2)).toMatchObject({
      refill: { quantity: 0.5, unit: 'PACK' },
      buy: { quantity: 1, unit: 'PACK' },
    });
  });

  it('Restock_CounterLowStorageHasSome_SaysRefillNotBuy', () => {
    const answer = (quantity: number, storage: number) =>
      need(cups, { quantity, storageQuarters: storage * 4 }, pieces(50));

    expect(answer(10, 100)).toMatchObject({
      belowTarget: false,
      refill: { quantity: 40, unit: 'ITEM' },
      buy: null,
    });
    expect(answer(10, 20)).toMatchObject({
      belowTarget: true,
      refill: { quantity: 20, unit: 'ITEM' },
      buy: { quantity: 20, unit: 'ITEM' },
    });
    expect(answer(10, 0)).toMatchObject({
      refill: null,
      buy: { quantity: 40, unit: 'ITEM' },
    });
    expect(answer(50, 0)).toMatchObject({
      belowTarget: false,
      refill: null,
      buy: null,
    });
  });

  it('gives whole packs to buy, and packs to take when storage is in packs', () => {
    const byPack: SizedItem = {
      ...cups,
      packName: 'pack',
      packSize: 50,
      storageByPack: true,
    };
    const answer = (quantity: number, storageQuarters: number) =>
      need(
        byPack,
        { quantity, storageQuarters, storageByPack: true },
        pieces(120),
      );

    expect(answer(10, 9)).toMatchObject({
      totalParts: toStockParts(122.5),
      refill: { quantity: 110, unit: 'ITEM' },
      buy: null,
    });
    expect(answer(10, 4)).toMatchObject({
      refill: { quantity: 1, unit: 'PACK' },
      buy: { quantity: 2, unit: 'PACK' },
    });
    expect(
      need(
        { ...byPack, storageByPack: false },
        { quantity: 10, storageQuarters: 60 * 4 },
        pieces(120),
      ),
    ).toMatchObject({
      refill: { quantity: 60, unit: 'ITEM' },
      buy: { quantity: 1, unit: 'PACK' },
    });
  });

  it('says buy when storage is below the limit of the owner', () => {
    const limited = { ...bag, buyWhenStorageBelow: 2 };
    const answer = (
      storageQuarters: number,
      target: typeof threeQuarters | null = threeQuarters,
    ) => need(limited, { level: StockLevel.FULL, storageQuarters }, target);

    expect(answer(7)).toMatchObject({
      belowTarget: false,
      refill: null,
      buy: { quantity: 1, unit: 'PACK' },
    });
    expect(answer(8).buy).toBeNull();
    expect(answer(0).buy).toEqual({ quantity: 2, unit: 'PACK' });
    expect(answer(7, null)).toMatchObject({
      targetParts: null,
      belowTarget: false,
      buy: { quantity: 1, unit: 'PACK' },
    });
  });

  it('compares a limit in packs with an older count in pieces', () => {
    const limited: SizedItem = {
      ...cups,
      packName: 'pack',
      packSize: 40,
      storageByPack: true,
      buyWhenStorageBelow: 2,
    };
    const inPieces = (amount: number) =>
      saved({ quantity: 0, storageQuarters: amount * 4 });

    expect(storageIsLow(limited, inPieces(79))).toBe(true);
    expect(storageIsLow(limited, inPieces(80))).toBe(false);
    expect(need(limited, inPieces(79), null).buy).toEqual({
      quantity: 1,
      unit: 'PACK',
    });
  });

  it('rounds up once, in the packs that are bought', () => {
    const limited: SizedItem = {
      ...milk,
      fullSize: 750,
      openOneMeasured: false,
      packName: 'pack',
      packSize: 500,
      buyWhenStorageBelow: 2,
    };
    const onePack = { quantity: 9, storageQuarters: 4, storageByPack: true };

    expect(need(limited, onePack, null).buy).toEqual({
      quantity: 2,
      unit: 'PACK',
    });
  });

  it('knows that storage is low before the sizes are complete', () => {
    const item = { ...bag, packSize: null, buyWhenStorageBelow: 2 };

    expect(storageIsLow(item, saved({ storageQuarters: 7 }))).toBe(true);
    expect(storageIsLow(item, saved({ storageQuarters: 8 }))).toBe(false);
    expect(storageIsLow(item, saved({ storageQuarters: null }))).toBe(false);
  });

  it('works for pieces before the owner enters any size', () => {
    expect(
      need(
        { ...cups, baseUnit: null },
        { quantity: 10, storageQuarters: 400 },
        pieces(50),
      ),
    ).toMatchObject({
      belowTarget: false,
      refill: { quantity: 40, unit: 'ITEM' },
      buy: null,
    });
  });

  it('says why there is no answer', () => {
    expect(
      restockNeed(
        cups,
        saved({ quantity: 10, storageQuarters: null }),
        pieces(50),
      ),
    ).toEqual({ status: 'NONE', reason: 'HALF_COUNTED', buy: null });
    expect(
      restockNeed(
        { ...bag, packSize: null },
        saved({ level: StockLevel.HALF, storageQuarters: 8 }),
        threeQuarters,
      ),
    ).toEqual({ status: 'NONE', reason: 'SIZE_MISSING', buy: null });
  });

  describe('without a size or a storage count', () => {
    const noSize = { ...bag, fullSize: null, packName: null, packSize: null };
    const answer = (
      level: StockLevel | null,
      storageQuarters: number | null,
      changes: Partial<SizedItem> = {},
      target: Parameters<typeof restockNeed>[2] = threeQuarters,
    ) =>
      restockNeed(
        { ...noSize, ...changes },
        saved({ level, storageQuarters }),
        target,
      );

    it('says buy when nothing is left', () => {
      expect(answer(StockLevel.EMPTY, 0)).toEqual({
        status: 'COUNTER_ONLY',
        counterEmpty: true,
        reason: null,
        refill: null,
        buy: { quantity: null, unit: 'PACK' },
      });
      expect(
        answer(StockLevel.EMPTY, 0, { buyWhenStorageBelow: 3 }),
      ).toMatchObject({ buy: { quantity: 3, unit: 'PACK' } });
    });

    it('says refill when the counter is empty and storage has some', () => {
      expect(answer(StockLevel.EMPTY, 8)).toEqual({
        status: 'COUNTER_ONLY',
        counterEmpty: true,
        // One pack may not reach the target.
        reason: 'SIZE_MISSING',
        refill: { quantity: 1, unit: 'PACK' },
        buy: null,
      });
      expect(answer(StockLevel.EMPTY, 2)).toMatchObject({
        refill: { quantity: 0.5, unit: 'PACK' },
      });
      expect(
        answer(StockLevel.EMPTY, 8, { buyWhenStorageBelow: 3 }),
      ).toMatchObject({
        reason: 'SIZE_MISSING',
        refill: { quantity: 1, unit: 'PACK' },
        buy: { quantity: 1, unit: 'PACK' },
      });
    });

    it.each([8, 0, null])(
      'says enough when the counter alone reaches the target, storage %s',
      (storageQuarters) => {
        for (const level of [StockLevel.THREE_QUARTERS, StockLevel.FULL]) {
          expect(answer(level, storageQuarters)).toEqual({
            status: 'COUNTER_ONLY',
            counterEmpty: false,
            reason: null,
            refill: null,
            buy: null,
          });
        }
      },
    );

    it('still says buy at the target when storage is below the limit', () => {
      expect(
        answer(StockLevel.FULL, 4, { buyWhenStorageBelow: 3 }),
      ).toMatchObject({
        status: 'COUNTER_ONLY',
        buy: { quantity: 2, unit: 'PACK' },
      });
    });

    it('does not guess between empty and the target, or without a target', () => {
      const unknown = { status: 'NONE', reason: 'SIZE_MISSING', buy: null };

      expect(answer(StockLevel.HALF, 8)).toEqual(unknown);
      expect(answer(StockLevel.EMPTY, 0, {}, null)).toEqual(unknown);
      expect(answer(StockLevel.EMPTY, null)).toMatchObject({ status: 'NONE' });
      expect(answer(null, 8)).toMatchObject({ status: 'NONE' });
    });

    it('knows it for counted items too', () => {
      const count = (
        item: SizedItem,
        quantity: number,
        level: StockLevel | null,
        storageQuarters: number | null,
      ) =>
        restockNeed(
          item,
          saved({ quantity, level, storageQuarters }),
          pieces(4),
        );

      expect(count(cups, 4, null, null)).toMatchObject({
        status: 'COUNTER_ONLY',
        buy: null,
      });
      expect(count(cups, 0, null, null)).toMatchObject({ status: 'NONE' });
      // The full ones alone reach the target.
      expect(count(milk, 4, null, 0)).toMatchObject({
        status: 'COUNTER_ONLY',
      });
      // Storage counted in cartons is not said in packs.
      const noCartonSize = { ...milk, fullSize: null, openOneMeasured: false };
      expect(
        restockNeed(
          noCartonSize,
          { ...saved({ quantity: 0, level: null, storageQuarters: 24 }), storageByPack: false },
          pieces(4),
        ),
      ).toMatchObject({ refill: { quantity: 4, unit: 'ITEM' }, buy: null });
      // Nobody said how full the open one is, so it may not be empty.
      expect(count(milk, 0, null, 0)).toMatchObject({ status: 'NONE' });
    });
  });

  describe('storage in single items, without the size of one', () => {
    const cartons: SizedItem = {
      ...milk,
      fullSize: null,
      openOneMeasured: false,
    };
    const answer = (
      quantity: number,
      inStorage: number,
      changes: Partial<SizedItem> = {},
    ) =>
      restockNeed(
        { ...cartons, ...changes },
        saved({ quantity, storageQuarters: inStorage * 4 }),
        pieces(10),
      );

    it('needs no size to say how many to buy', () => {
      expect(answer(0, 2)).toMatchObject({
        reason: null,
        refill: { quantity: 2, unit: 'ITEM' },
        buy: { quantity: 8, unit: 'ITEM' },
      });
      expect(answer(3, 2)).toMatchObject({
        reason: null,
        buy: { quantity: 5, unit: 'ITEM' },
      });
      expect(answer(0, 12)).toMatchObject({ reason: null, buy: null });
    });

    it('buys the larger of the target and the limit of the owner', () => {
      expect(answer(0, 2, { buyWhenStorageBelow: 3 }).buy).toEqual({
        quantity: 8,
        unit: 'ITEM',
      });
      expect(answer(9, 2, { buyWhenStorageBelow: 6 }).buy).toEqual({
        quantity: 4,
        unit: 'ITEM',
      });
    });

    it('counts single cartons to buy when only the pack has a size', () => {
      expect(answer(0, 2, { packName: 'case', packSize: 12_000 }).buy).toEqual({
        quantity: 8,
        unit: 'ITEM',
      });
    });
  });

  describe('a limit of the owner that cannot be checked', () => {
    const straws: SizedItem = {
      ...cups,
      packName: 'pack',
      storageByPack: true,
      buyWhenStorageBelow: 5,
    };
    const answer = (
      changes: Partial<SizedItem>,
      storageQuarters: number | null,
      quantity = 200,
    ) =>
      restockNeed(
        { ...straws, ...changes },
        saved({ quantity, storageQuarters }),
        pieces(200),
      );

    it('is not "enough" while storage is not counted', () => {
      expect(answer({ packSize: 50 }, null)).toEqual({
        status: 'NONE',
        reason: 'HALF_COUNTED',
        buy: null,
      });
      expect(
        answer({ packSize: 50, buyWhenStorageBelow: null }, null),
      ).toMatchObject({ status: 'COUNTER_ONLY', reason: null, buy: null });
    });

    it('is not "enough" when a size is missing for the other unit', () => {
      // Storage was counted in pieces, and the limit is in packs.
      expect(answer({ packSize: null }, 400)).toMatchObject({
        reason: 'SIZE_MISSING',
        buy: null,
      });
      expect(answer({ packSize: null }, 400, 150)).toMatchObject({
        reason: 'SIZE_MISSING',
        refill: { quantity: 50, unit: 'ITEM' },
        buy: null,
      });
      expect(
        answer({ packSize: null, buyWhenStorageBelow: null }, 400),
      ).toMatchObject({ reason: null, buy: null });
    });
  });

  /**
   * A second calculation, by trying every size and answer that is not known. An
   * item must be bought when that is so in each case.
   */
  it('never hides an item to buy, and never lists one with enough', () => {
    let state = 20_261_228;
    const random = () => {
      state = (Math.imul(state, 1_103_515_245) + 12_345) >>> 0;
      return (state >>> 8) / 2 ** 24;
    };
    const pick = <T>(...values: T[]): T =>
      values[Math.floor(random() * values.length)]!;
    const twentyFourths = {
      EMPTY: 0, LOW: 3, QUARTER: 6, ONE_THIRD: 8,
      HALF: 12, TWO_THIRDS: 16, THREE_QUARTERS: 18, FULL: 24,
    } as Record<StockLevel, number>;
    const levels = Object.values(StockLevel);
    const seen = { buy: 0, enough: 0, unknown: 0 };

    for (let run = 0; run < 6_000; run += 1) {
      const isLevel = random() < 0.4;
      const baseUnit = pick(StockBaseUnit.ML, StockBaseUnit.PIECE, null);
      const openOneMeasured = !isLevel && random() < 0.3;
      const item: SizedItem = {
        countMethod: isLevel ? CountMethod.LEVEL : CountMethod.QUANTITY,
        baseUnit,
        fullSize: pick(null, 1, 360, 1000),
        packName: null,
        packSize: pick(null, 50, 1000, 12_000),
        storageByPack: random() < 0.5,
        openOneMeasured,
        buyWhenStorageBelow: pick(null, null, 1, 3, 20),
      };
      const count = {
        quantity: isLevel ? null : pick(null, 0, 0, 1, 7, 10, 60),
        level: isLevel || openOneMeasured ? pick(null, ...levels) : null,
        storageQuarters: pick(null, 0, 1, 4, 8, 30, 240),
        storageByPack: random() < 0.5,
        openOneMeasured,
      };
      const target = pick(null, {
        parQty: isLevel ? null : pick(1, 10, 60),
        parLevel: isLevel ? pick(...levels) : null,
      });
      const answer = restockNeed(item, count, target);

      const isOne =
        !isLevel && !openOneMeasured && baseUnit !== StockBaseUnit.ML;
      const fullSizes = item.fullSize
        ? [item.fullSize]
        : isOne
          ? [1]
          : [1, 360, 5000];
      const cases = fullSizes.flatMap((full) =>
        (item.packSize ? [item.packSize] : [1, 50, 20_000]).flatMap((pack) =>
          (count.storageQuarters === null
            ? [0, 4000]
            : [count.storageQuarters]
          ).flatMap((quarters) =>
            (count.level === null && (isLevel || openOneMeasured)
              ? [StockLevel.EMPTY, StockLevel.FULL]
              : [count.level]
            ).flatMap((level) =>
              (count.quantity === null && !isLevel ? [0, 99] : [count.quantity])
                .map((quantity) => ({ full, pack, quarters, level, quantity })),
            ),
          ),
        ),
      );
      /** After buying `more`, in base units, times 96. */
      const isShort = (one: (typeof cases)[number], more = 0) => {
        const { full, pack, quarters, level, quantity } = one;
        const unitThen = isLevel || count.storageByPack ? pack : full;
        const unitNow = isLevel || item.storageByPack ? pack : full;
        const storage = quarters * unitThen * 24 + more * 96;
        const counter =
          (quantity ?? 0) * full * 96 + (level ? twentyFourths[level] * full * 4 : 0);
        const goal = target?.parLevel
          ? twentyFourths[target.parLevel] * full * 4
          : (target?.parQty ?? 0) * full * 96;
        return (
          counter + storage < goal ||
          storage < (item.buyWhenStorageBelow ?? 0) * unitNow * 96
        );
      };
      const story = JSON.stringify({ item, count, target, answer });

      if (answer.buy) {
        seen.buy += 1;
        expect(cases.every((one) => isShort(one)), story).toBe(true);
        const { quantity, unit } = answer.buy;
        if (quantity !== null && answer.reason === null) {
          for (const one of cases) {
            const size = unit === 'PACK' ? one.pack : one.full;
            expect(isShort(one, quantity * size), story).toBe(false);
            expect(isShort(one, (quantity - 1) * size), story).toBe(true);
          }
        }
      } else if (answer.reason === null) {
        seen.enough += 1;
        expect(cases.some((one) => isShort(one)), story).toBe(false);
      } else {
        seen.unknown += 1;
      }
    }
    expect(Math.min(...Object.values(seen))).toBeGreaterThan(500);
  });

  it('takes only what the counter needs, in the unit of the counter', () => {
    const cartons: SizedItem = {
      ...milk,
      packName: 'case',
      packSize: 12_000,
      storageByPack: true,
    };
    const refill = (
      quantity: number,
      level: StockLevel,
      storageQuarters: number,
      item = cartons,
    ) =>
      need(
        item,
        { quantity, level, storageQuarters, storageByPack: true },
        pieces(20),
      ).refill;

    expect(refill(19, StockLevel.HALF, 12)).toEqual({
      quantity: 1,
      unit: 'ITEM',
    });
    // Whole cases are said as cases.
    expect(refill(8, StockLevel.EMPTY, 12)).toEqual({
      quantity: 1,
      unit: 'PACK',
    });
    // All of it is said the way storage was counted.
    expect(refill(1, StockLevel.EMPTY, 5)).toEqual({
      quantity: 1.25,
      unit: 'PACK',
    });
    expect(
      refill(19, StockLevel.HALF, 12, { ...cartons, packSize: 12_500 }),
    ).toEqual({ quantity: 1, unit: 'PACK' });
  });

  it('still says buy when storage is low and the total is not known', () => {
    const noSize = { ...bag, packSize: null, buyWhenStorageBelow: 3 };
    expect(
      restockNeed(
        noSize,
        saved({ level: StockLevel.HALF, storageQuarters: 5 }),
        threeQuarters,
      ),
    ).toEqual({
      status: 'NONE',
      reason: 'SIZE_MISSING',
      buy: { quantity: 2, unit: 'PACK' },
    });
    expect(
      restockNeed(
        { ...cups, buyWhenStorageBelow: 100 },
        saved({ quantity: null, storageQuarters: 120 }),
        pieces(50),
      ),
    ).toEqual({
      status: 'NONE',
      reason: 'HALF_COUNTED',
      buy: { quantity: 70, unit: 'ITEM' },
    });
  });

  it('does not call a count half done when the open one was not asked for', () => {
    const answer = (openOneMeasured: boolean) =>
      restockNeed(
        milk,
        saved({ quantity: 3, storageQuarters: 8, openOneMeasured }),
        pieces(4),
      );

    expect(answer(false)).toMatchObject({ reason: 'OPEN_ONE_NOT_ASKED' });
    expect(answer(true)).toMatchObject({ reason: 'HALF_COUNTED' });
  });
});

const parts = (counter: number, storage: number): StockPlaces => ({
  counterParts: toStockParts(counter),
  storageParts: toStockParts(storage),
});

describe('what to buy of an item that nobody counted', () => {
  const carton: SizedItem = {
    ...NO_ITEM_SIZES,
    countMethod: CountMethod.QUANTITY,
    baseUnit: StockBaseUnit.ML,
    fullSize: 1000,
    packName: 'case',
    packSize: 12_000,
  };
  const target = (parQty: number | null) => ({ parQty, parLevel: null });
  /** All of it at the counter. Storage was not in the newest count. */
  const inAll = (total: number) => [parts(total, 0), 'NO'] as const;
  const need = (
    item: SizedItem,
    [places, storageCounted]: readonly [StockPlaces, StorageCounted],
    goal: StockTarget | null,
    mostStorageParts = places.counterParts + places.storageParts,
  ) =>
    estimatedNeed(item, { ...places, mostStorageParts }, goal, storageCounted);

  it('compares the expected total with the target', () => {
    expect(need(carton, inAll(2_000), target(10))).toEqual({
      belowTarget: true,
      buy: { quantity: 1, unit: 'PACK' },
      storageLimitNotChecked: false,
    });
    expect(need(carton, inAll(10_000), target(10))).toEqual({
      belowTarget: false,
      buy: null,
      storageLimitNotChecked: false,
    });
  });

  it('uses the storage limit only when the whole total is under it', () => {
    const limited = { ...carton, storageByPack: true, buyWhenStorageBelow: 2 };

    // Even with everything in storage, that is less than two cases.
    expect(need(limited, inAll(11_000), target(5))).toEqual({
      belowTarget: false,
      buy: { quantity: 2, unit: 'PACK' },
      storageLimitNotChecked: false,
    });
    expect(need(limited, inAll(30_000), target(5))).toEqual({
      belowTarget: false,
      buy: null,
      storageLimitNotChecked: true,
    });
    // Without a target, the limit alone cannot say "enough".
    expect(need(limited, inAll(30_000), null)).toBeNull();
    expect(need(limited, inAll(11_000), null)?.buy).not.toBeNull();
  });

  it('checks the limit of a how-full item: the open one is one full at most', () => {
    const limited = { ...bag, buyWhenStorageBelow: 2 };
    const level = { parQty: null, parLevel: StockLevel.QUARTER };
    const answer = (grams: number) =>
      need(limited, inAll(grams), level);

    expect(answer(3_000)).toEqual({
      belowTarget: false,
      buy: null,
      storageLimitNotChecked: false,
    });
    expect(answer(2_999)?.storageLimitNotChecked).toBe(true);
    expect(answer(1_999)?.buy).toEqual({ quantity: 1, unit: 'PACK' });
  });

  it('knows that only new stock can fill storage again', () => {
    const limited = { ...bag, buyWhenStorageBelow: 2 };
    const answer = (lastStorage: number) =>
      need(
        limited,
        [parts(1_000, 1_000), 'NO'],
        { parQty: null, parLevel: StockLevel.HALF },
        toStockParts(lastStorage),
      );

    expect(answer(1_000)).toEqual({
      belowTarget: false,
      buy: { quantity: 1, unit: 'PACK' },
      storageLimitNotChecked: false,
    });
    expect(answer(2_000)).toEqual({
      belowTarget: false,
      buy: null,
      storageLimitNotChecked: true,
    });
  });

  it('checks the limit against the storage of the last count', () => {
    const limited = { ...carton, storageByPack: true, buyWhenStorageBelow: 2 };
    const answer = (storage: number) =>
      need(limited, [parts(6_000, storage), 'IN_LAST_COUNT'], target(5));

    expect(answer(12_000)).toEqual({
      belowTarget: false,
      buy: { quantity: 1, unit: 'PACK' },
      storageLimitNotChecked: false,
    });
    expect(answer(24_000)).toEqual({
      belowTarget: false,
      buy: null,
      storageLimitNotChecked: false,
    });
  });

  it('cannot check it after a missed count when the counter was perhaps filled', () => {
    const limited = { ...carton, buyWhenStorageBelow: 10 };
    const answer = (counter: number, storage: number) =>
      need(
        limited,
        [parts(counter, storage), 'BEFORE_MISSED_COUNT'],
        target(6),
      );

    // Up to 3 of the 12 cartons are at the counter by now: 9 can be left.
    expect(answer(3_000, 12_000)).toMatchObject({
      buy: null,
      storageLimitNotChecked: true,
    });
    expect(answer(3_000, 13_000)).toMatchObject({
      buy: null,
      storageLimitNotChecked: false,
    });
    expect(answer(3_000, 9_000)?.buy).toEqual({ quantity: 1, unit: 'PACK' });
    // Nobody fills a bag.
    const beans = { ...bag, buyWhenStorageBelow: 3 };
    expect(
      need(beans, [parts(940, 3_000), 'BEFORE_MISSED_COUNT'], {
        parQty: null,
        parLevel: StockLevel.FULL,
      }),
    ).toMatchObject({ buy: null, storageLimitNotChecked: false });
  });

  it('says nothing without a target, a size or an exact amount', () => {
    expect(need(carton, inAll(1_000), null)).toBeNull();
    expect(
      need({ ...carton, fullSize: null }, inAll(1_000), target(5)),
    ).toBeNull();
    expect(
      need(carton, inAll(0), target(Number.MAX_SAFE_INTEGER)),
    ).toBeNull();
  });
});

describe('half a count with the rest estimated', () => {
  const expected = (counter: number, storage: number, opened = 0) => ({
    ...parts(counter, storage),
    openedParts: toStockParts(opened),
  });
  const half = (answers: Partial<CountedStock>, storageByPack = false) => ({
    ...counted(answers),
    storageByPack,
    openOneMeasured: true,
  });

  it('keeps the counted place and takes the other from what is expected', () => {
    expect(
      completedCount(bag, half({ level: StockLevel.EMPTY }), expected(940, 2_000)),
    ).toEqual(parts(0, 2_000));
    expect(
      completedCount(bag, half({ storageQuarters: 4 }, true), expected(940, 4_000)),
    ).toEqual(parts(940, 1_000));
  });

  it('takes what is over at the counter out of storage', () => {
    const answers = half({ quantity: 6, level: StockLevel.EMPTY });
    expect(completedCount(milk, answers, expected(1_700, 12_000))).toEqual(
      parts(6_000, 7_700),
    );
    expect(completedCount(milk, answers, expected(1_700, 0))).toEqual(parts(6_000, 0));
  });

  it('puts at the counter what is gone from storage, when staff fill it up', () => {
    const stored = (cartons: number) => half({ storageQuarters: cartons * 4 });
    expect(completedCount(milk, stored(7), expected(1_000, 12_000))).toEqual(
      parts(6_000, 7_000),
    );
    expect(completedCount(milk, stored(13), expected(1_000, 12_000))).toEqual(
      parts(1_000, 13_000),
    );
    expect(completedCount(cups, stored(10), expected(60, 20))).toEqual(
      parts(70, 10),
    );
  });

  it('leaves storage alone when the answer is only rounded', () => {
    const seen = (level: StockLevel, counter: number) =>
      completedCount(bag, half({ level }), expected(counter, 3_000))?.storageParts;
    expect(seen(StockLevel.TWO_THIRDS, 640)).toBe(toStockParts(3_000));
    expect(seen(StockLevel.FULL, 751)).toBe(toStockParts(3_000));
    expect(seen(StockLevel.FULL, 750)).toBe(toStockParts(2_750));
    // Two cartons out of a case are two cartons, not the rounding of a case.
    const cased = { ...milk, packName: 'case', packSize: 12_000 };
    expect(
      completedCount(
        cased,
        half({ quantity: 4, level: StockLevel.EMPTY }, true),
        expected(2_000, 12_000),
      ),
    ).toEqual(parts(4_000, 10_000));
  });

  it('keeps the counted cartons when only the open one is missing', () => {
    expect(
      completedCount(
        milk,
        half({ quantity: 3, storageQuarters: 8 }),
        expected(9_700, 0),
      ),
    ).toEqual(parts(3_700, 2_000));
  });

  it('sees in either place that the new pack is still closed', () => {
    // 1,020 g sold from a full bag: by the recipes, the next one is open.
    const justOpened = expected(980, 0, 1_000);
    const seen = (answers: Partial<CountedStock>) =>
      completedCount(bag, half(answers, true), justOpened);

    expect(seen({ level: StockLevel.LOW })).toEqual(parts(125, 1_000));
    expect(seen({ storageQuarters: 4 })).toEqual(parts(0, 1_000));
    expect(seen({ level: StockLevel.FULL })).toEqual(parts(1_000, 0));
    expect(seen({ storageQuarters: 0 })).toEqual(parts(980, 0));
  });

  it('sees the new pack as closed when the recipes are a quarter off at most', () => {
    const emptyAfter = (sold: number) =>
      completedCount(
        bag,
        half({ level: StockLevel.EMPTY }),
        expected(2_000 - sold, 0, 1_000),
      );
    expect(emptyAfter(1_250)).toEqual(parts(0, 1_000));
    expect(emptyAfter(1_300)).toEqual(parts(0, 0));
  });

  it('leaves a sleeve closed when the counter ran almost empty', () => {
    const sleeves = { ...cups, packName: 'sleeve', packSize: 50 };
    // 40 at the counter and 2 sleeves, 41 sold by the POS, and 2 cups are left.
    expect(
      completedCount(sleeves, half({ quantity: 2 }, true), expected(49, 50, 50)),
    ).toEqual(parts(2, 100));
  });

  it('gives nothing without a size', () => {
    expect(
      completedCount(
        { ...bag, fullSize: null },
        half({ level: StockLevel.HALF }),
        expected(1, 1),
      ),
    ).toBeNull();
  });
});

describe('the two places after some changes', () => {
  const after = (
    start: StockPlaces,
    { delivered = 0, wasted = 0, used = 0 },
    item: SizedItem = bag,
  ) =>
    placesAfter(item, start, {
      newStockParts: toStockParts(delivered),
      wastageParts: toStockParts(wasted),
      usedParts: toStockParts(used),
    });
  const places = (counter: number, storage: number, opened = 0) => ({
    ...parts(counter, storage),
    openedParts: toStockParts(opened),
  });

  it('takes sales and wastage from the counter, and new stock to storage', () => {
    expect(
      after(parts(500, 1_000), { delivered: 2_000, wasted: 100, used: 300 }),
    ).toEqual(places(100, 3_000));
  });

  it('opens whole packs once the counter is empty, and never more than there are', () => {
    expect(after(parts(0, 2_000), { used: 600 })).toEqual(places(400, 1_000, 1_000));
    expect(after(parts(500, 2_000), { used: 500 })).toEqual(places(0, 2_000));
    expect(after(parts(0, 3_000), { used: 1_000 })).toEqual(places(0, 2_000, 1_000));
    expect(after(parts(0, 250), { used: 100 })).toEqual(places(150, 0, 250));
    expect(after(parts(500, 1_000), { used: 9_000 })).toEqual(places(0, 0, 1_000));
    expect(after(parts(5, 20), { used: 12 }, cups)).toEqual(places(0, 13, 7));
  });

  it('gives nothing without a size or for an amount that is too large', () => {
    expect(after(parts(1, 1), {}, { ...bag, fullSize: null })).toBeNull();
    const huge = { counterParts: 0, storageParts: Number.MAX_SAFE_INTEGER };
    expect(after(huge, { delivered: 1 })).toBeNull();
  });
});

describe('isHigherAnswer', () => {
  const answer = (quantity: number | null, level: StockLevel | null) => ({
    quantity,
    level,
  });

  it.each([
    [answer(null, StockLevel.HALF), answer(null, StockLevel.ONE_THIRD), true],
    [answer(null, StockLevel.HALF), answer(null, StockLevel.HALF), false],
    [answer(null, StockLevel.EMPTY), answer(null, StockLevel.LOW), false],
    [answer(9, StockLevel.EMPTY), answer(8, StockLevel.FULL), true],
    [answer(8, StockLevel.FULL), answer(9, StockLevel.EMPTY), false],
    [answer(8, null), answer(8, null), false],
  ])('%o against %o: %s', (one, other, isHigher) => {
    expect(isHigherAnswer(one, other)).toBe(isHigher);
  });
});

describe('exact amounts', () => {
  it('stays exact up to the largest amount and refuses the next one', () => {
    expect(MAX_EXACT_BASE_UNITS).toBe(37_529_996_894_754);
    expect(toStockParts(MAX_EXACT_BASE_UNITS) / 240).toBe(
      MAX_EXACT_BASE_UNITS,
    );
    expect(() => toStockParts(MAX_EXACT_BASE_UNITS + 1)).toThrow(
      StockAmountTooLargeError,
    );
    expect(() => toStockParts(-MAX_EXACT_BASE_UNITS - 1)).toThrow(
      StockAmountTooLargeError,
    );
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
    ).toThrow(StockAmountTooLargeError);
    expect(() =>
      counterStockParts(
        sizesOf({ ...milk, fullSize: 1_000_000, openOneMeasured: false }),
        counted({ quantity: 2_147_483_647 }),
      ),
    ).toThrow(StockAmountTooLargeError);
  });

  it('takes tenths and refuses anything finer', () => {
    expect(toStockParts(12.3)).toBe(2952);
    expect(toStockParts(0.1)).toBe(24);
    expect(() => toStockParts(12.34)).toThrow(StockAmountNotExactError);
    expect(() => toStockParts(Number.NaN)).toThrow(StockAmountNotExactError);
  });

  it('never reports an amount that is not exact as too large', () => {
    const start = saved({ quantity: 1.0001 });

    expect(() => suggestStock(cups, changes({ start }))).toThrow(
      StockAmountNotExactError,
    );
  });

  it('marks one item with an impossible amount instead of failing the list', () => {
    const huge = { ...milk, fullSize: 1_000_000, openOneMeasured: false };
    const start = saved({ quantity: 2_147_483_647 });
    const none = { status: 'NONE', reason: 'AMOUNT_TOO_LARGE' };

    expect(restockNeed(huge, start, null)).toEqual({ ...none, buy: null });
    expect(suggestStock(huge, changes({ start }))).toEqual(none);
  });
});

describe('a saved count line', () => {
  const sizes = {
    baseUnit: StockBaseUnit.PIECE,
    fullSize: null,
    packName: 'pack',
    packSize: 50,
    storageByPack: true,
    openOneMeasured: false,
  };

  it('is read with the sizes that were saved on it', () => {
    const line = { ...counted({ quantity: 10, storageQuarters: 9 }), sizes };

    expect(stockPieces(savedLineParts(line))).toBe(122.5);
    expect(savedLineCount(line)).toBe(122.5);
  });

  it('is one by one in both places when it is from before the sizes', () => {
    const old = (quantity: number | null, storageQuarters: number | null) =>
      savedLineCount({ ...counted({ quantity, storageQuarters }), sizes: null });

    expect(old(35, 200)).toBe(85);
    expect(old(35, null)).toBeNull();
    expect(old(null, 200)).toBeNull();
    expect(
      savedLineParts({
        ...counted({ level: StockLevel.HALF, storageQuarters: 8 }),
        sizes: null,
      }),
    ).toBeNull();
  });

  it('counts full ones, the open one and packs of milk as cartons', () => {
    expect(
      savedLineCount({
        ...counted({
          quantity: 9,
          level: StockLevel.HALF,
          storageQuarters: 8,
        }),
        sizes: {
          baseUnit: StockBaseUnit.ML,
          fullSize: 1000,
          packName: 'case',
          packSize: 12_000,
          storageByPack: true,
          openOneMeasured: true,
        },
      }),
    ).toBe(33.5);
  });
});
