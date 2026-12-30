import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  type GuideDayResult,
  type IngredientGuideReport,
  type IngredientGuideRow,
  StockBaseUnit,
  StockLevel,
  SuggestionResponse,
  toStockParts,
} from '@coffee-shop/shared';
import { IngredientGuidePanel } from './IngredientGuidePanel';

const bottle = {
  unit: 'bottle',
  baseUnit: StockBaseUnit.ML,
  fullSize: 330,
  packName: 'can',
  packSize: 330,
};
const answers = (amount: number, level: StockLevel, cans = 0) => ({
  parts: toStockParts(amount),
  quantity: null,
  level,
  storageQuarters: cans * 4,
  storageByPack: true,
});
const DATES = [21, 22, 23, 24, 25, 26, 27].map((day) => `2026-12-${day}`);

const row = (
  itemName: string,
  rest: Partial<IngredientGuideRow> = {},
): IngredientGuideRow => ({
  inventoryItemId: itemName,
  itemName,
  ...bottle,
  expected: answers(275, StockLevel.THREE_QUARTERS),
  reason: null,
  drinks: [],
  counted: answers(165, StockLevel.HALF),
  state: 'COUNTED',
  missingPlace: null,
  gapParts: toStockParts(-110),
  isGap: true,
  startedOn: '2026-12-26',
  openingGapParts: null,
  openingIsGap: null,
  recent: [],
  ...rest,
});
const same = {
  counted: answers(247.5, StockLevel.THREE_QUARTERS),
  gapParts: toStockParts(-27.5),
  isGap: false,
};
const withoutNumber = (reason: IngredientGuideRow['reason'], drinks: string[] = []) => ({
  expected: null,
  reason,
  drinks,
  gapParts: null,
  isGap: null,
  startedOn: null,
});

const day = (
  index: number,
  amount: number | null,
  isGap: boolean | null,
): GuideDayResult => ({
  ...bottle,
  businessDate: DATES[index]!,
  gapParts: amount === null ? null : toStockParts(amount),
  isGap,
  mayBeTooHigh: false,
});
/** A gap on each of the first days, one after the other. */
const gapsOn = (...amounts: number[]) =>
  amounts.map((amount, index) => day(index, amount, true));

const report = (
  rows: IngredientGuideRow[],
  rest: Partial<IngredientGuideReport> = {},
): IngredientGuideReport => ({
  businessDate: '2026-12-27',
  state: 'SAVED',
  rows,
  days: DATES.map((businessDate) => ({ businessDate, state: 'SAVED' })),
  ...rest,
});

const answer = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
const renderPanel = () =>
  render(<IngredientGuidePanel businessDate="2026-12-27" />, {
    wrapper: MemoryRouter,
  });
const show = async (body: IngredientGuideReport) => {
  vi.mocked(fetch).mockResolvedValue(answer(body));
  renderPanel();
  await vi.waitFor(() =>
    expect(screen.queryByText('Loading ingredients…')).not.toBeInTheDocument(),
  );
};
const rowOf = (name: string) =>
  screen.getByRole('rowheader', { name: new RegExp(`^${name}`) }).closest('tr')!;
const cells = (name: string) =>
  within(rowOf(name))
    .getAllByRole('cell')
    .map((cell) => cell.textContent);

