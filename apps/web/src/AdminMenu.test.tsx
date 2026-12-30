import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { BrowserRouter, MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Role } from '@coffee-shop/shared';
import { AppRoutes } from './App';

const KEY = 'ucm.admin-menu.v1';
const owner = { id: 'admin-id', username: 'studio.admin', role: Role.ADMIN };

const fetchMock = vi.fn<typeof fetch>();
let signedIn = true;
let signOutWorks = true;

function answer(status: number, body?: unknown) {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function Address() {
  const { pathname, search } = useLocation();
  return <output aria-label="Address">{pathname + search}</output>;
}

function openPage(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Address />
      <AppRoutes />
    </MemoryRouter>,
  );
}

const menuButton = () => screen.findByRole('button', { name: 'Full menu' });

async function expectMenu(state: 'open' | 'closed') {
  expect(await menuButton()).toHaveAttribute(
    'aria-expanded',
    String(state === 'open'),
  );
}

/** Storage as a browser gives it when the owner has blocked site data. */
function blockStorage(...methods: ('getItem' | 'setItem')[]) {
  for (const method of methods) {
    vi.spyOn(Storage.prototype, method).mockImplementation(() => {
      throw new DOMException('Blocked', 'SecurityError');
    });
  }
}

beforeEach(() => {
  signedIn = true;
  signOutWorks = true;
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (input) => {
    const { pathname } = new URL(String(input));
    if (pathname === '/auth/logout') {
      if (!signOutWorks) throw new TypeError('Failed to fetch');
      signedIn = false;
      return answer(204);
    }
    if (pathname === '/auth/login') signedIn = true;
    if (pathname.startsWith('/auth/')) {
      return signedIn ? answer(200, { user: owner }) : answer(401);
    }
    return answer(200, []);
  });
  vi.stubGlobal('fetch', fetchMock);
  window.localStorage.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  window.localStorage.clear();
});

describe('the owner menu button', () => {
  it('MenuButton_WhenPressed_KeepsTheTypedAmount', async () => {
    const user = userEvent.setup();
    openPage('/catalog/products/new?search=latte');
    const price = await screen.findByLabelText(/^Price/);
    await user.clear(price);
    await user.type(price, '145.50');
    const button = await menuButton();
    const address = screen.getByLabelText('Address').textContent;
    const requests = fetchMock.mock.calls.length;

    for (const state of ['closed', 'open'] as const) {
      price.focus();
      // As a tap in Safari: a click that does not move the focus itself.
      fireEvent.click(button);

      await expectMenu(state);
      expect(button).toHaveFocus();
      expect(screen.getByLabelText(/^Price/)).toBe(price);
      expect(price).toHaveValue('145.50');
      expect(screen.getByLabelText('Address')).toHaveTextContent(address!);
      expect(fetchMock).toHaveBeenCalledTimes(requests);
    }
  });

  it('MenuButton_InBothStates_SaysWhatItDoes', async () => {
    const user = userEvent.setup();
    openPage('/catalog/categories');

    await expectMenu('open');
    await user.click(await menuButton());
    await expectMenu('closed');

    expect(screen.getAllByRole('button', { name: /menu/i })).toHaveLength(1);
    expect(await menuButton()).toHaveTextContent(/^Menu$/);
  });

  it('ClosedMenu_ForAScreenReader_SaysWhoIsSignedIn', async () => {
    const user = userEvent.setup();
    openPage('/catalog/categories');
    await user.click(await menuButton());

    expect(
      screen.getByRole('button', { name: 'Sign out' }),
    ).toHaveAccessibleDescription('Signed in as studio.admin');
  });
});

