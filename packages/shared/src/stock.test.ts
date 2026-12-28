import { describe, expect, it } from 'vitest';
import { formatStorageQuarters } from './stock.js';

describe('amounts in storage', () => {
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
