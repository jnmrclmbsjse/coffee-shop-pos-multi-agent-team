import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Link, MemoryRouter, Route, Routes } from 'react-router-dom';
import { StaffLogoutControl } from '../auth/LogoutControls';
import { SignedInAs } from '../auth/session-test-utils';
import { tapChoice } from '../gcash/ready-test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NoAnswerError } from '../connection/fetch-answer';
import {
  CashMovementKind,
  CashMovementPurpose,
  DayType,
  cents,
  type CashMovement,
  type CurrentOpenBusinessDay,
} from '@coffee-shop/shared';
import { StaffWorkspaceLayout } from '../staff/StaffWorkspace';
import {
  CashAndExpensesPage,
  parseCashAmount,
} from './CashAndExpensesPage';

const auth = vi.hoisted(() => ({ logout: vi.fn() }));
vi.mock('../auth/api', () => auth);

const staff = [
  { id: '8ce77958-342f-4c1a-a8dd-bc3fcd71a96a', displayName: 'Maya Santos' },
  { id: '061c7a67-e01e-4b20-b2fb-d83f2ce6997e', displayName: 'Leo Cruz' },
];

const openDay: CurrentOpenBusinessDay = {
  isOpen: true,
  businessDate: '2026-07-31',
  dayType: DayType.PEAK,
  openingFloatCents: cents(50000),
  openedByDisplayName: 'Maya Santos',
  openedAt: '2026-07-31T00:00:00.000Z',
};

const noOpenDay: CurrentOpenBusinessDay = {
  isOpen: false,
  businessDate: null,
  dayType: null,
  openingFloatCents: null,
  openedByDisplayName: null,
  openedAt: null,
};

const closingSummary = {
  isOpen: true,
  businessDate: openDay.businessDate,
  openingFloatCents: cents(50000),
  cashSalesCents: cents(0),
  onlineSalesCents: cents(0),
  grossSalesCents: cents(0),
  cashTipsCents: cents(0),
  cashInCents: cents(0),
  cashOutCents: cents(0),
  cashExpensesCents: cents(0),
  outstandingChangeCents: cents(0),
  expectedCashCents: cents(50000),
  packaging: [],
  hasClosingStockCount: false,
};

function movement(
  overrides: Partial<CashMovement> = {},
): CashMovement {
  return {
    id: 'movement-1',
    tradingDayId: 'day-1',
    amendsCashMovementId: null,
    supersededByCashMovementId: null,
    kind: CashMovementKind.CASH_IN,
    amountCents: cents(1234),
    description: 'Change fund top-up',
    category: null,
    recordedByStaffMemberId: staff[0]!.id,
    recordedByNameSnapshot: 'Maya Santos',
    recordedAt: '2026-07-31T08:30:00.000Z',
    ...overrides,
  };
}

