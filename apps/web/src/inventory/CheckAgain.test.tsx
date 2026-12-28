import type { ReactNode } from 'react';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CountMethod,
  DayType,
  MovementType,
  NO_ITEM_SIZES,
  type StockMovementListItem,
} from '@coffee-shop/shared';
import { SignedInAs } from '../auth/session-test-utils';
import { BuyListPage } from './BuyListPage';
import { DeliveriesPage } from './DeliveriesPage';
import { RestockStatusPage } from './RestockPage';
import { StockMovementsPage } from './StaffInventoryPages';

const straws = {
  ...NO_ITEM_SIZES,
  id: 'straws',
  name: 'Straws',
  size: null,
  unit: 'pcs',
  active: true,
  countMethod: CountMethod.QUANTITY,
  critical: false,
  reconciled: false,
  categoryId: 'paper',
  categoryName: 'Paper',
  category: { id: 'paper', name: 'Paper' },
  lastStorageQuarters: null,
  lastStorageDate: null,
};
const delivery: StockMovementListItem = {
  id: 'from-the-till',
  locationId: null,
  businessDate: '2026-12-28',
  inventoryItemId: 'straws',
  itemName: 'Straws',
  type: MovementType.DELIVERY,
  quantity: 40,
  recordedByStaffMemberId: null,
  recordedByNameSnapshot: 'Maya',
  reason: null,
  recordedAt: '2026-12-28T02:00:00.000Z',
  correctsStockMovementId: null,
  correctedByStockMovementId: null,
};

