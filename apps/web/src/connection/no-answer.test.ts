import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sessionFetch } from '../auth/session-fetch';
import * as auth from '../auth/api';
import * as cashier from '../cashier/api';
import * as catalog from '../catalog/api';
import * as compensation from '../compensation/api';
import * as dashboard from '../dashboard/api';
import * as drawerSalary from '../drawer-salary/api';
import * as expenses from '../expenses/api';
import * as gcash from '../gcash/api';
import * as inventory from '../inventory/api';
import * as journal from '../journal/api';
import * as orders from '../orders/api';
import * as recipes from '../recipes/api';
import * as scheduling from '../scheduling/api';
import * as staff from '../staff/api';
import * as tradingDay from '../trading-day/api';

const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => {
  vi.useFakeTimers();
  window.localStorage.clear();
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function json(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    headers: { 'Content-Type': 'application/json' },
  });
}

/** An answer that begins, and never ends. */
function halfAnswer(): Response {
  return new Response(
    new ReadableStream({
      start: (body) => body.enqueue(new TextEncoder().encode('{"user":')),
    }),
    { headers: { 'Content-Type': 'application/json' } },
  );
}

function answerAfter(ms: number, answer: Response) {
  fetchMock.mockImplementation(
    () => new Promise((resolve) => setTimeout(() => resolve(answer), ms)),
  );
}

/** What is known about a request without waiting for it. */
function watch(request: Promise<unknown>) {
  const seen = { state: 'waiting' };
  request.then(
    () => (seen.state = 'answered'),
    () => (seen.state = 'gave up'),
  );
  return seen;
}

type Send = () => Promise<unknown>;
// Only the IDs matter here. The rest of each input is not looked at.
const save = <Input>(input: object) => input as Input;
const withId = { clientGeneratedId: 'save-1' };
const step = { requestId: 'step-1' };

const LIMITED: [string, Send][] = [
  ['reading', () => tradingDay.getCurrentBusinessDay()],
  ['starting an order', () => orders.createOrder(save({ ...withId, ...step }))],
  ['adding to an order', () => orders.addOrderLine('order-1', save(step))],
  ['one more', () => orders.incrementOrderLine('order-1', 'line-1', save(step))],
  ['one less', () => orders.decrementOrderLine('order-1', 'line-1', save(step))],
  ['paying', () => orders.completeOrder('order-1', save({ completionId: 'pay-1' }))],
  ['voiding', () => orders.voidOrder('order-1', save(withId))],
  ['changing an order', () => orders.updateOrder('order-1', save({}))],
  ['changing a line', () => orders.updateOrderLine('order-1', 'line-1', save({}))],
  ['removing a line', () => orders.removeOrderLine('order-1', 'line-1')],
  ['handing over change', () => orders.settleOrderChange('order-1')],
  ['opening the day', () => tradingDay.openBusinessDay(save({}))],
  ['closing the day', () => tradingDay.closeBusinessDay(save(withId))],
  ['cash in or out', () => tradingDay.recordCashMovement(save(withId))],
  ['correcting cash', () => tradingDay.amendCashMovement('cash-1', save(withId))],
  ['an expense', () => expenses.saveExpense(save(withId))],
  ['a new expense button', () => expenses.createExpenseCategory(save(withId))],
  ['an expense button', () => expenses.updateExpenseCategory('button-1', save({}))],
  ['the order of buttons', () => expenses.orderExpenseCategories(['button-1'])],
  ['a stock count', () => inventory.submitStockCount(save(withId))],
  ['a stock movement', () => inventory.createStockMovement(save(withId))],
  ['correcting stock', () => inventory.correctStockMovement('move-1', save(withId))],
  ['the expected cups', () => inventory.getExpectedAmounts(save({}))],
  ['a recipe', () => recipes.saveRecipe('product-1', save(withId))],
  ['confirming salary', () => drawerSalary.confirmDrawerSalary('cash-1', save(withId))],
  ['answering about salary', () => drawerSalary.answerDrawerSalary('cash-1', save({}))],
  ['a withdrawal with an ID', () => journal.createJournalWithdrawal('ledger-1', save(withId))],
  ['a suggestion', () => gcash.updateJournalSuggestion('ledger-1', save({}))],
  ['availability', () => catalog.updateProductAvailability('product-1', false)],
  ['choosing a cashier', () => cashier.selectActiveCashier('till-1', 'staff-1')],
  ['clearing the cashier', () => cashier.clearActiveCashier('till-1')],
  ['an admin sign-in', () => auth.login(save({}))],
  ['a staff sign-in', () => auth.staffPasswordLogin(save({}))],
  ['a PIN', () => auth.staffPinLogin(save({}))],
  ['signing out', () => auth.logout()],
  // The server stores a repeat of these once, without an ID.
  ['a commission rate', () => compensation.saveStaffCommissionRate('staff-1', save({}))],
  ['a schedule week', () => scheduling.saveScheduleWeek('2026-12-28', save({}))],
  ['employment details', () => staff.updateStaffEmployment('staff-1', save({}))],
];

