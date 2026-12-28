import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Role } from '@coffee-shop/shared';
import { App, AppRoutes } from '../App';
import { sessionFetch } from '../auth/session-fetch';
import { createCategory } from '../catalog/api';
import { downloadReportCsv, getDashboard, getReport } from '../reporting/api';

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

  it.each([
    ['/pos/order', 'Opening the app…'],
    ['/staff/sign-in', 'Opening the app…'],
    ['/dashboard', 'Checking administrator access…'],
  ])('Start_On%s_Says%s', async (path, text) => {
    answers['/auth/session'] = never;
    await open(path);
    expect(screen.getByText(text)).toBeInTheDocument();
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

describe('a request of the person before', () => {
  it('OldRequest_AnsweredAfterTheNextSignIn_KeepsThatPersonSignedIn', async () => {
    answers['/auth/session'] = signedInAs(admin);
    await open('/admin-placeholder');
    answers['/old'] = () =>
      new Promise((resolve) => setTimeout(() => resolve(json({}, 401)), 5_000));
    answers['/ends-the-session'] = () => json({}, 401);
    void sessionFetch('/old');
    await act(async () => void (await sessionFetch('/ends-the-session')));

    answers['/auth/login'] = signedInAs({ ...admin, id: 'admin-2' });
    fireEvent.change(screen.getByLabelText('Username'), { target: { value: 'next' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'typed' } });
    fireEvent.click(button('Sign in'));
    await pass(0);
    await pass(5_000);
    expect(screen.queryByLabelText('Password')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Dashboard' })).toBeInTheDocument();

    // A later one still ends the session.
    await act(async () => void (await sessionFetch('/ends-the-session')));
    expect(screen.getByLabelText('Password')).toBeInTheDocument();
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
    sessionFetch('/reporting/dashboard').catch(() => undefined);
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

  it('Notice_AfterTheConnectionIsBack_IsNotBroughtBackByAnOldRequest', async () => {
    await open('/admin-placeholder');
    answers['/slow'] = never;
    answers['/health'] = never;
    sessionFetch('/slow').catch(() => undefined);
    await pass(10_000);
    const notice = screen.getByRole('status');
    expect(notice).toHaveTextContent('No connection');
    // The check that started at 15 seconds ends at 25, long after the return.
    await pass(6_000);
    await act(async () => void (await sessionFetch('/reporting/dashboard')));
    expect(notice).toBeEmptyDOMElement();
    for (let second = 0; second < 15; second += 1) {
      await pass(1_000);
      expect(notice).toBeEmptyDOMElement();
    }
  });

  it('Report_ThatIsSlow_IsShownWithoutANotice', async () => {
    await open('/admin-placeholder');
    answers['/health'] = () => json({ status: 'ok' });
    answers['/reporting/report'] = () =>
      new Promise((resolve) => setTimeout(() => resolve(json({ days: [] })), 59_000));
    const report = vi.fn();
    void getReport('2026-01-01', '2026-12-31').then(report);
    for (let second = 0; second < 59; second += 1) {
      expect(screen.getByRole('status')).toBeEmptyDOMElement();
      await pass(1_000);
    }
    expect(report).toHaveBeenCalledWith({ days: [] });
  });

  it('Report_SlowerThanAMinute_FailsWithoutANotice', async () => {
    await open('/admin-placeholder');
    answers['/health'] = () => json({ status: 'ok' });
    answers['/reporting/report.csv'] = never;
    const failed = vi.fn();
    downloadReportCsv('2026-01-01', '2026-12-31').catch(failed);
    await pass(59_999);
    expect(failed).not.toHaveBeenCalled();
    await pass(1);
    expect(failed).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
  });

  it('Report_WhenNothingAnswers_FailsAfterTheCheckOfTheServer', async () => {
    await open('/admin-placeholder');
    answers['/health'] = never;
    answers['/reporting/report'] = never;
    const failed = vi.fn();
    getReport('2026-01-01', '2026-12-31').catch(failed);
    await pass(20_000);
    expect(failed).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('status')).toHaveTextContent('No connection');
  });

  it('Save_AnsweredInTime_NeverSaysStillSaving', async () => {
    await open('/admin-placeholder');
    answers['/catalog/categories'] = () =>
      new Promise((resolve) => setTimeout(() => resolve(json({ id: 'category-1' })), 3_000));
    void createCategory({ name: 'Coffee' } as never);
    await pass(30_000);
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
      'Still saving. The shop system has not replied yet. Do not save again until it does. If this message stays, reload the page and check the list before you save again.',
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
    answers['/inventory/restock'] = () =>
      json({
        hasCount: true,
        selectedCountRecordedAt: null,
        rows: [
          { itemName: { broken: true }, par: null, parLevel: null, refill: null, buy: null },
        ],
      });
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
