import { act, cleanup, render, renderHook, screen, within } from '@testing-library/react';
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
import { useLevelView, type LevelView } from './LevelViewSwitch';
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
    window.localStorage.clear();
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
  /** `Title (2). What to do: Name, Name`, with the badges. */
  const groupsOf = (section: HTMLElement) =>
    [...section.querySelectorAll('.restock-reason')].map((group) =>
      group.textContent!.replace(/\s+/g, ' ').trim(),
    );
  const list = (name: RegExp) => screen.findByRole('region', { name });
  /** Name, badge, task and the numbers of each row. */
  const rowsOf = (section: HTMLElement) =>
    [...section.querySelectorAll('.restock-item')].map((item) =>
      ['h3', '.ui-badge', '.restock-item-task', '.restock-item-facts'].map(
        (part) => item.querySelector(part)?.textContent,
      ),
    );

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

    expect(rowsOf(refill)).toEqual([
      [
        'Straws',
        'Low',
        'Take 20 pieces from storage. That is all of it. Also on the Buy list.',
        'Counter 10 · Storage 20 · Target 50',
      ],
    ]);
    // Below the target needs no badge: the list says it.
    expect(rowsOf(buy)).toEqual([
      [
        'Straws',
        undefined,
        'Buy 20 pieces',
        'Counter 10 · Storage 20 · Target 50',
      ],
    ]);
  });

  /** What the switch on a count does. */
  const chooseView = (view: LevelView) => {
    const { result: hook, unmount } = renderHook(() => useLevelView());
    act(() => hook.current[1](view));
    unmount();
  };

  it('draws the levels when the counts are set to pictures', async () => {
    const lists = result([
      { ...beans, buy: { quantity: 1, unit: 'PACK', status: 'LOW' }, status: 'LOW' },
      {
        ...straws,
        openLevel: StockLevel.LOW,
        buy: { quantity: 20, unit: 'ITEM', status: 'LOW' },
        status: 'LOW',
      },
    ]);
    const facts = [
      'Counter Half · Storage 2 bags · Target Three-quarters',
      'Counter 10, open one Low · Storage 20 · Target 50',
    ];
    const shownFacts = (section: HTMLElement) =>
      rowsOf(section).map((row) => row[3]);
    const drawings = (section: HTMLElement) =>
      [...section.querySelectorAll('.restock-item')].map(
        (item) => item.querySelectorAll('.level-drawing').length,
      );

    show(lists);
    const inWords = await list(/^Buy/);
    expect(shownFacts(inWords)).toEqual(facts);
    expect(drawings(inWords)).toEqual([0, 0]);

    cleanup();
    chooseView('pictures');
    show(lists);
    const inPictures = await list(/^Buy/);
    expect(shownFacts(inPictures)).toEqual(facts);
    expect(drawings(inPictures)).toEqual([2, 1]);
    // Restock only reads, so the switch stays on the counts.
    expect(screen.queryByRole('radio')).not.toBeInTheDocument();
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

    expect(rowsOf(await list(/^Refill/))[0]).toEqual([
      'Coffee beans',
      'Urgent',
      'Take ½ bag from storage. That is all of it. Also on the Buy list.',
      'Counter Empty · Storage ½ bag · Target Three-quarters',
    ]);
    expect(rowsOf(await list(/^Buy/))[0]![2]).toBe(
      'Buy 1 bag',
    );
  });

  it.each([
    [{ fullSize: 1000, packSize: 12_000 }, 'Buy 1 case (12 cartons)'],
    [{ fullSize: 1000, packSize: 12_500 }, 'Buy 1 case of 12,500 ml'],
  ])('says the size of a pack in cartons, or else in ml: %j', async (
    sizes,
    words,
  ) => {
    show(
      result([
        {
          ...straws,
          unit: 'carton',
          baseUnit: StockBaseUnit.ML,
          packName: 'case',
          ...sizes,
          storageQuarters: 0,
          buy: { quantity: 1, unit: 'PACK', status: 'BELOW_PAR' },
          status: 'BELOW_PAR',
        },
      ]),
    );

    expect(rowsOf(await list(/^Buy/))[0]![2]).toBe(words);
  });

  it('says what to do about an empty item without a size', async () => {
    const empty = {
      ...beans,
      fullSize: null,
      packName: null,
      packSize: null,
      level: StockLevel.EMPTY,
      status: 'URGENT' as const,
    };
    show(
      result([
        {
          ...empty,
          inventoryItemId: 'gone',
          itemName: 'Vanilla',
          storageQuarters: 0,
          buy: { quantity: null, unit: 'PACK', status: 'URGENT' },
          buyReason: 'BELOW_TARGET',
        },
        {
          ...empty,
          refill: { quantity: 1, unit: 'PACK', status: 'URGENT' },
        },
      ]),
    );

    expect(rowsOf(await list(/^Buy/))[0]!.slice(0, 3)).toEqual([
      'Vanilla',
      'Urgent',
      'Buy more. There is none left.',
    ]);
    expect(rowsOf(await list(/^Refill/))[0]!.slice(0, 3)).toEqual([
      'Coffee beans',
      'Urgent',
      'Take 1 pack from storage',
    ]);
  });

  it('does not say "nothing to buy" when a refill may not be enough', async () => {
    show(
      result([
        {
          ...beans,
          packName: null,
          packSize: null,
          level: StockLevel.EMPTY,
          status: 'URGENT',
          refill: { quantity: 2, unit: 'PACK', status: 'URGENT' },
          reason: 'SIZE_MISSING',
        },
      ]),
    );

    expect(rowsOf(await list(/^Refill/))[0]![2]).toBe(
      'Take 2 packs from storage. The app cannot tell yet if you must also buy more.',
    );
    expect(await list(/^Buy/)).toHaveTextContent(
      'Nothing to buy among the items we can check.',
    );
    expect(await list(/^Cannot tell yet/)).toHaveTextContent(
      'Size missing (1). Ask the owner to enter these in Inventory: Coffee beans',
    );
  });

  it('says pack when the pack has the same name as the item', async () => {
    const cartons = {
      ...straws,
      unit: 'carton',
      baseUnit: StockBaseUnit.ML,
      fullSize: 1000,
      packName: 'Carton',
      packSize: 12_000,
      countedByPack: true,
      storageQuarters: 5,
      buyReason: 'BELOW_TARGET' as const,
    };
    const task = (quantity: number) => ({
      quantity,
      unit: 'PACK' as const,
      status: 'BELOW_PAR' as const,
    });
    show(
      result([
        { ...cartons, refill: task(1.25), buy: task(1) },
        {
          ...cartons,
          inventoryItemId: 'bottles',
          itemName: 'Water',
          unit: 'bottle',
          fullSize: 750,
          packName: 'bottle',
          packSize: 750,
          refill: task(1),
        },
      ]),
    );

    const [pack, bottle] = rowsOf(await list(/^Refill/));
    expect(pack!.slice(2)).toEqual([
      'Take 1¼ packs of 12 cartons from storage. That is all of it. Also on the Buy list.',
      'Counter 10 · Storage 1¼ packs of 12 cartons · Target 50',
    ]);
    // One pack is one bottle, so its name is clear.
    expect(bottle!.slice(2)).toEqual([
      'Take 1 bottle from storage',
      'Counter 10 · Storage 1¼ bottles · Target 50',
    ]);
    expect(rowsOf(await list(/^Buy/))[0]![2]).toBe('Buy 1 pack of 12 cartons');
  });

  it('goes to each list from the top', async () => {
    show(
      result([
        {
          ...straws,
          buy: { quantity: 20, unit: 'ITEM', status: 'BELOW_PAR' },
        },
        { ...beans, reason: 'SIZE_MISSING' },
      ]),
    );
    const links = within(
      await screen.findByRole('navigation', { name: 'Restock lists' }),
    ).getAllByRole('link');
    expect(links.map((link) => link.textContent)).toEqual([
      'Refill 0',
      'Buy 1',
      'Cannot tell 1',
    ]);
    await userEvent.click(links[1]!);
    expect(screen.getByRole('heading', { name: /^Buy/ })).toHaveFocus();
  });

  it('does not say that nothing is needed while something is unknown', async () => {
    show(result([{ ...beans, reason: 'SIZE_MISSING' }]));

    expect(
      within(await list(/^Buy/)).getByText(
        'Nothing to buy among the items we can check.',
      ),
    ).toBeInTheDocument();
    expect(
      within(await list(/^Refill/)).getByText(
        'Nothing to refill among the items we can check.',
      ),
    ).toBeInTheDocument();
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

    expect(rowsOf(await list(/^Buy/))[0]![3]).toBe(
      'Counter 9, open one Half · Storage 20 · Target 50',
    );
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

  it('gives no number for a cup from an earlier day', async () => {
    show(
      result([
        {
          ...straws,
          itemName: 'Paper cup',
          quantity: null,
          storageQuarters: null,
          totalQuantity: null,
          countedOn: '2026-07-29',
          reason: 'COUNT_FIRST',
        },
      ]),
    );
    expect(groupsOf(await list(/^Cannot tell yet/))).toEqual([
      'Not counted today (1). Cups and lids show here after the next count: Paper cup',
    ]);
  });

  it('leaves the old counts to the owner', async () => {
    show(result([straws, { ...straws, inventoryItemId: 'old', countedOn: '2026-07-01' }]));
    await list(/^Buy/);
    expect(document.body).not.toHaveTextContent(/old count|count again/i);
  });

  it('names an item that was never counted', async () => {
    show(
      result([
        {
          ...straws,
          itemName: 'New syrup',
          quantity: null,
          storageQuarters: null,
          totalQuantity: null,
          countedOn: undefined,
          countedPhase: undefined,
          reason: 'NOT_COUNTED_YET',
        },
      ]),
    );
    expect(groupsOf(await list(/^Cannot tell yet/))).toEqual([
      'Not counted yet (1). Include these in the next count: New syrup',
    ]);
    expect(await list(/^Buy/)).toHaveTextContent(
      'Nothing to buy among the items we can check.',
    );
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
    expect(
      within(unknown).getByText(
        'These need one more step before the app can say what to buy.',
      ),
    ).toBeInTheDocument();

    expect(groupsOf(unknown)).toEqual([
      'Storage not counted (1). Count storage for these: Lids Low',
      'Open one not asked yet (1). The next count will ask how full it is: Milk Low',
      'Open one not counted (1). Count how full it is for these: Oats Low',
      'Counter not counted (1). Count the counter for these: Spoons Low',
      'Numbers too large (1). Ask the owner to check the sizes of these: Sugar Low',
      'Size missing (1). Ask the owner to enter these in Inventory: Syrup',
      'No target (1). Ask the owner to set one for this kind of day: Tea',
    ]);
  });

  it('groups what is unknown by reason, the most urgent first', async () => {
    const row = (
      itemName: string,
      status: RestockStatusRow['status'],
      changes: Partial<RestockStatusRow> = {},
    ): RestockStatusRow => ({
      ...beans,
      inventoryItemId: itemName,
      itemName,
      reason: 'SIZE_MISSING',
      status,
      ...changes,
    });
    show(
      result([
        row('A full', 'ENOUGH', { parLevel: null, reason: null }),
        row('B half', 'BELOW_PAR'),
        row('C low', 'URGENT'),
        row('D low, critical', 'URGENT', { critical: true }),
      ]),
    );

    expect(groupsOf(await list(/^Cannot tell yet/))).toEqual([
      'Size missing (3). Ask the owner to enter these in Inventory: D low, critical Urgent, C low Urgent, B half',
      'No target (1). Ask the owner to set one for this kind of day: A full',
    ]);
  });

  it('says the size of each pack when there are more than one', async () => {
    show(
      result([
        {
          ...straws,
          baseUnit: StockBaseUnit.PIECE,
          packName: 'sleeve',
          packSize: 50,
          buy: { quantity: 2, unit: 'PACK', status: 'BELOW_PAR' },
        },
      ]),
    );
    expect(await list(/^Buy/)).toHaveTextContent('Buy 2 sleeves of 50');
  });

  it('says when only the storage limit asks to buy', async () => {
    const buy = { quantity: 1, unit: 'PACK' as const, status: 'LOW' as const };
    show(
      result([
        { ...beans, buy, buyReason: 'STORAGE_LOW', status: 'LOW' },
        {
          ...straws,
          buy: { ...buy, unit: 'ITEM' },
          buyReason: 'BELOW_TARGET',
          status: 'LOW',
        },
      ]),
    );
    const buyList = await list(/^Buy/);

    expect(rowsOf(buyList).map((parts) => parts[3])).toEqual([
      'Storage is below the owner\'s limit. · Counter Half · Storage 2 bags · Target Three-quarters',
      'Counter 10 · Storage 20 · Target 50',
    ]);
    expect(buyList).not.toHaveTextContent('together are not enough');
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
          buyReason: 'STORAGE_LOW',
          status: 'LOW',
        },
      ]),
    );
    const [row] = rowsOf(await list(/^Buy/));

    expect(row![2]).toBe('Buy 2 packs');
    expect(row![3]).toMatch(
      /^Storage is below the owner's limit\. Ask the owner to enter its size in Inventory\./,
    );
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
        'From the closing count of 30 Jul 2026, 8:05 PM. This list is only to read. Record deliveries in Deliveries & Wastage. An item changes here when it is counted again.',
      ),
    ).toBeInTheDocument();
    expect(screen.getByText(/^Last counted Thu 30 Jul$/)).toBeInTheDocument();
    expect(screen.getByText(/^Last counted Sat 25 Jul$/)).toBeInTheDocument();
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
