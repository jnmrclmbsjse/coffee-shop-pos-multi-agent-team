import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  cents,
  CountMethod,
  DayType,
  NO_ITEM_SIZES,
  StockBaseUnit,
  StockLevel,
  type CountSheet,
  type CountSheetItem,
  type SubmitStockCountInput,
  type SubmittedStockCount,
} from '@coffee-shop/shared';
import { SignedInAs } from '../auth/session-test-utils';
import { readCountDraft } from './count-draft';
import { ClosingCountPage, OpeningCountPage } from './StaffInventoryPages';

const napkins: CountSheetItem = {
  ...NO_ITEM_SIZES,
  id: 'napkins',
  name: 'Napkins',
  size: null,
  unit: 'pack',
  countMethod: CountMethod.QUANTITY,
  critical: true,
  reconciled: false,
  categoryId: 'supplies',
  categoryName: 'Supplies',
  lastStorageQuarters: 24,
  lastStoragePackQuarters: null,
  lastStorageDate: '2026-07-29',
};
const beans: CountSheetItem = {
  ...napkins,
  id: 'beans',
  name: 'Beans',
  countMethod: CountMethod.LEVEL,
  lastStorageQuarters: 11,
};
/** Stored in cases, so its last amount is in cases too. */
const milk: CountSheetItem = {
  ...napkins,
  id: 'milk',
  name: 'Milk',
  unit: 'carton',
  baseUnit: StockBaseUnit.ML,
  fullSize: 1000,
  packName: 'case',
  packSize: 12_000,
  storageByPack: true,
  lastStorageQuarters: null,
  lastStoragePackQuarters: 9,
};
const straws: CountSheetItem = {
  ...napkins,
  id: 'straws',
  name: 'Straws',
  lastStorageQuarters: null,
  lastStorageDate: null,
};
const cup: CountSheetItem = {
  ...napkins,
  id: 'cup',
  name: 'Cup',
  size: '16 oz',
  unit: 'pcs',
  reconciled: true,
  lastStorageQuarters: 400,
};

const savedCount = (
  lines: SubmittedStockCount['lines'] = [],
): SubmittedStockCount => ({
  id: 'count-1',
  locationId: null,
  businessDate: '2026-07-30',
  phase: 'open',
  submittedByStaffMemberId: 'maya',
  submittedByNameSnapshot: 'Maya',
  shiftLeadStaffMemberId: null,
  shiftLeadNameSnapshot: null,
  notes: null,
  recordedAt: '2026-07-30T00:30:00.000Z',
  cutOffAt: '2026-07-30T00:30:00.000Z',
  lines,
});

const closingOf = (
  businessDate: string,
  lines: SubmittedStockCount['lines'] = [],
): SubmittedStockCount => ({
  ...savedCount(lines),
  id: 'closing-1',
  businessDate,
  phase: 'close',
});

const sheet = (changes: Partial<CountSheet> = {}): CountSheet => ({
  phase: 'open',
  businessDay: {
    isOpen: true,
    businessDate: '2026-07-30',
    dayType: DayType.NORMAL,
    openingFloatCents: cents(0),
    openedByDisplayName: 'Maya',
    openedAt: '2026-07-30T00:00:00.000Z',
  },
  items: [napkins, beans, milk, straws, cup],
  submittedCount: null,
  lastClosingCount: closingOf('2026-07-29'),
  ...changes,
});

const FILL = 'Fill storage except cups and lids';

