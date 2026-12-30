import {
  type ProductRecipe,
  type RecipeIngredient,
  type RecipeLine,
  RecipeUse,
  StockBaseUnit,
} from '@coffee-shop/shared';
import { describe, expect, it } from 'vitest';
import {
  addSizes,
  cellOf,
  copyInto,
  draftOf,
  inUnitsOf,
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
    shotParts: null,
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
  usesNoIngredients: false,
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
      toSizes(draftOf(loaded, items), ['latte-Regular', 'latte-Large']),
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

  it('shows an ingredient as not used in a size that does not name it', () => {
    const loaded = recipe({
      Regular: [ml('condensed', 35), ml('milk', 150)],
      Large: [ml('milk', 200)],
    });

    const [condensed] = draftOf(loaded, items);

    // The server names it as missing when the size does not know about it.
    expect(cellOf(condensed!, 'latte-Large')).toEqual({ text: '', notUsed: true });
  });

  it('asks again for an amount in a unit that the item no longer has', () => {
    const [cocoa] = draftOf(recipe({ Regular: [ml('cocoa', 35)] }), items);

    expect(cellOf(cocoa!, 'latte-Regular')).toEqual({
      text: '',
      notUsed: false,
      was: { text: '35', unit: 'ML' },
    });
  });
});

describe('inUnitsOf', () => {
  const inGrams = new Map([
    ...items,
    item('milk', 'Full cream milk', { unit: StockBaseUnit.G }),
  ]);
  const amount = (changes = {}) =>
    row('milk', {
      regular: { text: '35', notUsed: false, unit: StockBaseUnit.ML, ...changes },
    });

  it('asks again for each amount after the unit of its item changed', () => {
    const [milk] = inUnitsOf([amount()], inGrams);

    expect(cellOf(milk!, 'regular')).toEqual({
      text: '',
      notUsed: false,
      was: { text: '35', unit: 'ML' },
    });
  });

  it('gives the amount back when the unit is right again', () => {
    expect(inUnitsOf(inUnitsOf([amount()], inGrams), items)).toEqual([amount()]);
  });

  it('gives it back also after an amount was typed in the wrong unit', () => {
    const [milk] = inUnitsOf([amount()], inGrams);
    const typed = row('milk', {
      regular: { ...cellOf(milk!, 'regular'), text: '40', unit: StockBaseUnit.G },
    });

    expect(cellOf(inUnitsOf([typed], items)[0]!, 'regular')).toMatchObject({
      text: '35',
      unit: 'ML',
    });
  });

  it('also does so behind "not used", which the owner can untick', () => {
    const [milk] = inUnitsOf([amount({ notUsed: true })], inGrams);

    expect(cellOf(milk!, 'regular')).toMatchObject({ text: '', notUsed: true });
  });

  it('changes nothing while the unit is the same or not known', () => {
    const unknown = new Map([item('milk', 'Full cream milk', { unit: null })]);

    for (const now of [items, unknown, new Map()]) {
      expect(inUnitsOf([amount()], now)).toEqual([amount()]);
    }
  });
});

describe('addSizes', () => {
  const loaded = draftOf(
    recipe({
      Regular: [ml('milk', 150)],
      Large: [ml('condensed', 35), ml('milk', 220)],
    }),
    items,
  );
  const typed = [row('milk', { 'latte-Regular': { text: '180', notUsed: false } })];

  it('takes the saved amounts of a new size, and keeps what was typed', () => {
    const [milk, condensed] = addSizes(typed, loaded, ['latte-Large'], []);

    expect(cellOf(milk!, 'latte-Regular').text).toBe('180');
    expect(cellOf(milk!, 'latte-Large').text).toBe('220');
    expect(condensed!.itemId).toBe('condensed');
    expect(cellOf(condensed!, 'latte-Large').text).toBe('35');
    expect(cellOf(condensed!, 'latte-Regular').notUsed).toBe(true);
  });

  it('does not bring back an ingredient that the owner just removed', () => {
    expect(
      addSizes(typed, loaded, ['latte-Large'], ['condensed']).map(
        ({ itemId }) => itemId,
      ),
    ).toEqual(['milk']);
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
          regular: { text: '35', notUsed: false, unit: StockBaseUnit.ML },
          small: { text: '', notUsed: false },
        }),
        row('milk', {
          regular: { text: '150', notUsed: false, unit: StockBaseUnit.ML },
          small: { text: '', notUsed: false },
        }),
      ],
      copied: 2,
      inactive: [],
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

    const { draft, copied } = copyInto(typed, sizes, source, items);

    // Milk was complete for the size that the other drink has.
    expect(copied).toBe(1);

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

  it('keeps the note about an old unit when there is nothing to fill in', () => {
    const typed = [
      row('milk', { regular: { text: '', notUsed: false, was: { text: '35', unit: StockBaseUnit.G } } }),
    ];
    const missing = recipe({
      Regular: [{ inventoryItemId: 'milk', use: RecipeUse.AMOUNT_MISSING }],
    });

    const result = copyInto(typed, sizes, missing, items);

    expect(result.copied).toBe(0);
    expect(cellOf(result.draft[0]!, 'regular').was).toEqual({
      text: '35',
      unit: 'G',
    });
  });

  it('leaves out an inactive item, and names it', () => {
    const withOld = new Map([...items, item('old', 'Old syrup', { active: false })]);

    const result = copyInto(
      [],
      sizes,
      recipe({ Regular: [ml('milk', 150), ml('old', 5)] }),
      withOld,
    );

    expect(result.draft.map(({ itemId }) => itemId)).toEqual(['milk']);
    expect(result).toMatchObject({ copied: 1, inactive: ['Old syrup'] });
  });

  it('does not copy an item that is a cup or lid now', () => {
    const result = copyInto([], sizes, recipe({ Regular: [ml('cup', 1)] }), items);

    expect(result).toMatchObject({ draft: [], copied: 0 });
  });
});
