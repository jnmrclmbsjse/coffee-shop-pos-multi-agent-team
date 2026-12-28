import { describe, expect, it } from 'vitest';
import { StockGapReason } from './domain.js';
import { countedPieces, reasonsForGap, stockGap } from './stock-gaps.js';

describe('reasons for a gap', () => {
  it('offers only reasons that fit "short" for missing stock', () => {
    const reasons = reasonsForGap(-2);
    expect(reasons).toContain(StockGapReason.DAMAGED);
    expect(reasons).not.toContain(StockGapReason.DELIVERY_NOT_RECORDED);
    expect(reasons).not.toContain(StockGapReason.DRINK_NOT_MADE);
  });

  it('starts with the usual reasons for "short"', () => {
    expect(reasonsForGap(-2).slice(0, 3)).toEqual([
      StockGapReason.DAMAGED,
      StockGapReason.SPILLED_OR_REMADE,
      StockGapReason.UNKNOWN,
    ]);
    expect(reasonsForGap(-2)).toHaveLength(8);
    expect(reasonsForGap(2)).toHaveLength(5);
  });

  it('offers only reasons that fit "over" for extra stock', () => {
    const reasons = reasonsForGap(2);
    expect(reasons).toContain(StockGapReason.DELIVERY_NOT_RECORDED);
    expect(reasons).not.toContain(StockGapReason.DAMAGED);
    expect(reasons).not.toContain(StockGapReason.USED_BY_STAFF);
  });

  it('asks for no reason without a gap or without an expected number', () => {
    expect(reasonsForGap(0)).toEqual([]);
    expect(reasonsForGap(null)).toEqual([]);
  });
});

describe('the gap of a cup or lid', () => {
  it('adds counter and storage by piece', () => {
    expect(countedPieces({ quantity: 27, storageQuarters: 400 })).toBe(127);
    expect(countedPieces({ quantity: 0, storageQuarters: 0 })).toBe(0);
  });

  it('is below zero when short, and unknown without both numbers', () => {
    expect(stockGap(127, 129)).toBe(-2);
    expect(stockGap(129, 129)).toBe(0);
    expect(stockGap(null, 129)).toBeNull();
    expect(stockGap(127, null)).toBeNull();
  });
});