let isOpen: boolean;
let movements: StockMovementListItem[];
let buys: string[];
let isOffline: boolean;
/** Holds the answers back until it is resolved. */
let gate: Promise<void> | null;
let reads: number;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-28T01:00:00.000Z'));
  isOpen = false;
  movements = [];
  buys = ['Straws'];
  isOffline = false;
  gate = null;
  reads = 0;
  vi.stubGlobal('fetch', async (input: string) => {
    const { pathname } = new URL(input);
    reads += 1;
    await gate;
    if (isOffline) throw new TypeError('Failed to fetch');
    const businessDay = {
      isOpen,
      businessDate: isOpen ? '2026-12-28' : null,
      dayType: DayType.NORMAL,
    };
    const answer = pathname.endsWith('/history')
      ? { entries: [], page: 1, pageSize: 25, totalEntries: 0, totalPages: 1 }
      : pathname.endsWith('/movements')
        ? { businessDay, movements: isOpen ? movements : [] }
        : pathname.endsWith('/closing-sheet')
          ? { businessDay, phase: 'close', items: isOpen ? [straws] : [] }
          : pathname.endsWith('/items')
            ? [straws]
            : /restock|buy-list/.test(pathname)
              ? restock(businessDay)
              : [{ id: 'maya', displayName: 'Maya' }];
    return new Response(JSON.stringify(answer), { status: 200 });
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const restock = (businessDay: object) => ({
  businessDay,
  hasCount: true,
  selectedPhase: 'close',
  selectedCountId: 'count',
  selectedCountRecordedAt: '2026-12-27T12:00:00.000Z',
  rows: buys.map((itemName) => ({
    ...NO_ITEM_SIZES,
    inventoryItemId: itemName,
    itemName,
    size: null,
    unit: 'pcs',
    critical: false,
    countMethod: CountMethod.QUANTITY,
    quantity: 1,
    level: null,
    openLevel: null,
    storageQuarters: 0,
    totalQuantity: 1,
    countedOn: '2026-12-27',
    countedPhase: 'close',
    refill: null,
    buy: { quantity: 9, unit: 'ITEM', status: 'LOW' },
    reason: null,
    par: 10,
    parLevel: null,
    status: 'LOW',
    notes: null,
  })),
});

const show = (page: ReactNode) =>
  render(
    <SignedInAs staffMemberId={null}>
      <MemoryRouter>{page}</MemoryRouter>
    </SignedInAs>,
  );

/** Leaves the tab and comes back after some seconds. */
async function comeBack(seconds = 61) {
  await act(async () => {
    vi.setSystemTime(Date.now() + seconds * 1000);
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
    document.dispatchEvent(new Event('visibilitychange'));
  });
}

describe.each([
  ['the owner', <DeliveriesPage key="owner" />, /^How many/],
  ['staff', <StockMovementsPage key="staff" />, /^Total amount/],
])('Deliveries left open, for %s', (_who, page, amount) => {
  const noDay = () => screen.queryByText('No business day is open.');
  const field = () =>
    within(document.querySelector<HTMLElement>('.delivery-form')!).getByRole(
      'combobox',
      { name: 'Item' },
    );
  const today = () => document.querySelector('.delivery-today');

  it('shows the day that staff opened when the person comes back', async () => {
    show(page);
    await waitFor(() => expect(noDay()).toBeInTheDocument());
    isOpen = true;
    await comeBack();
    await waitFor(() => expect(noDay()).toBeNull());

    const user = userEvent.setup();
    await user.click(field());
    expect(screen.getByRole('option', { name: /^Straws/ })).toBeInTheDocument();
  });

  it('checks again when asked, and says when', async () => {
    const user = userEvent.setup();
    show(page);
    const button = await screen.findByRole('button', { name: 'Check again' });
    await user.click(button);
    expect(await screen.findByText(/^Checked at 9:00\sAM\.$/)).toBeInTheDocument();
    expect(noDay()).toBeInTheDocument();

    isOpen = true;
    await user.click(button);
    await waitFor(() => expect(noDay()).toBeNull());
    expect(field()).toBeEnabled();
    // The button is gone, so the keyboard goes to the day.
    expect(document.body).not.toHaveFocus();
  });

  it('says when the check failed', async () => {
    const user = userEvent.setup();
    show(page);
    const button = await screen.findByRole('button', { name: 'Check again' });
    isOffline = true;
    await user.click(button);
    expect(await screen.findByText(/could not be loaded again/)).toBeInTheDocument();
    expect(button).toBeEnabled();
  });

  it('shows new entries when nothing is typed', async () => {
    isOpen = true;
    show(page);
    await waitFor(() => expect(today()).not.toBeNull());
    movements = [delivery];
    await comeBack();
    await waitFor(() => expect(today()).toHaveTextContent('Added 40 pieces'));
  });

  it('does not read again while the form has typed work', async () => {
    isOpen = true;
    const user = userEvent.setup();
    show(page);
    await waitFor(() => expect(today()).not.toBeNull());
    await user.type(screen.getByLabelText(amount), '4');
    isOpen = false;
    const before = reads;
    await comeBack();
    expect(reads).toBe(before);
    expect(screen.getByLabelText(amount)).toHaveValue(4);
  });

  it('keeps what is typed while the answer is on its way', async () => {
    isOpen = true;
    const user = userEvent.setup();
    show(page);
    await waitFor(() => expect(today()).not.toBeNull());
    isOpen = false;
    let release = () => {};
    gate = new Promise((resolve) => (release = resolve));
    await comeBack();
    await user.type(screen.getByLabelText(amount), '4');
    await act(async () => {
      release();
      await gate;
    });
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(screen.getByLabelText(amount)).toHaveValue(4);
  });
});

describe.each([
  ['Restock', <RestockStatusPage key="restock" />],
  ['the Buy list', <BuyListPage key="buy" />],
])('%s left open', (_name, page) => {
  const buy = () => screen.findByRole('region', { name: /^Buy/ });

  it('shows the new count when the person comes back', async () => {
    show(page);
    expect(await buy()).toHaveTextContent('Straws');
    buys = ['Napkins'];
    await comeBack();
    await waitFor(async () => expect(await buy()).toHaveTextContent('Napkins'));
  });

  it('keeps the list and says that it may be old when the read fails', async () => {
    const user = userEvent.setup();
    show(page);
    await buy();
    isOffline = true;
    await comeBack();
    expect(
      await screen.findByText(
        'The list could not be loaded again, so it may be out of date.',
      ),
    ).toBeInTheDocument();
    expect(await buy()).toHaveTextContent('Straws');

    isOffline = false;
    buys = ['Napkins'];
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(async () => expect(await buy()).toHaveTextContent('Napkins'));
    expect(screen.queryByText(/may be out of date/)).toBeNull();
  });
});
