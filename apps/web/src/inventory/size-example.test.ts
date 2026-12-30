import { describe, expect, it } from 'vitest';
import {
  CountMethod,
  NO_ITEM_SIZES,
  StockBaseUnit,
  type ItemSizeRulesInput,
} from '@coffee-shop/shared';
import { sizeExample } from './size-example';

const milk: ItemSizeRulesInput = {
  ...NO_ITEM_SIZES,
  countMethod: CountMethod.QUANTITY,
  reconciled: false,
  baseUnit: StockBaseUnit.ML,
  fullSize: 1000,
  packName: 'case',
  packSize: 12_000,
};
const syrup: ItemSizeRulesInput = {
  ...milk,
  countMethod: CountMethod.LEVEL,
  fullSize: 750,
  packName: 'bottle',
  packSize: 750,
};
const cups: ItemSizeRulesInput = {
  ...milk,
  baseUnit: StockBaseUnit.PIECE,
  fullSize: null,
  packName: null,
  packSize: null,
};

describe('sizeExample', () => {
  it.each([
    [
      'how full',
      syrup,
      'container',
      'half at the counter and 2 sealed bottles = 375 ml + 1,500 ml = 1,875 ml.',
    ],
    [
      'how full, an odd size and no pack name',
      { ...syrup, fullSize: 355, packSize: 355, packName: null },
      'container',
      'half at the counter and 2 sealed packs = 177.5 ml + 710 ml = 887.5 ml.',
    ],
    [
      'how full, in grams',
      { ...syrup, baseUnit: StockBaseUnit.G, fullSize: 1000, packSize: 500, packName: 'Bag' },
      'bag',
      'half at the counter and 2 sealed bags = 500 g + 1,000 g = 1,500 g.',
    ],
    [
      'single ones',
      milk,
      'carton',
      '5 cartons at the counter and 24 in storage = 29 cartons.',
    ],
    [
      'single ones and the open one',
      { ...milk, openOneMeasured: true },
      'carton',
      '5 full cartons and a half open one at the counter, and 24 in storage = 29.5 cartons.',
    ],
    [
      'packs',
      { ...milk, storageByPack: true },
      'carton',
      '5 cartons at the counter and 2 cases in storage = 5,000 ml + 24,000 ml = 29,000 ml.',
    ],
    [
      'packs and the open one',
      { ...milk, storageByPack: true, openOneMeasured: true },
      'carton',
      '5 full cartons and a half open one at the counter, and 2 cases in storage = 5,500 ml + 24,000 ml = 29,500 ml.',
    ],
    [
      'packs of pieces',
      { ...cups, packName: 'box', packSize: 100, storageByPack: true },
      'pcs',
      '5 pieces at the counter and 2 boxes in storage = 5 pieces + 200 pieces = 205 pieces.',
    ],
    [
      'cups and lids',
      { ...cups, reconciled: true },
      'pcs',
      '20 at the counter and 100 in storage. Staff enter 20, then 100.',
    ],
    [
      'cups and lids with a pack',
      { ...cups, reconciled: true, packName: 'sleeve', packSize: 50 },
      'pcs',
      '20 at the counter and 2 sleeves of 50 in storage. Staff enter 20, then 100.',
    ],
  ])('works out %s', (_name, item, unit, words) => {
    expect(sizeExample(item, unit)).toBe(words);
  });

  it('gives none while a size is missing', () => {
    expect(sizeExample({ ...syrup, fullSize: null }, 'container')).toBeNull();
    expect(sizeExample({ ...syrup, packSize: null }, 'container')).toBeNull();
    expect(sizeExample({ ...syrup, baseUnit: null }, 'container')).toBeNull();
  });
});