describe('IngredientGuidePanel', () => {
  beforeEach(() => vi.stubGlobal('fetch', vi.fn()));
  afterEach(() => vi.unstubAllGlobals());

  it('shows expected, counted and a difference that people can picture', async () => {
    await show(report([row('Condensed milk')]));

    expect(
      screen.getByRole('table', { name: 'Ingredients: expected and counted' }),
    ).toBeInTheDocument();
    expect(cells('Condensed milk').slice(0, 3)).toEqual([
      'Half165 ml in total',
      'Three-quarters275 ml in total',
      'About ⅓ bottle short (110 ml)',
    ]);
    expect(vi.mocked(fetch).mock.calls[0]![0]).toContain(
      '/inventory/ingredient-guide?businessDate=2026-12-27',
    );
  });

  it('names storage, and whole ones of an item counted by number', async () => {
    const milk = {
      unit: 'carton',
      fullSize: 1000,
      packName: null,
      packSize: null,
    };
    await show(
      report([
        row('Condensed milk', {
          expected: answers(935, StockLevel.THREE_QUARTERS, 2),
        }),
        row('Milk', {
          ...milk,
          expected: {
            parts: toStockParts(4500),
            quantity: 2,
            level: StockLevel.HALF,
            storageQuarters: 8,
            storageByPack: false,
          },
          counted: {
            parts: toStockParts(6000),
            quantity: 6,
            level: StockLevel.EMPTY,
            storageQuarters: 0,
            storageByPack: false,
          },
          gapParts: toStockParts(1500),
        }),
        row('Straws', {
          unit: 'pcs',
          baseUnit: StockBaseUnit.PIECE,
          fullSize: 1,
          packName: null,
          packSize: null,
          expected: {
            parts: toStockParts(50),
            quantity: 50,
            level: null,
            storageQuarters: 0,
            storageByPack: false,
          },
          counted: {
            parts: toStockParts(47),
            quantity: 47,
            level: null,
            storageQuarters: 0,
            storageByPack: false,
          },
          gapParts: toStockParts(-3),
        }),
      ]),
    );

    expect(cells('Condensed milk')[1]).toBe(
      'Three-quarters2 cans in storage935 ml in total',
    );
    expect(cells('Milk').slice(0, 3)).toEqual([
      '6 cartons, open one: Empty6,000 ml in total',
      '2 cartons, open one: Half2 cartons in storage4,500 ml in total',
      'About 1½ cartons over (1,500 ml)',
    ]);
    expect(cells('Straws').slice(0, 3)).toEqual([
      '47 pieces',
      '50 pieces',
      '3 pieces short',
    ]);
  });

  it('does not call a small difference a gap', async () => {
    await show(report([row('Condensed milk', same)]));

    expect(cells('Condensed milk')[2]).toBe('No clear difference (27.5 ml less)');
    expect(rowOf('Condensed milk').querySelector('.ingredient-guide-gap')).toBeNull();
  });

  it('puts gaps first, the largest share of the expected amount on top', async () => {
    const pieces = (total: number) => ({
      unit: 'pcs',
      baseUnit: StockBaseUnit.PIECE,
      fullSize: 1,
      packName: null,
      packSize: null,
      expected: { ...answers(total, StockLevel.FULL), quantity: total, level: null },
    });
    await show(
      report([
        row('Alpha', same),
        row('Bravo', withoutNumber('SIZE_MISSING')),
        // 4 of 200 is less to worry about than half a bottle.
        row('Charlie', { ...pieces(200), gapParts: toStockParts(-4) }),
        row('Delta', { gapParts: toStockParts(-110) }),
        // Nearly nothing was expected, so one full bottle is the measure.
        row('Echo', {
          expected: answers(1, StockLevel.EMPTY),
          gapParts: toStockParts(100),
        }),
        row('Foxtrot', { ...same, recent: gapsOn(-110, -110) }),
      ]),
    );
    expect(
      screen.getAllByRole('rowheader').map((cell) => cell.textContent),
    ).toEqual(['Delta', 'Echo', 'Charlie', 'Foxtrot', 'Bravo', 'Alpha']);
  });

  it('links each item to the page where its size is', async () => {
    await show(report([row('Condensed milk')]));
    expect(screen.getByRole('link', { name: 'Condensed milk' })).toHaveAttribute(
      'href',
      '/inventory/items/Condensed%20milk/edit',
    );
  });

  it('calls an amount without a count an estimate, never zero', async () => {
    await show(
      report([
        row('Condensed milk', {
          state: 'NOT_COUNTED',
          counted: null,
          gapParts: null,
          isGap: null,
          startedOn: '2026-12-25',
        }),
        row('Beans', {
          state: 'HALF_COUNTED',
          missingPlace: 'STORAGE',
          counted: null,
          gapParts: null,
          isGap: null,
        }),
        row('Cocoa', {
          state: 'HALF_COUNTED',
          missingPlace: 'COUNTER',
          counted: null,
          gapParts: null,
          isGap: null,
        }),
      ]),
    );
    expect(cells('Condensed milk').slice(0, 4)).toEqual([
      'Not counted',
      'Three-quarters275 ml in total',
      'Not known',
      'Estimate. Last counted Fri 25 Dec.',
    ]);
    expect(cells('Beans')[0]).toBe('Storage not counted');
    expect(cells('Cocoa')[0]).toBe('Counter not counted');
  });

  it('says why a number is not there, and where to fix it', async () => {
    await show(
      report([
        row('Beans', withoutNumber('AMOUNT_MISSING', ['Mocha'])),
        row('Cocoa', withoutNumber('AMOUNT_MISSING', ['Latte', 'Mocha'])),
        row('Honey', withoutNumber('UNIT_CHANGED', ['A', 'B', 'C', 'D', 'E'])),
        row('Oat milk', withoutNumber('SIZE_MISSING')),
        row('Matcha', withoutNumber('NO_STARTING_POINT')),
        row('Sugar', withoutNumber('MOVEMENT_UNIT')),
        row('Syrup', withoutNumber('AMOUNT_TOO_LARGE')),
      ]),
    );
    expect(cells('Beans')[1]).toBe('No number');
    expect(cells('Beans')[3]).toBe(
      'The recipe of Mocha has no amount for this item. Add it on the product page.',
    );
    expect(cells('Cocoa')[3]).toBe(
      'The recipes of Latte, Mocha have no amount for this item. Add it on the product pages.',
    );
    expect(cells('Honey')[3]).toBe(
      'The unit of this item changed. Enter the amount again on the product pages of A, B, C and 2 more.',
    );
    expect(cells('Oat milk')[3]).toBe('No size entered. Add it on the item page.');
    expect(cells('Matcha')[3]).toBe(
      'Starts after staff count the counter and storage once.',
    );
    expect(cells('Sugar')[3]).toBe(
      'New stock or wastage was entered in a unit this item does not use. Check Deliveries.',
    );
    expect(cells('Syrup')[3]).toMatch(/too large/);
  });

  describe('products without a recipe', () => {
    it('names the ones that all numbers share once, above the table', async () => {
      await show(
        report([
          row('Condensed milk', { drinks: ['Croissant'] }),
          row('Beans', { drinks: ['Croissant', 'Tuna melt'] }),
          // Its number is missing for another reason.
          row('Cocoa', withoutNumber('AMOUNT_MISSING', ['Mocha'])),
        ]),
      );
      const warning = screen.getByText(/^Expected amounts may be too high/);
      expect(warning).toHaveTextContent(
        'Expected amounts may be too high, so a shortage may be smaller than shown. Sold without a recipe: Croissant. In Products, add a recipe or tick “This product uses no ingredients”. Days already closed do not change.',
      );
      expect(within(warning).getByRole('link', { name: 'Products' })).toHaveAttribute(
        'href',
        '/catalog/products?recipe=no-list',
      );
      expect(
        warning.compareDocumentPosition(screen.getByRole('table')) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
      expect(cells('Condensed milk')[3]).toBe('');
      expect(cells('Beans')[3]).toBe(
        'Expected may be too high. No recipe for Tuna melt.',
      );
    });

    it('keeps the warning on the row when another number is without it', async () => {
      await show(
        report([
          row('Condensed milk', { drinks: ['Croissant'] }),
          row('Beans'),
        ]),
      );
      expect(screen.queryByText(/^Expected amounts may be/)).not.toBeInTheDocument();
      expect(cells('Condensed milk')[3]).toBe(
        'Expected may be too high. No recipe for Croissant.',
      );
    });
  });

  it('keeps a gap of the morning, and says when recipes used too much', async () => {
    await show(
      report([
        row('Condensed milk', {
          expected: { ...answers(-20, StockLevel.EMPTY) },
          openingGapParts: toStockParts(-165),
          openingIsGap: true,
        }),
      ]),
    );
    expect(cells('Condensed milk')[1]).toBe('Empty');
    expect(cells('Condensed milk')[3]).toBe(
      'The recipes used 20 ml more than there was.At opening: about ½ bottle short (165 ml).',
    );
  });

  describe('the last 7 days open', () => {
    it('counts only the days that were compared, and lists each day', async () => {
      await show(
        report(
          [
            row('Condensed milk', {
              recent: [
                day(1, -110, true),
                day(2, -20, false),
                day(3, -165, true),
                day(4, null, null),
                day(6, -110, true),
              ],
            }),
          ],
          {
            days: DATES.map((businessDate, index) => ({
              businessDate,
              state: index === 0 ? 'BEFORE_GUIDE' : index === 5 ? 'NOT_SAVED' : 'SAVED',
            })),
          },
        ),
      );
      const cell = within(rowOf('Condensed milk'));
      await userEvent.click(cell.getByText('Short on 3 of 4 days compared'));

      expect(cell.getAllByRole('listitem').map((item) => item.textContent)).toEqual([
        'Mon 21 DecBefore these figures started',
        'Tue 22 DecAbout ⅓ bottle short (110 ml)',
        'Wed 23 DecNo clear difference (20 ml less)',
        'Thu 24 DecAbout ½ bottle short (165 ml)',
        'Fri 25 DecNot compared',
        'Sat 26 DecNot saved',
        'Sun 27 DecAbout ⅓ bottle short (110 ml)',
      ]);
      expect(rowOf('Condensed milk').querySelector('summary')).toHaveTextContent(
        'Last 7 days open, Condensed milk:',
      );
      expect(
        screen.getByText('− short, + over, = no clear difference, · not compared'),
      ).toBeInTheDocument();
    });

    it.each([
      [[-110, 110, -110, -165], 'Short on 3, over on 1 of 4 days compared'],
      [[110], 'Over on 1 of 1 day compared'],
      [[], 'No days compared yet'],
    ])('says %j in words', async (amounts, words) => {
      await show(report([row('Condensed milk', { recent: gapsOn(...amounts) })]));
      expect(screen.getByText(words)).toBeInTheDocument();
    });

    it('says how often there was no clear difference', async () => {
      await show(
        report([
          row('Condensed milk', { recent: [day(6, -20, false)] }),
          row('Beans', { recent: [day(5, 9, false), day(6, -20, false)] }),
        ]),
      );
      expect(
        screen.getByText('No clear difference on 1 day compared'),
      ).toBeInTheDocument();
      expect(
        screen.getByText('No clear difference on 2 days compared'),
      ).toBeInTheDocument();
    });

    it('gives advice in the note when all gaps go one way', async () => {
      await show(
        report([
          row('Condensed milk', { recent: gapsOn(-110, -20, -165) }),
          row('Beans', { ...same, recent: gapsOn(110, 165) }),
          row('Cocoa', { recent: gapsOn(-110, 110, -110) }),
          row('Honey', { recent: gapsOn(-110) }),
          row('Syrup', {
            ...withoutNumber('SIZE_MISSING'),
            recent: gapsOn(-110, -110),
          }),
        ]),
      );
      expect(cells('Condensed milk')[3]).toBe(
        'Short on 3 days. Check the recipe, and that wastage was entered.',
      );
      expect(cells('Beans')[3]).toBe(
        'Over on 2 days. Check the recipe, and that new stock was entered.',
      );
      expect(cells('Cocoa')[3]).toBe('');
      expect(cells('Honey')[3]).toBe('');
      expect(cells('Syrup')[3]).toMatch(/^No size entered\..*Short on 2 days\./);
    });
  });

  describe('without figures', () => {
    it.each([
      ['DAY_OPEN', 'No figures yet', 'They are saved when the day is closed.'],
      ['NO_DAY', 'The shop was not open on this day', ''],
      [
        'BEFORE_GUIDE',
        'No figures for this day',
        'It was closed before the app kept them.',
      ],
    ] as const)('explains %s', async (state, title, words) => {
      await show(report([], { state }));
      expect(screen.getByRole('heading', { name: title }).parentElement).toHaveTextContent(
        title + words,
      );
      expect(screen.queryByRole('table')).not.toBeInTheDocument();
    });

    it('shows a failed save as a problem', async () => {
      await show(report([], { state: 'NOT_SAVED' }));
      expect(screen.getByRole('alert')).toHaveTextContent(
        'The figures of this day could not be saved.The closing itself is saved. You do not need to do anything. The next closed day is worked out from the last count.',
      );
    });

    it('asks for recipes when no recipe uses an ingredient', async () => {
      await show(
        report([
          row('Milk', withoutNumber('NOT_IN_RECIPE')),
          row('Beans', withoutNumber('NOT_IN_RECIPE')),
        ]),
      );
      expect(screen.getByRole('heading', { name: 'No recipes yet' })).toBeInTheDocument();
      expect(screen.getByRole('link', { name: 'Products' })).toHaveAttribute(
        'href',
        '/catalog/products',
      );
      expect(screen.queryByRole('table')).not.toBeInTheDocument();
    });

    it('names the items that no recipe uses in one line', async () => {
      await show(
        report([
          row('Condensed milk'),
          row('Napkin', withoutNumber('NOT_IN_RECIPE')),
          row('Soap', withoutNumber('NOT_IN_RECIPE')),
        ]),
      );
      expect(screen.getAllByRole('rowheader')).toHaveLength(1);
      expect(screen.getByText('In no recipe: Napkin, Soap.')).toBeInTheDocument();
    });

    it('can try again after an error', async () => {
      vi.mocked(fetch)
        .mockResolvedValueOnce(answer({ message: 'no' }, 500))
        .mockResolvedValueOnce(answer(report([row('Condensed milk')])));
      renderPanel();
      expect(screen.getByRole('status')).toHaveTextContent('Loading ingredients…');
      expect(await screen.findByRole('alert')).toHaveTextContent(
        'The ingredients could not be loaded.',
      );
      await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
      expect(
        screen.getByRole('heading', { name: 'Ingredients: expected and counted' }),
      ).toHaveFocus();
      expect(await screen.findByRole('table')).toBeInTheDocument();
    });
  });

  describe('with a suggestion at closing', () => {
    const level = (name: StockLevel) => ({ quantity: null, level: name });
    const { ACCEPTED, CHANGED } = SuggestionResponse;
    const HALF = level(StockLevel.HALF);
    const MOST = level(StockLevel.THREE_QUARTERS);
    const suggestedLine = (name: string) =>
      rowOf(name).querySelector('.ingredient-guide-suggested')?.textContent;

    it.each([
      ['accepted', ACCEPTED, MOST, MOST, 'Same as suggested'],
      ['accepted, not worked out', ACCEPTED, null, MOST, 'Same as suggested'],
      [
        'accepted, with a sale since',
        ACCEPTED,
        HALF,
        MOST,
        'Same as suggested: three-quarters. After the last sales, the suggestion was half.',
      ],
      [
        'accepted, and higher when it was saved',
        ACCEPTED,
        MOST,
        HALF,
        'Same as suggested: half. When it was saved, the suggestion was higher: three-quarters. The next day starts from half.',
      ],
      [
        'changed',
        CHANGED,
        MOST,
        HALF,
        'Suggested: three-quarters. Staff chose half.',
      ],
      [
        'changed, not worked out',
        CHANGED,
        null,
        HALF,
        'Staff chose another answer. The suggestion was not saved.',
      ],
      [
        'changed, then the same',
        CHANGED,
        HALF,
        HALF,
        'Staff chose half. After the last sales, the suggestion was half too.',
      ],
      [
        'changed cartons',
        CHANGED,
        { quantity: 9, level: StockLevel.TWO_THIRDS },
        { quantity: 8, level: StockLevel.LOW },
        'Suggested: 9 full bottles, the open one two-thirds. Staff chose 8 full bottles, the open one low.',
      ],
    ])('says it under Counted: %s', async (_name, response, suggestion, saved, words) => {
      await show(
        report([row('Condensed milk', { suggested: { response, suggestion, saved } })]),
      );
      expect(suggestedLine('Condensed milk')).toBe(words);
    });

    it('says nothing when staff saw none', async () => {
      await show(report([row('Condensed milk', { suggested: null }), row('Honey')]));
      expect(suggestedLine('Condensed milk')).toBeUndefined();
      expect(suggestedLine('Honey')).toBeUndefined();
    });

    it('asks the owner to look after seven closings as suggested, not after six', async () => {
      const closings = (accepted: number) =>
        DATES.map((_, index) => ({
          ...day(index, 0, false),
          suggestionResponse: 7 - index <= accepted ? ACCEPTED : CHANGED,
        }));
      await show(
        report([
          row('Condensed milk', { ...same, recent: closings(7) }),
          row('Honey', { ...same, recent: closings(6) }),
        ]),
      );
      expect(rowOf('Condensed milk')).toHaveTextContent(
        'Same as suggested for 7 closings. Look at this item yourself',
      );
      expect(rowOf('Honey')).not.toHaveTextContent('closings');
    });
  });
});