const WAITING: [string, Send][] = [
  ['a deposit', () => journal.createJournalDeposit('ledger-1', save({}))],
  ['deposits together', () => journal.createJournalDepositsBulk('ledger-1', save({}))],
  ['a withdrawal', () => journal.createJournalWithdrawal('ledger-1', save({}))],
  ['a ledger', () => journal.createJournalLedger(save({}))],
  ['a pay entry', () => compensation.createCompensationEntry(save({}))],
  ['a pay adjustment', () => compensation.createCompensationAdjustment(save({}))],
  ['a category', () => catalog.createCategory(save({}))],
  ['a product', () => catalog.createProduct(save({}))],
  ['a staff member', () => staff.createStaffMember(save({}))],
  ['a staff account', () => staff.createStaffAccount('staff-1', save({}))],
  [
    'a new employment type',
    () =>
      staff.updateStaffEmployment(
        'staff-1',
        save({ employmentTypeEffectiveDate: '2026-12-28' }),
      ),
  ],
  ['cancelling an Advance', () => compensation.deleteCompensationAdjustment('advance-1')],
  ['a stock category', () => inventory.createStockCategory(save({}))],
  ['a stock item', () => inventory.createInventoryItem(save({}))],
  ['deleting stock', () => inventory.deleteInventoryItem('item-1')],
];

describe('the wait for an answer', () => {
  it('Read_AnsweredAfterNineSeconds_IsShown', async () => {
    answerAfter(9_000, json({ isOpen: false }));
    const day = tradingDay.getCurrentBusinessDay();
    await vi.advanceTimersByTimeAsync(9_000);
    await expect(day).resolves.toEqual({ isOpen: false });
  });

  it.each(LIMITED)('Request_%s_GivesUpAfterTenSeconds', async (_name, send) => {
    fetchMock.mockReturnValue(new Promise(() => undefined));
    const request = watch(send());
    await vi.advanceTimersByTimeAsync(9_999);
    expect(request.state).toBe('waiting');
    await vi.advanceTimersByTimeAsync(1);
    expect(request.state).toBe('gave up');
  });

  it.each(WAITING)('Save_%s_WaitsForItsAnswer', async (_name, send) => {
    answerAfter(120_000, json({}));
    const request = watch(send());
    await vi.advanceTimersByTimeAsync(119_999);
    expect(request.state).toBe('waiting');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]![1]?.signal).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    expect(request.state).toBe('answered');
  });

  it('DashboardAlert_ThatIsSlow_IsShown', async () => {
    fetchMock.mockImplementation((url) =>
      String(url).endsWith('/health')
        ? Promise.resolve(json({ status: 'ok' }))
        : new Promise((resolve) => setTimeout(() => resolve(json({ days: [] })), 50_000)),
    );
    const alert = watch(dashboard.getCupsAlert());
    await vi.advanceTimersByTimeAsync(49_999);
    expect(alert.state).toBe('waiting');
    await vi.advanceTimersByTimeAsync(1);
    expect(alert.state).toBe('answered');
  });

  it('Request_WhoseAnswerStopsHalfWay_GivesUp', async () => {
    fetchMock.mockResolvedValue(halfAnswer());
    const request = watch(orders.voidOrder('order-1', save(withId)));
    await vi.advanceTimersByTimeAsync(10_000);
    expect(request.state).toBe('gave up');
  });

  it('Request_AnsweredAfterTheLimit_StaysWithoutAnswer', async () => {
    answerAfter(11_000, json({ isOpen: true }));
    const request = watch(tradingDay.getCurrentBusinessDay());
    await vi.advanceTimersByTimeAsync(10_000);
    expect(request.state).toBe('gave up');
    expect(fetchMock.mock.calls[0]![1]?.signal?.aborted).toBe(true);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(request.state).toBe('gave up');
  });

  it('Answer_WithoutABody_KeepsItsStatus', async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 204 }));
    const answer = await sessionFetch('/anything');
    expect(answer.status).toBe(204);
  });
});

