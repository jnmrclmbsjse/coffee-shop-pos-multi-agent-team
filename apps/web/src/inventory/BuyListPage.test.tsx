import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CountMethod,
  NO_ITEM_SIZES,
  StockLevel,
  type RestockStatusRow,
} from '@coffee-shop/shared';
import { BuyListPage } from './BuyListPage';

const syrup: RestockStatusRow = {
  ...NO_ITEM_SIZES,
  inventoryItemId: 'syrup',
  itemName: 'Syrup',
  size: null,
  unit: 'bottle',
  critical: false,
  countMethod: CountMethod.LEVEL,
  quantity: null,
  level: StockLevel.HALF,
  openLevel: null,
  storageQuarters: 8,
  countedByPack: true,
  totalQuantity: null,
  countedOn: '2026-07-30',
  countedPhase: 'close',
  refill: null,
  buy: null,
  buyReason: null,
  reason: null,
  par: null,
  parLevel: StockLevel.THREE_QUARTERS,
  status: 'BELOW_PAR',
  notes: null,
};
const row = (id: string, changes: Partial<RestockStatusRow>) => ({
  ...syrup,
  inventoryItemId: id,
  itemName: id,
  ...changes,
});

/** After closing: there is no open day. */
const answer = (rows: RestockStatusRow[], hasCount = true) => ({
  businessDay: {
    isOpen: false,
    businessDate: null,
    dayType: null,
    openingFloatCents: null,
    openedByDisplayName: null,
    openedAt: null,
  },
  hasCount,
  selectedPhase: hasCount ? 'close' : null,
  selectedCountId: hasCount ? 'count' : null,
  selectedCountRecordedAt: hasCount ? '2026-07-30T12:05:00.000Z' : null,
  rows,
});

