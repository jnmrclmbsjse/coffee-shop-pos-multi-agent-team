import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useNavigate } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Role } from '@coffee-shop/shared';
import { AppRoutes, safeReturnPath } from './App';
import { readRememberedStaff, rememberStaff } from './auth/device';

const adminUser = {
  id: 'admin-id',
  username: 'studio.admin',
  role: Role.ADMIN,
};

const staffUser = {
  id: '8ce77958-342f-4c1a-a8dd-bc3fcd71a96a',
  username: 'maya.santos',
  displayName: 'Maya Santos',
  role: Role.STAFF,
} as const;

function response(status: number, body?: unknown): Response {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function renderAt(path: string) {
  let navigate: ReturnType<typeof useNavigate> | null = null;

  function NavigationBridge() {
    navigate = useNavigate();
    return null;
  }

  const rendered = render(
    <MemoryRouter initialEntries={[path]}>
      <NavigationBridge />
      <AppRoutes />
    </MemoryRouter>,
  );

  return {
    ...rendered,
    navigateTo(destination: string) {
      act(() => navigate?.(destination));
    },
  };
}

async function openPosMenu() {
  await userEvent.click(await screen.findByRole('button', { name: 'Menu' }));
}

describe('administrator authentication routes', () => {
  const fetchMock = vi.fn<typeof fetch>();

  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
    window.localStorage.clear();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('gates a direct protected URL before rendering protected content', async () => {
    fetchMock.mockResolvedValueOnce(response(401));

    renderAt('/reports?period=today');

    expect(
      screen.getByText('Checking administrator access…'),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('heading', { name: 'Reports' }),
    ).not.toBeInTheDocument();
    expect(
      await screen.findByRole('heading', { name: 'Sign in' }),
    ).toBeInTheDocument();
    expect(
      screen.getByText('Sign in to continue to', { exact: false }),
    ).toHaveTextContent('Sign in to continue to Reports.');
  });

  it('shows required-field errors without sending a login request', async () => {
    fetchMock.mockResolvedValueOnce(response(401));
    const user = userEvent.setup();

    renderAt('/sign-in');

    await screen.findByRole('heading', { name: 'Sign in' });
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(screen.getByText('Username is required')).toBeInTheDocument();
    expect(screen.getByText('Password is required')).toBeInTheDocument();
    expect(screen.getByLabelText('Username')).toHaveFocus();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('opens staff sign-in without carrying an administrator destination', async () => {
    fetchMock.mockResolvedValueOnce(response(401));
    const user = userEvent.setup();

    renderAt('/sign-in?returnTo=%2Finventory');

    const staffSignInLink = await screen.findByRole('link', {
      name: 'Staff sign-in',
    });
    expect(staffSignInLink).toHaveAttribute('href', '/staff/sign-in');

    staffSignInLink.focus();
    expect(staffSignInLink).toHaveFocus();
    await user.keyboard('{Enter}');

    expect(
      await screen.findByRole('heading', {
        name: 'No staff remembered on this device',
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: 'Administrator sign-in' }),
    ).toHaveAttribute('href', '/sign-in');
  });

  it.each([
    [
      'offline',
      () => Promise.reject(new TypeError('Failed to fetch')),
      'Could not reach the shop system. Check the internet connection, then try again.',
    ],
    [
      'blocked after too many attempts',
      () => Promise.resolve(response(429, { retryAfterSeconds: 30 })),
      'Too many failed attempts. Try again in 30 seconds.',
    ],
    [
      'blocked for several minutes',
      () => Promise.resolve(response(429, { retryAfterSeconds: 840 })),
      'Too many failed attempts. Try again in 14 minutes.',
    ],
    [
      'refused before the password is checked',
      () => Promise.resolve(response(403)),
      'Sign-in is not working right now. Try again in a moment.',
    ],
    [
      'refused by a server fault',
      () => Promise.resolve(response(500)),
      'Sign-in is not working right now. Try again in a moment.',
    ],
  ])('does not blame the password when sign-in is %s', async (_case, reply, message) => {
    fetchMock
      .mockResolvedValueOnce(response(401))
      .mockImplementationOnce(reply);
    const user = userEvent.setup();

    renderAt('/sign-in');

    await screen.findByRole('heading', { name: 'Sign in' });
    await user.type(screen.getByLabelText('Username'), 'owner');
    await user.type(screen.getByLabelText('Password'), 'right password');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(message);
    expect(screen.queryByText(/invalid username/i)).not.toBeInTheDocument();
  });

  it('shows the generic error for refused credentials and preserves password spaces', async () => {
    fetchMock
      .mockResolvedValueOnce(response(401))
      .mockResolvedValueOnce(
        response(401, { message: 'Invalid username or password.' }),
      );
    const user = userEvent.setup();

    renderAt('/sign-in');

    await screen.findByRole('heading', { name: 'Sign in' });
    await user.type(screen.getByLabelText('Username'), 'unknown');
    await user.type(screen.getByLabelText('Password'), ' exact password ');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Invalid username or password.',
    );
    expect(fetchMock).toHaveBeenLastCalledWith(
      'http://localhost:3000/auth/login',
      expect.objectContaining({
        credentials: 'include',
        body: JSON.stringify({
          username: 'unknown',
          password: ' exact password ',
        }),
      }),
    );
  });

  it('returns to the full intended path after a successful sign-in', async () => {
    fetchMock
      .mockResolvedValueOnce(response(401))
      .mockResolvedValueOnce(response(200, { user: adminUser }));
    const user = userEvent.setup();

    renderAt('/inventory?mode=closing');

    await screen.findByRole('heading', { name: 'Sign in' });
    await user.type(screen.getByLabelText('Username'), ' studio.admin ');
    await user.type(screen.getByLabelText('Password'), 'correct-password');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(
      await screen.findByRole('heading', { name: 'Inventory' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Signed in as studio.admin')).toBeInTheDocument();
  });

  it('restores an authenticated session before showing a protected route', async () => {
    fetchMock.mockResolvedValueOnce(response(200, { user: adminUser }));

    renderAt('/reports');

    expect(
      screen.queryByRole('heading', { name: 'Reports' }),
    ).not.toBeInTheDocument();
    expect(
      await screen.findByRole('heading', { name: 'Reports' }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('heading', { name: 'Sign in' }),
    ).not.toBeInTheDocument();
  });

  it('groups admin destinations, distinguishes their icons, and marks the current page', async () => {
    fetchMock.mockResolvedValueOnce(response(200, { user: adminUser }));

    renderAt('/reports');

    await screen.findByRole('heading', { name: 'Reports' });
    const navigation = screen.getByRole('navigation', {
      name: 'Administrator navigation',
    });

    expect(
      within(navigation).getByRole('group', { name: 'Workspace' }),
    ).toBeInTheDocument();
    expect(
      within(navigation).getByRole('group', { name: 'Catalog' }),
    ).toBeInTheDocument();
    expect(
      within(navigation).getByRole('group', { name: 'Operations' }),
    ).toBeInTheDocument();
    expect(
      within(navigation).getAllByRole('link').map((link) => link.textContent),
    ).toEqual([
      'Dashboard',
      'Categories',
      'Products',
      'Inventory',
      'Buy list',
      'Deliveries',
      'Staff',
      'Schedule',
      'Reports',
      'Compensation',
      'Journal',
      'Order History',
    ]);
    expect(
      [...navigation.querySelectorAll<SVGElement>('svg[data-icon]')].map(
        (icon) => icon.dataset.icon,
      ),
    ).toEqual([
      'bars',
      'folder',
      'box',
      'clipboard',
      'basket',
      'truck',
      'users',
      'calendar',
      'document',
      // Journal intentionally follows the task's specified wallet glyph.
      'wallet',
      'wallet',
      'receipt',
    ]);
    expect(within(navigation).getByRole('link', { name: 'Reports' }))
      .toHaveAttribute('aria-current', 'page');
  });
});

describe('staff authentication routes', () => {
  const fetchMock = vi.fn<typeof fetch>();

  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
    window.localStorage.clear();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('uses staff password login, remembers the staff identity, and opens the POS', async () => {
    fetchMock
      .mockResolvedValueOnce(response(401))
      .mockResolvedValueOnce(response(200, { user: staffUser }));
    const user = userEvent.setup();

    renderAt('/staff/sign-in');

    expect(
      await screen.findByRole('heading', {
        name: 'No staff remembered on this device',
      }),
    ).toBeInTheDocument();
    await user.click(
      screen.getByRole('button', { name: 'Use Username and Password' }),
    );
    await user.type(screen.getByLabelText('Username'), ' maya.santos ');
    await user.type(screen.getByLabelText('Password'), 'correct password');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    await openPosMenu();
    expect(
      await screen.findByRole('link', { name: 'Take Order' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Signed in as Maya Santos')).toBeInTheDocument();
    expect(readRememberedStaff()).toEqual([
      { id: staffUser.id, displayName: staffUser.displayName },
    ]);
    expect(fetchMock).toHaveBeenCalledWith(
      'http://localhost:3000/auth/staff/login',
      expect.objectContaining({
        credentials: 'include',
        body: expect.stringContaining('"deviceId"'),
      }),
    );
    const loginCall = fetchMock.mock.calls.find(
      ([url]) => url === 'http://localhost:3000/auth/staff/login',
    );
    expect(
      JSON.parse(
        String(
          (loginCall?.[1] as RequestInit | undefined)?.body,
        ),
      ),
    ).toMatchObject({
      username: ' maya.santos ',
      password: 'correct password',
    });
  });

  it('puts the cursor in Username at once and never moves it out of Password', async () => {
    fetchMock.mockResolvedValueOnce(response(401));
    const waitingFrames: FrameRequestCallback[] = [];
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) =>
      waitingFrames.push(callback),
    );
    const user = userEvent.setup();

    renderAt('/staff/sign-in');
    await user.click(
      await screen.findByRole('button', { name: 'Use Username and Password' }),
    );

    expect.soft(screen.getByLabelText('Username')).toHaveFocus();

    await user.click(screen.getByLabelText('Password'));
    act(() => waitingFrames.forEach((callback) => callback(0)));
    await user.keyboard('typed-early');

    expect(screen.getByLabelText('Password')).toHaveValue('typed-early');
    expect(screen.getByLabelText('Username')).toHaveValue('');
  });

  it('supports correction and clear controls before a four-digit PIN submit', async () => {
    rememberStaff(staffUser);
    fetchMock
      .mockResolvedValueOnce(response(401))
      .mockResolvedValueOnce(response(200, { user: staffUser }));
    const user = userEvent.setup();

    renderAt('/staff/sign-in');

    await user.click(await screen.findByRole('button', { name: /Maya Santos/ }));
    const submit = screen.getByRole('button', { name: 'Sign in' });
    expect(submit).toBeDisabled();

    await user.click(screen.getByRole('button', { name: '1' }));
    await user.click(screen.getByRole('button', { name: '2' }));
    expect(screen.getByText('2 of 4 PIN digits entered.')).toBeInTheDocument();
    await user.click(
      screen.getByRole('button', { name: 'Correct last PIN digit' }),
    );
    expect(screen.getByText('1 of 4 PIN digits entered.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Clear' }));
    expect(screen.getByText('0 of 4 PIN digits entered.')).toBeInTheDocument();

    for (const digit of ['1', '2', '3', '4']) {
      await user.click(screen.getByRole('button', { name: digit }));
    }
    expect(submit).toBeEnabled();
    await user.click(submit);

    await openPosMenu();
    expect(
      await screen.findByRole('link', { name: 'Take Order' }),
    ).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      'http://localhost:3000/auth/staff/pin',
      expect.objectContaining({
        body: expect.stringContaining(`"staffId":"${staffUser.id}"`),
      }),
    );
  });

  it.each([
    [
      'offline',
      () => Promise.reject(new TypeError('Failed to fetch')),
      'Could not reach the shop system. Check the internet connection, then try again.',
    ],
    [
      'refused by a server fault',
      () => Promise.resolve(response(500)),
      'Sign-in is not working right now. Try again in a moment.',
    ],
  ])('does not blame the PIN when staff sign-in is %s', async (_case, reply, message) => {
    rememberStaff(staffUser);
    fetchMock
      .mockResolvedValueOnce(response(401))
      .mockImplementationOnce(reply);
    const user = userEvent.setup();

    renderAt('/staff/sign-in');

    await user.click(await screen.findByRole('button', { name: /Maya Santos/ }));
    for (const digit of ['1', '2', '3', '4']) {
      await user.click(screen.getByRole('button', { name: digit }));
    }
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(message);
  });

  it('shows one generic error and clears a refused PIN', async () => {
    rememberStaff(staffUser);
    fetchMock
      .mockResolvedValueOnce(response(401))
      .mockResolvedValueOnce(
        response(401, { message: 'Invalid staff credentials.' }),
      );
    const user = userEvent.setup();

    renderAt('/staff/sign-in');

    await user.click(await screen.findByRole('button', { name: /Maya Santos/ }));
    for (const digit of ['9', '9', '9', '9']) {
      await user.click(screen.getByRole('button', { name: digit }));
    }
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'We could not sign you in. Check your details and try again.',
    );
    expect(screen.getByText('0 of 4 PIN digits entered.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeDisabled();
  });

  it('lets another person sign in while one person is blocked', async () => {
    rememberStaff({ ...staffUser, id: 'other-staff', displayName: 'Ben Cruz' });
    rememberStaff(staffUser);
    fetchMock
      .mockResolvedValueOnce(response(401))
      .mockResolvedValueOnce(response(429, { retryAfterSeconds: 840 }))
      .mockResolvedValueOnce(response(401));
    const user = userEvent.setup();
    const signInAs = async (name: RegExp) => {
      await user.click(await screen.findByRole('button', { name }));
      for (const digit of ['1', '2', '3', '4']) {
        await user.click(screen.getByRole('button', { name: digit }));
      }
      await user.click(screen.getByRole('button', { name: 'Sign in' }));
    };

    renderAt('/staff/sign-in');

    await signInAs(/Maya Santos/);
    expect(await screen.findByRole('alert')).toHaveTextContent('14 minutes');
    await user.click(
      screen.getByRole('button', { name: 'Choose another staff member' }),
    );
    await signInAs(/Ben Cruz/);

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'We could not sign you in.',
    );
    expect(fetchMock).toHaveBeenLastCalledWith(
      expect.stringContaining('/auth/staff/pin'),
      expect.objectContaining({
        body: expect.stringContaining('other-staff') as string,
      }),
    );
  });

  it('shows the server retry time and locks further attempts while throttled', async () => {
    fetchMock
      .mockResolvedValueOnce(response(401))
      .mockResolvedValueOnce(
        response(429, {
          message: 'Too many failed attempts. Try again in 30 seconds.',
          retryAfterSeconds: 30,
        }),
      );
    const user = userEvent.setup();

    renderAt('/staff/sign-in');

    await user.click(
      await screen.findByRole('button', {
        name: 'Use Username and Password',
      }),
    );
    await user.type(screen.getByLabelText('Username'), 'maya.santos');
    await user.type(screen.getByLabelText('Password'), 'wrong password');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Too many failed attempts. Try again in 30 seconds.',
    );
    expect(screen.getByLabelText('Username')).toBeDisabled();
    expect(screen.getByLabelText('Password')).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeDisabled();
  });

  it('does not render administrator pages for an authenticated staff session', async () => {
    fetchMock.mockResolvedValueOnce(response(200, { user: staffUser }));

    renderAt('/reports/daily-inventory');

    await openPosMenu();
    expect(
      await screen.findByRole('link', { name: 'Take Order' }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('heading', { name: 'Daily inventory report' }),
    ).not.toBeInTheDocument();
    expect(
      fetchMock.mock.calls.some(([url]) =>
        String(url).includes('/reporting/daily-inventory'),
      ),
    ).toBe(false);
  });

  it('opens inventory routes under the staff guard with persistent active navigation', async () => {
    fetchMock.mockImplementation(async (url) => {
      const path = new URL(String(url)).pathname;
      if (path === '/auth/session') {
        return response(200, { user: staffUser });
      }
      if (path === '/inventory/counts/opening-sheet') {
        return response(200, {
          businessDay: {
            isOpen: true,
            businessDate: '2026-07-30',
            dayType: 'NORMAL',
          },
          phase: 'open',
          items: [],
          submittedCount: null,
        });
      }
      if (path === '/trading-day/current') {
        return response(200, {
          isOpen: true,
          businessDate: '2026-07-30',
          dayType: 'NORMAL',
          openingFloatCents: 50000,
          openedByDisplayName: 'Maya Santos',
          openedAt: '2026-07-30T07:00:00.000Z',
        });
      }
      if (path === '/inventory/counts/staff') {
        return response(200, []);
      }
      if (path === '/sales/active-cashier') {
        return response(200, { cashier: null });
      }
      return response(500);
    });

    renderAt('/pos/opening');

    expect(
      await screen.findByRole('heading', { name: 'Opening count' }),
    ).toBeInTheDocument();
    await openPosMenu();
    expect(screen.getByRole('link', { name: 'Opening' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(
      screen.getByRole('link', { name: 'Deliveries & Wastage' }),
    ).toHaveAttribute('href', '/pos/movements');
    expect(screen.getByRole('link', { name: 'Order History' })).toHaveAttribute(
      'href',
      '/pos/orders',
    );
    expect(screen.getByRole('link', { name: 'Close Day' })).toHaveAttribute(
      'href',
      '/pos/close',
    );
    expect(screen.getByRole('link', { name: 'Cash & Expenses' })).toHaveAttribute(
      'href',
      '/pos/cash',
    );
    expect(screen.getByRole('link', { name: 'Open Day' })).toHaveAttribute(
      'href',
      '/pos/open',
    );
    expect(screen.getByRole('link', { name: 'Close Day' })).toHaveAttribute(
      'href',
      '/pos/close',
    );
    expect(
      screen.getByRole('button', { name: 'No cashier selected' }),
    ).toBeVisible();

    const navigation = screen.getByRole('navigation', {
      name: 'Staff workspace',
    });
    expect(
      within(navigation).getAllByRole('link').map((item) => item.textContent),
    ).toEqual([
      'Take Order',
      'Order History',
      'Opening',
      'Closing',
      'Restock',
      'Deliveries & Wastage',
      'Cash & Expenses',
      'Open Day',
      'Close Day',
    ]);
    expect(screen.getByLabelText('Business day context')).toHaveTextContent(
      'Thu 30 JulNormal day',
    );
  });

  it('keeps unmet destinations visible and non-actionable when no day is open', async () => {
    fetchMock.mockImplementation(async (url) => {
      const path = new URL(String(url)).pathname;
      if (path === '/auth/session') {
        return response(200, { user: staffUser });
      }
      if (path === '/trading-day/current') {
        return response(200, {
          isOpen: false,
          businessDate: null,
          dayType: null,
          openingFloatCents: null,
          openedByDisplayName: null,
          openedAt: null,
        });
      }
      return response(500);
    });

    renderAt('/pos');

    await screen.findByRole('heading', { name: 'No business day is open' });
    await openPosMenu();
    expect(screen.getByRole('link', { name: 'Take Order' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(screen.getByRole('link', { name: 'Open Day' })).toHaveAttribute(
      'href',
      '/pos/open',
    );
    expect(screen.getByRole('link', { name: 'Order History' })).toHaveAttribute(
      'href',
      '/pos/orders',
    );

    const unavailable = screen.getByRole('link', {
      name: 'Opening, unavailable until a business day is open',
    });
    expect(unavailable).toHaveAttribute('aria-disabled', 'true');
    expect(unavailable).not.toHaveAttribute('href');
    expect(unavailable).not.toHaveAttribute('tabindex');
  });

  it('opens staff order history under the staff guard and marks its navigation current', async () => {
    fetchMock.mockImplementation(async (url) => {
      const path = new URL(String(url)).pathname;
      if (path === '/auth/session') {
        return response(200, { user: staffUser });
      }
      if (path === '/trading-day') {
        return response(200, {
          items: [
            {
              id: 'day-open',
              businessDate: '2026-07-31',
              status: 'OPEN',
            },
          ],
          currentOpenBusinessDayId: 'day-open',
        });
      }
      if (path === '/reporting/staff-order-ledger/day-open') {
        return response(200, { businessDayId: 'day-open', orders: [] });
      }
      return response(500);
    });

    renderAt('/pos/orders');

    expect(
      await screen.findByRole('heading', { name: 'Order History' }),
    ).toBeInTheDocument();
    await openPosMenu();
    expect(screen.getByRole('link', { name: 'Order History' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(await screen.findByText('No orders to show')).toBeInTheDocument();
  });

  it('keeps the cash and expenses route inside the staff guard', async () => {
    fetchMock.mockResolvedValueOnce(response(401));

    renderAt('/pos/cash');

    expect(
      await screen.findByRole('heading', {
        name: 'No staff remembered on this device',
      }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('heading', { name: 'Cash & Expenses' }),
    ).not.toBeInTheDocument();
  });

  it('opens cash and expenses for staff and marks its navigation current', async () => {
    fetchMock.mockImplementation(async (url) => {
      const requestPath = new URL(String(url)).pathname;
      if (requestPath === '/auth/session') {
        return response(200, { user: staffUser });
      }
      if (requestPath === '/trading-day/current') {
        return response(200, {
          isOpen: true,
          businessDate: '2026-07-31',
          dayType: 'NORMAL',
          openingFloatCents: 50000,
          openedByDisplayName: 'Maya Santos',
          openedAt: '2026-07-31T00:00:00.000Z',
        });
      }
      if (requestPath === '/trading-day/current/cash-movements') {
        return response(200, {
          businessDay: {
            isOpen: true,
            businessDate: '2026-07-31',
            dayType: 'NORMAL',
            openingFloatCents: 50000,
            openedByDisplayName: 'Maya Santos',
            openedAt: '2026-07-31T00:00:00.000Z',
          },
          movements: [],
        });
      }
      if (requestPath === '/inventory/counts/staff') return response(200, []);
      return response(500);
    });

    renderAt('/pos/cash');

    expect(
      await screen.findByRole('heading', { name: 'Cash & Expenses' }),
    ).toBeInTheDocument();
    await openPosMenu();
    expect(
      await screen.findByRole('link', { name: 'Cash & Expenses' }),
    ).toHaveAttribute('aria-current', 'page');
  });

  it.each([
    {
      path: '/pos/open',
      endpoint: '/trading-day/current',
      heading: 'Open business day',
      activeLink: 'Open Day',
      body: {
        isOpen: true,
        businessDate: '2026-07-30',
        dayType: 'NORMAL',
        openingFloatCents: 50000,
        openedByDisplayName: 'Maya Santos',
        openedAt: '2026-07-30T07:00:00.000Z',
      },
    },
    {
      path: '/pos/close',
      endpoint: '/trading-day/current/closing-summary',
      heading: 'Close business day',
      activeLink: 'Close Day',
      body: {
        isOpen: false,
        businessDate: null,
        openingFloatCents: null,
        cashSalesCents: null,
        onlineSalesCents: null,
        grossSalesCents: null,
        cashTipsCents: null,
        cashInCents: null,
        cashOutCents: null,
        cashExpensesCents: null,
        outstandingChangeCents: null,
        expectedCashCents: null,
        packaging: [],
        hasClosingStockCount: false,
      },
    },
  ])(
    'opens $path under the staff guard and marks $activeLink current',
    async ({ path: routePath, endpoint, heading, activeLink, body }) => {
      fetchMock.mockImplementation(async (url) => {
        const requestPath = new URL(String(url)).pathname;
        if (requestPath === '/auth/session') {
          return response(200, { user: staffUser });
        }
        if (requestPath === endpoint) return response(200, body);
        return response(500);
      });

      renderAt(routePath);

      expect(
        await screen.findByRole('heading', { name: heading }),
      ).toBeInTheDocument();
      await openPosMenu();
      const currentDestination = await screen.findByRole('link', {
        name: new RegExp(`^${activeLink}`),
      });
      expect(currentDestination).toHaveAttribute(
        'aria-current',
        'page',
      );
    },
  );
});

describe('session logout', () => {
  const fetchMock = vi.fn<typeof fetch>();

  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal('BroadcastChannel', undefined);
    window.localStorage.clear();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('logs an administrator out through the server and shows the admin landing notice', async () => {
    fetchMock.mockImplementation(async (url) => {
      const path = new URL(String(url)).pathname;
      if (path === '/auth/session') return response(200, { user: adminUser });
      if (path === '/auth/logout') return response(204);
      return response(500);
    });
    const user = userEvent.setup();

    renderAt('/admin-placeholder');

    await screen.findByRole('heading', { name: 'Administrator workspace' });
    await user.click(screen.getByRole('button', { name: 'Sign out' }));

    expect(
      await screen.findByRole('heading', { name: 'Sign in' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(
      'You have been signed out.',
    );
    expect(fetchMock).toHaveBeenCalledWith(
      'http://localhost:3000/auth/logout',
      expect.objectContaining({ method: 'POST', credentials: 'include' }),
    );
    expect(screen.queryByText('Administrator workspace')).not.toBeInTheDocument();
  });

  it('keeps the administrator signed in and offers retry feedback when logout fails', async () => {
    fetchMock.mockImplementation(async (url) => {
      const path = new URL(String(url)).pathname;
      if (path === '/auth/session') return response(200, { user: adminUser });
      if (path === '/auth/logout') throw new TypeError('network unavailable');
      return response(500);
    });
    const user = userEvent.setup();

    renderAt('/admin-placeholder');

    await screen.findByRole('heading', { name: 'Administrator workspace' });
    await user.click(screen.getByRole('button', { name: 'Sign out' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Sign out failed. Check the connection and try again.',
    );
    expect(
      screen.getByRole('heading', { name: 'Administrator workspace' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sign out' })).toBeEnabled();
  });

  it('confirms staff logout, keeps all remembered staff, and leaves cashier selection untouched', async () => {
    const otherStaff = {
      id: 'fd62804f-bf65-4570-9ecf-521fd3d17708',
      username: 'ben.alonzo',
      displayName: 'Ben Alonzo',
      role: Role.STAFF,
    } as const;
    rememberStaff(otherStaff);
    rememberStaff(staffUser);
    const rememberedBeforeLogout = readRememberedStaff();

    fetchMock.mockImplementation(async (url) => {
      const path = new URL(String(url)).pathname;
      if (path === '/auth/session') return response(200, { user: staffUser });
      if (path === '/auth/logout') return response(204);
      if (path === '/trading-day/current') {
        return response(200, {
          isOpen: true,
          businessDate: '2026-08-10',
          dayType: 'NORMAL',
          openingFloatCents: 50000,
          openedByDisplayName: 'Maya Santos',
          openedAt: '2026-08-10T00:00:00.000Z',
        });
      }
      if (path === '/inventory/counts/opening-sheet') {
        return response(200, {
          businessDay: {
            isOpen: true,
            businessDate: '2026-08-10',
            dayType: 'NORMAL',
          },
          phase: 'open',
          items: [],
          submittedCount: null,
        });
      }
      if (path === '/inventory/counts/staff') return response(200, []);
      if (path === '/sales/active-cashier') {
        return response(200, { cashier: null });
      }
      return response(500);
    });
    const user = userEvent.setup();

    const { navigateTo } = renderAt('/pos/opening');

    await screen.findByRole('heading', { name: 'Opening count' });
    window.sessionStorage.setItem('ucm.unconfirmed-save.v1.cash', 'entry');
    await openPosMenu();
    await user.click(screen.getByRole('button', { name: 'Sign out' }));
    const dialog = screen.getByRole('dialog', {
      name: 'Sign out of this session?',
    });
    expect(dialog).toHaveTextContent(
      'The active cashier on this till stays as it is.',
    );
    await waitFor(() =>
      expect(within(dialog).getByRole('button', { name: 'Cancel' })).toHaveFocus(),
    );
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false);
    await user.click(within(dialog).getByRole('button', { name: 'Sign out' }));
    expect(confirm).toHaveBeenCalledExactlyOnceWith(
      'A cash entry may not be saved. The reminder goes away when you sign out, so check this first or tell the owner. Sign out?',
    );
    expect(dialog).toBeInTheDocument();
    expect(window.sessionStorage).toHaveLength(1);
    confirm.mockReturnValueOnce(true);
    await user.click(within(dialog).getByRole('button', { name: 'Sign out' }));

    expect(
      await screen.findByRole('heading', { name: 'Who’s signing in?' }),
    ).toBeInTheDocument();
    confirm.mockRestore();
    expect(screen.getByRole('status')).toHaveTextContent(
      'You have been signed out.',
    );
    expect(screen.getByRole('button', { name: /Maya Santos/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Ben Alonzo/ })).toBeInTheDocument();
    expect(readRememberedStaff()).toEqual(rememberedBeforeLogout);
    expect(window.sessionStorage).toHaveLength(0);
    expect(
      fetchMock.mock.calls.some(
        ([url, init]) =>
          new URL(String(url)).pathname === '/sales/active-cashier' &&
          (init as RequestInit | undefined)?.method === 'DELETE',
      ),
    ).toBe(false);

    navigateTo('/reports');

    expect(
      await screen.findByRole('heading', { name: 'Sign in' }),
    ).toBeInTheDocument();
    expect(
      screen.getByText('Sign in to continue to', { exact: false }),
    ).toHaveTextContent('Sign in to continue to Reports.');
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('keeps focus inside the staff dialog while logout is in flight', async () => {
    let resolveLogout: (() => void) | undefined;
    const logoutPending = new Promise<void>((resolve) => {
      resolveLogout = resolve;
    });
    fetchMock.mockImplementation(async (url) => {
      const path = new URL(String(url)).pathname;
      if (path === '/auth/session') return response(200, { user: staffUser });
      if (path === '/auth/logout') {
        await logoutPending;
        return response(204);
      }
      if (path === '/trading-day/current') return response(200, { isOpen: false });
      if (path === '/inventory/counts/opening-sheet') {
        return response(200, {
          businessDay: { isOpen: false, businessDate: null, dayType: null },
          phase: 'unavailable',
          items: [],
          submittedCount: null,
        });
      }
      if (path === '/inventory/counts/staff') return response(200, []);
      if (path === '/sales/active-cashier') return response(200, { cashier: null });
      return response(500);
    });
    const user = userEvent.setup();

    renderAt('/pos/opening');

    await screen.findByRole('heading', { name: 'Opening count' });
    await openPosMenu();
    await user.click(screen.getByRole('button', { name: 'Sign out' }));
    const dialog = screen.getByRole('dialog', {
      name: 'Sign out of this session?',
    });
    await user.click(within(dialog).getByRole('button', { name: 'Sign out' }));

    expect(
      await within(dialog).findByRole('button', { name: 'Signing out…' }),
    ).toHaveFocus();
    await user.keyboard('{Tab}');
    expect(dialog).toContainElement(document.activeElement as HTMLElement);
    await user.keyboard('{Shift>}{Tab}{/Shift}');
    expect(dialog).toContainElement(document.activeElement as HTMLElement);
    await user.keyboard('{Escape}');
    expect(dialog).toBeInTheDocument();

    resolveLogout?.();
    expect(
      await screen.findByRole('heading', { name: 'Who’s signing in?' }),
    ).toBeInTheDocument();
  });

  it('ends an authenticated session when a protected request returns 401', async () => {
    fetchMock.mockImplementation(async (url) => {
      const path = new URL(String(url)).pathname;
      if (path === '/auth/session') return response(200, { user: adminUser });
      if (path === '/reporting/dashboard') return response(401);
      return response(500);
    });

    renderAt('/dashboard');

    expect(
      await screen.findByRole('heading', { name: 'Sign in' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(
      'Your session ended. Sign in to continue.',
    );
    expect(screen.queryByRole('heading', { name: 'Dashboard' }))
      .not.toBeInTheDocument();
  });

  it.each([
    ['at the next action', '/dashboard', '/reporting/dashboard', 'Sign in'],
    ['when a staff page is reloaded', '/pos', '/auth/session', 'Who’s signing in?'],
    ['when an admin page is reloaded', '/dashboard', '/auth/session', 'Sign in'],
  ])('says that the password or PIN was changed, %s', async (_label, page, refused, heading) => {
    fetchMock.mockImplementation(async (url) => {
      const path = new URL(String(url)).pathname;
      if (path === refused) {
        return response(401, { reason: 'CREDENTIALS_CHANGED' });
      }
      if (path === '/auth/session') return response(200, { user: adminUser });
      return response(500);
    });

    renderAt(page);

    expect(await screen.findByRole('heading', { name: heading })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(
      'Your password or PIN was changed, so you were signed out. Sign in again to continue.',
    );
  });

  it('says that the password or PIN was changed when a till wakes up', async () => {
    fetchMock
      .mockResolvedValueOnce(response(200, { user: adminUser }))
      .mockResolvedValueOnce(response(401, { reason: 'CREDENTIALS_CHANGED' }));
    renderAt('/admin-placeholder');
    await screen.findByRole('heading', { name: 'Administrator workspace' });

    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));

    await screen.findByRole('heading', { name: 'Sign in' });
    expect(screen.getByRole('status')).toHaveTextContent(
      'Your password or PIN was changed',
    );
  });

  it.each([
    ['a cross-tab storage message', () => window.dispatchEvent(new StorageEvent('storage', {
      key: 'ucm.auth.logout-event.v1',
      newValue: String(Date.now()),
    }))],
    ['a Back-navigation pageshow', () => window.dispatchEvent(new PageTransitionEvent('pageshow', {
      persisted: true,
    }))],
  ])('revalidates on %s before showing protected content again', async (_label, trigger) => {
    fetchMock
      .mockResolvedValueOnce(response(200, { user: adminUser }))
      .mockResolvedValueOnce(response(401));

    renderAt('/admin-placeholder');

    await screen.findByRole('heading', { name: 'Administrator workspace' });
    trigger();

    expect(
      await screen.findByRole('heading', { name: 'Sign in' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(
      'Your session ended. Sign in to continue.',
    );
  });

  it('keeps an authenticated session when background revalidation is unavailable', async () => {
    fetchMock
      .mockResolvedValueOnce(response(200, { user: adminUser }))
      .mockResolvedValueOnce(response(503));

    renderAt('/admin-placeholder');

    const workspace = await screen.findByRole('heading', {
      name: 'Administrator workspace',
    });
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(workspace).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Sign in' })).not.toBeInTheDocument();
  });

  it('recovers when the initial session check is temporarily unavailable', async () => {
    vi.useFakeTimers();
    fetchMock
      .mockResolvedValueOnce(response(503))
      .mockResolvedValueOnce(response(200, { user: adminUser }));

    renderAt('/admin-placeholder');

    expect(
      screen.getByText('Checking administrator access…'),
    ).toBeInTheDocument();
    await act(async () => {
      await Promise.resolve();
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2_000);
    });

    expect(
      screen.getByRole('heading', {
        name: 'Administrator workspace',
      }),
    ).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe('remembered staff storage', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('keeps the latest display name without duplicating an identity', () => {
    rememberStaff(staffUser);
    rememberStaff({ ...staffUser, displayName: 'Maya S.' });

    expect(readRememberedStaff()).toEqual([
      { id: staffUser.id, displayName: 'Maya S.' },
    ]);
  });

  it('ignores malformed browser storage', () => {
    window.localStorage.setItem(
      'ucm.staff-auth.remembered-staff.v1',
      '{not-json',
    );

    expect(readRememberedStaff()).toEqual([]);
  });
});

describe('safeReturnPath', () => {
  it.each([
    null,
    '',
    'https://example.com',
    '//example.com',
    '/\\example.com',
    '/sign-in',
  ])(
    'falls back to the dashboard for unsafe destination %s',
    (destination) => {
      expect(safeReturnPath(destination)).toBe('/dashboard');
    },
  );

  it('preserves a safe local path and query string', () => {
    expect(safeReturnPath('/inventory?mode=closing')).toBe(
      '/inventory?mode=closing',
    );
  });
});
