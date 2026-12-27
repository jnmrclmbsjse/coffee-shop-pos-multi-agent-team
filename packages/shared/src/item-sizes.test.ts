import { describe, expect, it } from 'vitest';
import { CountMethod } from './domain.js';
import {
  itemSizeProblems,
  missingSizes,
  NO_ITEM_SIZES,
  StockBaseUnit,
  type ItemSizeRulesInput,
} from './item-sizes.js';

const sizes = (
  changes: Partial<ItemSizeRulesInput> = {},
): ItemSizeRulesInput => ({
  ...NO_ITEM_SIZES,
  countMethod: CountMethod.QUANTITY,
  reconciled: false,
  ...changes,
});
const bottle = sizes({
  baseUnit: StockBaseUnit.ML,
  fullSize: 360,
  packName: 'can',
  packSize: 355,
});

describe('itemSizeProblems', () => {
  it('accepts an item without any size, and a complete one', () => {
    expect(itemSizeProblems(sizes())).toEqual([]);
    expect(itemSizeProblems(bottle)).toEqual([]);
  });

  it.each([
    ['fullSize', 0],
    ['fullSize', -1],
    ['fullSize', 1.5],
    ['fullSize', 1_000_001],
    ['packSize', 0],
    ['packSize', 1_000_001],
    ['buyWhenStorageBelow', 0],
    ['buyWhenStorageBelow', 2.5],
  ] as const)('refuses %s of %s', (field, value) => {
    expect(itemSizeProblems({ ...bottle, [field]: value })).toEqual([
      expect.objectContaining({ field, reason: 'NOT_A_VALID_AMOUNT' }),
    ]);
  });

  it.each([1, 1_000_000])('accepts %s as an amount', (value) => {
    expect(
      itemSizeProblems({
        ...bottle,
        fullSize: value,
        packSize: value,
        buyWhenStorageBelow: value,
      }),
    ).toEqual([]);
  });

  it.each([
    [{ fullSize: 360 }, 'baseUnit', 'BASE_UNIT_REQUIRED'],
    [{ packName: 'can', packSize: 355 }, 'baseUnit', 'BASE_UNIT_REQUIRED'],
    [{ packName: 'can' }, 'packSize', 'PACK_SIZE_REQUIRED'],
    [
      { baseUnit: StockBaseUnit.ML, packSize: 355 },
      'packName',
      'PACK_NAME_REQUIRED',
    ],
    [{ ...bottle, packName: '  ' }, 'packName', 'PACK_NAME_REQUIRED'],
    [{ packName: '  ' }, 'packName', 'PACK_NAME_REQUIRED'],
    [
      { ...bottle, packName: 'x'.repeat(31) },
      'packName',
      'PACK_NAME_TOO_LONG',
    ],
    [{ storageByPack: true }, 'packSize', 'PACK_SIZE_REQUIRED'],
    [{ openOneMeasured: true }, 'fullSize', 'FULL_SIZE_REQUIRED'],
  ])('refuses %j', (changes, field, reason) => {
    expect(itemSizeProblems(sizes(changes))).toEqual([
      expect.objectContaining({ field, reason }),
    ]);
  });
});

describe('cups and lids that are compared with sales', () => {
  const cup = sizes({
    reconciled: true,
    baseUnit: StockBaseUnit.PIECE,
    packName: 'pack',
    packSize: 50,
  });

  it('can have a pack, and 1 as the size of a full one', () => {
    expect(itemSizeProblems(sizes({ reconciled: true }))).toEqual([]);
    expect(itemSizeProblems(cup)).toEqual([]);
    expect(itemSizeProblems({ ...cup, fullSize: 1 })).toEqual([]);
  });

  it.each([
    [{ storageByPack: true }, 'storageByPack'],
    [{ packName: null, packSize: null, storageByPack: true }, 'storageByPack'],
    [{ openOneMeasured: true }, 'openOneMeasured'],
    [{ baseUnit: StockBaseUnit.ML }, 'baseUnit'],
    [{ baseUnit: StockBaseUnit.G }, 'baseUnit'],
    [{ fullSize: 12 }, 'fullSize'],
  ])('cannot have %j', (changes, field) => {
    expect(itemSizeProblems({ ...cup, ...changes })).toEqual([
      expect.objectContaining({ field, reason: 'COMPARED_IN_PIECES' }),
    ]);
  });
});

describe('missingSizes', () => {
  it('needs every size for a how-full item', () => {
    const item = { countMethod: CountMethod.LEVEL };

    expect(missingSizes({ ...sizes(), ...item })).toEqual([
      'BASE_UNIT',
      'FULL_SIZE',
      'PACK_SIZE',
    ]);
    expect(missingSizes({ ...bottle, ...item })).toEqual([]);
  });

  it('needs nothing for an item counted in pieces', () => {
    const item = { countMethod: CountMethod.QUANTITY };

    expect(missingSizes({ ...sizes(), ...item })).toEqual([]);
    expect(
      missingSizes({ ...sizes({ baseUnit: StockBaseUnit.PIECE }), ...item }),
    ).toEqual([]);
  });

  it('needs the size of one for a counted item measured in ml or g', () => {
    expect(
      missingSizes({
        ...sizes({ baseUnit: StockBaseUnit.ML }),
      }),
    ).toEqual(['FULL_SIZE']);
  });
});
