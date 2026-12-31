import { PARTS_PER_BASE_UNIT, StockBaseUnit } from '@coffee-shop/shared';
import { describe, expect, it } from 'vitest';
import { leftWords } from './ingredient-words';

const bottle = {
  unit: 'bottle',
  baseUnit: StockBaseUnit.ML,
  fullSize: 360,
  packName: null,
  packSize: null,
};

describe('leftWords', () => {
  it.each([
    // Halfway between a third and a half: the lower one, as in the report.
    [150, 'about ⅓ bottle left'],
    [151, 'about ½ bottle left'],
    [0, 'nothing left'],
  ])('LeftWords_%dMlOf360_%s', (amount, words) => {
    expect(leftWords(amount * PARTS_PER_BASE_UNIT, bottle)).toBe(words);
  });
});
