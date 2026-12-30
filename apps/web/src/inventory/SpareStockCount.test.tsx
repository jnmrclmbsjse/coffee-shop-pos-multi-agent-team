import { render, screen, within } from '@testing-library/react';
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

const milk: CountSheetItem = {
  ...NO_ITEM_SIZES,
  id: 'milk',
  name: 'Milk',
  size: null,
  unit: 'carton',
  countMethod: CountMethod.QUANTITY,
  critical: true,
  reconciled: false,
  categoryId: 'dairy',
  categoryName: 'Dairy',
  baseUnit: StockBaseUnit.ML,
  fullSize: 1000,
  packName: 'case',
  packSize: 12_000,
  storageByPack: true,
  openOneMeasured: true,
  lastStorageQuarters: null,
  lastStoragePackQuarters: 9,
  lastStorageDate: '2026-07-29',
};
const straws: CountSheetItem = {
  ...milk,
  ...NO_ITEM_SIZES,
  id: 'straws',
  name: 'Straws',
  unit: 'pcs',
  lastStorageQuarters: null,
  lastStoragePackQuarters: null,
  lastStorageDate: null,
};

const savedCount = (
  line: Partial<SubmittedStockCount['lines'][number]>,
): SubmittedStockCount => ({
  id: 'count-1',
  locationId: null,
  businessDate: '2026-07-30',
  phase: 'close',
  submittedByStaffMemberId: 'maya',
  submittedByNameSnapshot: 'Maya',
  shiftLeadStaffMemberId: null,
  shiftLeadNameSnapshot: null,
  notes: null,
  recordedAt: '2026-07-30T12:00:00.000Z',
  cutOffAt: '2026-07-30T12:00:00.000Z',
  lines: [
    {
      inventoryItemId: 'milk',
      itemName: 'Milk',
      quantity: 9,
      level: null,
      openLevel: StockLevel.HALF,
      storageQuarters: 9,
      storageByPack: true,
      totalQuantity: 36.4999,
      notes: null,
      ...line,
    },
  ],
});

const sheet = (changes: Partial<CountSheet> = {}): CountSheet => ({
  phase: 'close',
  businessDay: {
    isOpen: true,
    businessDate: '2026-07-30',
    dayType: DayType.NORMAL,
    openingFloatCents: cents(0),
    openedByDisplayName: 'Maya',
    openedAt: '2026-07-30T00:00:00.000Z',
  },
  items: [milk, straws],
  submittedCount: null,
  lastClosingCount: null,
  ...changes,
});

