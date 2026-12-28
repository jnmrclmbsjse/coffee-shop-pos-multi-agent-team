import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom';
import type { CurrentOpenBusinessDay } from '@coffee-shop/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SignedInAs } from '../auth/session-test-utils';
import { StaffPageHeading } from './StaffPageHeading';
import {
  StaffWorkspaceLayout,
  useStaffWorkspaceBusinessDay,
} from './StaffWorkspace';

function response(status: number, body?: unknown): Response {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

const noOpenDay = {
  isOpen: false,
  businessDate: null,
  dayType: null,
  openingFloatCents: null,
  openedByDisplayName: null,
  openedAt: null,
};

function renderWorkspace(
  initialEntry: string | string[] = '/pos/order',
  takeOrder = <main id="staff-main">Take Order</main>,
) {
  return render(
    <SignedInAs staffMemberId="roster-id">
      <MemoryRouter
        initialEntries={[initialEntry].flat()}
        initialIndex={[initialEntry].flat().length - 1}
      >
        <Routes>
          <Route path="/pos" element={<StaffWorkspaceLayout />}>
            <Route
              path="order"
              element={takeOrder}
            />
            <Route
              path="orders"
              element={
                <main id="staff-main">
                  <StaffPageHeading
                    title="Order History"
                    description="Every order of a day."
                  />
                </main>
              }
            />
          </Route>
        </Routes>
      </MemoryRouter>
    </SignedInAs>,
  );
}

function Navigation() {
  const navigate = useNavigate();
  return (
    <main id="staff-main">
      <button onClick={() => navigate('/pos/orders', { replace: true })}>Redirect</button>
      <button onClick={() => navigate(-1)}>Back</button>
    </main>
  );
}

const openDay = {
  isOpen: true,
  businessDate: '2026-12-27',
  dayType: 'PEAK',
  openingFloatCents: 100_000,
  openedByDisplayName: 'Mara',
  openedAt: '2026-12-27T00:00:00.000Z',
};

describe('POS menu', () => {
  const fetchMock = vi.fn<typeof fetch>();
  let day: () => Promise<Response>;
  const menuButton = () => screen.getByRole('button', { name: 'Menu' });
  const menu = () => screen.getByRole('dialog', { name: 'Menu' });
  const context = () => screen.getByLabelText('Business day context');

  beforeEach(() => {
    fetchMock.mockReset();
    day = async () => response(200, openDay);
    fetchMock.mockImplementation(async (url) =>
      String(url).endsWith('/trading-day/current')
        ? day()
        : response(200, { cashier: null }),
    );
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('PosMenu_WhenOpened_ShowsTheNineLinksInFourGroups', async () => {
    const user = userEvent.setup();
    renderWorkspace();
    await screen.findByText('Peak day');
    expect(menuButton()).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('link', { name: 'Closing' })).not.toBeInTheDocument();

    await user.click(menuButton());

    expect(menu()).toHaveAccessibleDescription('Sun 27 Dec · Peak day');
    const navigation = within(menu()).getByRole('navigation', {
      name: 'Staff workspace',
    });
    const groups = within(navigation)
      .getAllByRole('group')
      .map((group) => [
        within(group).getByRole('heading').textContent,
        within(group)
          .getAllByRole('link')
          .map((link) => `${link.textContent} ${link.getAttribute('href')}`),
      ]);
    expect(groups).toEqual([
      ['Sell', ['Take Order /pos/order', 'Order History /pos/orders']],
      [
        'Stock',
        [
          'Opening /pos/opening',
          'Closing /pos/closing',
          'Restock /pos/restock',
          'Deliveries & Wastage /pos/movements',
        ],
      ],
      ['Cash', ['Cash & Expenses /pos/cash']],
      ['Day', ['Open Day /pos/open', 'Close Day /pos/close']],
    ]);
    expect(
      within(navigation).getByRole('link', { current: 'page' }),
    ).toHaveTextContent('Take Order');
  });

  it('PosMenu_WhenNoDayIsOpen_LocksTheLinksThatNeedOne', async () => {
    day = async () => response(200, noOpenDay);
    const user = userEvent.setup();
    renderWorkspace();
    await screen.findByText('No business day open');
    await user.click(menuButton());

    expect(menu()).toHaveAccessibleDescription(
      'No business day open. Locked screens need an open day.',
    );
    const locked = within(menu()).getAllByRole('link', {
      name: /, unavailable until a business day is open$/,
    });
    expect(locked.map((link) => link.textContent)).toEqual([
      'Opening',
      'Closing',
      'Deliveries & Wastage',
      'Cash & Expenses',
    ]);
    expect(within(menu()).getByRole('link', { name: 'Restock' })).toHaveAttribute(
      'href',
      '/pos/restock',
    );
    for (const link of locked) {
      expect(link).toHaveAttribute('aria-disabled', 'true');
      expect(link).not.toHaveAttribute('href');
    }
    await user.click(locked[0]!);
    expect(menu()).toBeInTheDocument();
  });

  it('PosMenu_WhenTheDayCannotBeChecked_SaysSo', async () => {
    day = async () => Promise.reject(new Error('offline'));
    const user = userEvent.setup();
    renderWorkspace();
    expect(await screen.findByText('Business day unavailable')).toBeVisible();
    expect(context()).toHaveTextContent('Check the connection, then try again');
    await user.click(menuButton());
    expect(menu()).toHaveAccessibleDescription(
      'Could not check the business day. Check the connection, then try again.',
    );
    await user.keyboard('{Escape}');

    day = async () => response(200, openDay);
    await user.click(within(context()).getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Peak day')).toBeVisible();
  });

  it('PosMenu_TryAgain_UnlocksTheLinksAndKeepsTheFocusInTheMenu', async () => {
    day = async () => Promise.reject(new Error('offline'));
    const user = userEvent.setup();
    renderWorkspace();
    await screen.findByText('Business day unavailable');
    await user.click(menuButton());
    const retry = () => within(menu()).queryByRole('button', { name: 'Try again' });

    let release!: (value: Response) => void;
    day = () => new Promise((resolve) => (release = resolve));
    await user.click(retry()!);
    expect(retry()).toHaveAttribute('aria-disabled', 'true');
    expect(retry()).toHaveFocus();

    await act(async () => release(response(200, openDay)));
    expect(retry()).not.toBeInTheDocument();
    expect(within(menu()).getByRole('link', { name: 'Closing' })).toHaveAttribute(
      'href',
      '/pos/closing',
    );
    expect(within(menu()).getByRole('navigation')).toHaveFocus();
  });

  it('PosMenu_WhenALinkIsChosen_OpensItAndCloses', async () => {
    const user = userEvent.setup();
    renderWorkspace();
    await user.click(menuButton());
    await user.click(within(menu()).getByRole('link', { name: 'Order History' }));

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(await screen.findByText('Every order of a day.')).toBeVisible();
    expect(menuButton()).toHaveFocus();
  });

  it('PosMenu_WhenTheAddressIsRedirected_StaysOpen', async () => {
    const user = userEvent.setup();
    renderWorkspace('/pos/order', <Navigation />);
    const redirect = screen.getByRole('button', { name: 'Redirect' });
    await user.click(menuButton());
    act(() => redirect.click());
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Order History');
    expect(menu()).toBeInTheDocument();
  });

  it('PosMenu_WhenBackIsUsed_Closes', async () => {
    const user = userEvent.setup();
    renderWorkspace(['/pos/orders', '/pos/order'], <Navigation />);
    const back = screen.getByRole('button', { name: 'Back' });
    await user.click(menuButton());
    act(() => back.click());
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Order History');
  });

  it('PosMenu_WhenTheCurrentScreenIsChosen_Closes', async () => {
    const user = userEvent.setup();
    renderWorkspace();
    await user.click(menuButton());
    await user.click(within(menu()).getByRole('link', { name: 'Take Order' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('PosMenu_WhenSignOutIsCancelled_ReturnsToTheMenu', async () => {
    const user = userEvent.setup();
    renderWorkspace();
    await user.click(menuButton());
    expect(within(menu()).getByText(/^Signed in as /)).toBeVisible();
    const signOut = within(menu()).getByRole('button', { name: 'Sign out' });
    await user.click(signOut);

    const confirm = screen.getByRole('dialog', {
      name: 'Sign out of this session?',
    });
    expect(within(confirm).getByRole('button', { name: 'Cancel' })).toHaveFocus();
    await user.keyboard('{Escape}');

    expect(confirm).not.toBeInTheDocument();
    expect(menu()).toBeInTheDocument();
    await waitFor(() => expect(signOut).toHaveFocus());
  });

  it('PosHeader_OnAnyScreen_HoldsThePageTitle', async () => {
    renderWorkspace('/pos/orders');
    const title = await screen.findByRole('heading', {
      name: 'Order History',
      level: 1,
    });
    expect(document.querySelector('.staff-workspace-header')).toContainElement(
      title,
    );
    expect(document.getElementById('staff-main')).not.toContainElement(title);
  });

  it('PosWorkspace_OnlyOnTakeOrder_FitsTheScreen', () => {
    const order = renderWorkspace();
    expect(document.querySelector('.staff-workspace-content')).toHaveClass(
      'is-fitted',
    );
    order.unmount();
    renderWorkspace('/pos/orders');
    expect(document.querySelector('.staff-workspace-content')).not.toHaveClass(
      'is-fitted',
    );
  });
});

describe('business day refresh', () => {
  const fetchMock = vi.fn<typeof fetch>();
  let day: () => Promise<Response>;
  const dayRequests = () =>
    fetchMock.mock.calls.filter(([url]) =>
      String(url).endsWith('/trading-day/current'),
    ).length;
  const context = () => screen.getByLabelText('Business day context');

  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    fetchMock.mockReset();
    day = async () => response(200, noOpenDay);
    fetchMock.mockImplementation(async (url) =>
      String(url).endsWith('/trading-day/current')
        ? day()
        : response(200, { cashier: null }),
    );
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('BusinessDay_WhenThePageIsShownAgain_IsRefreshed', async () => {
    renderWorkspace();
    expect(await screen.findByText('No business day open')).toBeInTheDocument();
    day = async () => response(200, openDay);
    act(() => void document.dispatchEvent(new Event('visibilitychange')));
    expect(await screen.findByText('Peak day')).toBeInTheDocument();
  });

  it('BusinessDay_WhenThePageGetsTheFocus_IsRefreshed', async () => {
    renderWorkspace();
    expect(await screen.findByText('No business day open')).toBeInTheDocument();
    day = async () => response(200, openDay);
    act(() => void window.dispatchEvent(new Event('focus')));
    expect(await screen.findByText('Peak day')).toBeInTheDocument();
  });

  describe('a day that is not today', () => {
    const DATE = 'Sunday, 27 December 2026';
    const reopening = {
      id: 'reopening',
      reopenedByName: 'Ana',
      reason: 'The milk <b>expense</b> was missing',
      reopenedAt: '2026-12-28T01:10:00.000Z',
    };
    const BY = 'Reopened by Ana on 28 Dec 2026 at 9:10 AM: The milk <b>expense</b> was missing';

    it.each([
      ['StillOpenInTheMorning', '2026-12-27T20:00:00Z', null, `The open day is ${DATE}. Close it before you start today.`],
      ['StillOpenAfterMidnight', '2026-12-27T19:59:00Z', null, `The open day is ${DATE}.`],
      ['OpenAgain', '2026-12-28T02:00:00Z', reopening, `${DATE} is open again. Everything you save goes into that day, not today. ${BY}`],
      ['OpenAgainOnTheSameDate', '2026-12-27T14:00:00Z', reopening, `${DATE} is open again. ${BY}`],
    ])('OpenDay_%s_IsNamedInTheHeader', async (_when, now, reopened, text) => {
      vi.setSystemTime(new Date(now));
      day = async () => response(200, { ...openDay, reopening: reopened });
      renderWorkspace();
      const notice = await screen.findByText(new RegExp(DATE));
      expect(notice.textContent).toBe(text);
      expect(document.querySelector('.staff-workspace-header')).toContainElement(notice);
    });

    it('OpenDay_WhenMidnightPasses_IsNamed', async () => {
      vi.setSystemTime(new Date('2026-12-27T15:59:00Z'));
      day = async () => response(200, openDay);
      renderWorkspace();
      await screen.findByText('Peak day');
      expect(screen.queryByText(/The open day is/)).not.toBeInTheDocument();
      await act(() => vi.advanceTimersByTimeAsync(120_000));
      expect(screen.getByText(`The open day is ${DATE}.`)).toBeInTheDocument();
    });
  });

  it('BusinessDay_WhenLeftOpen_IsRefreshedEveryMinute', async () => {
    renderWorkspace();
    expect(await screen.findByText('No business day open')).toBeInTheDocument();
    day = async () => response(200, openDay);
    await act(() => vi.advanceTimersByTimeAsync(60_000));
    expect(await screen.findByText('Peak day')).toBeInTheDocument();
  });

  it('BusinessDay_WhileThePageIsHidden_IsNotRequested', async () => {
    renderWorkspace();
    await screen.findByText('No business day open');
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    const before = dayRequests();
    await act(() => vi.advanceTimersByTimeAsync(180_000));
    expect(dayRequests()).toBe(before);
  });

  it('BusinessDay_WhenTheConnectionFails_ComesBackWithIt', async () => {
    day = async () => response(200, openDay);
    renderWorkspace();
    await screen.findByText('Peak day');
    day = async () => Promise.reject(new Error('offline'));
    await act(() => vi.advanceTimersByTimeAsync(60_000));
    expect(within(context()).getByText('No connection')).toBeInTheDocument();
    expect(screen.queryByText('Business day unavailable')).not.toBeInTheDocument();

    // The next answer to anything ends the notice. The day was never lost.
    await act(() => vi.advanceTimersByTimeAsync(5_000));
    expect(context()).toHaveTextContent(/Peak day$/);
  });

  it('BusinessDay_WhenItCouldNotLoad_LoadsByItselfWithTheConnection', async () => {
    let isOnline = false;
    fetchMock.mockImplementation(async (url) => {
      if (!isOnline) throw new Error('offline');
      return String(url).endsWith('/trading-day/current')
        ? response(200, openDay)
        : response(200, { cashier: null });
    });
    renderWorkspace();
    expect(await screen.findByText('Business day unavailable')).toBeInTheDocument();
    isOnline = true;
    await act(() => vi.advanceTimersByTimeAsync(5_000));
    expect(await screen.findByText('Peak day')).toBeInTheDocument();
  });

  it.each([
    ['the connection fails', async () => Promise.reject(new Error('offline'))],
    ['the session has ended', async () => response(401)],
  ])('BusinessDay_When%s_KeepsTheGoodStatus', async (_name, failure) => {
    day = async () => response(200, openDay);
    renderWorkspace();
    await screen.findByText('Peak day');
    day = failure;
    const before = dayRequests();
    await act(() => vi.advanceTimersByTimeAsync(60_000));
    expect(dayRequests()).toBe(before + 1);
    expect(context()).toHaveTextContent('Peak day');
    expect(screen.queryByText('Business day unavailable')).not.toBeInTheDocument();
  });

  it('BusinessDay_WhenAnOlderReplyIsLate_KeepsTheNewerOne', async () => {
    renderWorkspace();
    await screen.findByText('No business day open');
    let releaseOld!: (value: Response) => void;
    day = () => new Promise((resolve) => (releaseOld = resolve));
    await act(() => vi.advanceTimersByTimeAsync(60_000));
    day = async () => response(200, openDay);
    await act(() => vi.advanceTimersByTimeAsync(60_000));
    expect(await screen.findByText('Peak day')).toBeInTheDocument();

    await act(async () => releaseOld(response(200, noOpenDay)));
    expect(context()).toHaveTextContent('Peak day');
  });

  it('BusinessDay_WhenTheFirstCheckFailsLate_KeepsTheNewerReply', async () => {
    let failFirst!: (error: Error) => void;
    day = () => new Promise((_resolve, reject) => (failFirst = reject));
    renderWorkspace();
    day = async () => response(200, openDay);
    act(() => void document.dispatchEvent(new Event('visibilitychange')));
    expect(await screen.findByText('Peak day')).toBeInTheDocument();

    await act(async () => failFirst(new Error('offline')));
    expect(context()).toHaveTextContent('Peak day');
    expect(screen.queryByText('Business day unavailable')).not.toBeInTheDocument();
  });

  it('BusinessDay_WhenANewerCheckFails_StillUsesAnEarlierReply', async () => {
    const offline = async () => Promise.reject(new Error('offline'));
    day = offline;
    renderWorkspace();
    const retry = await screen.findByRole('button', { name: 'Try again' });
    let release!: (value: Response) => void;
    day = () => new Promise((resolve) => (release = resolve));
    act(() => void document.dispatchEvent(new Event('visibilitychange')));
    day = offline;
    await act(async () => retry.click());
    expect(await screen.findByText('Business day unavailable')).toBeInTheDocument();

    await act(async () => release(response(200, openDay)));
    expect(context()).toHaveTextContent('Peak day');
  });

  it.each([
    ['OfTheSameDay', {}, true],
    ['OfAnotherDay', { openedAt: '2027-01-02T00:00:00.000Z' }, false],
  ])('Reopening_WhenAnAnswer%sLeavesItOut_StaysOnlyOnThatDay', async (_what, changes, stays) => {
    function ShowAnswer() {
      const { setBusinessDay } = useStaffWorkspaceBusinessDay();
      const answer = { ...openDay, ...changes } as CurrentOpenBusinessDay;
      return <button onClick={() => setBusinessDay(answer)}>Load the list</button>;
    }
    const reopening = {
      id: 'reopening',
      reopenedByName: 'Ana',
      reason: 'Missed expense',
      reopenedAt: '2026-12-28T01:00:00.000Z',
    };
    day = async () => response(200, { ...openDay, reopening });
    renderWorkspace('/pos/order', <ShowAnswer />);
    await screen.findByText(/is open again/);
    act(() => screen.getByRole('button', { name: 'Load the list' }).click());
    expect(screen.queryByText(/is open again/) !== null).toBe(stays);
  });

  it('BusinessDay_WhenThisTabletOpensTheDay_IgnoresAnEarlierRequest', async () => {
    function OpenDay() {
      const { setBusinessDay } = useStaffWorkspaceBusinessDay();
      return (
        <button onClick={() => setBusinessDay(openDay as CurrentOpenBusinessDay)}>
          Open the day
        </button>
      );
    }
    renderWorkspace('/pos/order', <OpenDay />);
    await screen.findByText('No business day open');
    let release!: (value: Response) => void;
    day = () => new Promise((resolve) => (release = resolve));
    await act(() => vi.advanceTimersByTimeAsync(60_000));
    act(() => screen.getByRole('button', { name: 'Open the day' }).click());
    expect(await screen.findByText('Peak day')).toBeInTheDocument();

    await act(async () => release(response(200, noOpenDay)));
    expect(context()).toHaveTextContent('Peak day');
  });
});