function response(status: number, body?: unknown): Response {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function openPageFetch(
  fetchMock: ReturnType<typeof vi.fn<typeof fetch>>,
  movements: CashMovement[] = [],
) {
  fetchMock.mockImplementation(async (url) => {
    const path = new URL(String(url)).pathname;
    if (path === '/trading-day/current') return response(200, openDay);
    if (path === '/trading-day/current/cash-movements') {
      return response(200, { businessDay: openDay, movements });
    }
    if (path === '/trading-day/current/closing-summary') {
      return response(200, closingSummary);
    }
    if (path === '/expense-categories') {
      return response(200, [{
        id: 'supplies',
        name: 'Supplies',
        needsStaffName: false,
        needsDescription: false,
        readyAmounts: [],
      }]);
    }
    if (path === '/inventory/counts/staff') return response(200, staff);
    return response(500);
  });
}

function renderPage(signedInStaffMemberId: string | null = null) {
  return render(
    <SignedInAs staffMemberId={signedInStaffMemberId}>
      <MemoryRouter>
        <CashAndExpensesPage />
        <Link to="/pos/order">Take Order</Link>
        <StaffLogoutControl />
      </MemoryRouter>
    </SignedInAs>,
  );
}

type User = ReturnType<typeof userEvent.setup>;

const chooseType = (user: User, name: RegExp = /^Add cash to drawer/) =>
  tapChoice(user, name);

/** A review that just opened does nothing for a moment. */
async function confirmCorrection(user: User) {
  const button = screen.getByRole('button', { name: 'Confirm correction' });
  await waitFor(() =>
    expect(button).not.toHaveAttribute('aria-disabled', 'true'),
  );
  await user.click(button);
}

async function fillRequiredFields(amount = '12.34', reason = 'Test reason') {
  const user = userEvent.setup();
  await chooseType(user);
  await user.type(await screen.findByLabelText(/^Amount/), amount);
  await user.type(screen.getByLabelText(/^Reason/), reason);
  return user;
}

const notConfirmed = (button: string) =>
  `We could not confirm that this was saved. Tap ${button} again: it will not be saved twice. Until then, you cannot change the type or amend another entry.`;
const NOT_CONFIRMED = notConfirmed('Record entry');
const CORRECTION_NOT_CONFIRMED = notConfirmed('Confirm correction');

describe('cash and expenses page', () => {
  const fetchMock = vi.fn<typeof fetch>();

  beforeEach(() => {
    // The open day of these tests is today.
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-07-31T09:00:00Z') });
    fetchMock.mockReset();
    auth.logout.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('shows fixed open-day context, active staff, and the empty ledger state', async () => {
    openPageFetch(fetchMock);

    renderPage();
    await chooseType(userEvent.setup());

    expect(await screen.findByText('31 Jul 2026')).toBeInTheDocument();
    expect(screen.getByText('Peak day')).toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: /business day/i })).not.toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'No one (Unattributed)' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Maya Santos' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Leo Cruz' })).toBeInTheDocument();
    expect(screen.getByText('No cash entries yet')).toBeInTheDocument();
  });

  it('uses programmatic single-selection semantics and shows the expense form only for Expense', async () => {
    openPageFetch(fetchMock);
    const user = userEvent.setup();

    renderPage();

    const cashOut = await screen.findByRole('radio', { name: /^Take cash from drawer/ });
    const expense = screen.getByRole('radio', { name: /^Expense/ });
    // Nothing is chosen for them, so nothing is saved as the wrong type.
    for (const type of screen.getAllByRole('radio')) {
      expect(type).not.toBeChecked();
    }
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.queryByRole('button', { name: /^(Save|Record)/ })).toBeNull();

    await user.click(expense);
    expect(expense).toBeChecked();
    expect(await screen.findByRole('radio', { name: 'Supplies' })).not.toBeChecked();
    expect(screen.queryByRole('button', { name: 'Record entry' })).toBeNull();

    await chooseType(user, /^Take cash from drawer/);
    expect(cashOut).toBeChecked();
    expect(expense).not.toBeChecked();
    expect(screen.queryByRole('form', { name: 'New expense' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Record entry' })).toBeVisible();
  });

  it.each([
    {
      label: 'Add cash to drawer',
      kind: CashMovementKind.CASH_IN,
    },
    {
      label: 'Take cash from drawer',
      kind: CashMovementKind.CASH_OUT,
    },
  ])('records $label in integer cents and prepends the returned row', async ({ label, kind }) => {
    openPageFetch(fetchMock);
    fetchMock.mockImplementation(async (url, init) => {
      const path = new URL(String(url)).pathname;
      if (path === '/trading-day/current') return response(200, openDay);
      if (path === '/trading-day/current/cash-movements') {
        return response(200, { businessDay: openDay, movements: [] });
      }
      if (path === '/inventory/counts/staff') return response(200, staff);
      if (path === '/trading-day/cash-movements' && init?.method === 'POST') {
        return response(201, movement({ id: `movement-${kind}`, kind, recordedByNameSnapshot: 'Maya Santos' }));
      }
      return response(500);
    });
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole('radio', { name: new RegExp(label) }));
    await user.type(screen.getByLabelText(/^Amount/), '12.34');
    await user.type(screen.getByLabelText(/^Reason/), '  Test reason  ');
    await user.selectOptions(screen.getByLabelText(/^Recorded by/), staff[0]!.id);
    await user.click(screen.getByRole('button', { name: 'Record entry' }));

    expect(await screen.findByText('Entry recorded. It is now the first row in today\'s ledger.')).toBeInTheDocument();
    const post = fetchMock.mock.calls.find(([, init]) => init?.method === 'POST');
    expect(post).toBeDefined();
    const body = JSON.parse(String(post![1]?.body));
    expect(body).toMatchObject({
      kind,
      amountCents: 1234,
      description: 'Test reason',
      recordedByStaffMemberId: staff[0]!.id,
    });
    expect(body.clientGeneratedId).toMatch(/^[0-9a-f-]{36}$/);
    expect(body).not.toHaveProperty('category');
    // The API before the swaps refuses a purpose.
    expect(body).not.toHaveProperty('purpose');
    expect(screen.getByRole('cell', { name: '₱12.34' })).toBeInTheDocument();
  });

  it('refreshes the effective cash summary after recording an entry', async () => {
    let summaryRequests = 0;
    fetchMock.mockImplementation(async (url, init) => {
      const path = new URL(String(url)).pathname;
      if (path === '/trading-day/current') return response(200, openDay);
      if (path === '/trading-day/current/cash-movements') {
        return response(200, { businessDay: openDay, movements: [] });
      }
      if (path === '/inventory/counts/staff') return response(200, staff);
      if (path === '/trading-day/current/closing-summary') {
        summaryRequests += 1;
        return response(200, {
          ...closingSummary,
          cashOutCents: cents(summaryRequests === 1 ? 0 : 1000),
          expectedCashCents: cents(summaryRequests === 1 ? 50000 : 49000),
        });
      }
      if (path === '/trading-day/cash-movements' && init?.method === 'POST') {
        return response(201, movement({
          id: 'recorded-cash-out',
          kind: CashMovementKind.CASH_OUT,
          amountCents: cents(1000),
        }));
      }
      return response(500);
    });
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole('radio', { name: /^Take cash from drawer/ }));
    await user.type(screen.getByLabelText(/^Amount/), '10.00');
    await user.type(screen.getByLabelText(/^Reason/), 'Petty cash');
    await user.click(screen.getByRole('button', { name: 'Record entry' }));

    expect(await screen.findByText(/Entry recorded/)).toBeInTheDocument();
    expect(summaryRequests).toBe(2);
    expect(screen.getByText('₱490.00')).toBeInTheDocument();
  });

  it('renders category and no-category expense details without invented placeholders and keeps snapshot names', async () => {
    openPageFetch(fetchMock, [
      movement({
        id: 'with-category',
        kind: CashMovementKind.EXPENSE,
        category: 'Supplies',
        description: 'Oat milk delivery',
        recordedByNameSnapshot: 'Rina Lopez',
      }),
      movement({
        id: 'without-category',
        kind: CashMovementKind.EXPENSE,
        category: null,
        description: 'Emergency ice purchase',
        recordedByStaffMemberId: null,
        recordedByNameSnapshot: null,
      }),
    ]);

    renderPage();

    const table = await screen.findByRole('table');
    expect(within(table).getByText('Supplies / Oat milk delivery')).toBeInTheDocument();
    const noCategoryRow = within(table).getByText('Emergency ice purchase').closest('tr');
    expect(noCategoryRow).not.toBeNull();
    expect(within(noCategoryRow!).getByText('Emergency ice purchase')).toBeInTheDocument();
    expect(within(noCategoryRow!).getByText('Unattributed')).toBeInTheDocument();
    expect(noCategoryRow).not.toHaveTextContent('/ Emergency ice purchase');
    expect(within(table).getByText('Rina Lopez')).toBeInTheDocument();
    expect(within(table).getAllByRole('button', { name: /Amend Expense/ })).toHaveLength(2);
  });

  it('shows local amount and reason errors beside required fields and records nothing', async () => {
    openPageFetch(fetchMock);
    const user = userEvent.setup();
    renderPage();

    await chooseType(user);
    await user.type(screen.getByLabelText(/^Amount/), '0');
    await user.type(screen.getByLabelText(/^Reason/), '   ');
    await user.click(screen.getByRole('button', { name: 'Record entry' }));

    expect(screen.getByText(/Enter an amount from ₱0.01/)).toBeInTheDocument();
    expect(screen.getByText('Enter a reason.')).toBeInTheDocument();
    expect(screen.getByLabelText(/^Amount/)).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByLabelText(/^Reason/)).toHaveAttribute('aria-invalid', 'true');
    await waitFor(() => expect(screen.getByLabelText(/^Amount/)).toHaveFocus());
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(0);
  });

  it.each(['record', 'correct'])('says the limit before it sends: %s', async (action) => {
    openPageFetch(fetchMock, [movement()]);
    const user = userEvent.setup();
    renderPage();
    if (action === 'record') await chooseType(user);
    else {
      await user.click(await screen.findByRole('button', { name: /Amend Add cash to drawer/ }));
    }

    const amount = screen.getByLabelText(action === 'record' ? /^Amount/ : /^Correct amount/);
    await user.clear(amount);
    await user.type(amount, '1000000.01');
    await user.click(
      screen.getByRole('button', {
        name: action === 'record' ? 'Record entry' : 'Review correction',
      }),
    );

    expect(screen.getByText('The amount can be at most ₱1,000,000.00.')).toBeVisible();
    expect(amount).toBeInvalid();
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(0);
  });

  it('corrects the words of an entry from before the limit', async () => {
    openPageFetch(fetchMock, [movement({ amountCents: cents(2_147_483_647) })]);
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole('button', { name: /Amend Add cash to drawer/ }));
    await user.type(screen.getByLabelText(/^Correct description/), ' from the bank');
    await user.click(screen.getByRole('button', { name: 'Review correction' }));

    expect(await screen.findByRole('heading', { name: 'Review correction' })).toBeVisible();
  });

  it('shows why an entry does not fit in the day', async () => {
    const message =
      'Not saved. The money into the drawer on one day can be at most ₱10,000,000.00. If this amount is right, another one of this day is wrong. Open Cash & Expenses and tap Amend beside it, or void the order with the wrong amount. Then try again.';
    openPageFetch(fetchMock);
    const answer = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (url, init) =>
      init?.method === 'POST'
        ? response(409, { message, reason: 'DAY_TOTAL_TOO_LARGE' })
        : answer(url, init),
    );
    renderPage();
    const user = await fillRequiredFields();

    await user.click(screen.getByRole('button', { name: 'Record entry' }));

    expect(await screen.findByText(message)).toBeVisible();
    expect(screen.getByLabelText(/^Amount/)).not.toHaveValue('');
  });

  it('shows an amount that the server finds too large at its field', async () => {
    const message = 'The amount can be at most ₱1,000,000.00.';
    openPageFetch(fetchMock);
    const answer = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (url, init) =>
      init?.method === 'POST'
        ? response(400, { message, reason: 'AMOUNT_TOO_LARGE' })
        : answer(url, init),
    );
    renderPage();
    const user = await fillRequiredFields();

    await user.click(screen.getByRole('button', { name: 'Record entry' }));

    const amount = screen.getByLabelText(/^Amount/);
    await waitFor(() => expect(amount).toBeInvalid());
    expect(amount).toHaveAccessibleDescription(expect.stringContaining(message));
  });

  it('shows a corrected amount that the server finds too large at its field', async () => {
    const message = 'Enter ₱1,000,000.00 or less, or keep the old amount.';
    openPageFetch(fetchMock, [movement({ amountCents: cents(2_147_483_647) })]);
    const answer = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (url, init) =>
      init?.method === 'POST'
        ? response(400, { message, reason: 'AMOUNT_TOO_LARGE' })
        : answer(url, init),
    );
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole('button', { name: /Amend Add cash to drawer/ }));
    await user.type(screen.getByLabelText(/^Correct description/), ' from the bank');
    await user.click(screen.getByRole('button', { name: 'Review correction' }));
    await confirmCorrection(user);

    const amount = await screen.findByLabelText(/^Correct amount/);
    await waitFor(() => expect(amount).toBeInvalid());
    expect(amount).toHaveAccessibleDescription(expect.stringContaining(message));
  });

  it('maps server validation to its field instead of a generic banner', async () => {
    openPageFetch(fetchMock);
    fetchMock.mockImplementation(async (url, init) => {
      const path = new URL(String(url)).pathname;
      if (path === '/trading-day/current') return response(200, openDay);
      if (path === '/trading-day/current/cash-movements') return response(200, { businessDay: openDay, movements: [] });
      if (path === '/inventory/counts/staff') return response(200, staff);
      if (path === '/trading-day/cash-movements' && init?.method === 'POST') {
        return response(400, { message: ['amountCents must be a positive integer'] });
      }
      return response(500);
    });
    renderPage();
    const user = await fillRequiredFields();

    await user.click(screen.getByRole('button', { name: 'Record entry' }));

    expect(await screen.findByText(/Enter an amount from ₱0.01/)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByLabelText(/^Amount/)).toHaveFocus());
    expect(screen.getAllByRole('alert')).toEqual([
      screen.getByText(/Enter an amount from ₱0.01/),
    ]);
  });

  it('blocks duplicate submission and reuses the same idempotency ID for a retry', async () => {
    let postCount = 0;
    let finishSecondPost: ((value: Response) => void) | undefined;
    const requestBodies: Array<Record<string, unknown>> = [];
    fetchMock.mockImplementation(async (url, init) => {
      const path = new URL(String(url)).pathname;
      if (path === '/trading-day/current') return response(200, openDay);
      if (path === '/trading-day/current/cash-movements') return response(200, { businessDay: openDay, movements: postCount === 2 ? [movement()] : [] });
      if (path === '/inventory/counts/staff') return response(200, staff);
      if (path === '/trading-day/cash-movements' && init?.method === 'POST') {
        postCount += 1;
        requestBodies.push(JSON.parse(String(init.body)));
        if (postCount === 1) return response(500, { message: 'Temporary failure' });
        return new Promise<Response>((resolve) => {
          finishSecondPost = resolve;
        });
      }
      return response(500);
    });
    renderPage();
    const user = await fillRequiredFields();

    await user.click(screen.getByRole('button', { name: 'Record entry' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(NOT_CONFIRMED);
    const recordButton = screen.getByRole('button', { name: 'Record entry' });
    await user.dblClick(recordButton);

    expect(screen.getByRole('button', { name: 'Recording…' })).toHaveAttribute('aria-disabled', 'true');
    expect(postCount).toBe(2);
    expect(requestBodies[1]!.clientGeneratedId).toBe(requestBodies[0]!.clientGeneratedId);

    finishSecondPost?.(response(201, movement()));
    expect(await screen.findByText(/Entry recorded/)).toBeInTheDocument();
    expect(screen.getAllByRole('row')).toHaveLength(2);
  });

  it('explains a business day closing during submission and records no entry', async () => {
    let currentDayRequests = 0;
    fetchMock.mockImplementation(async (url, init) => {
      const path = new URL(String(url)).pathname;
      if (path === '/trading-day/current') {
        currentDayRequests += 1;
        return response(200, currentDayRequests === 1 ? openDay : noOpenDay);
      }
      if (path === '/trading-day/current/cash-movements') {
        return response(200, { businessDay: openDay, movements: [] });
      }
      if (path === '/inventory/counts/staff') return response(200, staff);
      if (path === '/trading-day/cash-movements' && init?.method === 'POST') {
        return response(409, { message: 'No business day is open' });
      }
      return response(500);
    });
    renderPage();
    const user = await fillRequiredFields();

    await user.click(screen.getByRole('button', { name: 'Record entry' }));

    expect(await screen.findByRole('heading', { name: 'No business day is open' })).toBeInTheDocument();
    expect(screen.getByText('The business day closed before the entry was recorded. No entry was saved.')).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });

  it('renders linked amendment chains and only enables Amend on effective rows', async () => {
    const original = movement({
      id: 'original-entry',
      supersededByCashMovementId: 'correction-one',
      amountCents: cents(10000),
    });
    const firstCorrection = movement({
      id: 'correction-one',
      amendsCashMovementId: original.id,
      supersededByCashMovementId: 'correction-two',
      amountCents: cents(8000),
    });
    const finalCorrection = movement({
      id: 'correction-two',
      amendsCashMovementId: firstCorrection.id,
      amountCents: cents(7500),
    });
    openPageFetch(fetchMock, [finalCorrection, firstCorrection, original]);

    renderPage();

    const table = await screen.findByRole('table');
    const originalRow = within(table).getByText('Original').closest('tr');
    expect(originalRow).not.toBeNull();
    expect(within(originalRow!).getByText('Superseded')).toBeInTheDocument();
    expect(within(originalRow!).getByText(/Corrected by Entry correction-one to ₱80.00 Add cash to drawer/)).toBeInTheDocument();
    expect(within(originalRow!).getByRole('button', { name: 'Amend' })).toBeDisabled();
    expect(within(originalRow!).getByText('Already corrected by Entry correction-one.')).toBeInTheDocument();

    const middleRow = within(table).getByText('Correction 1 of 2').closest('tr');
    expect(middleRow).not.toBeNull();
    expect(middleRow).toHaveTextContent('Corrects Entry original-entry. Corrected again by Entry correction-two to ₱75.00 Add cash to drawer.');
    expect(within(middleRow!).getByRole('button', { name: 'Amend' })).toBeDisabled();

    const finalRow = within(table).getByText('Correction 2 of 2').closest('tr');
    expect(finalRow).not.toBeNull();
    expect(within(finalRow!).getByText('Effective')).toBeInTheDocument();
    expect(within(finalRow!).getByRole('button', { name: /Amend Add cash to drawer ₱75.00/ })).toBeEnabled();
  });

  it('corrects an expense in the expense form, and cancels without a request', async () => {
    openPageFetch(fetchMock, [movement({
      id: 'expense-entry',
      kind: CashMovementKind.EXPENSE,
      amountCents: cents(2450),
      description: 'Cleaning cloths',
      category: 'Supplies',
      expenseCategoryId: 'supplies',
    })]);
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole('button', { name: /Amend Expense ₱24.50/ }));
    expect(screen.getByRole('heading', { name: 'Amend entry' })).toHaveFocus();
    expect(await screen.findByRole('radio', { name: 'Supplies' })).toBeChecked();
    expect(screen.getByLabelText(/^Amount in pesos/)).toHaveValue('24.50');
    expect(screen.getByLabelText(/^Description/)).toHaveValue('Cleaning cloths');

    await chooseType(user, /^Take cash from drawer/);
    expect(screen.queryByRole('radio', { name: 'Supplies' })).toBeNull();
    expect(screen.getByLabelText(/^Correct amount/)).toHaveValue('24.50');
    await user.click(screen.getByRole('button', { name: 'Cancel, record nothing' }));

    expect(await screen.findByText('Correction cancelled. Nothing was recorded.')).toBeInTheDocument();
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(0);
  });

  it('keeps an unconfirmed expense: the type and Amend wait for a clear answer', async () => {
    const pageMock = vi.fn<typeof fetch>();
    openPageFetch(pageMock, [movement({ id: 'cash-in-entry' })]);
    let saves = 0;
    fetchMock.mockImplementation(async (url, init) => {
      if (init?.method !== 'POST') return pageMock(url, init);
      saves += 1;
      if (saves === 1) throw new TypeError('Failed to fetch');
      openPageFetch(pageMock, [
        movement({ id: 'cash-in-entry' }),
        movement({ kind: CashMovementKind.EXPENSE, category: 'Supplies' }),
      ]);
      return response(201, movement({ kind: CashMovementKind.EXPENSE, category: 'Supplies' }));
    });
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole('radio', { name: /^Expense/ }));
    await chooseType(user, /^Supplies/);
    await user.type(screen.getByLabelText(/^Amount in pesos/), '50');
    await user.click(screen.getByRole('button', { name: 'Save Supplies' }));
    await screen.findByText(/could not confirm/);
    for (const name of [/^Add cash to drawer/, /^Take cash from drawer/, /^Expense/]) {
      expect(screen.getByRole('radio', { name })).toBeDisabled();
    }
    expect(screen.getByRole('button', { name: /^Amend/ })).toBeDisabled();
    expect(screen.getByRole('button', { name: /^Amend/ })).toHaveAccessibleDescription(
      notConfirmed('Save Supplies'),
    );

    await user.click(screen.getByRole('button', { name: 'Save Supplies' }));
    await screen.findByText('Saved.');
    expect(screen.getByRole('radio', { name: /^Add cash to drawer/ })).toBeEnabled();
    expect(screen.getAllByRole('button', { name: /^Amend/ })[0]).toBeEnabled();
    const ids = fetchMock.mock.calls
      .filter(([, init]) => init?.method === 'POST')
      .map(([, init]) => JSON.parse(String(init?.body)).clientGeneratedId);
    expect(ids[1]).toBe(ids[0]);
  });

  it('keeps a slow expense save when another type is tapped', async () => {
    openPageFetch(fetchMock);
    const pageFetch = fetchMock.getMockImplementation()!;
    let fail: (error: Error) => void = () => undefined;
    fetchMock.mockImplementation((url, init) =>
      init?.method === 'POST'
        ? new Promise<Response>((_, reject) => (fail = reject))
        : pageFetch(url, init),
    );
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole('radio', { name: /^Expense/ }));
    await chooseType(user, /^Supplies/);
    await user.type(screen.getByLabelText(/^Amount in pesos/), '50');
    await user.click(screen.getByRole('button', { name: 'Save Supplies' }));
    await user.click(screen.getByRole('radio', { name: /^Take cash from drawer/ }));
    fail(new TypeError('Failed to fetch'));
    expect(await screen.findByText(/could not confirm/)).toBeVisible();
    expect(screen.getByLabelText(/^Amount in pesos/)).toHaveValue('50');
  });

  it('keeps an unconfirmed correction, which can still be cancelled', async () => {
    openPageFetch(fetchMock, [movement({
      kind: CashMovementKind.EXPENSE,
      category: 'Supplies',
      expenseCategoryId: 'supplies',
    }), movement({ id: 'other-entry' })]);
    const pageFetch = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (url, init) => {
      if (init?.method === 'POST') throw new TypeError('Failed to fetch');
      return pageFetch(url, init);
    });
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole('button', { name: /Amend Expense/ }));
    const amount = await screen.findByLabelText(/^Amount in pesos/);
    await user.clear(amount);
    await user.type(amount, '99');
    await user.click(screen.getByRole('button', { name: 'Check correction' }));
    const save = screen.getByRole('button', { name: 'Save correction' });
    await waitFor(() => expect(save).not.toHaveAttribute('aria-disabled', 'true'));
    await user.click(save);
    await screen.findByText(/could not confirm/);
    expect(screen.getByRole('radio', { name: /^Take cash from drawer/ })).toBeDisabled();
    expect(screen.getByRole('button', { name: /^Amend Add cash to drawer/ })).toBeDisabled();

    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(await screen.findByRole('heading', { name: 'Record an entry' })).toBeVisible();
    expect(screen.getByRole('alert')).toHaveTextContent(
      'We could not confirm the correction. Check the list before you correct this entry again.',
    );
    expect(screen.getByRole('button', { name: /^Amend Add cash to drawer/ })).toBeEnabled();
  });

  describe('GCash swaps', () => {
    const swap = movement({
      id: 'swap-entry',
      purpose: CashMovementPurpose.GCASH_SENT,
      amountCents: cents(50_000),
      description: '',
    });
    const posts = () =>
      fetchMock.mock.calls
        .filter(([, init]) => init?.method === 'POST')
        .map(([url, init]) => ({
          path: new URL(String(url)).pathname,
          body: JSON.parse(String(init?.body)),
        }));

    it('names a swap, its direction and the two ordinary types in the list and the summary', async () => {
      openPageFetch(fetchMock, [
        swap,
        movement({
          id: 'swap-back',
          kind: CashMovementKind.CASH_OUT,
          purpose: CashMovementPurpose.GCASH_RECEIVED,
          description: 'Regular',
        }),
        movement({ id: 'coins', purpose: CashMovementPurpose.ORDINARY }),
        movement({ id: 'old-api', kind: CashMovementKind.CASH_OUT }),
      ]);
      renderPage();
      const rows = within(await screen.findByRole('table')).getAllByRole('row');
      expect(rows[1]).toHaveTextContent(
        '+GCash swap₱500.00Customer gave cash, we sent GCashMaya Santos',
      );
      expect(rows[2]).toHaveTextContent(
        '−GCash swap₱12.34Customer sent GCash, we gave cash / RegularMaya',
      );
      expect(rows[3]).toHaveTextContent('+Add cash to drawer');
      expect(rows[4]).toHaveTextContent('−Take cash from drawer');
      const summary = screen.getByRole('region', {
        name: 'Effective cash summary',
      });
      expect(summary).toHaveTextContent(
        'Cash added to drawer₱0.00Cash taken from drawer₱0.00',
      );
      expect(document.body).not.toHaveTextContent(/Cash (in|out)/);
    });

    it('locks the page until an unconfirmed swap is known', async () => {
      const entries = [movement({ id: 'coins' })];
      openPageFetch(fetchMock, entries);
      const pageFetch = fetchMock.getMockImplementation()!;
      let saves = 0;
      fetchMock.mockImplementation(async (url, init) => {
        if (init?.method !== 'POST') return pageFetch(url, init);
        saves += 1;
        if (saves === 1) throw new TypeError('Failed to fetch');
        entries.push(swap);
        return response(201, swap);
      });
      const user = userEvent.setup();
      renderPage();
      await chooseType(user, /^GCash swap/);
      await chooseType(user, /^Customer gave cash/);
      await user.type(screen.getByLabelText(/^Amount/), '500');
      await user.click(screen.getByRole('button', { name: 'Save swap' }));
      await screen.findByText(/could not confirm/);
      const types = within(
        screen.getByRole('radiogroup', { name: /What happened/ }),
      );
      for (const type of types.getAllByRole('radio')) {
        expect(type).toBeDisabled();
      }
      const amend = screen.getByRole('button', { name: /^Amend/ });
      expect(amend).toBeDisabled();
      expect(amend).toHaveAccessibleDescription(notConfirmed('Save swap'));
      await user.click(screen.getByRole('button', { name: 'Save swap' }));
      await screen.findByText('Saved.');
      expect(types.getByRole('radio', { name: /^Expense/ })).toBeEnabled();
      expect(posts()[1]).toEqual(posts()[0]);
    });

    it('takes no other type with the second half of a double tap, and shows what comes next', async () => {
      const scrollIntoView = vi.fn();
      Element.prototype.scrollIntoView = scrollIntoView;
      openPageFetch(fetchMock);
      const user = userEvent.setup();
      renderPage();
      await user.click(await screen.findByRole('radio', { name: /^GCash swap/ }));
      expect(scrollIntoView.mock.contexts.at(-1)).toBe(
        screen.getByRole('radiogroup', { name: /What did the customer give/ }),
      );
      await user.click(screen.getByRole('radio', { name: /^Take cash/ }));
      expect(screen.getByRole('radio', { name: /^GCash swap/ })).toBeChecked();

      await chooseType(user, /^Take cash/);
      await waitFor(() =>
        expect(scrollIntoView.mock.contexts.at(-1)).toContainElement(
          screen.getByLabelText(/^Amount/),
        ),
      );
    });

    it('ignores a second tap on the same place only, and no key', async () => {
      openPageFetch(fetchMock);
      const user = userEvent.setup();
      renderPage();
      const type = (name: RegExp) => screen.getByRole('radio', { name });
      const tap = (name: RegExp, clientX: number, clientY: number) =>
        user.pointer({
          keys: '[MouseLeft]',
          target: type(name),
          coords: { clientX, clientY },
        });
      await screen.findByRole('radio', { name: /^Expense/ });
      await tap(/^Add cash/, 100, 300);
      // The page moved up, so another type is under the finger now.
      await tap(/^GCash swap/, 104, 297);
      expect(type(/^Add cash/)).toBeChecked();
      await tap(/^Take cash/, 280, 300);
      expect(type(/^Take cash/)).toBeChecked();
      await user.keyboard('{ArrowUp}{ArrowUp}');
      expect(type(/^GCash swap/)).toBeChecked();
    });

    it('opens a correction of a swap as that swap', async () => {
      openPageFetch(fetchMock, [swap]);
      const user = userEvent.setup();
      renderPage();
      await user.click(
        await screen.findByRole('button', {
          name: 'Amend GCash swap ₱500.00, Customer gave cash, we sent GCash',
        }),
      );
      expect(screen.getByRole('radio', { name: /^GCash swap/ })).toBeChecked();
      expect(
        screen.getByRole('radio', { name: /^Customer gave cash/ }),
      ).toBeChecked();
    });

    it('says so to the server when a swap was no swap at all', async () => {
      openPageFetch(fetchMock, [swap]);
      const pageFetch = fetchMock.getMockImplementation()!;
      fetchMock.mockImplementation(async (url, init) =>
        init?.method === 'POST'
          ? response(201, movement({ id: 'fixed' }))
          : pageFetch(url, init),
      );
      const user = userEvent.setup();
      renderPage();
      await user.click(await screen.findByRole('button', { name: /^Amend GCash/ }));
      await chooseType(user);
      await user.type(screen.getByLabelText(/^Correct description/), 'Coins');
      await user.click(screen.getByRole('button', { name: 'Review correction' }));
      const proposed = screen.getByRole('region', {
        name: 'Proposed correction',
      });
      expect(proposed).toHaveTextContent('TypeAdd cash to drawerChanged');
      await confirmCorrection(user);
      await screen.findByText(/Correction recorded once/);
      expect(posts()).toEqual([
        {
          path: '/trading-day/cash-movements/swap-entry/amendments',
          body: expect.objectContaining({
            kind: 'CASH_IN',
            purpose: 'ORDINARY',
            description: 'Coins',
          }),
        },
      ]);
    });

    it('does not confirm a review with the second half of a double tap', async () => {
      openPageFetch(fetchMock, [movement()]);
      const user = userEvent.setup();
      renderPage();
      await user.click(await screen.findByRole('button', { name: /^Amend/ }));
      await user.click(screen.getByRole('button', { name: 'Review correction' }));
      await user.click(
        screen.getByRole('button', { name: 'Confirm correction' }),
      );
      expect(posts()).toHaveLength(0);
      expect(
        screen.getByRole('heading', { name: 'Review correction' }),
      ).toBeVisible();
    });
  });

  it('validates amendment fields before review and cancelling review records nothing', async () => {
    openPageFetch(fetchMock, [movement()]);
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole('button', { name: /Amend Add cash to drawer/ }));
    await user.clear(screen.getByLabelText(/^Correct amount/));
    await user.type(screen.getByLabelText(/^Correct amount/), '0');
    await user.clear(screen.getByLabelText(/^Correct description/));
    await user.click(screen.getByRole('button', { name: 'Review correction' }));
    expect(screen.getByText(/Enter an amount from ₱0.01/)).toBeInTheDocument();
    expect(screen.getByText('Enter a reason.')).toBeInTheDocument();
    expect(screen.getByLabelText(/^Correct amount/)).toHaveFocus();
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(0);

    await user.clear(screen.getByLabelText(/^Correct amount/));
    await user.type(screen.getByLabelText(/^Correct amount/), '10.00');
    await user.type(screen.getByLabelText(/^Correct description/), 'Correct float');
    await user.click(screen.getByRole('button', { name: 'Review correction' }));
    expect(screen.getByRole('heading', { name: 'Review correction' })).toHaveFocus();
    expect(screen.getByText('Nothing has been recorded yet. Compare both records before confirming.')).toBeInTheDocument();
    expect(screen.getByText('₱10.00')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Cancel, record nothing' }));
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(0);
  });

  it('reuses the review id for a retry and blocks double confirmation', async () => {
    const requestBodies: Array<Record<string, unknown>> = [];
    let postCount = 0;
    let finishRetry: ((value: Response) => void) | undefined;
    fetchMock.mockImplementation(async (url, init) => {
      const path = new URL(String(url)).pathname;
      if (path === '/trading-day/current') return response(200, openDay);
      if (path === '/trading-day/current/cash-movements') return response(200, { businessDay: openDay, movements: postCount === 2 ? [movement({ id: 'correction' })] : [movement()] });
      if (path === '/inventory/counts/staff') return response(200, staff);
      if (path === '/trading-day/cash-movements/movement-1/amendments' && init?.method === 'POST') {
        postCount += 1;
        requestBodies.push(JSON.parse(String(init.body)));
        if (postCount === 1) return response(500, { message: 'Temporary failure' });
        return new Promise<Response>((resolve) => { finishRetry = resolve; });
      }
      return response(500);
    });
    const user = userEvent.setup();
    renderPage(staff[0]!.id);
    await user.click(await screen.findByRole('button', { name: /Amend Add cash to drawer/ }));
    await user.click(screen.getByRole('button', { name: 'Review correction' }));

    await confirmCorrection(user);
    expect(await screen.findByRole('alert')).toHaveTextContent(CORRECTION_NOT_CONFIRMED);
    await user.dblClick(screen.getByRole('button', { name: 'Confirm correction' }));
    expect(screen.getByRole('button', { name: 'Confirming…' })).toHaveAttribute('aria-disabled', 'true');
    expect(postCount).toBe(2);
    expect(requestBodies[1]!.clientGeneratedId).toBe(requestBodies[0]!.clientGeneratedId);
    expect(requestBodies[1]).toMatchObject({
      kind: CashMovementKind.CASH_IN,
      amountCents: 1234,
      description: 'Change fund top-up',
      recordedByStaffMemberId: staff[0]!.id,
    });
    finishRetry?.(response(201, movement({ id: 'correction' })));
    expect(await screen.findByText(/Correction recorded once/)).toBeInTheDocument();
  });

  it('refreshes the full ledger after a successful amendment', async () => {
    const original = movement({ id: 'target-entry', amountCents: cents(10000) });
    const correction = movement({
      id: 'corrected-entry',
      amendsCashMovementId: original.id,
      amountCents: cents(8000),
      description: 'Correct float',
    });
    let ledgerRequests = 0;
    let summaryRequests = 0;
    fetchMock.mockImplementation(async (url, init) => {
      const path = new URL(String(url)).pathname;
      if (path === '/trading-day/current') return response(200, openDay);
      if (path === '/inventory/counts/staff') return response(200, staff);
      if (path === '/trading-day/current/closing-summary') {
        summaryRequests += 1;
        return response(200, {
          ...closingSummary,
          cashInCents: cents(summaryRequests === 1 ? 10000 : 8000),
          expectedCashCents: cents(summaryRequests === 1 ? 60000 : 58000),
        });
      }
      if (path === '/trading-day/current/cash-movements') {
        ledgerRequests += 1;
        return response(200, {
          businessDay: openDay,
          movements: ledgerRequests === 1 ? [original] : [correction, { ...original, supersededByCashMovementId: correction.id }],
        });
      }
      if (path === '/trading-day/cash-movements/target-entry/amendments' && init?.method === 'POST') {
        return response(201, correction);
      }
      return response(500);
    });
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole('button', { name: /Amend Add cash to drawer ₱100.00/ }));
    await user.clear(screen.getByLabelText(/^Correct amount/));
    await user.type(screen.getByLabelText(/^Correct amount/), '80.00');
    await user.click(screen.getByRole('button', { name: 'Review correction' }));
    await confirmCorrection(user);

    expect(await screen.findByText(/Correction recorded once/)).toBeInTheDocument();
    expect(ledgerRequests).toBe(2);
    expect(summaryRequests).toBe(2);
    expect(screen.getByText('₱580.00')).toBeInTheDocument();
    expect(screen.getByText(/Corrected by Entry corrected-entry to ₱80.00 Add cash to drawer/)).toBeInTheDocument();
    expect(screen.getByText(/Effective amount: ₱80.00 Add cash to drawer/)).toBeInTheDocument();
  });

  it('handles an already-superseded conflict distinctly and refreshes from the supplied correction id', async () => {
    const original = movement({ id: 'race-target' });
    const winner = movement({ id: 'race-winner', amendsCashMovementId: original.id, amountCents: cents(1100) });
    let ledgerRequests = 0;
    fetchMock.mockImplementation(async (url, init) => {
      const path = new URL(String(url)).pathname;
      if (path === '/trading-day/current') return response(200, openDay);
      if (path === '/inventory/counts/staff') return response(200, staff);
      if (path === '/trading-day/current/cash-movements') {
        ledgerRequests += 1;
        return response(200, { businessDay: openDay, movements: ledgerRequests === 1 ? [original] : [winner, { ...original, supersededByCashMovementId: winner.id }] });
      }
      if (path === '/trading-day/cash-movements/race-target/amendments' && init?.method === 'POST') {
        return response(409, { message: 'Cash movement was already superseded', supersededByCashMovementId: winner.id });
      }
      return response(500);
    });
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole('button', { name: /Amend Add cash to drawer/ }));
    await user.click(screen.getByRole('button', { name: 'Review correction' }));
    await confirmCorrection(user);

    expect(await screen.findByText(/Entry race-target was already corrected by Entry race-winner/)).toBeInTheDocument();
    expect(ledgerRequests).toBe(2);
    expect(screen.getByText(/Corrected by Entry race-winner to ₱11.00 Add cash to drawer/)).toBeInTheDocument();
  });

  it('moves to the read-only closed-day state when the day closes before amendment confirmation', async () => {
    let currentDayRequests = 0;
    fetchMock.mockImplementation(async (url, init) => {
      const path = new URL(String(url)).pathname;
      if (path === '/trading-day/current') {
        currentDayRequests += 1;
        return response(200, currentDayRequests === 1 ? openDay : noOpenDay);
      }
      if (path === '/trading-day/current/cash-movements') return response(200, { businessDay: openDay, movements: [movement()] });
      if (path === '/inventory/counts/staff') return response(200, staff);
      if (path === '/trading-day/cash-movements/movement-1/amendments' && init?.method === 'POST') {
        return response(409, { message: 'Trading day is closed' });
      }
      return response(500);
    });
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole('button', { name: /Amend Add cash to drawer/ }));
    await user.click(screen.getByRole('button', { name: 'Review correction' }));
    await confirmCorrection(user);

    expect(await screen.findByRole('heading', { name: 'No business day is open' })).toBeInTheDocument();
    expect(screen.getByText('The business day closed before confirmation. No correction was recorded. The recorded close and totals did not change. Ask the owner to reopen 31 Jul 2026 if it still needs the correction.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Amend' })).not.toBeInTheDocument();
  });

  it('returns server validation to the amendment fields with a no-write explanation', async () => {
    openPageFetch(fetchMock, [movement()]);
    fetchMock.mockImplementation(async (url, init) => {
      const path = new URL(String(url)).pathname;
      if (path === '/trading-day/current') return response(200, openDay);
      if (path === '/trading-day/current/cash-movements') return response(200, { businessDay: openDay, movements: [movement()] });
      if (path === '/inventory/counts/staff') return response(200, staff);
      if (path === '/trading-day/cash-movements/movement-1/amendments' && init?.method === 'POST') {
        return response(400, { message: ['description should not be empty'] });
      }
      return response(500);
    });
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole('button', { name: /Amend Add cash to drawer/ }));
    await user.click(screen.getByRole('button', { name: 'Review correction' }));
    await confirmCorrection(user);

    expect(await screen.findByText('No correction was recorded. Correct the highlighted fields; the ledger and totals are unchanged.')).toBeInTheDocument();
    expect(screen.getByLabelText(/^Correct description/)).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByLabelText(/^Correct description/)).toHaveFocus();
  });

  it('surfaces a missing amendment target distinctly and offers a ledger refresh', async () => {
    openPageFetch(fetchMock, [movement()]);
    fetchMock.mockImplementation(async (url, init) => {
      const path = new URL(String(url)).pathname;
      if (path === '/trading-day/current') return response(200, openDay);
      if (path === '/trading-day/current/cash-movements') return response(200, { businessDay: openDay, movements: [movement()] });
      if (path === '/inventory/counts/staff') return response(200, staff);
      if (path === '/trading-day/cash-movements/movement-1/amendments' && init?.method === 'POST') {
        return response(404, { message: 'Cash movement not found' });
      }
      return response(500);
    });
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole('button', { name: /Amend Add cash to drawer/ }));
    await user.click(screen.getByRole('button', { name: 'Review correction' }));
    await confirmCorrection(user);

    expect(await screen.findByRole('alert')).toHaveTextContent('This entry could not be found. No correction was recorded');
    expect(screen.getByRole('button', { name: 'Refresh ledger' })).toBeEnabled();
  });

  describe('when a save gets no answer', () => {
    const LOST = new TypeError('Failed to fetch');
    const FIRST_TRY_SAVED =
      'Your first try was saved, so your later change was not. Check the entry in the list. To change it, use Amend.';
    type Answer = Response | Error;
    /**
     * Each POST takes the next answer. The ledger shows what `stored` returns
     * after that many of them. The day is closed when it returns null, and the
     * ledger does not load when it returns undefined.
     */
    function answerSaves(
      answers: Array<(body: Record<string, unknown>) => Answer>,
      stored: (saves: number) => CashMovement[] | null | undefined = () => [],
    ) {
      const bodies: Array<Record<string, unknown>> = [];
      openPageFetch(fetchMock);
      const pageFetch = fetchMock.getMockImplementation()!;
      fetchMock.mockImplementation(async (url, init) => {
        const path = new URL(String(url)).pathname;
        if (init?.method === 'POST') {
          const body = JSON.parse(String(init.body)) as Record<string, unknown>;
          bodies.push(body);
          const answer = answers[bodies.length - 1]!(body);
          if (answer instanceof Error) throw answer;
          return answer;
        }
        if (path === '/trading-day/current/cash-movements') {
          const movements = stored(bodies.length);
          if (movements === undefined) return response(500);
          return response(200, {
            businessDay: movements ? openDay : noOpenDay,
            movements: movements ?? [],
          });
        }
        if (path === '/trading-day/current' && stored(bodies.length) === null) {
          return response(200, noOpenDay);
        }
        return pageFetch(url, init);
      });
      return bodies;
    }
    const lost = () => LOST;
    const refused = (status: number, body: unknown) => () => response(status, body);
    const savedDifferently = refused(409, {
      message: 'Already saved with other values',
      reason: 'ALREADY_SAVED_DIFFERENTLY',
      savedId: 'movement-1',
    });
    const record = (user: ReturnType<typeof userEvent.setup>) =>
      user.click(screen.getByRole('button', { name: 'Record entry' }));

    it('Entry_WhenTheAmountChangesAfterNoAnswer_KeepsItsId', async () => {
      const bodies = answerSaves(
        [lost, lost, () => response(201, movement())],
        (saves) => (saves === 3 ? [movement()] : []),
      );
      renderPage();
      const user = await fillRequiredFields();
      await record(user);
      expect(await screen.findByRole('alert')).toHaveTextContent(NOT_CONFIRMED);
      expect(screen.getByLabelText(/^Amount/)).toHaveValue('12.34');
      await record(user);
      await waitFor(() => expect(bodies).toHaveLength(2));
      expect(bodies[1]).toEqual(bodies[0]);
      await waitFor(() => expect(screen.getByLabelText(/^Amount/)).toBeEnabled());

      await user.type(screen.getByLabelText(/^Amount/), '{Backspace}');
      expect(screen.getByRole('alert')).toHaveTextContent(NOT_CONFIRMED);
      await record(user);
      expect(await screen.findByText(/Entry recorded/)).toBeInTheDocument();
      expect(bodies[2]).toMatchObject({
        amountCents: 1230,
        clientGeneratedId: bodies[0]!.clientGeneratedId,
      });
    });

    it('Entry_ThatWaitedTheWholeLimit_IsReportedWithoutALookUp', async () => {
      answerSaves([() => new NoAnswerError(false, true)]);
      renderPage();
      const user = await fillRequiredFields();
      const before = fetchMock.mock.calls.length;
      await record(user);
      expect(await screen.findByRole('alert')).toHaveTextContent(NOT_CONFIRMED);
      expect(fetchMock.mock.calls).toHaveLength(before + 1);
    });

    it('Entry_WhileNotConfirmed_LocksTheTypeAndAmend', async () => {
      answerSaves(
        [lost, () => response(201, movement())],
        (saves) => [movement({ id: 'other' }), ...(saves === 2 ? [movement()] : [])],
      );
      renderPage();
      const user = await fillRequiredFields();
      await record(user);
      await screen.findByRole('alert');
      expect(screen.getByRole('radio', { name: /Expense/ })).toBeDisabled();
      expect(screen.getByRole('button', { name: /^Amend/ })).toBeDisabled();
      expect(screen.getByRole('button', { name: /^Amend/ })).toHaveAccessibleDescription(
        NOT_CONFIRMED,
      );
      await record(user);
      await screen.findByText('Entry recorded. It is in today\'s ledger.');
      expect(screen.getAllByRole('button', { name: /^Amend/ })[0]).not.toHaveAccessibleDescription();
      expect(screen.getByRole('radio', { name: /Expense/ })).toBeEnabled();
      expect(screen.getAllByRole('button', { name: /^Amend/ })[0]).toBeEnabled();
    });

    it('Entry_WhenTheLedgerHasIt_CountsAsRecorded', async () => {
      let id = '';
      answerSaves(
        [(body) => ((id = String(body.clientGeneratedId)), LOST)],
        () => id
          ? [movement({ id, description: 'Test reason', recordedByStaffMemberId: null })]
          : [],
      );
      renderPage();
      const user = await fillRequiredFields();
      await record(user);
      expect(await screen.findByText(/Entry recorded/)).toBeInTheDocument();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(screen.getByLabelText(/^Amount/)).toHaveValue('');
      expect(screen.getAllByRole('row')).toHaveLength(2);
    });

    it('Entry_WhenAnEarlierTryWasSaved_SaysSoAndShowsIt', async () => {
      let tries = 0;
      const bodies = answerSaves(
        [lost, () => ((tries += 1), savedDifferently()), () => response(201, movement({ id: 'new' }))],
        () => (tries ? [movement()] : []),
      );
      renderPage();
      const user = await fillRequiredFields();
      await record(user);
      await screen.findByRole('alert');
      await user.type(screen.getByLabelText(/^Amount/), '{Backspace}');
      await record(user);
      expect(
        await screen.findByText(
          FIRST_TRY_SAVED,
        ),
      ).toBeInTheDocument();
      expect(screen.queryByText(/No entry was saved/)).not.toBeInTheDocument();
      expect(await screen.findByRole('cell', { name: '₱12.34' })).toBeInTheDocument();
      expect(screen.getByLabelText(/^Amount/)).toHaveValue('');

      await user.type(screen.getByLabelText(/^Amount/), '5');
      await user.type(screen.getByLabelText(/^Reason/), 'Next');
      await record(user);
      await waitFor(() => expect(bodies).toHaveLength(3));
      expect(bodies[2]!.clientGeneratedId).not.toBe(bodies[0]!.clientGeneratedId);
    });

    it('Entry_WhenTheIdWasUsedElsewhere_KeepsTheFormAndTakesANewId', async () => {
      const bodies = answerSaves([
        refused(409, { message: 'Try this save again.', reason: 'ALREADY_SAVED_DIFFERENTLY' }),
        () => response(201, movement()),
      ]);
      renderPage();
      const user = await fillRequiredFields();
      await record(user);
      expect(await screen.findByRole('alert')).toHaveTextContent('Try this save again.');
      expect(screen.getByLabelText(/^Amount/)).toHaveValue('12.34');
      await record(user);
      await waitFor(() => expect(bodies).toHaveLength(2));
      expect(bodies[1]!.clientGeneratedId).not.toBe(bodies[0]!.clientGeneratedId);
    });

    it.each([
      ['Alone', [], false],
      ['AfterNoAnswer', [lost], true],
    ])('Entry_Refused%s_UsesTheRightId', async (_when, before, isSame) => {
      const bodies = answerSaves([
        ...before,
        refused(400, { message: ['amountCents must be positive'] }),
        () => response(201, movement()),
      ]);
      renderPage();
      const user = await fillRequiredFields();
      for (let count = 1; count <= before.length + 1; count += 1) {
        await record(user);
        await waitFor(() => expect(bodies).toHaveLength(count));
        await waitFor(() => expect(screen.getByLabelText(/^Amount/)).toBeEnabled());
      }
      expect(screen.getByLabelText(/^Amount/)).toHaveAttribute('aria-invalid', 'true');
      expect(screen.queryAllByText(NOT_CONFIRMED)).toHaveLength(isSame ? 1 : 0);
      await record(user);
      await waitFor(() => expect(bodies).toHaveLength(before.length + 2));
      const [last, previous] = [bodies.at(-1)!, bodies.at(-2)!];
      expect(last.clientGeneratedId === previous.clientGeneratedId).toBe(isSame);
    });

    async function reviewAndConfirm(user: User) {
      await user.click(screen.getByRole('button', { name: 'Review correction' }));
      await confirmCorrection(user);
    }
    async function amendTo(value: string) {
      const user = userEvent.setup();
      renderPage();
      await user.click(await screen.findByRole('button', { name: /^Amend Add cash to drawer/ }));
      await user.clear(screen.getByLabelText(/^Correct amount/));
      await user.type(screen.getByLabelText(/^Correct amount/), value);
      await reviewAndConfirm(user);
      return user;
    }

    it('Correction_WhenTheValuesChangeAfterNoAnswer_KeepsItsId', async () => {
      const bodies = answerSaves(
        [lost, () => response(201, movement({ id: 'fixed' }))],
        (saves) => [movement({ id: saves === 2 ? 'fixed' : 'movement-1' })],
      );
      const user = await amendTo('20');
      expect(await screen.findByRole('alert')).toHaveTextContent(CORRECTION_NOT_CONFIRMED);
      expect(screen.queryByText(/Nothing has been recorded/)).not.toBeInTheDocument();
      expect(screen.queryByText(/record nothing/)).not.toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'Edit corrected values' }));
      expect(screen.getByRole('alert')).toHaveTextContent(
        notConfirmed('Review correction and then Confirm correction'),
      );
      // At the top of the form, which is where the page goes.
      expect(
        screen.getByRole('alert').compareDocumentPosition(
          screen.getByLabelText(/^Correct amount/),
        ),
      ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
      expect(screen.queryByText(/record nothing/)).not.toBeInTheDocument();
      expect(screen.getByRole('radio', { name: /Expense/ })).toBeDisabled();
      expect(screen.getByRole('button', { name: /^Amend/ })).toBeDisabled();
      await user.type(screen.getByLabelText(/^Correct amount/), '5');
      await reviewAndConfirm(user);
      expect(await screen.findByText(/Correction recorded once/)).toBeInTheDocument();
      expect(bodies[1]).toMatchObject({
        amountCents: 20500,
        clientGeneratedId: bodies[0]!.clientGeneratedId,
      });
    });

    it('Correction_CancelledAfterNoAnswer_SaysItCouldBeSaved', async () => {
      const bodies = answerSaves([lost, lost], () => [movement()]);
      const user = await amendTo('20');
      await screen.findByRole('alert');
      await user.click(screen.getByRole('button', { name: 'Cancel' }));
      expect(await screen.findByRole('alert')).toHaveTextContent(
        'We could not confirm the correction. Check the list before you correct this entry again.',
      );
      expect(screen.queryByText(/Nothing was recorded/)).not.toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: /^Amend Add cash to drawer/ }));
      await reviewAndConfirm(user);
      await waitFor(() => expect(bodies).toHaveLength(2));
      expect(bodies[1]!.clientGeneratedId).not.toBe(bodies[0]!.clientGeneratedId);
    });

    it('Correction_WhenTheLedgerHasIt_CountsAsRecorded', async () => {
      let id = '';
      answerSaves(
        [(body) => ((id = String(body.clientGeneratedId)), LOST)],
        () => id
          ? [
              movement({
                id,
                amountCents: cents(2000),
                amendsCashMovementId: 'movement-1',
                recordedByStaffMemberId: null,
              }),
              movement({ supersededByCashMovementId: id }),
            ]
          : [movement()],
      );
      await amendTo('20');
      expect(await screen.findByText(/Correction recorded once/)).toBeInTheDocument();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    it('Correction_WhenAnEarlierTryWasSaved_SaysSo', async () => {
      answerSaves([lost, savedDifferently], () => [movement()]);
      const user = await amendTo('20');
      await screen.findByRole('alert');
      await user.click(screen.getByRole('button', { name: 'Edit corrected values' }));
      await user.type(screen.getByLabelText(/^Correct amount/), '5');
      await reviewAndConfirm(user);
      expect(
        await screen.findByText(
          FIRST_TRY_SAVED,
        ),
      ).toBeInTheDocument();
      expect(screen.queryByText(/No correction was recorded/)).not.toBeInTheDocument();
      expect(screen.getByRole('heading', { name: 'Record an entry' })).toBeInTheDocument();
    });

    it.each(['Entry', 'Correction'])('%s_WhenTheLedgerHasOtherValues_SaysSo', async (what) => {
      let id = '';
      answerSaves(
        [lost, (body) => ((id = String(body.clientGeneratedId)), LOST)],
        () => (id ? [movement({ id, amountCents: cents(9900) })] : [movement()]),
      );
      if (what === 'Entry') {
        renderPage();
        const user = await fillRequiredFields();
        await record(user);
        await screen.findByRole('alert');
        await record(user);
      } else {
        const user = await amendTo('20');
        await screen.findByRole('alert');
        await confirmCorrection(user);
      }
      expect(
        await screen.findByText(
          FIRST_TRY_SAVED,
        ),
      ).toBeInTheDocument();
    });

    it('Correction_WhenTheIdWasUsedElsewhere_TakesANewId', async () => {
      const bodies = answerSaves(
        [
          refused(409, { message: 'Try this save again.', reason: 'ALREADY_SAVED_DIFFERENTLY' }),
          () => response(201, movement({ id: 'fixed' })),
        ],
        () => [movement()],
      );
      const user = await amendTo('20');
      expect(await screen.findByRole('alert')).toHaveTextContent('Try this save again.');
      await confirmCorrection(user);
      await waitFor(() => expect(bodies).toHaveLength(2));
      expect(bodies[1]!.clientGeneratedId).not.toBe(bodies[0]!.clientGeneratedId);
    });

    it('Correction_RefusedAfterNoAnswer_KeepsItsIdAndSaysItIsNotKnown', async () => {
      const bodies = answerSaves(
        [
          lost,
          refused(400, { message: ['description should not be empty'] }),
          () => response(201, movement({ id: 'fixed' })),
        ],
        () => [movement()],
      );
      const user = await amendTo('20');
      await screen.findByRole('alert');
      await confirmCorrection(user);
      expect(await screen.findByLabelText(/^Correct description/)).toHaveAttribute(
        'aria-invalid',
        'true',
      );
      expect(screen.getByText(
        notConfirmed('Review correction and then Confirm correction'),
      )).toBeInTheDocument();
      expect(screen.queryByText(/No correction was recorded/)).not.toBeInTheDocument();
      await reviewAndConfirm(user);
      await waitFor(() => expect(bodies).toHaveLength(3));
      expect(bodies[2]!.clientGeneratedId).toBe(bodies[0]!.clientGeneratedId);
    });

    it.each([
      ['amount', { amountCents: cents(1243) }],
      ['description', { description: 'Other reason' }],
      ['type', { kind: CashMovementKind.CASH_OUT }],
      ['name', { recordedByStaffMemberId: staff[0]!.id }],
    ])('Entry_WhenOnlyTheStored%sDiffers_IsNotCalledRecorded', async (_what, other) => {
      let id = '';
      answerSaves(
        [(body) => ((id = String(body.clientGeneratedId)), LOST)],
        () => id
          ? [movement({
              id,
              description: 'Test reason',
              recordedByStaffMemberId: null,
              ...other,
            })]
          : [],
      );
      renderPage();
      const user = await fillRequiredFields();
      await record(user);
      expect(await screen.findByRole('alert')).toHaveTextContent(FIRST_TRY_SAVED);
      expect(screen.queryByText(/Entry recorded/)).not.toBeInTheDocument();
    });

    it.each(['Entry', 'Correction'])('%s_WhenTheDayIsFull_LeavesNoReminder', async (kind) => {
      const message =
        'Not saved. The money out of the drawer on one day can be at most ₱10,000,000.00.';
      answerSaves(
        [lost, refused(409, { message, reason: 'DAY_TOTAL_TOO_LARGE' })],
        () => [movement()],
      );
      let user: ReturnType<typeof userEvent.setup>;
      const isEntry = kind === 'Entry';
      if (isEntry) {
        renderPage();
        user = await fillRequiredFields();
        await record(user);
      } else {
        user = await amendTo('20');
      }
      expect(await screen.findByText(/could not confirm/)).toBeInTheDocument();
      await (isEntry ? record(user) : confirmCorrection(user));
      expect(await screen.findByText(message)).toBeInTheDocument();
      expect(screen.queryByText(/could not confirm/)).not.toBeInTheDocument();
    });

    it('Entry_WhenARepeatFailsToo_SaysSoAgain', async () => {
      let fail: (error: Error) => void = () => undefined;
      openPageFetch(fetchMock);
      const pageFetch = fetchMock.getMockImplementation()!;
      fetchMock.mockImplementation((url, init) =>
        init?.method === 'POST'
          ? new Promise<Response>((_, reject) => (fail = reject))
          : pageFetch(url, init),
      );
      renderPage();
      const user = await fillRequiredFields();
      await record(user);
      fail(LOST);
      const first = await screen.findByRole('alert');
      await record(user);
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      fail(LOST);
      const second = await screen.findByRole('alert');
      expect(second).toHaveTextContent(NOT_CONFIRMED);
      expect(second).not.toBe(first);
    });

    const savedBeforeClose = (amount: string) =>
      `${amount} was saved in 31 Jul 2026, before that day closed. Do not record it again. Ask the owner to check 31 Jul 2026.`;
    const FIRST_TRY_BEFORE_CLOSE =
      'Your first try was saved in 31 Jul 2026, before that day closed. Your later change was not saved. Do not record it again. Ask the owner to check 31 Jul 2026.';

    describe.each([
      ['TheDayClosed', null],
      ['AnotherDayIsOpen', [movement({ id: 'next-day', description: 'Next day' })]],
    ])('When%s', (_when, after) => {
      const stored = (saves: number) => (saves > 1 ? after : [movement({ id: 'other' })]);
      /** After the page has loaded the day again. */
      async function expectOnly(text: string) {
        await screen.findByText(after ? 'Next day' : 'No business day is open');
        expect(screen.getByText(/ was saved in /)).toHaveTextContent(text);
        expect(screen.queryAllByRole('row')).toHaveLength(after ? 2 : 0);
        expect(screen.queryByText(/recorded\. |recorded once|^Saved\.|No entry was saved/)).toBeNull();
        expect(screen.queryByText(FIRST_TRY_SAVED)).toBeNull();
      }

      it.each([
        ['Saved', () => response(201, movement()), savedBeforeClose('₱12.34')],
        ['SavedDifferently', savedDifferently, FIRST_TRY_BEFORE_CLOSE],
      ])('Entry_%s_SendsStaffToTheOwner', async (_how, answer, text) => {
        answerSaves([lost, answer], stored);
        renderPage();
        const user = await fillRequiredFields();
        await record(user);
        await screen.findByRole('alert');
        await record(user);
        await expectOnly(text);
      });

      it.each([
        [
          'Saved',
          () => response(201, movement({ id: 'fixed', amountCents: cents(2_000) })),
          savedBeforeClose('₱20.00'),
        ],
        ['SavedDifferently', savedDifferently, FIRST_TRY_BEFORE_CLOSE],
      ])('Correction_%s_SendsStaffToTheOwner', async (_how, answer, text) => {
        answerSaves([lost, answer], stored);
        const user = await amendTo('20');
        await screen.findByRole('alert');
        await confirmCorrection(user);
        await expectOnly(text);
      });

      it.each([
        [
          'Saved',
          () =>
            response(
              201,
              movement({
                kind: CashMovementKind.EXPENSE,
                category: 'Supplies',
                amountCents: cents(5_000),
              }),
            ),
          savedBeforeClose('₱50.00'),
        ],
        ['SavedDifferently', savedDifferently, FIRST_TRY_BEFORE_CLOSE],
      ])('Expense_%s_SendsStaffToTheOwner', async (_how, answer, text) => {
        answerSaves([lost, answer], stored);
        const user = await saveSupplies();
        await screen.findByText(notConfirmed('Save Supplies'));
        await user.click(screen.getByRole('button', { name: 'Save Supplies' }));
        await expectOnly(text);
      });

      it.each([
        ['Saved', () => response(201, swap()), savedBeforeClose('₱500.00')],
        ['SavedDifferently', savedDifferently, FIRST_TRY_BEFORE_CLOSE],
      ])('Swap_%s_SendsStaffToTheOwner', async (_how, answer, text) => {
        answerSaves([lost, answer], stored);
        const user = await saveSwap();
        await screen.findByText(notConfirmed('Save swap'));
        await user.click(screen.getByRole('button', { name: 'Save swap' }));
        await expectOnly(text);
      });

      it('SwapCorrection_Saved_SendsStaffToTheOwner', async () => {
        const fixed = swap({ id: 'fixed', amountCents: cents(30_000) });
        answerSaves([lost, () => response(201, fixed)], (saves) =>
          saves > 1 ? after : [swap()],
        );
        const user = await correctSwap();
        await screen.findByText(notConfirmed('Save correction'));
        await press(user, 'Save correction');
        await expectOnly(savedBeforeClose('₱300.00'));
      });
    });

    it('Swap_WhenTheLedgerHasIt_CountsAsSaved', async () => {
      let id = '';
      const bodies = answerSaves(
        [
          (body) => {
            id = String(body.clientGeneratedId);
            return LOST;
          },
        ],
        () => (id ? [swap({ id, recordedByStaffMemberId: bodies[0]!.recordedByStaffMemberId as string | null })] : []),
      );
      await saveSwap();
      expect(await screen.findByText('Saved.')).toBeInTheDocument();
      expect(screen.queryByText(/could not confirm/)).not.toBeInTheDocument();
    });

    it('Swap_WhenTheLedgerHasOtherValues_SaysTheFirstTryWasSaved', async () => {
      let id = '';
      const bodies = answerSaves(
        [
          () => LOST,
          (body) => {
            id = String(body.clientGeneratedId);
            return LOST;
          },
        ],
        () => (id ? [swap({ id })] : []),
      );
      const user = await saveSwap();
      await screen.findByText(notConfirmed('Save swap'));
      await chooseType(user, /^Customer sent GCash/);
      await user.click(screen.getByRole('button', { name: 'Save swap' }));
      expect(await screen.findByText('Your first try was saved.')).toBeInTheDocument();
      expect(bodies[1]!.clientGeneratedId).toBe(bodies[0]!.clientGeneratedId);
    });

    it.each([
      ['TheValues', { message: ['amountCents must be positive'] }],
      ['AnUnknownField', { message: ['property purpose should not exist'] }],
    ])('Swap_WhenARepeatIsRefusedFor%s_IsStillNotKnown', async (_what, body) => {
      const bodies = answerSaves([lost, refused(400, body), refused(400, body)]);
      const user = await saveSwap();
      await screen.findByText(notConfirmed('Save swap'));
      await user.click(screen.getByRole('button', { name: 'Save swap' }));
      expect(
        await screen.findByText(
          'We could not confirm that this was saved. Check the values and the name of who recorded it, then save again: it will not be saved twice.',
        ),
      ).toBeInTheDocument();
      expect(screen.queryByText(/Not saved/)).not.toBeInTheDocument();
      expect(screen.getByRole('radio', { name: /^Expense/ })).toBeDisabled();
      await user.click(screen.getByRole('button', { name: 'Save swap' }));
      await waitFor(() => expect(bodies).toHaveLength(3));
      expect(bodies[2]!.clientGeneratedId).toBe(bodies[0]!.clientGeneratedId);
    });

    it('SwapCorrection_CancelledAfterNoAnswer_SaysToCheckTheList', async () => {
      answerSaves([lost], () => [swap()]);
      const user = await correctSwap();
      await screen.findByText(notConfirmed('Save correction'));
      await user.click(screen.getByRole('button', { name: 'Cancel' }));
      expect(screen.getByRole('alert')).toHaveTextContent(
        'We could not confirm the correction. Check the list before you correct this entry again.',
      );
    });

    describe('when the ledger does not load after a repeat', () => {
      function answerOnceWithoutLedger() {
        let failed = false;
        answerSaves([lost, () => response(201, movement({ id: 'saved' }))], (saves) => {
          if (saves < 2 || failed) return [movement({ id: 'other' })];
          failed = true;
          return undefined;
        });
      }

      it('Entry_CountsAsRecorded', async () => {
        answerOnceWithoutLedger();
        renderPage();
        const user = await fillRequiredFields();
        await record(user);
        await screen.findByRole('alert');
        await record(user);
        expect(await screen.findByText(/Entry recorded/)).toHaveTextContent(
          'The ledger could not be loaded again, so it may not show this entry yet.',
        );
        expect(screen.queryByText(/before that day closed/)).not.toBeInTheDocument();
      });

      it('Correction_CountsAsRecorded', async () => {
        answerOnceWithoutLedger();
        const user = await amendTo('20');
        await screen.findByRole('alert');
        await confirmCorrection(user);
        expect(await screen.findByText(/Correction recorded once/)).toBeInTheDocument();
        expect(screen.queryByText(/before that day closed/)).not.toBeInTheDocument();
      });
    });

    describe('when the page is opened again', () => {
      const LEFT_ENTRY =
        'An earlier entry may not be saved. Check the list before you record it again.';
      const LEFT_CORRECTION =
        'An earlier correction may not be saved. Check the list before you correct the entry again.';
      const MARK = 'ucm.unconfirmed-save.v1.cash';

      it.each([
        ['Entry', LEFT_ENTRY],
        ['Expense', LEFT_ENTRY],
        ['Correction', LEFT_CORRECTION],
      ])('%s_WithoutAnAnswer_IsMentionedUntilDismissed', async (what, text) => {
        answerSaves([lost], () => [movement()]);
        if (what === 'Correction') await amendTo('20');
        else if (what === 'Expense') await saveSupplies();
        else {
          renderPage();
          await record(await fillRequiredFields());
        }
        await screen.findByText(/could not confirm/);
        // The kind of entry and the day, and nothing of what was typed.
        expect({ ...window.sessionStorage }).toEqual({
          [MARK]: `${what === 'Correction' ? 'correction' : 'entry'} ${openDay.openedAt}`,
        });

        cleanup();
        renderPage();
        expect(await screen.findByRole('alert')).toHaveTextContent(text);
        await userEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();

        cleanup();
        renderPage();
        await screen.findByRole('heading', { name: 'Record an entry' });
        expect(screen.queryByText(text)).not.toBeInTheDocument();
      });

      it.each([
        ['Entry_OfTheDayBefore', 'entry 2026-07-30T00:00:00.000Z',
          'An entry from an earlier day may not be saved. Do not record it again. Ask the owner to check that day.'],
        ['Correction_OfTheDayBefore', 'correction 2026-07-30T00:00:00.000Z',
          'A correction from an earlier day may not be saved. Ask the owner to check that day.'],
        ['Entry_WithoutADay', 'entry',
          'An entry from an earlier day may not be saved. Do not record it again. Ask the owner to check that day.'],
      ])('%s_SendsStaffToTheOwnerUntilDismissed', async (_what, mark, text) => {
        window.sessionStorage.setItem(MARK, mark);
        answerSaves([]);
        renderPage();
        expect(await screen.findByRole('alert')).toHaveTextContent(text);
        await userEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
        expect(window.sessionStorage).toHaveLength(0);
      });

      it.each([
        ['EntryOfThisDay', `entry ${openDay.openedAt}`, LEFT_ENTRY],
        ['EntryOfALaterDay', 'entry 2026-08-01T00:00:00.000Z',
          'An entry from another day may not be saved. Do not record it again. Ask the owner to check that day.'],
        ['CorrectionOfALaterDay', 'correction 2026-08-01T00:00:00.000Z',
          'A correction from another day may not be saved. Ask the owner to check that day.'],
      ])('ReopenedDay_With%s_IsMentionedAndTheDayStaysNamed', async (_what, mark, text) => {
        window.sessionStorage.setItem(MARK, mark);
        answerSaves([]);
        const pageFetch = fetchMock.getMockImplementation()!;
        const reopening = {
          id: 'reopening',
          reopenedByName: 'Ana',
          reason: 'Missed expense',
          reopenedAt: '2026-08-01T14:00:00.000Z',
        };
        fetchMock.mockImplementation(async (url, init) =>
          new URL(String(url)).pathname === '/trading-day/current'
            ? response(200, { ...openDay, reopening })
            : pageFetch(url, init),
        );
        render(
          <SignedInAs staffMemberId={null}>
            <MemoryRouter initialEntries={['/pos/cash']}>
              <Routes>
                <Route path="/pos" element={<StaffWorkspaceLayout />}>
                  <Route path="cash" element={<CashAndExpensesPage />} />
                </Route>
              </Routes>
            </MemoryRouter>
          </SignedInAs>,
        );
        expect(await screen.findByRole('alert')).toHaveTextContent(text);
        // The list answers with the day alone, without its reopening.
        await screen.findByRole('heading', { name: 'Record an entry' });
        expect(screen.getByText(/31 July 2026 is open again/)).toBeInTheDocument();
      });

      it('AnotherEntry_DoesNotClearTheReminder', async () => {
        window.sessionStorage.setItem(MARK, `entry ${openDay.openedAt}`);
        answerSaves([() => response(201, movement())]);
        renderPage();
        await record(await fillRequiredFields());
        await screen.findByText(/Entry recorded/);
        expect(screen.getByText(LEFT_ENTRY)).toBeInTheDocument();
        expect(window.sessionStorage).toHaveLength(1);
      });

      it('SavedEntry_IsNotMentioned', async () => {
        answerSaves([() => response(201, movement())]);
        renderPage();
        await record(await fillRequiredFields());
        await screen.findByText(/Entry recorded/);
        expect(window.sessionStorage).toHaveLength(0);
      });

      it('ClosedDay_SendsStaffToTheOwner', async () => {
        window.sessionStorage.setItem(MARK, `entry ${openDay.openedAt}`);
        answerSaves([], () => null);
        renderPage();
        expect(
          await screen.findByText(
            'Your last entry may not be saved, and the day is closed now. Ask the owner to check that day.',
          ),
        ).toBeInTheDocument();
      });

      it('BlockedStorage_DoesNotBreakThePage', async () => {
        for (const method of ['getItem', 'setItem', 'removeItem'] as const) {
          vi.spyOn(Storage.prototype, method).mockImplementation(() => {
            throw new DOMException('Blocked', 'SecurityError');
          });
        }
        answerSaves([lost]);
        renderPage();
        await record(await fillRequiredFields());
        expect(await screen.findByRole('alert')).toHaveTextContent(NOT_CONFIRMED);
      });
    });

    it('CorrectionForm_AfterNoAnswer_ShowsItsMessage', async () => {
      const scrollIntoView = vi.fn();
      Element.prototype.scrollIntoView = scrollIntoView;
      answerSaves([lost], () => [movement()]);
      const user = await amendTo('20');
      await screen.findByRole('alert');
      expect(scrollIntoView.mock.contexts.at(-1)).toContainElement(
        screen.getByRole('button', { name: 'Confirm correction' }),
      );
      await user.click(screen.getByRole('button', { name: 'Edit corrected values' }));
      expect(scrollIntoView.mock.contexts.at(-1)).toBe(screen.getByRole('alert'));
      Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
    });

    const swap = (values: Partial<CashMovement> = {}) =>
      movement({
        id: 'swap-entry',
        purpose: CashMovementPurpose.GCASH_SENT,
        amountCents: cents(50_000),
        description: '',
        ...values,
      });

    async function saveSwap() {
      const user = userEvent.setup();
      renderPage();
      await chooseType(user, /^GCash swap/);
      await chooseType(user, /^Customer gave cash/);
      await user.type(screen.getByLabelText(/^Amount/), '500');
      await user.click(screen.getByRole('button', { name: 'Save swap' }));
      return user;
    }

    /** A button of a view that just opened does nothing for a moment. */
    async function press(user: User, name: string) {
      const button = screen.getByRole('button', { name });
      await waitFor(() => expect(button).not.toHaveAttribute('aria-disabled', 'true'));
      await user.click(button);
    }

    async function correctSwap() {
      const user = userEvent.setup();
      renderPage();
      await user.click(await screen.findByRole('button', { name: /^Amend GCash/ }));
      const amount = screen.getByLabelText(/^Amount/);
      await user.clear(amount);
      await user.type(amount, '300');
      await user.click(screen.getByRole('button', { name: 'Check correction' }));
      await press(user, 'Save correction');
      return user;
    }

    async function saveSupplies() {
      const user = userEvent.setup();
      renderPage();
      await chooseType(user, /^Expense/);
      await chooseType(user, /^Supplies$/);
      await user.type(screen.getByLabelText(/^Amount in pesos/), '50');
      await user.click(screen.getByRole('button', { name: 'Save Supplies' }));
      return user;
    }

    it('Expense_WhenTheLedgerHasIt_CountsAsSaved', async () => {
      let id = '';
      answerSaves(
        [(body) => ((id = String(body.clientGeneratedId)), LOST)],
        () => id
          ? [movement({
              id,
              kind: CashMovementKind.EXPENSE,
              amountCents: cents(5000),
              description: '',
              category: 'Supplies',
              expenseCategoryId: 'supplies',
              recordedByStaffMemberId: null,
            })]
          : [],
      );
      await saveSupplies();
      expect(await screen.findByText('Saved.')).toBeInTheDocument();
      expect(screen.queryByText(/could not confirm/)).not.toBeInTheDocument();
      expect(screen.getByRole('radio', { name: /^Add cash to drawer/ })).toBeEnabled();
    });

    describe('leaving the page', () => {
      const leave = () => fireEvent.click(screen.getByRole('link', { name: 'Take Order' }));
      const question =
        'This entry may not be saved yet. If you leave, check the list before you record it again. Leave this page?';

      it('Entry_WhileNotConfirmed_IsQuestioned', async () => {
        const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
        answerSaves(
          [lost, () => response(201, movement())],
          (saves) => (saves === 2 ? [movement()] : []),
        );
        renderPage();
        const user = await fillRequiredFields();
        leave();
        expect(confirm).not.toHaveBeenCalled();

        await record(user);
        await screen.findByRole('alert');
        leave();
        expect(confirm).toHaveBeenCalledExactlyOnceWith(question);
        expect(screen.getByLabelText(/^Amount/)).toHaveValue('12.34');

        await record(user);
        await screen.findByText(/Entry recorded/);
        leave();
        expect(confirm).toHaveBeenCalledTimes(1);
      });

      it.each(['Entry', 'Correction'])('%s_WhileTheFirstSaveRuns_IsQuestioned', async (what) => {
        const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
        let answer: (reply: Response) => void = () => undefined;
        answerSaves([], () => [movement()]);
        const pageFetch = fetchMock.getMockImplementation()!;
        fetchMock.mockImplementation((url, init) =>
          init?.method === 'POST'
            ? new Promise<Response>((resolve) => (answer = resolve))
            : pageFetch(url, init),
        );
        if (what === 'Entry') {
          renderPage();
          await record(await fillRequiredFields());
        } else await amendTo('20');
        leave();
        expect(confirm).toHaveBeenCalledExactlyOnceWith(question);

        answer(response(201, movement({ id: 'saved' })));
        await screen.findByText(/recorded(\. It is now| once)/);
        leave();
        expect(confirm).toHaveBeenCalledTimes(1);
        const unload = new Event('beforeunload', { cancelable: true });
        window.dispatchEvent(unload);
        expect(unload.defaultPrevented).toBe(false);
      });

      it('Expense_WhileNotConfirmed_IsQuestioned', async () => {
        const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
        answerSaves([lost]);
        await saveSupplies();
        await screen.findByText(/could not confirm/);
        leave();
        expect(confirm).toHaveBeenCalledExactlyOnceWith(question);
      });

      async function signOut(user: ReturnType<typeof userEvent.setup>) {
        await user.click(screen.getByRole('button', { name: 'Sign out' }));
        const dialog = screen.getByRole('dialog', { name: 'Sign out of this session?' });
        await user.click(within(dialog).getByRole('button', { name: 'Sign out' }));
        return dialog;
      }

      it('SignOut_WhileNotConfirmed_IsQuestioned', async () => {
        const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
        answerSaves([lost]);
        renderPage();
        const user = await fillRequiredFields();
        await record(user);
        await screen.findByText(NOT_CONFIRMED);
        const dialog = await signOut(user);
        expect(confirm).toHaveBeenCalledExactlyOnceWith(
          'A cash entry may not be saved. The reminder goes away when you sign out, so check this first or tell the owner. Sign out?',
        );
        expect(auth.logout).not.toHaveBeenCalled();
        expect(screen.getByLabelText(/^Amount/)).toHaveValue('12.34');

        confirm.mockReturnValue(true);
        await user.click(within(dialog).getByRole('button', { name: 'Sign out' }));
        await waitFor(() => expect(auth.logout).toHaveBeenCalledOnce());
      });

      it('SignOut_WithRemindersOfOtherPages_NamesThemAll', async () => {
        const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
        for (const kind of ['payment', 'order']) {
          window.sessionStorage.setItem(`ucm.unconfirmed-save.v1.${kind}`, kind);
        }
        answerSaves([lost]);
        renderPage();
        const user = await fillRequiredFields();
        await record(user);
        await screen.findByText(NOT_CONFIRMED);
        await signOut(user);
        expect(confirm).toHaveBeenCalledExactlyOnceWith(
          'A payment may already be saved. A change to an order may not be saved. A cash entry may not be saved. The reminder goes away when you sign out, so check this first or tell the owner. Sign out?',
        );
      });

      it('SignOut_WhenNothingWaits_IsNotQuestioned', async () => {
        const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
        answerSaves([]);
        renderPage();
        await signOut(await fillRequiredFields());
        expect(auth.logout).toHaveBeenCalledOnce();
        expect(confirm).not.toHaveBeenCalled();
      });
    });

    it('CorrectionMessage_WhenTheTypeIsExpense_IsStillShown', async () => {
      answerSaves([], () => [movement()]);
      const user = userEvent.setup();
      renderPage();
      await user.click(await screen.findByRole('radio', { name: /Expense/ }));
      await user.click(screen.getByRole('button', { name: /^Amend Add cash to drawer/ }));
      await user.click(screen.getByRole('button', { name: 'Cancel, record nothing' }));
      expect(
        await screen.findByText('Correction cancelled. Nothing was recorded.'),
      ).toBeInTheDocument();
    });
  });

  it('defaults Recorded by to the signed-in staff member', async () => {
    openPageFetch(fetchMock);

    renderPage(staff[1]!.id);
    await chooseType(userEvent.setup());

    expect(screen.getByLabelText(/^Recorded by/)).toHaveValue(
      staff[1]!.id,
    );
  });

  it('leaves Recorded by empty when the signed-in user has no roster member', async () => {
    openPageFetch(fetchMock);

    renderPage(null);
    await chooseType(userEvent.setup());

    expect(screen.getByLabelText(/^Recorded by/)).toHaveValue('');
  });

  it('explains the no-open-day state and offers no entry form', async () => {
    fetchMock.mockImplementation(async (url) => {
      const path = new URL(String(url)).pathname;
      if (path === '/trading-day/current') return response(200, noOpenDay);
      return response(500);
    });

    renderPage();

    expect(await screen.findByRole('heading', { name: 'No business day is open' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open business day' })).toHaveAttribute('href', '/pos/open');
    expect(screen.queryByRole('button', { name: 'Record entry' })).not.toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('cash amount parsing', () => {
  it.each([
    ['0.01', 1],
    ['0.1', 10],
    ['12.34', 1234],
    ['19.99', 1999],
    // The form says the limit.
    ['1000000.01', 100_000_001],
  ])('converts %s pesos to exact integer cents', (value, expected) => {
    expect(parseCashAmount(value)).toBe(expected);
  });

  it.each(['', 'words', '0', '-1', '12.345', '99999999999999999'])('rejects invalid amount %s without rounding', (value) => {
    expect(parseCashAmount(value)).toBeNull();
  });
});
