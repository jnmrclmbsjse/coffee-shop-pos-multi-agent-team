import { describe, expect, it } from 'vitest';
import {
  countedTotal,
  expectedStock,
  formatStorageQuarters,
  stockGap,
} from './stock.js';

const pieces = (quantity: number | null, storage: number | null) =>
  countedTotal({
    quantity,
    storageQuarters: storage === null ? null : storage * 4,
  });

describe('stock at the counter and in storage', () => {
  it('Expected_RefillFromStorage_LeavesGapZero', () => {
    const expected = expectedStock({
      startingQty: pieces(10, 100),
      deliveriesQty: 0,
      wastageQty: 0,
      soldQty: 25,
    });

    expect(expected).toBe(85);
    expect(stockGap(pieces(35, 50), expected)).toBe(0);
  });

  it('gives the same gap for any split between counter and storage', () => {
    for (const counter of [0, 1, 35, 85]) {
      expect(stockGap(pieces(counter, 85 - counter), 85)).toBe(0);
    }
  });

  it('Expected_NewStockAndWastage_ChangeTotalOnce', () => {
    expect(
      expectedStock({
        startingQty: 100,
        deliveriesQty: 50,
        wastageQty: 3,
        soldQty: 25,
      }),
    ).toBe(122);
  });

  it('Expected_SalesExceedStock_StaysNegativeInRecord', () => {
    expect(
      expectedStock({
        startingQty: 2,
        deliveriesQty: 0,
        wastageQty: 0,
        soldQty: 3,
      }),
    ).toBe(-1);
  });

  it('OnHand_StorageBlank_IsNotZero', () => {
    expect(pieces(27, null)).toBeNull();
    expect(stockGap(pieces(27, null), 27)).toBeNull();
    expect(pieces(27, 0)).toBe(27);
  });

  it('OnHand_CounterBlank_IsNotZero', () => {
    expect(pieces(null, 50)).toBeNull();
    expect(pieces(0, 50)).toBe(50);
  });

  it('gives no expected number and no gap without a starting point', () => {
    const expected = expectedStock({
      startingQty: null,
      deliveriesQty: 50,
      wastageQty: 0,
      soldQty: 1,
    });

    expect(expected).toBeNull();
    expect(stockGap(100, expected)).toBeNull();
  });

  it.each([
    [0, '0'],
    [1, '¼'],
    [2, '½'],
    [4, '1'],
    [11, '2¾'],
    [400, '100'],
  ])('writes %i quarters as %s', (quarters, text) => {
    expect(formatStorageQuarters(quarters)).toBe(text);
  });
});
