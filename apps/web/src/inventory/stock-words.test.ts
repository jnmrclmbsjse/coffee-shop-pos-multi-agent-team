import { describe, expect, it } from 'vitest';
import { StockBaseUnit } from '@coffee-shop/shared';
import { baseUnitWord, packAmount, packSizeWords, packWord } from './stock-words';

describe('the words of a pack', () => {
  it.each([
    ['carton', 'carton', 'cartons'],
    ['box', 'box', 'boxes'],
    ['pouch', 'pouch', 'pouches'],
    ['glass', 'glass', 'glasses'],
    ['tray', 'tray', 'trays'],
    ['supply', 'supply', 'supplies'],
    // The owner can type more than one.
    ['cans', 'can', 'cans'],
    ['Boxes', 'Box', 'Boxes'],
    ['6-pack', '6-pack', '6-packs'],
    [null, 'pack', 'packs'],
  ])('writes one and more of %s', (name, one, more) => {
    expect(packWord(name, 1)).toBe(one);
    expect(packWord(name, 4)).toBe(more);
  });

  it.each([
    [0, '0 cartons'],
    [1, '¼ carton'],
    [4, '1 carton'],
    [5, '1¼ cartons'],
    [9, '2¼ cartons'],
    [6000, '1,500 cartons'],
  ])('writes %i quarters as %s', (quarters, words) => {
    expect(packAmount(quarters, 'carton')).toBe(words);
  });

  it('says what one pack holds', () => {
    expect(packSizeWords(StockBaseUnit.PIECE, 50)).toBe('50 pieces');
    expect(packSizeWords(StockBaseUnit.ML, 12_000)).toBe('12,000 ml');
    expect(baseUnitWord(StockBaseUnit.PIECE, 1)).toBe('piece');
    expect(baseUnitWord(StockBaseUnit.G, 1)).toBe('g');
  });
});