describe('a sign-in whose answer breaks off', () => {
  async function breakOff() {
    fetchMock.mockResolvedValueOnce(halfAnswer());
    const signIn = watch(auth.staffPinLogin(save({})));
    await vi.advanceTimersByTimeAsync(10_000);
    expect(signIn.state).toBe('gave up');
    fetchMock.mockReset();
  }
  const paths = () =>
    fetchMock.mock.calls.map(([url]) => new URL(String(url)).pathname);

  it('NextStart_EndsThatSession', async () => {
    await breakOff();
    fetchMock.mockResolvedValue(new Response(null, { status: 204 }));
    await expect(auth.readSession()).resolves.toBeNull();
    expect(paths()).toEqual(['/auth/logout']);

    fetchMock.mockResolvedValue(json({ user: { id: 'user-1' } }));
    await expect(auth.readSession()).resolves.toEqual({ id: 'user-1' });
  });

  it('NextStart_CheckedTwiceAtOnce_SignsOutOnce', async () => {
    await breakOff();
    answerAfter(100, new Response(null, { status: 204 }));
    const checks = Promise.all([auth.readSession(), auth.readSession()]);
    await vi.advanceTimersByTimeAsync(100);
    await expect(checks).resolves.toEqual([null, null]);
    expect(paths()).toEqual(['/auth/logout']);
  });

  it('NextStart_WithoutAnAnswer_AsksAgain', async () => {
    await breakOff();
    fetchMock.mockRejectedValue(new TypeError('offline'));
    await expect(auth.readSession()).rejects.toThrow();
    await expect(auth.readSession()).rejects.toThrow();
    expect(paths()).toEqual(['/auth/logout', '/auth/logout']);
  });

  it('NextSignIn_ThatWorks_IsKept', async () => {
    await breakOff();
    fetchMock.mockImplementation(async () => json({ user: { id: 'user-1' } }));
    await auth.staffPinLogin(save({}));
    await expect(auth.readSession()).resolves.toEqual({ id: 'user-1' });
    expect(paths()).toEqual(['/auth/staff/pin', '/auth/session']);
  });

  it('SignIn_ThatNeverStartedToAnswer_LeavesTheSessionAlone', async () => {
    fetchMock.mockReturnValueOnce(new Promise(() => undefined));
    const signIn = watch(auth.login(save({})));
    await vi.advanceTimersByTimeAsync(10_000);
    expect(signIn.state).toBe('gave up');
    fetchMock.mockImplementation(async () => json({ user: { id: 'user-1' } }));
    await expect(auth.readSession()).resolves.toEqual({ id: 'user-1' });
  });
});
