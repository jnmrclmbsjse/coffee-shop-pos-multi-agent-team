import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  type GuideDayResult,
  type IngredientGuideReport,
  type IngredientGuideRow,
  StockBaseUnit,
  StockLevel,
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
const show = async (body: IngredientGuideReport) => {
  vi.mocked(fetch).mockResolvedValue(answer(body));
  render(<IngredientGuidePanel businessDate="2026-12-27" />);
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
      'Three-quarters275 ml in total',
      'Half165 ml in total',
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

    expect(cells('Condensed milk')[0]).toBe(
      'Three-quarters2 cans in storage935 ml in total',
    );
    expect(cells('Milk').slice(0, 3)).toEqual([
      '2 cartons, open one: Half2 cartons in storage4,500 ml in total',
      '6 cartons, open one: Empty6,000 ml in total',
      'About 1½ cartons over (1,500 ml)',
    ]);
    expect(cells('Straws').slice(0, 3)).toEqual([
      '50 pieces',
      '47 pieces',
      '3 pieces short',
    ]);
  });

  it('does not call a small difference a gap', async () => {
    await show(report([row('Condensed milk', same)]));

    expect(cells('Condensed milk')[2]).toBe('No clear difference (27.5 ml less)');
    expect(rowOf('Condensed milk').querySelector('.ingredient-guide-gap')).toBeNull();
  });

  it('puts gaps first', async () => {
    await show(
      report([
        row('Alpha', same),
        row('Bravo', withoutNumber('SIZE_MISSING')),
        row('Charlie', { gapParts: toStockParts(-90) }),
        row('Delta', { gapParts: toStockParts(300) }),
      ]),
    );
    expect(
      screen.getAllByRole('rowheader').map((cell) => cell.textContent),
    ).toEqual(['Delta', 'Charlie', 'Bravo', 'Alpha']);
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
          counted: null,
          gapParts: null,
          isGap: null,
        }),
      ]),
    );
    expect(cells('Condensed milk').slice(0, 4)).toEqual([
      'Three-quarters275 ml in total',
      'Not counted',
      'Not known',
      'Estimate. Last counted Fri 25 Dec.',
    ]);
    expect(cells('Beans')[1]).toBe('Half counted');
  });

  it('says why a number may be too high, or is not there', async () => {
    await show(
      report([
        row('Condensed milk', { drinks: ['Bagel', 'Croissant'] }),
        row('Beans', withoutNumber('AMOUNT_MISSING', ['Mocha'])),
        row('Honey', withoutNumber('UNIT_CHANGED', ['A', 'B', 'C', 'D', 'E'])),
        row('Oat milk', withoutNumber('SIZE_MISSING')),
        row('Matcha', withoutNumber('NO_STARTING_POINT')),
        row('Sugar', withoutNumber('MOVEMENT_UNIT')),
        row('Syrup', withoutNumber('AMOUNT_TOO_LARGE')),
      ]),
    );
    expect(cells('Condensed milk')[3]).toBe(
      'May be too high. No ingredient list for Bagel, Croissant.',
    );
    expect(cells('Beans')[0]).toBe('No number');
    expect(cells('Beans')[3]).toBe('The amount is missing in the recipe of Mocha.');
    expect(cells('Honey')[3]).toBe(
      'The unit of this item changed. Enter the amount again for A, B, C and 2 more.',
    );
    expect(cells('Oat milk')[3]).toBe('The size of this item is missing.');
    expect(cells('Matcha')[3]).toBe('Starts after the first full count.');
    expect(cells('Sugar')[3]).toMatch(/entered in another unit/);
    expect(cells('Syrup')[3]).toMatch(/too large/);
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
    expect(cells('Condensed milk')[0]).toBe('Empty');
    expect(cells('Condensed milk')[3]).toBe(
      'The recipes used 20 ml more than there was.At opening: about ½ bottle short (165 ml).',
    );
  });

  describe('the last 7 days', () => {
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

    it('shows whether the same difference comes back', async () => {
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
      await userEvent.click(cell.getByText('Short on 3 of 7 days'));

      expect(cell.getAllByRole('listitem').map((item) => item.textContent)).toEqual([
        'Mon 21 DecBefore the guide started',
        'Tue 22 DecAbout ⅓ bottle short (110 ml)',
        'Wed 23 DecNo clear difference (20 ml less)',
        'Thu 24 DecAbout ½ bottle short (165 ml)',
        'Fri 25 DecNot compared',
        'Sat 26 DecNot saved',
        'Sun 27 DecAbout ⅓ bottle short (110 ml)',
      ]);
      expect(
        cell.getByText('The same difference comes back. Check the recipe.'),
      ).toBeInTheDocument();
    });

    it('gives no advice when the days differ', async () => {
      await show(
        report([
          row('Condensed milk', {
            recent: [day(1, -110, true), day(2, 110, true), day(6, -110, true)],
          }),
          row('Beans', { ...same, recent: [day(6, -20, false)] }),
        ]),
      );
      expect(screen.getByText('Short on 2, over on 1 of 7 days')).toBeInTheDocument();
      expect(screen.getByText('No clear difference in 7 days')).toBeInTheDocument();
      expect(screen.queryByText(/Check the recipe/)).not.toBeInTheDocument();
    });
  });

  describe('without figures', () => {
    it.each([
      ['DAY_OPEN', 'The figures are saved when the day is closed.'],
      ['NO_DAY', 'The shop was not open on this day.'],
      ['BEFORE_GUIDE', 'This day was closed before the guide started.'],
    ] as const)('explains %s', async (state, words) => {
      await show(report([], { state }));
      expect(screen.getByText(words)).toBeInTheDocument();
      expect(screen.queryByRole('table')).not.toBeInTheDocument();
    });

    it('shows a failed save as a problem', async () => {
      await show(report([], { state: 'NOT_SAVED' }));
      expect(screen.getByRole('alert')).toHaveTextContent(
        'The figures of this day could not be saved. The closing itself is saved.',
      );
    });

    it('asks for recipes when no recipe uses an ingredient', async () => {
      await show(
        report([
          row('Milk', withoutNumber('NOT_IN_RECIPE')),
          row('Beans', withoutNumber('NOT_IN_RECIPE')),
        ]),
      );
      expect(screen.getByText(/^No recipes yet\./)).toBeInTheDocument();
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
      render(<IngredientGuidePanel businessDate="2026-12-27" />);
      expect(screen.getByText('Loading ingredients…')).toBeInTheDocument();
      expect(await screen.findByRole('alert')).toHaveTextContent(
        'The ingredients could not be loaded.',
      );
      await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
      expect(await screen.findByRole('table')).toBeInTheDocument();
    });
  });
});
