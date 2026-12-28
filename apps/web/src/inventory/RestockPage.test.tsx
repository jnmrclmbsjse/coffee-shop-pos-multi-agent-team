import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  cents,
  CountMethod,
  DayType,
  NO_ITEM_SIZES,
  StockBaseUnit,
  StockLevel,
  type RestockStatusResult,
  type RestockStatusRow,
} from '@coffee-shop/shared';
import { RestockStatusPage } from './StaffInventoryPages';

const openDay = {
  isOpen: true,
  businessDate: '2026-07-30',
  dayType: DayType.NORMAL,
  openingFloatCents: cents(50000),
  openedByDisplayName: 'Maya',
  openedAt: '2026-07-30T07:00:00.000Z',
};
const noOpenDay = {
  isOpen: false,
  businessDate: null,
  dayType: null,
  openingFloatCents: null,
  openedByDisplayName: null,
  openedAt: null,
};

const straws: RestockStatusRow = {
  ...NO_ITEM_SIZES,
  inventoryItemId: 'straws',
  itemName: 'Straws',
  size: null,
  unit: 'pcs',
  critical: false,
  countMethod: CountMethod.QUANTITY,
  quantity: 10,
  level: null,
  openLevel: null,
  storageQuarters: 80,
  countedByPack: false,
  totalQuantity: 30,
  countedOn: '2026-07-30',
  countedPhase: 'close',
  refill: null,
  buy: null,
  reason: null,
  par: 50,
  parLevel: null,
  status: 'ENOUGH',
  notes: null,
};
const beans: RestockStatusRow = {
  ...straws,
  inventoryItemId: 'beans',
  itemName: 'Coffee beans',
  countMethod: CountMethod.LEVEL,
  baseUnit: StockBaseUnit.G,
  fullSize: 1000,
  packName: 'bag',
  packSize: 1000,
  quantity: null,
  level: StockLevel.HALF,
  storageQuarters: 8,
  countedByPack: true,
  totalQuantity: null,
  par: null,
  parLevel: StockLevel.THREE_QUARTERS,
};

function result(
  rows: RestockStatusRow[],
  changes: Partial<RestockStatusResult> = {},
): RestockStatusResult {
  return {
    businessDay: openDay,
    hasCount: true,
    selectedPhase: 'close',
    selectedCountId: 'count-id',
    selectedCountRecordedAt: '2026-07-30T12:05:00.000Z',
    rows,
    ...changes,
  };
}

