import { act, fireEvent, render, screen, within } from '@testing-library/react';
import type { ReactElement } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SignedInAs } from '../auth/session-test-utils';
import { RemoveOrderDialog } from '../orders/RemoveOrderDialog';
import { VoidOrderDialog } from '../orders/VoidOrderDialog';
import { ReopenDayDialog } from '../reporting/ReopenDayDialog';
import { StaffWorkspaceLayout } from '../staff/StaffWorkspace';
import {
  CloseBusinessDayPage,
  OpenBusinessDayPage,
} from '../trading-day/StaffTradingDayPages';
import { confirmLeave } from '../ui/use-leave-warning';

const DAY = '2026-12-27';
const staff = { id: 'staff-1', displayName: 'Ana' };
/** The page remembers a void without an answer, so each test has its own order. */
let orderCount = 0;
const order = () => ({
  clientGeneratedId: `order-${orderCount}`,
  dayOrderNumber: 3,
});
const closedDay = { isOpen: false, businessDate: null };
const openDay = {
  isOpen: true,
  businessDate: DAY,
  dayType: 'NORMAL',
  openingFloatCents: 100_000,
  openedByDisplayName: 'Ana',
  openedAt: '2026-12-27T00:00:00.000Z',
};
const summary = {
  isOpen: true,
  businessDate: DAY,
  openingFloatCents: 50_000,
  cashSalesCents: 50_000,
  onlineSalesCents: 0,
  grossSalesCents: 50_000,
  cashTipsCents: 0,
  cashInCents: 0,
  cashOutCents: 0,
  cashExpensesCents: 0,
  outstandingChangeCents: 0,
  expectedCashCents: 100_000,
  packaging: [],
  hasClosingStockCount: true,
  reopeningId: null,
};
const closing = (id: unknown) => ({
  ...summary,
  id,
  actualCashCents: 100_000,
  varianceCents: 0,
  varianceReason: null,
  closedByNameSnapshot: 'Ana',
  closedAt: '2026-12-27T14:00:00.000Z',
  lines: [],
});

const fetchMock = vi.fn<typeof fetch>();
const confirm = vi.fn();
let reads: Record<string, unknown>;
/** The answer to the next write. Without one, nothing ever answers. */
let answerWrite: ((body: Record<string, unknown>) => Response) | null;

const isWrite = (init?: RequestInit) => (init?.method ?? 'GET') !== 'GET';
const writes = () =>
  fetchMock.mock.calls
    .filter(([, init]) => isWrite(init))
    .map(([, init]) => JSON.parse(String(init?.body)) as Record<string, unknown>);
