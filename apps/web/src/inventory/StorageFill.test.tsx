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
  lastClosingCount: null,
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
      screen.getByText('Nothing to fill from yet, so count these too: Straws.'),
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
        name: 'Same as last count: 100 for Cup · 16 oz',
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
    expect(beansBox()).toHaveValue(2.75);
  });

  it('says so when no item has a last count', async () => {
    await openStorage(sheet({ items: [straws, cup] }));

    expect(
      screen.getByText(
        'Nothing to fill from yet, so count the storage by hand.',
      ),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: FILL }),
    ).not.toBeInTheDocument();
  });

  it('is only in the storage step of the opening count', async () => {
    const lastClosingCount = {
      ...savedCount([
        {
          inventoryItemId: 'beans',
          itemName: 'Beans',
          quantity: null,
          level: StockLevel.HALF,
          storageQuarters: null,
          totalQuantity: null,
          notes: null,
        },
      ]),
      businessDate: '2026-07-29',
      phase: 'close' as const,
    };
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
      screen.getByRole('button', { name: 'Same as last count: 6 for Napkins' }),
    ).toBeInTheDocument();
  });
});