describe('counting packs and the open one', () => {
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
      sent = JSON.parse(String(init?.body)) as SubmitStockCountInput;
      return json(201, savedCount({}));
    });
    render(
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
    await screen.findByText('Milk');
    return userEvent.setup();
  }

  const full = () => screen.getByLabelText(/^Quantity for Milk/);
  const half = () =>
    within(
      screen.getByRole('group', { name: 'How full is the open carton? (Milk)' }),
    ).getByRole('radio', { name: 'Half' });
  async function submit(user: ReturnType<typeof userEvent.setup>) {
    await user.click(screen.getByRole('button', { name: /^Submit closing/ }));
    const anyway = screen.queryByRole('button', { name: 'Submit anyway' });
    if (anyway) await user.click(anyway);
  }

  it('sends the full ones, the open one and the packs', async () => {
    const user = await open(sheet());
    await user.type(full(), '9');
    await user.click(half());
    await user.click(screen.getByRole('button', { name: '2. Storage' }));
    await user.type(screen.getByLabelText('Cases in storage for Milk'), '2');
    await user.click(
      screen.getByRole('button', { name: 'A quarter case more for Milk' }),
    );
    await user.type(screen.getByLabelText('Storage for Straws'), '40');
    await submit(user);

    expect(sent!.lines).toEqual([
      {
        inventoryItemId: 'milk',
        quantity: 9,
        openLevel: 'HALF',
        notes: null,
        storageQuarters: 9,
        storageByPack: true,
      },
      { inventoryItemId: 'straws', storageQuarters: 160 },
    ]);
    expect(await screen.findByText('9 cartons, open one: Half')).toBeVisible();
    expect(screen.getByText('2¼ cases')).toBeVisible();
    expect(screen.getByText('36.5 cartons')).toBeVisible();
  });

  it('names the carton and the case in the words of the owner', async () => {
    const beans: CountSheetItem = {
      ...straws,
      id: 'beans',
      name: 'Beans',
      unit: 'bag',
      countMethod: CountMethod.LEVEL,
      packName: 'bag',
    };
    const user = await open(sheet({ items: [milk, beans] }));
    expect(screen.getByText('full cartons at the counter')).toBeVisible();
    expect(
      screen.getByRole('group', { name: 'How full is the open carton? (Milk)' }),
    ).toHaveAccessibleDescription('Choose Empty if none is open.');

    await user.click(screen.getByRole('button', { name: '2. Storage' }));
    expect(screen.getByLabelText('Sealed bags for Beans')).toBeVisible();
    expect(screen.getByText('sealed bags')).toBeVisible();
  });

  it.each([
    ['12 cartons', { packSize: 12_000 }, '1 case = 12 cartons, ¼ = 3'],
    ['10 cartons', { packSize: 10_000 }, '1 case = 10 cartons'],
    [
      '100 pieces',
      {
        unit: 'pcs',
        baseUnit: StockBaseUnit.PIECE,
        fullSize: null,
        packName: 'boxes',
        packSize: 100,
      },
      '1 box = 100 pieces, ¼ = 25',
    ],
    ['a part of a carton', { packSize: 12_500 }, null],
    ['an unknown carton', { fullSize: null }, null],
    ['an unknown case', { packSize: null }, null],
    ['one carton', { packSize: 1000 }, null],
  ])('says what is in a pack of %s', async (_name, sizes, words) => {
    const user = await open(sheet({ items: [{ ...milk, ...sizes }] }));
    await user.click(screen.getByRole('button', { name: '2. Storage' }));
    expect(screen.queryByText(/^1 .* = /)?.textContent ?? null).toBe(words);
    const box = screen.getByLabelText(/ in storage for Milk$/);
    if (words) expect(box).toHaveAccessibleDescription(words);
    else expect(box).not.toHaveAccessibleDescription();
  });

  it('keeps the focus on "a quarter less" at zero', async () => {
    const user = await open(sheet());
    await user.click(screen.getByRole('button', { name: '2. Storage' }));
    const amount = screen.getByLabelText('Cases in storage for Milk');
    const less = screen.getByRole('button', {
      name: 'A quarter case less for Milk',
    });
    await user.click(less);
    // Nothing was counted yet, so this must not save a zero.
    expect(amount).toHaveValue(null);

    await user.type(amount, '0.25');
    await user.click(less);
    expect(amount).toHaveValue(0);
    expect(less).toHaveFocus();
    expect(less).toHaveAttribute('aria-disabled', 'true');
    await user.click(less);
    expect(amount).toHaveValue(0);
  });

  it('says that the open one was asked for when it stays empty', async () => {
    const user = await open(sheet());
    await user.type(full(), '9');
    expect(screen.getByText('2 left')).toBeInTheDocument();
    await submit(user);

    expect(sent!.lines).toEqual([
      { inventoryItemId: 'milk', quantity: 9, openLevel: null, notes: null },
    ]);
  });

  it('asks for the full ones too', async () => {
    const user = await open(sheet());
    await user.click(half());
    await submit(user);

    expect(sent).toBeNull();
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Counter: Milk also needs the full ones. Enter 0 if there are none.',
    );
  });

  it('repeats the last answer in packs', async () => {
    const user = await open(sheet());
    await user.click(screen.getByRole('button', { name: '2. Storage' }));
    await user.click(
      screen.getByRole('button', { name: 'Use 2¼ cases, the last count, for Milk' }),
    );

    expect(screen.getByLabelText('Cases in storage for Milk')).toHaveValue(
      2.25,
    );
  });

  it('corrects only the open one, and shows what is saved', async () => {
    const user = await open(sheet({ submittedCount: savedCount({}) }));
    await user.click(
      screen.getByRole('button', { name: 'Record another closing count' }),
    );
    expect(
      screen.getByText('Saved: 9 cartons, open one: Half'),
    ).toBeInTheDocument();
    await user.click(
      within(
        screen.getByRole('group', {
          name: 'How full is the open carton? (Milk)',
        }),
      ).getByRole('radio', { name: 'Quarter' }),
    );
    await submit(user);

    expect(sent!.lines).toEqual([
      { inventoryItemId: 'milk', openLevel: 'QUARTER' },
    ]);
  });

  it('names the unit of a saved count from before packs', async () => {
    const user = await open(
      sheet({
        submittedCount: savedCount({
          storageQuarters: 96,
          storageByPack: null,
        }),
      }),
    );
    expect(screen.getByText('24 cartons')).toBeInTheDocument();
    await user.click(
      screen.getByRole('button', { name: 'Record another closing count' }),
    );
    await user.click(screen.getByRole('button', { name: '2. Storage' }));

    expect(screen.getByText('Saved: 24 cartons')).toBeInTheDocument();
  });

  it('fills the open one from the last closing count too', async () => {
    const user = await open(
      sheet({ phase: 'open', lastClosingCount: savedCount({}) }),
    );
    await user.click(
      screen.getByRole('button', { name: /^Fill Milk from last closing/ }),
    );
    expect(full()).toHaveValue(9);
    expect(half()).toBeChecked();
  });

  it('refuses more than the server takes', async () => {
    const user = await open(sheet());
    await user.type(screen.getByLabelText(/^Quantity for Straws/), '1000001');
    await submit(user);

    expect(sent).toBeNull();
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Counter: Straws must be 1,000,000 or less.',
    );
  });

  it('never turns pieces that were typed before into packs', async () => {
    const user = await open(sheet({ items: [{ ...milk, storageByPack: false }] }));
    await user.click(half());
    await user.click(screen.getByRole('button', { name: '2. Storage' }));
    await user.type(screen.getByLabelText('Storage for Milk'), '24');
    expect(readCountDraft('close')!.storage).toEqual({ milk: '24' });
    document.body.replaceChildren();

    await open(sheet());
    expect(await screen.findByLabelText('Cases in storage for Milk')).toHaveValue(
      null,
    );
    await user.click(screen.getByRole('button', { name: '1. Counter' }));
    expect(half()).toBeChecked();
  });
});