describe('the remembered choice', () => {
  it.each(['closed', 'open'] as const)(
    'MenuChoice_AfterAReload_IsRemembered, %s',
    async (state) => {
      const user = userEvent.setup();
      window.localStorage.setItem(KEY, state === 'open' ? 'closed' : 'open');
      const visit = openPage('/catalog/categories');
      await user.click(await menuButton());
      await expectMenu(state);
      expect(window.localStorage.getItem(KEY)).toBe(state);

      visit.unmount();
      openPage('/catalog/categories');
      await expectMenu(state);

      await user.click(screen.getByRole('button', { name: 'Sign out' }));
      await user.type(await screen.findByLabelText('Username'), 'other.owner');
      await user.type(screen.getByLabelText('Password'), 'made-up');
      await user.click(screen.getByRole('button', { name: 'Sign in' }));
      await expectMenu(state);
    },
  );

  it.each([
    ['nothing', null],
    ['an empty text', ''],
    ['an unknown text', 'narrow'],
    ['damaged data', '{"closed":true'],
  ])('MenuChoice_WithBadOrBlockedStorage_IsOpen, %s', async (_name, stored) => {
    if (stored !== null) window.localStorage.setItem(KEY, stored);
    openPage('/catalog/categories');
    await expectMenu('open');
  });

  it.each([
    ['reading', ['getItem']],
    ['writing', ['setItem']],
    ['both', ['getItem', 'setItem']],
  ] as const)(
    'MenuChoice_WithBadOrBlockedStorage_IsOpen, %s refused',
    async (refused, methods) => {
      const user = userEvent.setup();
      blockStorage(...methods);
      const visit = openPage('/catalog/categories');
      await expectMenu('open');

      await user.click(await menuButton());
      await expectMenu('closed');
      await user.click(screen.getByRole('link', { name: 'Journal' }));
      await waitFor(() =>
        expect(screen.getByLabelText('Address')).toHaveTextContent('/journal'),
      );
      await expectMenu('closed');

      if (refused !== 'reading') {
        // Nothing is stored, so only the app itself can still know it.
        visit.unmount();
        openPage('/catalog/categories');
        await expectMenu('closed');
      }

      // The app remembers it, so put it back for the next test.
      vi.restoreAllMocks();
      await user.click(await menuButton());
    },
  );

  it('MenuChoice_MadeInAnotherTab_WaitsForTheNextLoad', async () => {
    const user = userEvent.setup();
    const visit = openPage('/catalog/categories');
    await expectMenu('open');

    window.localStorage.setItem(KEY, 'closed');
    window.dispatchEvent(new StorageEvent('storage', { key: KEY }));
    await user.click(screen.getByRole('link', { name: 'Journal' }));
    await expectMenu('open');

    visit.unmount();
    openPage('/catalog/categories');
    await expectMenu('closed');
  });
});

describe('a failed sign-out', () => {
  it('SignOut_FailsWithClosedMenu_StaysUntilClosed', async () => {
    const user = userEvent.setup();
    window.localStorage.setItem(KEY, 'closed');
    signOutWorks = false;
    openPage('/catalog/categories');
    const signOut = await screen.findByRole('button', { name: 'Sign out' });

    await user.click(signOut);
    const message = await screen.findByRole('alert');
    expect(message).toHaveTextContent(
      'Sign out failed. Check the connection and try again.',
    );

    await user.click(screen.getByRole('button', { name: 'Close message' }));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(signOut).toHaveFocus();

    signOutWorks = true;
    await user.click(signOut);
    expect(await screen.findByLabelText('Username')).toBeInTheDocument();
  });
});