describe('Restock', () => {
  const fetchMock = vi.fn<typeof fetch>();
  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => {
    fetchMock.mockReset();
    vi.unstubAllGlobals();
  });

  const show = (body: unknown) => {
    fetchMock.mockImplementation(
      async () =>
        new Response(JSON.stringify(body), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
    );
    render(<RestockStatusPage />);
  };
  const list = (name: RegExp) => screen.findByRole('region', { name });

  it('splits what is short into refill and buy, with an amount for each', async () => {
    show(
      result([
        {
          ...straws,
          refill: { quantity: 20, unit: 'ITEM', status: 'LOW' },
          buy: { quantity: 20, unit: 'ITEM', status: 'BELOW_PAR' },
          status: 'LOW',
        },
      ]),
    );
    const refill = await list(/^Refill the counter/);
    const buy = await list(/^Buy/);

    expect(within(refill).getByText('Straws')).toBeInTheDocument();
    expect(
      within(refill).getByText('Take 20 pieces from storage'),
    ).toBeInTheDocument();
    expect(within(refill).getByText('Low')).toBeInTheDocument();
    expect(within(buy).getByText('Buy 20 pieces')).toBeInTheDocument();
    expect(within(buy).getByText('Below target')).toBeInTheDocument();
    const facts = within(buy)
      .getAllByRole('definition')
      .map((fact) => fact.textContent);
    expect(facts).toEqual([
      '10 pieces',
      '20 pieces',
      '50 pieces',
    ]);
    expect(within(buy).getByText('Counted today')).toBeInTheDocument();
  });

  it('gives packs by their name and their size', async () => {
    show(
      result([
        {
          ...beans,
          level: StockLevel.EMPTY,
          storageQuarters: 2,
          refill: { quantity: 0.5, unit: 'PACK', status: 'URGENT' },
          buy: { quantity: 1, unit: 'PACK', status: 'URGENT' },
          status: 'URGENT',
        },
      ]),
    );

    expect(
      await screen.findByText('Take ½ bag from storage'),
    ).toBeInTheDocument();
    const buy = await list(/^Buy/);
    expect(within(buy).getByText('Buy 1 bag of 1,000 g')).toBeInTheDocument();
    expect(within(buy).getByText('Empty')).toBeInTheDocument();
    expect(within(buy).getByText('½ bag')).toBeInTheDocument();
    expect(within(buy).getByText('Three-quarters')).toBeInTheDocument();
  });

  it('shows the full ones and the open one of milk', async () => {
    show(
      result([
        {
          ...straws,
          itemName: 'Milk',
          unit: 'carton',
          quantity: 9,
          openLevel: StockLevel.HALF,
          openOneMeasured: true,
          baseUnit: StockBaseUnit.ML,
          fullSize: 1000,
          buy: { quantity: 3, unit: 'ITEM', status: 'BELOW_PAR' },
          status: 'BELOW_PAR',
        },
      ]),
    );

    expect(
      await screen.findByText('9 cartons, open one: Half'),
    ).toBeInTheDocument();
  });

  it('keeps half a bag with two sealed bags out of both lists', async () => {
    show(result([beans]));
    const refill = await list(/^Refill the counter/);

    expect(within(refill).getByText('Nothing to refill.')).toBeInTheDocument();
    expect(
      within(await list(/^Buy/)).getByText('Nothing to buy.'),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByText('1 item has enough'));
    expect(screen.getByText('Coffee beans')).toBeVisible();
  });

  it('says why an item has no answer', async () => {
    const row = (
      itemName: string,
      changes: Partial<RestockStatusRow>,
    ): RestockStatusRow => ({
      ...straws,
      inventoryItemId: itemName,
      itemName,
      status: 'LOW',
      ...changes,
    });
    show(
      result([
        row('Syrup', {
          ...beans,
          itemName: 'Syrup',
          inventoryItemId: 'Syrup',
          fullSize: null,
          packName: null,
          packSize: null,
          reason: 'SIZE_MISSING',
        }),
        row('Lids', { storageQuarters: null, reason: 'HALF_COUNTED' }),
        row('Spoons', { quantity: null, reason: 'HALF_COUNTED' }),
        row('Milk', { openOneMeasured: true, reason: 'OPEN_ONE_NOT_ASKED' }),
        row('Oats', { openOneMeasured: true, reason: 'HALF_COUNTED' }),
        row('Sugar', { reason: 'AMOUNT_TOO_LARGE' }),
        row('Tea', { par: null, status: 'ENOUGH' }),
      ]),
    );
    const unknown = await list(/^Cannot tell yet/);
    const reasons = within(unknown)
      .getAllByRole('listitem')
      .map((item) => [
        within(item).getByRole('heading').textContent,
        item.querySelector('.restock-item-task')!.textContent,
      ]);

    expect(reasons).toEqual([
      ['Lids', 'Storage was not counted.'],
      ['Milk', 'The next count will ask how full the open one is.'],
      ['Oats', 'How full the open one is was not counted.'],
      ['Spoons', 'The counter was not counted.'],
      ['Sugar', 'The numbers are too large. Ask the owner to check its size.'],
      ['Syrup', 'The owner must enter its size first.'],
      ['Tea', 'No target is set for this kind of day.'],
    ]);
    expect(within(unknown).getAllByText('Not counted')).toHaveLength(2);
  });

  it('shows the reason beside an item that is low in storage', async () => {
    show(
      result([
        {
          ...beans,
          packSize: null,
          packName: null,
          reason: 'SIZE_MISSING',
          buy: { quantity: 2, unit: 'PACK', status: 'LOW' },
          status: 'LOW',
        },
      ]),
    );
    const buy = await list(/^Buy/);

    expect(within(buy).getByText('Buy 2 packs')).toBeInTheDocument();
    expect(
      within(buy).getByText('The owner must enter its size first.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: /^Cannot tell/ })).toBeNull();
  });

  it('works after the day is closed, with the date of the count', async () => {
    show(
      result(
        [
          {
            ...straws,
            buy: { quantity: 20, unit: 'ITEM', status: 'BELOW_PAR' },
          },
          {
            ...straws,
            inventoryItemId: 'old',
            itemName: 'Napkins',
            countedOn: '2026-07-25',
            buy: { quantity: 20, unit: 'ITEM', status: 'BELOW_PAR' },
          },
        ],
        { businessDay: noOpenDay },
      ),
    );

    expect(
      await screen.findByText(
        'From the closing count of 30 Jul 2026, 8:05 PM. Sales and deliveries after a count are not in these numbers.',
      ),
    ).toBeInTheDocument();
    expect(screen.getByText('Last counted Thu 30 Jul')).toBeInTheDocument();
    expect(screen.getByText('Last counted Sat 25 Jul')).toBeInTheDocument();
  });

  it('puts the most urgent item of each list first', async () => {
    const row = (
      itemName: string,
      status: 'URGENT' | 'LOW' | 'BELOW_PAR',
      critical = false,
    ): RestockStatusRow => ({
      ...straws,
      inventoryItemId: itemName,
      itemName,
      critical,
      buy: { quantity: 1, unit: 'ITEM', status },
      status: 'URGENT',
    });
    show(
      result([
        row('A below', 'BELOW_PAR'),
        row('B low', 'LOW'),
        row('C urgent', 'URGENT'),
        row('D low, critical', 'LOW', true),
      ]),
    );

    expect(
      within(await list(/^Buy/))
        .getAllByRole('heading', { level: 3 })
        .map((heading) => heading.textContent),
    ).toEqual(['C urgent', 'D low, critical', 'B low', 'A below']);
  });

  it('says that nothing was counted yet', async () => {
    show(result([], { hasCount: false, businessDay: noOpenDay }));

    expect(
      await screen.findByText('No stock count has been saved yet.'),
    ).toBeInTheDocument();
  });

  it('does not call everything enough when the server is older', async () => {
    // JSON leaves them out, as an older server does.
    show(result([{ ...straws, refill: undefined, buy: undefined }]));

    expect(
      await screen.findByText('Restock status could not be loaded. Try again.'),
    ).toBeInTheDocument();
    show(result([straws]));
    await userEvent.click(
      screen.getAllByRole('button', { name: 'Try again' })[0]!,
    );
    expect(await screen.findAllByText('1 item has enough')).not.toHaveLength(0);
  });
});
