import {
  type ProductRecipe,
  type RecipeIngredient,
  type RecipeLine,
  RecipeUse,
  StockBaseUnit,
} from '@coffee-shop/shared';
import { describe, expect, it } from 'vitest';
import {
  cellOf,
  copyInto,
  draftOf,
  type DraftRow,
  toSizes,
  typedAmount,
} from './recipe-draft';

const item = (
  id: string,
  name: string,
  changes: Partial<RecipeIngredient> = {},
): [string, RecipeIngredient] => [
  id,
  {
    id,
    name,
    active: true,
    unit: StockBaseUnit.ML,
    isPackaging: false,
    missingSizes: [],
    ...changes,
  },
];
const items = new Map([
  item('milk', 'Full cream milk'),
  item('condensed', 'Condensed milk'),
  item('cocoa', 'Cocoa', { unit: StockBaseUnit.G }),
  item('cup', 'Cup', { unit: StockBaseUnit.PIECE, isPackaging: true }),
]);

const ml = (inventoryItemId: string, amount: number): RecipeLine => ({
  inventoryItemId,
  use: RecipeUse.AMOUNT,
  amountParts: amount * 240,
  unit: StockBaseUnit.ML,
});
const recipe = (sizes: Record<string, RecipeLine[] | null>): ProductRecipe => ({
  productId: 'latte',
  productName: 'Spanish Latte',
  number: 1,
  saveId: 'save-1',
  startsOn: '2026-12-27',
  nextStartsOn: '2026-12-29',
  sizes: Object.entries(sizes).map(([name, lines]) => ({
    id: `latte-${name}`,
    name,
    lines,
  })),
});
const row = (itemId: string, cells: DraftRow['cells'] = {}): DraftRow => ({
  itemId,
  cells,
});

describe('typedAmount', () => {
  it.each([
    ['150', 150],
    [' 2.5 ', 2.5],
    ['.5', 0.5],
    ['35.', 35],
    ['1,000', 1000],
  ])('reads %j', (text, amount) => {
    expect(typedAmount(text)).toBe(amount);
  });

  it.each(['', '.', '0', '0.0', '-5', '2.55', '1,5', '1 000', '35ml', '1e3', '1000001'])(
    'does not read %j',
    (text) => {
      expect(typedAmount(text)).toBeNull();
    },
  );
});

describe('draftOf and toSizes', () => {
  it('saves again exactly what was loaded', () => {
    const loaded = recipe({
      Regular: [ml('condensed', 2.5), ml('milk', 150)],
      Large: [
        { inventoryItemId: 'condensed', use: RecipeUse.NOT_USED },
        { inventoryItemId: 'milk', use: RecipeUse.AMOUNT_MISSING },
      ],
    });

    expect(
      toSizes(draftOf(loaded, items), ['latte-Regular', 'latte-Large'], items),
    ).toEqual([
      {
        sizeId: 'latte-Regular',
        lines: [
          { inventoryItemId: 'condensed', use: 'AMOUNT', amount: 2.5, unit: 'ML' },
          { inventoryItemId: 'milk', use: 'AMOUNT', amount: 150, unit: 'ML' },
        ],
      },
      {
        sizeId: 'latte-Large',
        lines: [
          { inventoryItemId: 'condensed', use: 'NOT_USED' },
          { inventoryItemId: 'milk', use: 'AMOUNT_MISSING' },
        ],
      },
    ]);
  });

  it('shows a new size as missing', () => {
    const [milk] = draftOf(recipe({ Regular: [ml('milk', 150)], New: null }), items);

    expect(cellOf(milk!, 'latte-New')).toEqual({ text: '', notUsed: false });
  });

  it('asks again for an amount in a unit that the item no longer has', () => {
    const [cocoa] = draftOf(recipe({ Regular: [ml('cocoa', 35)] }), items);

    expect(cellOf(cocoa!, 'latte-Regular')).toEqual({
      text: '',
      notUsed: false,
      was: '35 ml',
    });
  });
});

describe('copyInto', () => {
  const sizes = [
    { id: 'regular', name: 'Regular', lines: null },
    { id: 'small', name: 'Small', lines: null },
  ];
  const source = recipe({ ' regular': [ml('milk', 150), ml('condensed', 35)] });

  it('copies by size name, and leaves other sizes missing', () => {
    const result = copyInto([], sizes, source, items);

    expect(result).toEqual({
      draft: [
        row('condensed', {
          regular: { text: '35', notUsed: false },
          small: { text: '', notUsed: false },
        }),
        row('milk', {
          regular: { text: '150', notUsed: false },
          small: { text: '', notUsed: false },
        }),
      ],
      copied: 2,
      unmatchedSizes: ['Small'],
    });
  });

  it('keeps what the owner entered, and fills only what is missing', () => {
    const typed = [
      row('cocoa'),
      row('milk', { regular: { text: '180', notUsed: false } }),
      row('condensed', {
        regular: { text: '', notUsed: false },
        small: { text: '', notUsed: true },
      }),
    ];

    const { draft } = copyInto(typed, sizes, source, items);

    expect(
      draft.map((next) => [
        next.itemId,
        cellOf(next, 'regular').text,
        cellOf(next, 'small').notUsed,
      ]),
    ).toEqual([
      ['cocoa', '', false],
      ['milk', '180', false],
      ['condensed', '35', true],
    ]);
  });

  it('does not copy an item that is a cup or lid now', () => {
    const result = copyInto([], sizes, recipe({ Regular: [ml('cup', 1)] }), items);

    expect(result).toMatchObject({ draft: [], copied: 0 });
  });
});