describe('filling the storage of the opening count', () => {
  const fetchMock = vi.fn<typeof fetch>();
  let sent: SubmitStockCountInput | null;

  beforeEach(() => {
    sent = null;
    window.localStorage.clear();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => {
    fetchMock.mockReset();
    vi.unstubAllGlobals();
  });

  const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json' },
    });

  async function open(countSheet: CountSheet) {
    fetchMock.mockImplementation(async (url, init) => {
      const path = new URL(String(url)).pathname;
      if (path.endsWith('/staff')) {
        return json(200, [{ id: 'maya', displayName: 'Maya' }]);
      }
      if (path.endsWith('-sheet')) return json(200, countSheet);
      if (path === '/inventory/counts' && init?.method === 'POST') {
        sent = JSON.parse(String(init.body)) as SubmitStockCountInput;
        return json(201, savedCount());
      }
      return json(500, {});
    });
    const page = render(
      <SignedInAs staffMemberId="maya">
        <MemoryRouter>
          {countSheet.phase === 'open' ? (
            <OpeningCountPage />
          ) : (
            <ClosingCountPage />
          )}
        </MemoryRouter>
      </SignedInAs>,
    );
    await screen.findByRole('heading', { name: /count$/, level: 1 });
    return { page, user: userEvent.setup() };
  }
  async function openStorage(countSheet = sheet()) {
    const opened = await open(countSheet);
    await opened.user.click(
      await screen.findByRole('button', { name: '2. Storage' }),
    );
    return opened;
  }

  const openNextDay = (nextDay: CountSheet) =>
    fetchMock.mockImplementation(async (url, init) =>
      init?.method === 'POST'
        ? json(409, {
            code: 'OTHER_DAY_OPEN',
            message: 'The open day is now 31 Jul 2026.',
          })
        : new URL(String(url)).pathname.endsWith('-sheet')
          ? json(200, nextDay)
          : json(500, {}),
    );

  const storage = (name: RegExp) => screen.getByLabelText(name);
  const napkinsBox = () => storage(/^Storage for Napkins/);
  const beansBox = () => storage(/^Unopened packs for Beans/);
  const milkBox = () => storage(/^Cases in storage for Milk/);
  const strawsBox = () => storage(/^Storage for Straws/);
  const cupBox = () => storage(/^Storage for Cup/);
  const fill = () => screen.getByRole('button', { name: FILL });

  it('fills every item from its last count, but never cups and lids', async () => {
    const { user } = await openStorage();
    expect(
      screen.getByText('Count these yourself: Cup 16 oz.'),
    ).toBeInTheDocument();
    expect(
      screen.getByText('Count these too: Straws (no last count).'),
    ).toBeInTheDocument();
    await user.click(fill());

    expect(napkinsBox()).toHaveValue(6);
    expect(beansBox()).toHaveValue(2.75);
    expect(milkBox()).toHaveValue(2.25);
    expect(strawsBox()).toHaveValue(null);
    expect(cupBox()).toHaveValue(null);
    expect(screen.getByRole('status')).toHaveTextContent(
      'Filled 3 items from their last count.',
    );
    expect(screen.getByText('2 left')).toBeInTheDocument();
    // Cups and lids keep the one tap of their own.
    expect(
      screen.getByRole('button', {
        name: 'Use 100, the last count, for Cup · 16 oz',
      }),
    ).toBeInTheDocument();
  });

  it('keeps what a person typed or cleared', async () => {
    const { user } = await openStorage();
    await user.type(napkinsBox(), '0');
    await user.type(milkBox(), '3');
    await user.clear(milkBox());
    await user.click(fill());

    expect(napkinsBox()).toHaveValue(0);
    expect(milkBox()).toHaveValue(null);
    expect(beansBox()).toHaveValue(2.75);
    expect(screen.getByRole('status')).toHaveTextContent(
      'Filled 1 item from its last count.',
    );

    await user.click(fill());
    expect(milkBox()).toHaveValue(null);
    expect(screen.getByRole('status')).toHaveTextContent(
      'Nothing more to fill.',
    );
  });

  it('sends the filled storage, packs as packs', async () => {
    const { user } = await openStorage();
    await user.click(fill());
    await user.click(
      screen.getByRole('button', { name: 'Submit opening count' }),
    );
    await user.click(screen.getByRole('button', { name: 'Submit anyway' }));
    await screen.findByText('Count submitted');

    expect(sent!.lines).toEqual([
      { inventoryItemId: 'napkins', storageQuarters: 24 },
      { inventoryItemId: 'beans', storageQuarters: 11 },
      { inventoryItemId: 'milk', storageQuarters: 9, storageByPack: true },
    ]);
  });

  it('keeps the filled storage after a reload, and starts again empty', async () => {
    const { page, user } = await openStorage();
    await user.type(beansBox(), '1');
    await user.clear(beansBox());
    await user.click(fill());
    expect(readCountDraft('open')?.storage).toEqual({
      napkins: '6',
      beans: '',
      milk: '2.25',
    });
    page.unmount();

    const again = await open(sheet());
    expect(await screen.findByLabelText(/^Storage for Napkins/)).toHaveValue(6);
    expect(milkBox()).toHaveValue(2.25);
    // Cleared by a person before the reload, so it stays empty.
    await again.user.click(fill());
    expect(beansBox()).toHaveValue(null);

    await again.user.click(screen.getByRole('button', { name: 'Start again' }));
    await again.user.click(
      screen.getByRole('button', { name: 'Delete and start again' }),
    );
    await again.user.click(screen.getByRole('button', { name: '2. Storage' }));
    expect(napkinsBox()).toHaveValue(null);
    await again.user.click(fill());
    expect(beansBox()).toHaveValue(2.75);
  });

  it('leaves the saved storage alone when the count is corrected', async () => {
    const { user } = await open(
      sheet({
        submittedCount: savedCount([
          {
            inventoryItemId: 'napkins',
            itemName: 'Napkins',
            quantity: 1,
            level: null,
            storageQuarters: 8,
            totalQuantity: 3,
            notes: null,
          },
        ]),
      }),
    );
    await user.click(
      await screen.findByRole('button', {
        name: 'Record another opening count',
      }),
    );
    await user.click(screen.getByRole('button', { name: '2. Storage' }));
    await user.click(fill());

    expect(napkinsBox()).toHaveValue(null);
    expect(screen.getByText('Saved: 2')).toBeInTheDocument();
    expect(
      screen.getByText('Items with a saved storage count keep it.'),
    ).toBeInTheDocument();
    expect(beansBox()).toHaveValue(2.75);
  });

  it('fills only what was counted at the last closing or after it', async () => {
    const { user } = await openStorage(
      sheet({
        lastClosingCount: closingOf('2026-07-26'),
        items: [
          { ...napkins, lastStorageDate: '2026-07-26' },
          { ...beans, lastStorageDate: '2026-07-27' },
          { ...milk, lastStorageDate: '2026-07-09' },
          // From a closing count of today, so not what was there at opening.
          {
            ...straws,
            lastStorageQuarters: 12,
            lastStorageDate: '2026-07-30',
          },
          { ...straws, id: 'tea', name: 'Tea' },
        ],
      }),
    );
    await user.click(fill());

    expect(napkinsBox()).toHaveValue(6);
    expect(beansBox()).toHaveValue(2.75);
    expect(milkBox()).toHaveValue(null);
    expect(strawsBox()).toHaveValue(null);
    const result = screen.getByRole('status');
    expect(result).toHaveTextContent('Filled 2 items from their last count.');
    expect(result.nextElementSibling).toHaveTextContent(
      /Change one if stock came in or went out since\.$/,
    );
    expect(
      screen.getByText(
        'Count these too: Milk (last count 9 Jul), Straws (last count 30 Jul), Tea (no last count).',
      ),
    ).toBeInTheDocument();
    // One item at a time, an old amount can still be used: its date is there.
    expect(screen.getByText('Last count, 9 Jul')).toBeInTheDocument();
    await user.click(
      screen.getByRole('button', {
        name: 'Use 2¼ cases, the last count, for Milk',
      }),
    );
    expect(milkBox()).toHaveValue(2.25);
  });

  it.each([
    ['there is no closing count', { lastClosingCount: null }],
    [
      'every amount is too old',
      { lastClosingCount: closingOf('2026-07-29'), items: [
        { ...napkins, lastStorageDate: '2026-07-28' },
      ] },
    ],
  ])('offers nothing when %s', async (_, changes) => {
    await openStorage(sheet(changes));

    expect(
      screen.getByText(
        'No recent count to fill from, so count the storage by hand.',
      ),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: FILL }),
    ).not.toBeInTheDocument();
  });

  it('names what to count before the rules', async () => {
    await openStorage();

    expect(
      [...document.querySelectorAll('.staff-fill-source-copy strong, .staff-fill-source-rules > *')].map(
        (line) => line.textContent,
      ),
    ).toEqual([
      'Fill from the last count',
      'Count these yourself: Cup 16 oz.',
      'Count these too: Straws (no last count).',
      'Fills only untouched empty fields. Values you entered are kept.',
      'Filled numbers are from 29\u00a0Jul or later. Change one if stock came in or went out since.',
    ]);
  });

  it('marks a filled box until a person changes it, also after a reload', async () => {
    const { page, user } = await openStorage();
    const marks = () => screen.queryAllByText('From last count').length;
    await user.click(fill());
    expect(marks()).toBe(3);
    expect(napkinsBox()).toHaveAccessibleDescription('From last count');

    await user.click(
      screen.getByRole('button', { name: 'A quarter pack more for Beans' }),
    );
    expect(marks()).toBe(2);
    expect(beansBox()).not.toHaveAccessibleDescription();
    await user.click(
      screen.getByRole('button', {
        name: 'Use 2¾, the last count, for Beans',
      }),
    );
    expect(marks()).toBe(2);
    page.unmount();

    await open(sheet());
    await screen.findByLabelText(/^Storage for Napkins/);
    expect(marks()).toBe(2);
  });

  it('drops a filled amount when the item becomes a cup or lid', async () => {
    const { page, user } = await openStorage();
    await user.type(beansBox(), '1');
    await user.click(fill());
    page.unmount();

    const compared = [napkins, beans, milk].map((item) => ({
      ...item,
      reconciled: true,
    }));
    await open(sheet({ items: compared }));
    expect(await screen.findByLabelText(/^Storage for Napkins/)).toHaveValue(
      null,
    );
    expect(milkBox()).toHaveValue(null);
    // A person typed this one.
    expect(beansBox()).toHaveValue(1);
  });

  it('reads a draft from before the marks', async () => {
    const { page, user } = await openStorage();
    await user.click(fill());
    page.unmount();
    const key = 'ucm.stock-count.open.v1';
    const { filledStorage, ...older } = JSON.parse(
      window.localStorage.getItem(key)!,
    ) as Record<string, unknown>;
    expect(filledStorage).toEqual(['napkins', 'beans', 'milk']);
    window.localStorage.setItem(key, JSON.stringify(older));

    await open(sheet());
    expect(await screen.findByLabelText(/^Storage for Napkins/)).toHaveValue(6);
    expect(screen.queryByText('From last count')).not.toBeInTheDocument();
  });

  it('forgets what it filled when another day is open', async () => {
    const { user } = await openStorage();
    await user.click(fill());
    expect(screen.getByText(/^Filled 3 items/)).toBeInTheDocument();
    const nextDay = sheet({
      lastClosingCount: closingOf('2026-07-30'),
      items: [{ ...napkins, lastStorageQuarters: 20, lastStorageDate: '2026-07-30' }],
    });
    nextDay.businessDay = { ...sheet().businessDay, businessDate: '2026-07-31' };
    openNextDay(nextDay);
    await user.click(
      screen.getByRole('button', { name: 'Submit opening count' }),
    );
    await user.click(screen.getByRole('button', { name: 'Submit anyway' }));
    await screen.findByText(/The open day is now 31 Jul 2026/);

    // The number stays, but it is not the last count of this day.
    expect(napkinsBox()).toHaveValue(6);
    expect(screen.queryByText(/^Filled \d/)).not.toBeInTheDocument();
    expect(screen.queryByText('From last count')).not.toBeInTheDocument();
  });

  it('empties a filled counter box when the item is a cup on the next day', async () => {
    const line = {
      inventoryItemId: 'napkins',
      itemName: 'Napkins',
      quantity: 12,
      level: null,
      storageQuarters: null,
      totalQuantity: null,
      notes: null,
    };
    const { user } = await open(
      sheet({ lastClosingCount: closingOf('2026-07-29', [line]) }),
    );
    await user.click(
      await screen.findByRole('button', {
        name: 'Fill counter except cups and lids',
      }),
    );
    const counterBox = () => screen.getByLabelText(/^Quantity for Napkins/);
    expect(counterBox()).toHaveValue(12);

    const nextDay = sheet({ items: [{ ...napkins, reconciled: true }] });
    nextDay.businessDay = { ...sheet().businessDay, businessDate: '2026-07-31' };
    openNextDay(nextDay);
    await user.click(screen.getByRole('button', { name: '2. Storage' }));
    await user.click(
      screen.getByRole('button', { name: 'Submit opening count' }),
    );
    await user.click(screen.getByRole('button', { name: 'Submit anyway' }));
    await screen.findByText(/The open day is now 31 Jul 2026/);
    await user.click(screen.getByRole('button', { name: '1. Counter' }));

    expect(counterBox()).toHaveValue(null);
  });

  it('says so when no item has a last count', async () => {
    await openStorage(sheet({ items: [straws, cup] }));

    expect(
      screen.getByText(
        'No recent count to fill from, so count the storage by hand.',
      ),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: FILL }),
    ).not.toBeInTheDocument();
  });

  it('is only in the storage step of the opening count', async () => {
    const lastClosingCount = closingOf('2026-07-29', [
      {
        inventoryItemId: 'beans',
        itemName: 'Beans',
        quantity: null,
        level: StockLevel.HALF,
        storageQuarters: null,
        totalQuantity: null,
        notes: null,
      },
    ]);
    const { page, user } = await open(sheet({ lastClosingCount }));
    await user.click(
      await screen.findByRole('button', {
        name: 'Fill counter except cups and lids',
      }),
    );
    expect(
      screen.queryByRole('button', { name: FILL }),
    ).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '2. Storage' }));
    // The counter's button filled the counter only.
    expect(beansBox()).toHaveValue(null);
    page.unmount();
    window.localStorage.clear();

    await openStorage(sheet({ phase: 'close' }));
    expect(screen.queryByRole('button', { name: /^Fill/ })).toBeNull();
    expect(screen.queryByText(/^Nothing to fill/)).toBeNull();
    expect(
      screen.getByRole('button', { name: 'Use 6, the last count, for Napkins' }),
    ).toBeInTheDocument();
  });
});