describe('the phone menu', () => {
  let isPhone = true;
  let listeners = new Set<() => void>();

  beforeEach(() => {
    isPhone = true;
    listeners = new Set();
    vi.stubGlobal('matchMedia', (query: string) => ({
      get matches() {
        return isPhone && query === '(max-width: 760px)';
      },
      addEventListener: (_: string, listener: () => void) =>
        listeners.add(listener),
      removeEventListener: (_: string, listener: () => void) =>
        listeners.delete(listener),
    }));
  });

  function turnTo(shape: 'phone' | 'wide') {
    isPhone = shape === 'phone';
    act(() => listeners.forEach((listener) => listener()));
  }

  /** Holds the sign-out, and counts how often it was sent. */
  function holdSignOut() {
    let refuse = () => {};
    const answers = fetchMock.getMockImplementation()!;
    const sent = vi.fn();
    fetchMock.mockImplementation((input, init) => {
      if (!String(input).endsWith('/auth/logout')) return answers(input, init);
      sent();
      return new Promise((_, reject) => {
        refuse = () => reject(new TypeError('Failed to fetch'));
      });
    });
    return { sent, refuse: () => act(async () => refuse()) };
  }

  it.each(['wide', 'phone'] as const)(
    'SignOut_WhenTheScreenTurnsTo_%s_KeepsTheRequestAndItsMessage',
    async (shape) => {
      const user = userEvent.setup();
      const signOut = holdSignOut();
      isPhone = shape === 'wide';
      openPage('/catalog/categories');
      if (isPhone)
        await user.click(await screen.findByRole('button', { name: /^Menu/ }));
      await user.click(await screen.findByRole('button', { name: 'Sign out' }));

      turnTo(shape);
      const button = screen.getByRole('button', { name: 'Signing out' });
      expect(button).toBeDisabled();
      await user.click(button);
      await signOut.refuse();

      expect(screen.getByRole('alert')).toHaveTextContent('Sign out failed');
      expect(screen.getByRole('button', { name: 'Sign out' })).toBeEnabled();
      expect(signOut.sent).toHaveBeenCalledTimes(1);
      expect(screen.queryByRole('dialog', { name: 'Menu' }) !== null).toBe(
        shape === 'phone',
      );
      if (shape === 'wide') return;
      await user.keyboard('{Escape}');
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: /^Menu/ })).toHaveFocus();
    },
  );

  it('PhoneMenu_WhenTheScreenTurns_GivesTheFocusToTheCurrentPage', async () => {
    const user = userEvent.setup();
    openPage('/catalog/products');
    await user.click(await screen.findByRole('button', { name: /^Menu/ }));

    turnTo('wide');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Products' })).toHaveFocus();
  });

  it('PhoneMenu_WhenBackChangesOnlyTheQuery_Closes', async () => {
    const user = userEvent.setup();
    window.history.replaceState(null, '', '/inventory');
    // The router gives each entry that it makes its own key.
    window.history.pushState(
      { key: 'second', idx: 1 },
      '',
      '/inventory?tab=categories',
    );
    render(
      <BrowserRouter>
        <AppRoutes />
      </BrowserRouter>,
    );
    await user.click(await screen.findByRole('button', { name: /^Menu/ }));
    expect(screen.getByRole('dialog', { name: 'Menu' })).toBeInTheDocument();

    window.history.back();
    await waitFor(() => expect(window.location.search).toBe(''));
    await waitFor(() =>
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument(),
    );
    window.history.replaceState(null, '', '/');
  });

  it('PhoneMenu_WithAClosedChoice_StaysTheSame', async () => {
    const user = userEvent.setup();
    window.localStorage.setItem(KEY, 'closed');
    openPage('/catalog/categories');

    const bar = await screen.findByRole('navigation', {
      name: 'Administrator navigation',
    });
    expect(
      within(bar).getAllByRole('link').map((link) => link.textContent),
    ).toEqual(['Dashboard', 'Order History', 'Reports']);
    expect(
      screen.queryByRole('button', { name: 'Full menu' }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Sign out' })).toBeNull();

    const opener = within(bar).getByRole('button', { name: /^Menu/ });
    expect(opener).toHaveTextContent('Categories');
    await user.click(opener);
    const menu = screen.getByRole('dialog', { name: 'Menu' });
    expect(within(menu).getAllByRole('link')).toHaveLength(12);
    expect(within(menu).getByRole('link', { current: 'page' })).toHaveTextContent(
      'Categories',
    );
    expect(menu).toHaveAccessibleDescription('Signed in as studio.admin');

    await user.click(within(menu).getByRole('button', { name: 'Close' }));
    expect(opener).toHaveFocus();
  });

  it('PhoneMenu_WhileSigningOut_StaysOpenForTheAnswer', async () => {
    const user = userEvent.setup();
    openPage('/catalog/categories');
    await user.click(await screen.findByRole('button', { name: /^Menu/ }));
    const menu = screen.getByRole('dialog', { name: 'Menu' });
    let refuse = () => {};
    fetchMock.mockImplementationOnce(
      () => new Promise((_, reject) => (refuse = () => reject(new TypeError('Failed')))),
    );
    await user.click(within(menu).getByRole('button', { name: 'Sign out' }));
    await user.keyboard('{Escape}');
    await user.click(within(menu).getByRole('button', { name: 'Close' }));
    expect(menu).toBeInTheDocument();

    refuse();
    expect(await within(menu).findByRole('alert')).toHaveTextContent('Sign out failed');
    await user.keyboard('{Escape}');
    expect(menu).not.toBeInTheDocument();
  });
});
