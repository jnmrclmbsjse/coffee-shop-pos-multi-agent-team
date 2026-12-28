import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Role } from '@coffee-shop/shared';
import { App, AppRoutes } from '../App';
import { sessionFetch } from '../auth/session-fetch';
import { createCategory } from '../catalog/api';
import { getDashboard } from '../reporting/api';

const admin = { id: 'admin-1', username: 'studio.admin', role: Role.ADMIN };
const staff = {
  id: 'staff-1',
  username: 'maya.santos',
  displayName: 'Maya Santos',
  role: Role.STAFF,
};
const CANNOT_REACH =
  'Could not reach the shop system. Check the internet connection, then try again.';

type Answer = (init?: RequestInit) => Response | Promise<Response>;
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
const never: Answer = () => new Promise(() => undefined);
const signedInAs = (user: object): Answer => () => json({ user });

const fetchMock = vi.fn<typeof fetch>();
let answers: Record<string, Answer>;

beforeEach(() => {
  vi.useFakeTimers();
  window.localStorage.clear();
  answers = {};
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (url, init) => {
    const answer = answers[new URL(String(url)).pathname];
    return answer ? answer(init) : json([]);
  });
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(async () => {
  // Ends what still waits, so that it does not reach the next test.
  await pass(200_000);
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

async function open(path: string) {
  const page = render(
    <MemoryRouter initialEntries={[path]}>
      <AppRoutes />
    </MemoryRouter>,
  );
  await pass(0);
  return page;
}

const button = (name: string) => screen.getByRole('button', { name });
const requestsTo = (path: string) =>
  fetchMock.mock.calls.filter(([url]) => String(url).endsWith(path)).length;

describe('the start check of the session', () => {
  it.each([
    ['/admin-placeholder', admin, 'Dashboard'],
    ['/pos/open', staff, 'Menu'],
  ])('Start_WithoutAnAnswer_OffersTryAgainOn%s', async (path, user, control) => {
    answers['/auth/session'] = never;
    await open(path);
    await pass(9_999);
    expect(screen.queryByText('No connection')).not.toBeInTheDocument();
    await pass(1);
    expect(screen.getByRole('heading', { name: 'No connection' })).toBeVisible();

    const before = requestsTo('/auth/session');
    fireEvent.click(button('Try again'));
    expect(button('Trying again…')).toBeInTheDocument();
    expect(requestsTo('/auth/session')).toBe(before + 1);
    await pass(10_000);
    expect(button('Try again')).toBeInTheDocument();

    answers['/auth/session'] = signedInAs(user);
    fireEvent.click(button('Try again'));
    await pass(0);
    expect(screen.queryByText('No connection')).not.toBeInTheDocument();
    expect(
      screen.getByRole(control === 'Menu' ? 'button' : 'link', { name: control }),
    ).toBeInTheDocument();
  });

  it('Start_WhenTheConnectionComesBack_OpensByItself', async () => {
    answers['/auth/session'] = never;
    await open('/admin-placeholder');
    await pass(10_000);
    answers['/auth/session'] = signedInAs(admin);
    await pass(2_000);
    expect(
      screen.getByRole('heading', { name: 'Administrator workspace' }),
    ).toBeInTheDocument();
  });

  it('Session_CheckedAgainWithoutAnAnswer_KeepsThePage', async () => {
    answers['/auth/session'] = signedInAs(admin);
    await open('/admin-placeholder');
    answers['/auth/session'] = never;
    act(() => void window.dispatchEvent(
      new PageTransitionEvent('pageshow', { persisted: true }),
    ));
    await pass(10_000);
    expect(
      screen.getByRole('heading', { name: 'Administrator workspace' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('No connection');
  });
});

describe('sign-in without an answer', () => {
  it('SignIn_AfterTenSeconds_SaysCannotReach', async () => {
    answers['/auth/session'] = () => json({}, 401);
    answers['/auth/login'] = never;
    await open('/sign-in');
    fireEvent.change(screen.getByLabelText('Username'), {
      target: { value: 'studio.admin' },
    });
    fireEvent.change(screen.getByLabelText('Password'), {
      target: { value: 'typed' },
    });
    fireEvent.click(button('Sign in'));
    await pass(9_999);
    expect(screen.queryByText(CANNOT_REACH)).not.toBeInTheDocument();
    await pass(1);
    expect(screen.getByText(CANNOT_REACH)).toBeInTheDocument();
    expect(button('Sign in')).toBeEnabled();
  });
});

describe('the notice about the connection', () => {
  beforeEach(() => {
    answers['/auth/session'] = signedInAs(admin);
  });

  it('Notice_WhileNothingAnswers_StaysAsItIsAndGoesAtTheNextAnswer', async () => {
    answers['/reporting/dashboard'] = never;
    answers['/health'] = never;
    await open('/admin-placeholder');
    const notice = screen.getByRole('status');
    expect(notice).toBeEmptyDOMElement();
    getDashboard().catch(() => undefined);
    await pass(10_000);
    expect(notice).toHaveTextContent(
      'No connection to the shop system.',
    );

    // A screen reader reads each change, so more failures must change nothing.
    const changes = vi.fn();
    const observer = new MutationObserver(changes);
    observer.observe(notice, { childList: true, characterData: true, subtree: true });
    await pass(60_000);
    expect(requestsTo('/health')).toBeGreaterThan(1);
    expect(changes).not.toHaveBeenCalled();

    answers['/health'] = () => json({ status: 'ok' });
    await pass(20_000);
    expect(notice).toBeEmptyDOMElement();
    observer.disconnect();
  });

  it.each([
    ['AnEarlierRequest', ['/reporting/dashboard', '/slow']],
    ['ALaterRequest', ['/slow', '/reporting/dashboard']],
  ])('Notice_When%sWasAnsweredBeforeTheConnectionWent_IsShown', async (_name, order) => {
    await open('/admin-placeholder');
    answers['/health'] = never;
    answers['/slow'] = never;
    answers['/reporting/dashboard'] = () =>
      new Promise((resolve) => setTimeout(() => resolve(json({})), 100));
    for (const path of order) sessionFetch(path).catch(() => undefined);
    await pass(10_000);
    expect(screen.getByRole('status')).toHaveTextContent('No connection');
  });

  it('Notice_WhileOtherRequestsAreAnswered_IsNotShown', async () => {
    await open('/admin-placeholder');
    answers['/slow'] = never;
    sessionFetch('/slow').catch(() => undefined);
    await pass(9_000);
    await act(async () => void (await sessionFetch('/reporting/dashboard')));
    await pass(1_000);
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
  });

  it('Notice_WhenTheServerAnswersWithAnError_IsNotShown', async () => {
    answers['/reporting/dashboard'] = () => json({}, 500);
    await open('/admin-placeholder');
    await act(() => getDashboard().then(vi.fn(), vi.fn()));
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
  });

  it('Save_WithoutAnId_IsStillSavingUntilItIsAnswered', async () => {
    answers['/catalog/categories'] = (init) =>
      init?.method === 'POST'
        ? new Promise((resolve) =>
            setTimeout(() => resolve(json({ id: 'category-1' })), 30_000),
          )
        : json([]);
    await open('/catalog/categories');
    void createCategory({ name: 'Coffee' } as never);
    const notice = screen.getByRole('status');
    await pass(9_999);
    expect(notice).toBeEmptyDOMElement();
    await pass(1);
    expect(notice).toHaveTextContent(
      'Still saving. The shop system has not replied yet. Do not save again until it does.',
    );
    await pass(20_000);
    expect(notice).toBeEmptyDOMElement();
  });
});

describe('a page that breaks', () => {
  beforeEach(() => {
    answers['/auth/session'] = signedInAs(admin);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  it('Page_ThatBreaks_KeepsTheMenuAndCanBeTriedAgain', async () => {
    answers['/reporting/dashboard'] = () => json({ unexpected: true });
    await open('/dashboard');
    expect(
      screen.getByRole('heading', { name: 'This page could not be shown' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('alert')).not.toHaveTextContent(/undefined|TypeError/);
    expect(console.error).toHaveBeenCalled();
    expect(screen.getByRole('link', { name: 'Go to Order History' })).toHaveAttribute(
      'href',
      '/order-history',
    );

    answers['/reporting/dashboard'] = () => json({}, 500);
    fireEvent.click(button('Try again'));
    await pass(0);
    expect(
      screen.queryByRole('heading', { name: 'This page could not be shown' }),
    ).not.toBeInTheDocument();
  });

  it('Page_ThatBreaks_IsLeftThroughTheMenu', async () => {
    answers['/reporting/dashboard'] = () => json({ unexpected: true });
    await open('/dashboard');
    fireEvent.click(screen.getByRole('link', { name: 'Categories' }));
    await pass(0);
    expect(screen.getByRole('heading', { name: 'Categories', level: 1 })).toBeInTheDocument();
  });

  it('PosPage_ThatBreaks_OffersTakeOrder', async () => {
    answers['/auth/session'] = signedInAs(staff);
    answers['/inventory/restock'] = () => json({ unexpected: true });
    await open('/pos/restock');
    expect(
      screen.getByRole('heading', { name: 'This page could not be shown' }),
    ).toBeInTheDocument();
    expect(button('Menu')).toBeEnabled();
    expect(screen.getByRole('link', { name: 'Go to Take Order' })).toBeInTheDocument();
  });

  it('App_ThatBreaksOutsideAPage_ShowsTheLastResort', async () => {
    answers['/auth/session'] = signedInAs({ ...staff, displayName: undefined });
    answers['/sales/active-cashier'] = () =>
      json({ cashier: { displayName: { broken: true } } });
    window.history.pushState(null, '', '/pos/restock');
    render(<App />);
    await pass(0);
    expect(
      screen.getByRole('heading', { name: 'The app could not be shown' }),
    ).toBeInTheDocument();
    expect(button('Try again')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Go to the start page' })).toHaveAttribute(
      'href',
      '/',
    );
  });
});
