import { describe, expect, it } from 'vitest';
import {
  CountMethod,
  NO_ITEM_SIZES,
  StockBaseUnit,
  type StockMovementListItem,
} from '@coffee-shop/shared';
import {
  amountWords,
  enteredWords,
  monthRange,
  packOf,
  packWords,
  packsInReason,
  savedAmountWords,
  parseAmount,
  recordedTime,
} from './delivery-words';

describe('the words of a delivery', () => {
  it.each([
    [200, 'pcs', '200 pieces'],
    [1, 'pc', '1 piece'],
    [4000, 'ml', '4,000 ml'],
    [1, 'cartons', '1 carton'],
    [9, 'carton', '9 cartons'],
    [2, 'btl', '2 btl'],
    [12, undefined, '12'],
  ])('writes %s %s as %s', (quantity, unit, words) => {
    expect(amountWords(quantity, unit)).toBe(words);
  });

  it.each([
    ['1 sleeve of 50', '1 sleeve of 50', ''],
    ['1 sleeve of 50, van', '1 sleeve of 50', 'van'],
    ['van,1 sleeve of 50', '1 sleeve of 50', 'van'],
    ['van 1 sleeve of 50 late', '1 sleeve of 50', 'van, late'],
    ['van (1 sleeve of 50)', '1 sleeve of 50', 'van'],
    ['1 sleeve of 500', '1 sleeve of 500', ''],
    ['11 sleeves of 1,050', '11 sleeves of 1,050', ''],
    ['9 of the 10 big boxes of 50', '10 big boxes of 50', '9 of the'],
    ['1 2L crate of 50', '1 2L crate of 50', ''],
    ['1 big blue plastic box of 50', '1 big blue plastic box of 50', ''],
    ['2 PACKS of 25', '2 PACKS of 25', ''],
    ['1 bottle of 750 ml, 1 sleeve of 50', '1 sleeve of 50', '1 bottle of 750 ml'],
    ['5 pieces from the box of 50', undefined, undefined],
    ['5 from the box of 50', undefined, undefined],
    ['3 out of 50 cracked', undefined, undefined],
    ['2 pieces of 50 broken', undefined, undefined],
    ['2 broken out of 50', undefined, undefined],
    ['1 bottle of 750 ml broke', undefined, undefined],
    ['2 cartons of 1,000 ml', undefined, undefined],
    ['2 cups of 16 oz dropped', undefined, undefined],
    ['2 packs of 50g', undefined, undefined],
    ['1 bag of 5 kilos', undefined, undefined],
    ['1 Take-out tub of 50', '1 Take-out tub of 50', ''],
    ['van', undefined, undefined],
  ])('finds the pack words in “%s”', (reason, words, rest) => {
    const found = packsInReason({ reason, quantity: 50 }, undefined);
    expect(found?.words).toBe(words);
    expect(found?.rest).toBe(rest);
  });

  it('does not read items as packs, when the item has the name of a pack', () => {
    const boxes = { unit: 'box' };
    const read = (quantity: number, reason: string) =>
      packsInReason({ reason, quantity }, boxes);
    expect(read(2, '2 boxes of 50 crushed')).toBeNull();
    expect(read(2, '2 crates of 50')?.words).toBe('2 crates of 50');
  });

  it('reads the pack of an item with the same name only when the forms write it', () => {
    const milk = {
      unit: 'carton',
      baseUnit: StockBaseUnit.ML,
      fullSize: 1000,
      packName: 'Carton',
    };
    const read = (packSize: number, reason: string) =>
      packsInReason(
        { reason, quantity: 2000, baseUnit: StockBaseUnit.ML },
        { ...milk, packSize },
      )?.words;
    expect(read(12_000, '2 cartons of 12 leaked')).toBeUndefined();
    expect(read(12_000, '3 packs of 12 cartons')).toBe('3 packs of 12 cartons');
    expect(read(1000, '3 cartons of 1,000 ml')).toBe('3 cartons of 1,000 ml');
  });

  it('writes one pack and more packs', () => {
    expect(packWords(1, 50)).toBe('1 pack of 50');
    expect(packWords(4, 1000)).toBe('4 packs of 1,000');
  });

  describe('in the unit of the item, when that is a whole number', () => {
    const milk = {
      ...NO_ITEM_SIZES,
      countMethod: CountMethod.QUANTITY,
      unit: 'carton',
      baseUnit: StockBaseUnit.ML,
      fullSize: 1000,
      packName: 'case',
      packSize: 12_000,
    };
    const cups = {
      ...milk,
      unit: 'pcs',
      baseUnit: StockBaseUnit.PIECE,
      fullSize: null,
      packName: 'sleeve',
      packSize: 50,
    };
    const beans = {
      ...milk,
      countMethod: CountMethod.LEVEL,
      unit: 'bag',
      baseUnit: StockBaseUnit.G,
      packName: 'bag',
      packSize: 1000,
    };

    it.each([
      ['a case of cartons', milk, 2, '2 cases of 12 cartons = 24 cartons'],
      ['a sleeve of cups', cups, 2, '2 sleeves of 50 = 100 pieces'],
      ['one bag in a pack', beans, 2, '2 bags of 1,000 g'],
      [
        'a case that does not divide',
        { ...milk, packSize: 12_500 },
        1,
        '1 case of 12,500 ml = 12,500 ml',
      ],
      [
        'an item that is counted in ml',
        { ...milk, unit: 'ml' },
        2,
        '2 cases of 12,000 ml = 24,000 ml',
      ],
    ])('says %s', (_name, item, packs, words) => {
      const pack = packOf(item)!;

      expect(enteredWords(packs, pack.size, pack, item)).toBe(words);
    });

    it.each([
      [24_000, StockBaseUnit.ML, milk, '24 cartons'],
      [24_500, StockBaseUnit.ML, milk, '24,500 ml'],
      [6, null, milk, '6 cartons'],
      [2000, StockBaseUnit.G, beans, '2 bags'],
      // The item is measured in another unit now.
      [2000, StockBaseUnit.G, milk, '2,000 g'],
      [24_000, StockBaseUnit.ML, undefined, '24,000 ml'],
    ])('writes a saved %s %s', (quantity, baseUnit, item, words) => {
      expect(savedAmountWords(quantity, baseUnit, item)).toBe(words);
    });
  });

  it.each(['', ' ', '0', '-1', '1.5', 'four'])('refuses the amount "%s"', (text) => {
    expect(parseAmount(text)).toBeNull();
  });

  it.each([
    ['2026-12-28', 0, '2026-12-01', '2026-12-31'],
    ['2026-12-31', 1, '2026-11-01', '2026-11-30'],
    ['2027-01-01', 1, '2026-12-01', '2026-12-31'],
    ['2028-03-31', 1, '2028-02-01', '2028-02-29'],
  ])('on %s, %i months back is %s to %s', (day, monthsBack, from, to) => {
    expect(monthRange(day, monthsBack)).toEqual({ from, to });
  });

  it('adds the date only when an entry was recorded on another day', () => {
    const at = (recordedAt: string) =>
      recordedTime({ businessDate: '2026-12-27', recordedAt } as StockMovementListItem);

    expect(at('2026-12-27T02:45:00.000Z')).toBe('10:45 AM');
    expect(at('2026-12-27T16:30:00.000Z')).toBe('28 Dec 2026, 12:30 AM');
  });
});