const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const type = (label: RegExp | string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
async function press(name: string, scope: HTMLElement = document.body) {
  fireEvent.click(within(scope).getByRole('button', { name }));
  await pass(0);
}

async function openPage(page: ReactElement) {
  render(
    <SignedInAs staffMemberId={staff.id}>
      <MemoryRouter>
        <Routes>
          <Route element={<StaffWorkspaceLayout />}>
            <Route path="/" element={page} />
          </Route>
        </Routes>
      </MemoryRouter>
    </SignedInAs>,
  );
  await pass(0);
}

async function closeDay() {
  await openPage(<CloseBusinessDayPage />);
  type('Actual cash counted *', '1000');
  await press('Close day');
  fireEvent.click(
    within(screen.getByRole('dialog')).getByRole('button', { name: /^Close day/ }),
  );
  await pass(0);
}
async function openTheDay() {
  reads['/trading-day/current'] = closedDay;
  await openPage(<OpenBusinessDayPage />);
  fireEvent.click(screen.getByRole('radio', { name: /Normal day/ }));
  type(/Opening cash float/, '1000');
  await press('Open day');
}
async function reopenDay() {
  render(
    <ReopenDayDialog
      history={{
        tradingDayId: 'day-1',
        businessDate: DAY,
        status: 'CLOSED',
        closings: [],
        savedFromThisDay: { journalDeposits: 0, payEntries: 0 },
      } as never}
      onClose={vi.fn()}
      onOutOfDate={vi.fn()}
      onReopened={vi.fn()}
    />,
  );
  type(/Why are you reopening/, 'Late sale');
  await press('Reopen day');
}
async function voidOrder() {
  render(<VoidOrderDialog order={order()} orderDate="2026-12-27" whereToCheck="" onClose={vi.fn()} onVoided={vi.fn()} />);
  await pass(0);
  type('Reason for void', 'Wrong drink');
  await press('Void completed order');
}
async function removeOrder() {
  render(<RemoveOrderDialog order={order()} onClose={vi.fn()} onFinish={vi.fn()} />);
  type(/Reason/, 'Left');
  await press('Remove order');
}

describe('the day rules without an answer', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: Date.parse('2026-12-27T14:00:00Z') });
    answerWrite = null;
    orderCount += 1;
    reads = {
      '/trading-day/current': openDay,
      '/trading-day/current/closing-summary': summary,
      '/inventory/counts/staff': [staff],
      [`/orders/${order().clientGeneratedId}`]: {
        cashTipCents: 2_000,
        changeOwedCents: 0,
        changeSettledAt: null,
        payments: [{ method: 'CASH', amountCents: 15_000 }],
      },
    };
    fetchMock.mockReset();
    fetchMock.mockImplementation(async (url, init) => {
      if (!isWrite(init)) {
        return Response.json(reads[new URL(String(url)).pathname] ?? []);
      }
      if (answerWrite) {
        return answerWrite(JSON.parse(String(init?.body)) as Record<string, unknown>);
      }
      return new Promise<Response>(() => undefined);
    });
    vi.stubGlobal('fetch', fetchMock);
    confirm.mockReset().mockReturnValue(false);
    vi.stubGlobal('confirm', confirm);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it.each([
    ['Close', closeDay, 'We could not confirm that the day was closed. Check again before you do anything else.'],
    ['Open', openTheDay, 'We could not confirm that the day was opened. Tap Open day again: it will not be opened twice.'],
    ['Reopen', reopenDay, 'We could not confirm that this day was reopened.'],
    ['Void', voidOrder, 'Do not hand back cash yet.'],
    ['Remove', removeOrder, 'We could not confirm that this order was removed.'],
  ])('%s_WithoutAnAnswer_SaysSoAfter10SecondsAndAsksNothingElse', async (_name, save, text) => {
    await save();
    await pass(9_900);
    expect(document.body).not.toHaveTextContent('could not confirm');
    const requests = fetchMock.mock.calls.length;

    await pass(200);
    expect(document.body).toHaveTextContent(text);
    expect(fetchMock).toHaveBeenCalledTimes(requests);
    expect(writes()).toHaveLength(1);
  });

  it.each([
    ['Close', closeDay, 'The day may not be closed yet.'],
    ['Reopen', reopenDay, 'This day may be open again.'],
    ['Void', voidOrder, 'Order #3 may not be void yet.'],
    ['Remove', removeOrder, 'Order #3 may not be removed yet.'],
  ])('%s_StillSaving_AsksBeforeThePageIsLeft', async (_name, save, question) => {
    await save();
    expect(confirmLeave()).toBe(false);
    expect(confirm.mock.calls[0]![0]).toContain(question);
  });

  it('Close_CheckedAgainAfterTheWait_ShowsTheClosingOfTheFirstTry', async () => {
    await closeDay();
    await pass(10_000);
    expect(screen.getByRole('button', { name: 'Close day' })).toBeDisabled();
    reads['/trading-day/current/closing-summary'] = {
      ...summary,
      isOpen: false,
      businessDate: null,
    };
    answerWrite = ({ clientGeneratedId }) =>
      Response.json(closing(clientGeneratedId), { status: 201 });
    await press('Check again');
    expect(screen.getByText('Business day closed.')).toBeInTheDocument();
    expect(writes()[1]).toEqual(writes()[0]);
  });

  it('Open_WithoutAReplyButWithOtherValues_ShowsThatDayAndSaysSo', async () => {
    answerWrite = () => {
      reads['/trading-day/current'] = { ...openDay, openingFloatCents: 50_000 };
      throw new TypeError('connection lost');
    };
    await openTheDay();
    // The till sent no date, so only the float differs.
    expect(writes()[0]).not.toHaveProperty('businessDate');
    expect(
      screen.getByText(
        'A day was already open with other values. Check the date and the float.',
      ),
    ).toBeInTheDocument();
  });
});
