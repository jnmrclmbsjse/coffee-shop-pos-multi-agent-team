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
import {
  ClosingCountPage,
  OpeningCountPage,
  StockMovementsPage,
} from './StaffInventoryPages';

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
let sent: { businessDate?: string }[];
let day: string;
let isHistoryOffline: boolean;
let refusal: object;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-28T01:00:00.000Z'));
  isOpen = false;
  movements = [];
  buys = ['Straws'];
  isOffline = false;
  gate = null;
  reads = 0;
  sent = [];
  day = '2026-12-28';
  isHistoryOffline = false;
  refusal = { message: 'Not saved.' };
  vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
    const { pathname } = new URL(input);
    if (init?.method === 'POST') {
      sent.push(JSON.parse(String(init.body)));
      return new Response(JSON.stringify(refusal), { status: 409 });
    }
    reads += 1;
    if (!pathname.endsWith('/history')) await gate;
    if (isOffline || (isHistoryOffline && pathname.endsWith('/history'))) {
      throw new TypeError('Failed to fetch');
    }
    const businessDay = {
      isOpen,
      businessDate: isOpen ? day : null,
      dayType: DayType.NORMAL,
    };
    const answer = pathname.endsWith('/history')
      ? { entries: [], page: 1, pageSize: 25, totalEntries: 0, totalPages: 1 }
      : pathname.endsWith('/movements')
        ? { businessDay, movements: isOpen ? movements : [] }
        : /(opening|closing)-sheet$/.test(pathname)
          ? { businessDay, phase: pathname.includes('opening') ? 'open' : 'close', items: isOpen ? [straws] : [], submittedCount: null }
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
])('Deliveries left open, for %s', (who, page, amount) => {
  const noDay = () => screen.queryByText('No business day is open.');
  const field = () =>
    within(document.querySelector<HTMLElement>('.delivery-form')!).getByRole(
      'combobox',
      { name: 'Item' },
    );
  const today = () => document.querySelector('.delivery-today');
  const tryAgain = () =>
    within(
      screen
        .getByText(/could not be loaded again/)
        .closest<HTMLElement>('[role="alert"]')!,
    ).getByRole('button', { name: 'Try again' });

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
    vi.setSystemTime(new Date('2026-12-28T01:05:00.000Z'));
    await user.click(button);
    expect(await screen.findByText(/^Checked at 9:05\sAM\.$/)).toBeInTheDocument();
    expect(noDay()).toBeInTheDocument();

    isOpen = true;
    await user.click(button);
    await waitFor(() => expect(noDay()).toBeNull());
    expect(field()).toBeEnabled();
    // The button is gone, so the keyboard goes to the day.
    expect(document.body).not.toHaveFocus();
  });

  it('says when it was read, also on coming back', async () => {
    show(page);
    expect(await screen.findByText(/^Checked at 9:00\sAM\.$/)).toBeInTheDocument();
    await comeBack(600);
    expect(await screen.findByText(/^Checked at 9:10\sAM\.$/)).toBeInTheDocument();
    isOffline = true;
    await comeBack(600);
    expect(await screen.findByText(/could not be loaded again/)).toBeInTheDocument();
    expect(screen.getByText(/^Checked at 9:10\sAM\.$/)).toBeInTheDocument();
  });

  it('sends the new day after a tap on Wastage and back', async () => {
    isOpen = true;
    const user = userEvent.setup();
    show(page);
    await waitFor(() => expect(today()).not.toBeNull());
    const type = within(document.querySelector<HTMLElement>('.delivery-form')!);
    await user.click(type.getByRole('radio', { name: 'Wastage' }));
    await user.click(type.getByRole('radio', { name: 'Delivery' }));

    day = '2026-12-29';
    movements = [delivery];
    await comeBack();
    await waitFor(() => expect(today()).toHaveTextContent('Added 40 pieces'));
    await user.type(field(), 'Straws{Enter}');
    await user.type(screen.getByLabelText(amount), '4');
    const size = screen.queryByLabelText(/^In one/);
    if (size) await user.type(size, '5');
    await user.click(screen.getByRole('button', { name: /^(Save delivery|Record movement)$/ }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]!.businessDate).toBe('2026-12-29');
  });

  it('can read an old list again, but not while something is typed', async () => {
    isOpen = true;
    const user = userEvent.setup();
    show(page);
    await waitFor(() => expect(today()).not.toBeNull());
    isOffline = true;
    await comeBack();
    const message = await screen.findByText(/could not be loaded again/);
    isOffline = false;
    movements = [delivery];
    if (who === 'staff') {
      await user.type(screen.getByLabelText(amount), '4');
      expect(tryAgain()).toBeDisabled();
      await user.clear(screen.getByLabelText(amount));
    }
    await user.click(tryAgain());
    await waitFor(() => expect(today()).toHaveTextContent('Added 40 pieces'));
    expect(message).not.toBeInTheDocument();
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

it('loads the open day when only the history is tried again on a slow line', async () => {
  isOpen = true;
  isHistoryOffline = true;
  let release = () => {};
  gate = new Promise((resolve) => (release = resolve));
  const user = userEvent.setup();
  show(<DeliveriesPage />);
  const retry = await screen.findByRole('button', { name: 'Try again' });
  isHistoryOffline = false;
  await user.click(retry);
  await act(async () => release());
  await waitFor(() =>
    expect(document.querySelector('.delivery-form')).not.toBeNull(),
  );
  expect(screen.queryByText('Loading the open day…')).toBeNull();
});

it('checks again after the day closed under a typed movement', async () => {
  isOpen = true;
  const user = userEvent.setup();
  show(<StockMovementsPage />);
  await user.type(await screen.findByRole('combobox', { name: 'Item' }), 'Straws{Enter}');
  await user.type(screen.getByLabelText(/^Total amount/), '4');
  await user.selectOptions(screen.getByLabelText(/^Recorded by/), 'maya');
  refusal = {
    code: 'OTHER_DAY_OPEN',
    message: 'The open day is now 29 Dec 2026.',
    openBusinessDate: '2026-12-29',
  };
  isOpen = false;
  await user.click(screen.getByRole('button', { name: 'Record movement' }));
  await screen.findByText('No business day is open.');

  isOpen = true;
  await user.click(screen.getByRole('button', { name: 'Check again' }));
  await waitFor(() =>
    expect(document.querySelector('.delivery-form')).not.toBeNull(),
  );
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

describe.each([
  ['Opening', <OpeningCountPage key="open" />, 'Submit opening count'],
  ['Closing', <ClosingCountPage key="close" />, 'Submit closing count'],
] as const)('%s count with no open day', (_, page, submit) => {
  it('shows the count when the day was opened meanwhile, by button', async () => {
    const user = userEvent.setup();
    show(page);
    const button = await screen.findByRole('button', { name: 'Check again' });
    await user.click(button);
    expect(screen.getByText('No business day is open.')).toBeInTheDocument();

    isOpen = true;
    await user.click(button);
    expect(await screen.findByRole('button', { name: submit })).toBeInTheDocument();
    expect(screen.queryByText('No business day is open.')).toBeNull();
    await waitFor(() => expect(document.body).not.toHaveFocus());
  });

  it('shows the count when staff come back to the page', async () => {
    show(page);
    await screen.findByText('No business day is open.');
    isOpen = true;
    await comeBack();
    expect(await screen.findByRole('button', { name: submit })).toBeInTheDocument();
  });

  it('says when the check failed', async () => {
    const user = userEvent.setup();
    show(page);
    const button = await screen.findByRole('button', { name: 'Check again' });
    isOffline = true;
    await user.click(button);
    expect(
      await screen.findByText('The count sheet could not be loaded. Try again.'),
    ).toBeInTheDocument();
  });

  describe.each(['succeeds', 'fails'])('when a slow check %s late', (end) => {
    const quantity = () => screen.findByLabelText(/^Quantity for Straws/);
    beforeEach(() => {
      // Without a stored draft, a reload would lose the typed number.
      vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
        throw new DOMException('Full', 'QuotaExceededError');
      });
    });

    /** Starts a check. The result lets it end. */
    async function startSlowCheck() {
      let release = () => {};
      gate = new Promise((resolve) => (release = resolve));
      await userEvent.click(
        await screen.findByRole('button', { name: 'Check again' }),
      );
      gate = null;
      return async () => {
        isOffline = end === 'fails';
        await act(async () => {
          release();
          await new Promise((resolve) => setTimeout(resolve, 20));
        });
        isOffline = false;
      };
    }

    it('starts no second check meanwhile', async () => {
      show(page);
      const endCheck = await startSlowCheck();
      isOpen = true;
      const before = reads;
      await comeBack();
      expect(reads).toBe(before);

      await endCheck();
      if (end === 'fails') {
        await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
      }
      await userEvent.type(await quantity(), '4');
      expect(await quantity()).toHaveValue(4);
    });

    it('keeps the count that another load opened meanwhile', async () => {
      const { rerender } = show(page);
      const endCheck = await startSlowCheck();
      isOpen = true;
      rerender(
        <SignedInAs staffMemberId="maya">
          <MemoryRouter>{page}</MemoryRouter>
        </SignedInAs>,
      );
      await userEvent.type(await quantity(), '4');

      await endCheck();
      expect(await quantity()).toHaveValue(4);
      expect(screen.queryByText(/could not be loaded/)).toBeNull();
    });
  });

  it('does not read again while a day is open', async () => {
    isOpen = true;
    show(page);
    await screen.findByRole('button', { name: submit });
    const before = reads;
    await comeBack();
    expect(reads).toBe(before);
  });
});
