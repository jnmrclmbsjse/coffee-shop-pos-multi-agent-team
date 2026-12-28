import { describe, expect, it } from 'vitest';
import type { StockMovementListItem } from '@coffee-shop/shared';
import {
  amountWords,
  monthRange,
  packWords,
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

  it('writes one pack and more packs', () => {
    expect(packWords(1, 50)).toBe('1 pack of 50');
    expect(packWords(4, 1000)).toBe('4 packs of 1,000');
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