describe('Buy list', () => {
  const fetchMock = vi.fn<typeof fetch>();
  const setToday = (day: string) =>
    vi.setSystemTime(new Date(`${day}T04:00:00.000Z`));
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    setToday('2026-07-31');
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => {
    vi.useRealTimers();
    fetchMock.mockReset();
    vi.unstubAllGlobals();
  });

  const reply = (body: unknown, status = 200) =>
    fetchMock.mockImplementation(
      async () =>
        new Response(JSON.stringify(body), {
          status,
          headers: { 'Content-Type': 'application/json' },
        }),
    );
  const open = () =>
    render(
      <MemoryRouter>
        <BuyListPage />
      </MemoryRouter>,
    );
  const section = (name: RegExp) => screen.findByRole('region', { name });

  it('shows what to buy and what is not known, without the work of staff', async () => {
    reply(
      answer([
        row('Straws', {
          refill: { quantity: 1, unit: 'PACK', status: 'URGENT' },
          buy: { quantity: 2, unit: 'PACK', status: 'LOW' },
          buyReason: 'BELOW_TARGET',
        }),
        row('Oats', { status: 'ENOUGH' }),
        row('Tea', { parLevel: null }),
        row('Lids', { storageQuarters: null, reason: 'HALF_COUNTED' }),
      ]),
    );
    open();

    expect(await section(/^Buy/)).toHaveTextContent('Buy 2 packs');
    expect(document.querySelector('.restock-source')).toHaveTextContent(
      /^From the closing count of .*[AP]M\. Sales, deliveries and refills change an item only when it is counted again\.$/,
    );
    // Restock hides the cups that staff did not count today. This does not.
    expect(String(fetchMock.mock.calls[0]![0])).toMatch(
      /\/inventory\/buy-list$/,
    );
    expect(screen.queryByRole('region', { name: /^Refill/ })).toBeNull();
    expect(screen.queryByText(/enough$/)).toBeNull();
    expect(
      screen.getByRole('heading', { level: 1, name: 'Buy list' }),
    ).toBeInTheDocument();
    expect(
      screen.getAllByRole('link').map((link) => link.getAttribute('href')),
    ).toEqual(['#restock-buy', '#restock-unknown', '/inventory/items/Tea/edit']);
    const unknown = await section(/^Cannot tell yet/);
    expect(unknown).toHaveTextContent('Set one for this kind of day: Tea');
    expect(unknown).toHaveTextContent('Count storage for these: Lids');
  });

  it('has no jump buttons when there is only one part', async () => {
    reply(
      answer([
        row('Straws', {
          buy: { quantity: 2, unit: 'PACK', status: 'LOW' },
          buyReason: 'BELOW_TARGET',
        }),
      ]),
    );
    open();

    expect(await section(/^Buy/)).toHaveTextContent('Buy 2 packs');
    expect(screen.queryByRole('navigation')).toBeNull();
  });

  it('draws every level, also when this browser shows words to staff', async () => {
    window.localStorage.clear();
    const buy = { quantity: 1, unit: 'ITEM', status: 'LOW' } as const;
    reply(
      answer([
        row('Syrup', { buy }),
        row('Milk', {
          countMethod: CountMethod.QUANTITY,
          quantity: 2,
          level: null,
          openLevel: StockLevel.LOW,
          par: 6,
          parLevel: null,
          buy,
        }),
      ]),
    );
    open();

    const [milk, syrup] = within(await section(/^Buy/)).getAllByRole('listitem');
    expect(syrup).toHaveTextContent('Counter Half');
    expect(syrup).toHaveTextContent('Target Three-quarters');
    expect(syrup!.querySelectorAll('.level-drawing')).toHaveLength(2);
    expect(milk).toHaveTextContent('Counter 2, open one Low');
    expect(milk!.querySelectorAll('.level-drawing')).toHaveLength(1);
  });

  it('opens each item where a size is missing', async () => {
    reply(
      answer([
        row('Vanilla', {
          status: 'URGENT',
          level: StockLevel.EMPTY,
          storageQuarters: 0,
          buy: { quantity: null, unit: 'PACK', status: 'URGENT' },
          buyReason: 'BELOW_TARGET',
        }),
        row('Caramel', {
          buy: { quantity: 1, unit: 'PACK', status: 'LOW' },
          buyReason: 'STORAGE_LOW',
          reason: 'SIZE_MISSING',
        }),
        row('Matcha', { reason: 'SIZE_MISSING' }),
      ]),
    );
    open();

    const buy = within(await section(/^Buy/));
    for (const name of ['Vanilla', 'Caramel']) {
      expect(
        buy.getByRole('link', { name: `Enter the size of ${name}` }),
      ).toHaveAttribute('href', `/inventory/items/${name}/edit`);
    }
    expect(buy.getByText(/^Storage is below your limit\./)).toBeInTheDocument();
    const unknown = await section(/^Cannot tell yet/);
    expect(unknown).toHaveTextContent('Enter the sizes of these: Matcha');
    expect(
      within(unknown).getByRole('link', { name: 'Matcha' }),
    ).toHaveAttribute('href', '/inventory/items/Matcha/edit');
    expect(document.body).not.toHaveTextContent(/the owner/i);
  });

  it('names an item that was never counted', async () => {
    reply(
      answer([
        row('Honey', {
          level: null,
          storageQuarters: null,
          countedOn: undefined,
          countedPhase: undefined,
          reason: 'NOT_COUNTED_YET',
        }),
      ]),
    );
    open();

    expect(await section(/^Cannot tell yet/)).toHaveTextContent(
      'Not counted yet (1). Include these in the next count: Honey',
    );
  });

  it('asks for a new count instead of saying that nothing is needed', async () => {
    setToday('2026-08-02');
    reply(answer([row('Oats', { status: 'ENOUGH' })]));
    open();

    const buy = await section(/^Buy/);
    expect(buy).toHaveTextContent('Last stock count: 30 Jul. Count again.');
    expect(buy).not.toHaveTextContent('Nothing to buy');
  });

  it('names each item with an old count and its day, the oldest first', async () => {
    reply(
      answer([
        row('Straws', {
          buy: { quantity: 2, unit: 'PACK', status: 'LOW' },
          buyReason: 'BELOW_TARGET',
        }),
        row('Milk', { status: 'ENOUGH', countedOn: '2026-07-28' }),
        row('Honey', { status: 'ENOUGH', countedOn: '2026-07-10' }),
        row('Tea', { parLevel: null, countedOn: '2026-07-20' }),
        row('Oats', { status: 'ENOUGH', countedOn: '2026-07-29' }),
      ]),
    );
    open();

    const again = await section(/^Count again/);
    expect(within(again).getByRole('listitem')).toHaveTextContent(
      /^Old count \(3\)\. Count these again: Honey \(10 Jul\), Tea \(20 Jul\), Milk \(28 Jul\)$/,
    );
    expect(screen.getByRole('link', { name: 'Count again 3' })).toHaveAttribute(
      'href',
      '#restock-old',
    );
  });

  it('uses the words for one item with an old count', async () => {
    reply(
      answer([
        row('Oats', { status: 'ENOUGH' }),
        row('Honey', { status: 'ENOUGH', countedOn: '2026-07-10' }),
      ]),
    );
    open();

    expect(await section(/^Count again/)).toHaveTextContent(
      'Old count (1). Count this again: Honey (10 Jul)',
    );
    expect(await section(/^Buy/)).toHaveTextContent(
      'Nothing to buy among the items we can check.',
    );
  });

  it('says when nothing was counted yet', async () => {
    reply(answer([], false));
    open();

    expect(
      await screen.findByText('No stock count has been saved yet.'),
    ).toBeInTheDocument();
    expect(screen.queryByText(/^Nothing to buy/)).toBeNull();
  });

  it('can be tried again when it did not load', async () => {
    reply({}, 500);
    open();
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('The Buy list could not be loaded.');

    reply(answer([row('Oats', { status: 'ENOUGH' })]));
    await userEvent.click(within(alert).getByRole('button', { name: 'Try again' }));
    await waitFor(async () =>
      expect(await section(/^Buy/)).toHaveTextContent('Nothing to buy.'),
    );
  });
});
