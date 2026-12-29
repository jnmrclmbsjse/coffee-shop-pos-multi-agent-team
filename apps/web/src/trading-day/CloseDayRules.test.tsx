import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Link, MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SignedInAs } from '../auth/session-test-utils';
import { StaffWorkspaceLayout } from '../staff/StaffWorkspace';
import { CloseBusinessDayPage } from './StaffTradingDayPages';

type Body = Record<string, unknown>;
type Answer = Response | Error | ((body: Body) => Response);

const DAY = '2026-12-27';
const staff = { id: '8ce77958-342f-4c1a-a8dd-bc3fcd71a96a', displayName: 'Ana' };
const order = {
  clientGeneratedId: 'order-3',
  dayOrderNumber: 3,
  customerName: null,
  serviceType: 'DINE_IN',
  totalCents: 15_000,
  recordedAt: '2026-12-27T04:00:00.000Z',
};
const summary = (changes: Body = {}) => ({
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
  ...changes,
});
const lost = new TypeError('Failed to fetch');
const NO_DAY = summary({ isOpen: false, businessDate: null });
const closing = (id: unknown, changes: Body = {}) => ({
  id,
  businessDate: DAY,
  openingFloatCents: 50_000,
  cashSalesCents: 50_000,
  onlineSalesCents: 0,
  cashTipsCents: 0,
  cashInCents: 0,
  cashOutCents: 0,
  cashExpensesCents: 0,
  outstandingChangeCents: 0,
  expectedCashCents: 100_000,
  actualCashCents: 100_000,
  varianceCents: 0,
  varianceReason: null,
  closedByNameSnapshot: 'Ana',
  closedAt: '2026-12-27T14:00:00.000Z',
  lines: [],
  ...changes,
});
const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status });
const saved = (body: Body) => reply(201, closing(body.clientGeneratedId));

/** What each request gets, first to last. The last answer repeats. */
let summaries: Array<unknown>;
let parked: Array<unknown>;
let closes: Answer[];
let latest: unknown;
let removal: unknown;
let orderNow: unknown;
/** What the header knows about the day. */
let currentDay: Body;
const fetchMock = vi.fn<typeof fetch>();

function next<Value>(answers: Value[]): Value {
  return answers.length > 1 ? answers.shift()! : answers[0]!;
}

function answer(value: unknown): Response {
  if (value instanceof Error) throw value;
  return value instanceof Response ? value : reply(200, value);
}

const sentCloses = () =>
  fetchMock.mock.calls
    .filter(([url]) => String(url).endsWith('/trading-day/close'))
    .map(([, init]) => JSON.parse(String(init?.body)) as Body);

function Address() {
  const location = useLocation();
  return (
    <output>{`${location.pathname} ${JSON.stringify(location.state)}`}</output>
  );
}

function open(start = '/pos/close') {
  render(
    <SignedInAs staffMemberId={staff.id}>
      <MemoryRouter initialEntries={[start]}>
        <Routes>
          <Route element={<StaffWorkspaceLayout />}>
            <Route
              path="/pos/close"
              element={
                <>
                  <CloseBusinessDayPage />
                  <Link to="/pos/orders">Go to orders</Link>
                </>
              }
            />
            <Route path="/pos/orders" element={<Link to="/pos/close">Go to close</Link>} />
          </Route>
          <Route path="*" element={<Address />} />
        </Routes>
      </MemoryRouter>
    </SignedInAs>,
  );
}

const cash = () => screen.findByLabelText('Actual cash counted *');
const closeButton = () => screen.getByRole('button', { name: 'Close day' });
const confirm = async () =>
  userEvent.click(
    within(screen.getByRole('dialog')).getByRole('button', {
      name: /^Close day/,
    }),
  );

async function countAndClose(amount = '1000.00') {
  await userEvent.type(await cash(), amount);
  await userEvent.click(closeButton());
  await confirm();
}

describe('closing rules', () => {
  beforeEach(() => {
    window.localStorage.clear();
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
    summaries = [summary()];
    parked = [[]];
    closes = [saved];
    latest = { closing: null };
    removal = reply(201, { cashierNameSnapshot: 'Ana' });
    orderNow = reply(500, {});
    currentDay = { isOpen: true, id: 'day-1', businessDate: DAY, openedAt: 'then', dayType: 'NORMAL' };
    fetchMock.mockImplementation(async (url, init) => {
      const { pathname } = new URL(String(url));
      switch (pathname) {
        case '/trading-day/current':
          return reply(200, currentDay);
        case '/trading-day/current/closing-summary':
          return answer(next(summaries));
        case '/orders/parked':
          return answer(next(parked));
        case '/inventory/counts/staff':
          return reply(200, [staff]);
        case '/trading-day/latest-closing':
          return answer(latest);
        case '/orders/order-3/remove':
          return answer(removal);
        case '/orders/order-3':
          return answer(orderNow);
        case '/trading-day/close': {
          const result = next(closes);
          return typeof result === 'function'
            ? result(JSON.parse(String(init?.body)) as Body)
            : answer(result);
        }
        default:
          return reply(500, {});
      }
    });
  });

  describe('unpaid orders', () => {
    it('Unpaid_OnTheScreen_BlockClosingUntilTheLastOneIsRemoved', async () => {
      summaries = [summary(), summary({ expectedCashCents: 90_000 })];
      parked = [[order], []];
      open();
      const block = await screen.findByRole('region', {
        name: 'Finish these orders first',
      });
      expect(block).toHaveTextContent('Do this before you count the cash.');
      expect(block).toHaveTextContent('#3 · Walk-in');
      expect(block).toHaveTextContent('Dine-in · ₱150.00 · Started 12:00 PM');
      expect(closeButton()).toBeDisabled();

      await userEvent.type(await cash(), '900.00');
      await userEvent.click(
        within(block).getByRole('button', { name: 'Remove order #3' }),
      );
      const dialog = screen.getByRole('dialog', { name: 'Remove order #3?' });
      await userEvent.type(within(dialog).getByRole('textbox'), 'Left');
      await userEvent.click(
        within(dialog).getByRole('button', { name: 'Remove order' }),
      );
      expect(await screen.findByText('Order #3 removed.')).toBeInTheDocument();
      expect(block).not.toBeInTheDocument();
      // The figures were loaded again, and the count was kept.
      expect(await screen.findByText('₱0.00 Balanced')).toBeInTheDocument();
      await waitFor(() => expect(closeButton()).toBeEnabled());
    });

    it.each([
      ['removed', [], reply(404, { message: 'Gone' }), 'Order #3 is removed.', 'is-success'],
      ['paid on another till', [], { status: 'COMPLETED' }, 'Order #3 was paid.', 'is-warning'],
      ['not known', [], lost, 'Order #3 is no longer on the list.', 'is-warning'],
      ['still there', [order], null, 'Order #3 may already be removed. Check the list.', 'is-warning'],
      ['not loaded', lost, null, 'Order #3 may already be removed. Check the list.', 'is-warning'],
    ])('Removal_WithoutAnAnswer_SaysThatTheOrderIs (%s)', async (_name, list, now, text, tone) => {
      parked = [[order], list];
      removal = lost;
      orderNow = now;
      open();
      await userEvent.click(await screen.findByRole('button', { name: 'Remove order #3' }));
      const dialog = screen.getByRole('dialog');
      await userEvent.type(within(dialog).getByLabelText(/^Reason/), 'Left');
      await userEvent.click(within(dialog).getByRole('button', { name: 'Remove order' }));
      await within(dialog).findByText(/could not confirm/);
      await userEvent.click(within(dialog).getByRole('button', { name: 'Keep order' }));
      await waitFor(() => expect(closeButton()).toHaveTextContent('Close day'));
      expect(await screen.findByText(text)).toHaveClass(tone);
    });

    it('TakePayment_ForAnUnpaidOrder_OpensItOnTakeOrder', async () => {
      parked = [[order]];
      open();
      await userEvent.click(
        await screen.findByRole('link', { name: 'Take payment for order #3' }),
      );
      expect(screen.getByRole('status')).toHaveTextContent(
        '/pos/order {"resumeOrderId":"order-3","isFromCloseDay":true}',
      );
    });

    it('Unpaid_ParkedOnAnotherTill_ShowsTheBlockAndKeepsTheCount', async () => {
      parked = [[], new TypeError('offline')];
      closes = [
        reply(409, {
          code: 'PARKED_ORDERS',
          message: 'Pay or remove these unpaid orders.',
          parkedOrders: [order],
        }),
      ];
      open();
      await countAndClose();
      const heading = await screen.findByRole('heading', {
        name: 'Finish these orders first',
      });
      await waitFor(() => expect(heading).toHaveFocus());
      expect(closeButton()).toBeDisabled();
      expect(await cash()).toHaveValue('1000.00');
    });

    it('Unpaid_WhenTheListFails_DoesNotBlock', async () => {
      parked = [new TypeError('offline')];
      open();
      await cash();
      expect(closeButton()).toBeEnabled();
    });
  });

  describe('what is sent', () => {
    it('Close_OfAReopenedDay_SendsTheDayAndFiguresOfTheScreen', async () => {
      summaries = [summary({ expectedCashCents: -500, reopeningId: 'again' })];
      open();
      await countAndClose('0.00');
      await screen.findByText('Business day closed.');
      expect(sentCloses()).toEqual([
        expect.objectContaining({
          businessDate: DAY,
          reopeningId: 'again',
          expectedCashCents: -500,
        }),
      ]);
    });

    it('Close_WithoutAnExpectedFigure_LeavesItOut', async () => {
      summaries = [summary({ expectedCashCents: null })];
      open();
      await countAndClose();
      await screen.findByText('Business day closed.');
      expect(sentCloses()[0]).not.toHaveProperty('expectedCashCents');
    });
  });

  describe('asking first', () => {
    it('Confirm_WhenEverythingBalances_SaysWhatClosingMeans', async () => {
      open();
      await userEvent.type(await cash(), '1000.00');
      await userEvent.click(closeButton());
      const dialog = screen.getByRole('dialog', {
        name: 'Close Sunday, 27 December 2026?',
      });
      expect(dialog).toHaveTextContent(
        'After you close, staff cannot change this day. Only an admin can reopen it.',
      );
      expect(dialog).not.toHaveTextContent('unfinished closing count');
      expect(sentCloses()).toHaveLength(0);
    });

    it.each([
      [DAY, true],
      ['2026-12-26', false],
    ])('Confirm_WithAnUnfinishedCountOf%s_Warns%s', async (date, warns) => {
      window.localStorage.setItem(
        'ucm.stock-count.close.v1',
        JSON.stringify({
          businessDate: date,
          submittedBy: '',
          shiftLead: '',
          notes: '',
          changedAt: '',
          correctsStockCountId: null,
          signedInStaffMemberId: null,
          saveId: null,
          values: { cup: '4' },
          fillState: {},
          itemNotes: {},
          sentItemIds: [],
        }),
      );
      open();
      await userEvent.type(await cash(), '900.00');
      await userEvent.click(closeButton());
      const warning = within(screen.getByRole('dialog')).queryByText(
        'You have an unfinished closing count on this device. Submit it first, or its numbers are not used.',
      );
      expect(warning !== null).toBe(warns);
    });
  });

  describe('refusals', () => {
    it('ExpectedCashChanged_ShowsTheNewFigureAndKeepsTheCount', async () => {
      const message =
        'Expected cash changed after you opened this screen. Check the new figure, then close again.';
      summaries = [summary(), summary({ expectedCashCents: 137_500 })];
      closes = [
        reply(409, { code: 'EXPECTED_CASH_CHANGED', message, expectedCashCents: 137_500 }),
        saved,
      ];
      open();
      await userEvent.type(
        await screen.findByLabelText('Discrepancy reason (optional)'),
        'Counted twice',
      );
      await countAndClose();
      const notice = await screen.findByText(message);
      expect(
        screen.getByRole('region', { name: 'Cash summary' }),
      ).toContainElement(notice);
      await waitFor(() => expect(notice).toHaveFocus());
      expect(screen.getByText('▾ Short ₱375.00')).toBeInTheDocument();
      expect(await cash()).toHaveValue('1000.00');
      expect(screen.getByLabelText('Discrepancy reason (optional)')).toHaveValue(
        'Counted twice',
      );
      expect(sentCloses()).toHaveLength(1);

      await userEvent.click(closeButton());
      await confirm();
      await screen.findByText('Business day closed.');
      expect(sentCloses()[1]).toHaveProperty('expectedCashCents', 137_500);
    });

    it('TotalTooLarge_SaysWhatToCorrectAndKeepsTheCount', async () => {
      const message =
        'Not closed. The expenses of this day add up to ₱42,949,672.94, which is too much to save. Open Cash & Expenses and tap Amend beside every wrong amount. Then close the day.';
      summaries = [summary(), summary()];
      closes = [reply(409, { code: 'DAY_TOTAL_TOO_LARGE', message })];
      open();
      await countAndClose();
      expect(await screen.findByText(message)).toBeVisible();
      expect(await cash()).toHaveValue('1000.00');
      expect(sentCloses()).toHaveLength(1);
    });

    it('OtherDayOpen_LoadsThatDayAndEmptiesTheCount', async () => {
      const message = 'The open day is now 28 Dec 2026. Open this page again before you close it.';
      summaries = [summary(), summary({ businessDate: '2026-12-28', reopeningId: 'x' })];
      closes = [
        reply(409, { code: 'OTHER_DAY_OPEN', message, openBusinessDate: '2026-12-28' }),
      ];
      open();
      await countAndClose();
      expect(
        await screen.findByText(
          'The open day is now 28 Dec 2026. These are its figures. Count the cash for this day.',
        ),
      ).toBeInTheDocument();
      expect(screen.queryByText(/Open this page again/)).toBeNull();
      expect(await cash()).toHaveValue('');
      expect(closeButton()).toBeEnabled();
    });

    it.each([
      [
        'AnotherDay',
        { businessDate: '2026-12-26', id: 'day-0' },
        { businessDate: '2026-12-26' },
        'The open day is now 26 Dec 2026. These are its figures. Count the cash for this day.',
      ],
      [
        'TheSameDayReopened',
        {
          reopening: {
            id: 'again',
            reopenedByName: 'Ana',
            reason: 'Late expense',
            reopenedAt: '2026-12-27T15:00:00.000Z',
          },
        },
        { reopeningId: 'again' },
        '27 Dec 2026 was closed and opened again. These are its figures. Count the cash for this day.',
      ],
    ])('LeftOpen_%s_LoadsItsFigures', async (_what, day, figures, notice) => {
      summaries = [summary(), summary({ expectedCashCents: 77_000, ...figures })];
      open();
      await userEvent.type(await cash(), '900.00');
      await userEvent.click(closeButton());
      expect(
        screen.getByRole('dialog', {
          name: 'Close Sunday, 27 December 2026 with these discrepancies?',
        }),
      ).toBeInTheDocument();

      currentDay = { ...currentDay, reopening: null, ...day };
      act(() => void window.dispatchEvent(new Event('focus')));
      expect(await screen.findByText(notice)).toBeInTheDocument();
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(screen.getByText('₱770.00')).toBeInTheDocument();
      expect(await cash()).toHaveValue('');
      expect(sentCloses()).toEqual([]);
    });

    it('Refusal_WhenTheNewFiguresDoNotLoad_KeepsClosingOff', async () => {
      summaries = [summary(), new TypeError('offline'), summary()];
      closes = [reply(409, { code: 'EXPECTED_CASH_CHANGED', message: 'Changed.' })];
      open();
      await countAndClose();
      const again = await screen.findByRole('button', {
        name: 'Load the figures again',
      });
      expect(closeButton()).toBeDisabled();
      await waitFor(() => expect(again.parentElement).toHaveFocus());
      await userEvent.click(again);
      await waitFor(() => expect(closeButton()).toBeEnabled());
      expect(again).not.toBeInTheDocument();
    });
  });

  describe('another till', () => {
    const OTHER_TILL =
      'This day was already closed on another till. These are the figures it saved.';

    it('Close_AnsweredWithAnotherId_SaysThatAnotherTillClosedIt', async () => {
      closes = [reply(201, closing('not-mine', { varianceReason: 'Theirs' }))];
      open();
      await countAndClose();
      expect(await screen.findByText(OTHER_TILL)).toBeInTheDocument();
      expect(screen.getByText('Theirs')).toBeInTheDocument();
    });

    it('Close_WhenNoDayIsOpen_ShowsTheClosingOfTheOtherTill', async () => {
      closes = [reply(409, { message: 'No business day is open' })];
      latest = { closing: closing('not-mine') };
      open();
      await countAndClose();
      expect(await screen.findByText(OTHER_TILL)).toBeInTheDocument();
    });
  });

  describe('a close that gets no answer', () => {
    it('LostReply_WhenItWasSaved_ReadsTheClosingWithTheSameId', async () => {
      summaries = [summary(), NO_DAY];
      closes = [lost, saved];
      open();
      await countAndClose();
      expect(await screen.findByText('Business day closed.')).toBeInTheDocument();
      expect(sentCloses()).toHaveLength(2);
      expect(sentCloses()[1]).toEqual(sentCloses()[0]);
    });

    it('LostReply_WhenAnotherDayOpenedSince_StillShowsTheClosing', async () => {
      summaries = [summary(), summary({ businessDate: '2026-12-28' })];
      closes = [lost, saved];
      open();
      await countAndClose();
      expect(await screen.findByText('Business day closed.')).toBeInTheDocument();
      expect(screen.getByText('27 Dec 2026')).toBeInTheDocument();
    });

    it('LostReply_WhenItWasNotSaved_WaitsForThePerson', async () => {
      closes = [lost, saved];
      open();
      await countAndClose();
      expect(
        await screen.findByText(
          'We could not confirm that the day was closed. Check the figures, then tap Close day again. It will not be closed twice.',
        ),
      ).toBeInTheDocument();
      expect(sentCloses()).toHaveLength(1);
      const leaving = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(leaving);
      expect(leaving.defaultPrevented).toBe(true);

      await userEvent.click(closeButton());
      await confirm();
      await screen.findByText('Business day closed.');
      expect(sentCloses()[1]).toEqual(sentCloses()[0]);
    });

    it('LostReply_WhileOffline_OffersToCheckAgain', async () => {
      summaries = [summary(), lost, NO_DAY];
      closes = [lost, saved];
      open();
      await countAndClose();
      const check = await screen.findByRole('button', { name: 'Check again' });
      expect(closeButton()).toBeDisabled();
      await userEvent.click(check);
      expect(await screen.findByText('Business day closed.')).toBeInTheDocument();
    });

    it('LostReply_CheckedAgainWhileStillOpen_BringsCloseDayIntoView', async () => {
      summaries = [summary(), lost, summary()];
      closes = [lost];
      open();
      await countAndClose();
      await userEvent.click(await screen.findByRole('button', { name: 'Check again' }));
      await waitFor(() => expect(closeButton()).toBeEnabled());
      expect(closeButton()).toHaveFocus();
    });

    it('LostReply_WhenTheDayWasReopenedSince_ShowsTheFiguresOfTheOpenDay', async () => {
      summaries = [summary(), lost, summary({ reopeningId: 'again' })];
      closes = [lost, saved];
      open();
      await countAndClose();
      await userEvent.click(await screen.findByRole('button', { name: 'Check again' }));
      const text = await screen.findByText(
        '27 Dec 2026 was closed and opened again. These are its figures. Count the cash for this day.',
      );
      await waitFor(() => expect(text).toHaveFocus());
      expect(screen.queryByText('Business day closed.')).not.toBeInTheDocument();
      expect(await cash()).toHaveValue('');
      expect(sentCloses()).toHaveLength(1);
    });

    describe('the day in the header', () => {
      beforeEach(() => vi.stubGlobal('confirm', () => true));
      const header = () => screen.getAllByRole('banner')[0];

      it('Header_AfterLeavingAnUnconfirmedClose_IsReadAgain', async () => {
        summaries = [summary(), lost];
        closes = [lost];
        open();
        await countAndClose();
        await screen.findByRole('button', { name: 'Check again' });
        expect(header()).not.toHaveTextContent('No business day open');
        currentDay = { isOpen: false, businessDate: null };
        await userEvent.click(screen.getByRole('link', { name: 'Go to orders' }));
        await waitFor(() => expect(header()).toHaveTextContent('No business day open'));
      });

      it.each([
        ['this till', saved, 'Business day closed.'],
        [
          'another till',
          reply(409, { message: 'Another day is open' }),
          'This day was already closed on another till. These are the figures it saved.',
        ],
      ])('Header_WhenAnotherDayOpenedSinceACloseOn (%s), NamesThatDay', async (_till, second, text) => {
        vi.useFakeTimers({ shouldAdvanceTime: true });
        try {
          summaries = [summary(), lost, summary({ businessDate: '2026-12-28' })];
          closes = [lost, second];
          latest = { closing: closing('not-mine') };
          open();
          await countAndClose();
          const check = await screen.findByRole('button', { name: 'Check again' });
          currentDay = { ...currentDay, id: 'day-2', businessDate: '2026-12-28', openedAt: 'later' };
          await userEvent.click(check);
          await screen.findByText(text);
          await waitFor(() => expect(header()).toHaveTextContent('28 Dec'));
          // The closing stays long enough to read, then the open day shows.
          expect(screen.getByText(text)).toBeInTheDocument();
          await act(() => vi.advanceTimersByTimeAsync(60_000));
          expect(await cash()).toHaveValue('');
          expect(screen.queryByText(text)).not.toBeInTheDocument();
        } finally {
          vi.useRealTimers();
        }
      });

      it('Header_WhenTheReadFailsAfterAnotherDayOpened_DoesNotNameTheClosedDay', async () => {
        summaries = [summary(), lost, summary({ businessDate: '2026-12-28' })];
        closes = [lost, saved];
        open();
        await countAndClose();
        const check = await screen.findByRole('button', { name: 'Check again' });
        expect(header()).toHaveTextContent('27 Dec');
        const serve = fetchMock.getMockImplementation()!;
        fetchMock.mockImplementation(async (url, init) => {
          if (String(url).endsWith('/trading-day/current')) throw lost;
          return serve(url, init);
        });
        await userEvent.click(check);
        await screen.findByText('Business day closed.');
        await waitFor(() => expect(header()).toHaveTextContent('Business day unavailable'));
        // Neither beside the menu nor in the line below it.
        expect(header()).not.toHaveTextContent('27 Dec');
      });

      it('Header_WhenClosePageFindsNoOpenDay_IsReadAgain', async () => {
        open('/pos/orders');
        await waitFor(() => expect(header()).toHaveTextContent('27 Dec'));
        summaries = [NO_DAY];
        currentDay = { isOpen: false, businessDate: null };
        await userEvent.click(screen.getByRole('link', { name: 'Go to close' }));
        await waitFor(() => expect(header()).toHaveTextContent('No business day open'));
      });
    });

    it('LostReply_WhenAnotherTillClosedFirst_SaysSo', async () => {
      summaries = [summary(), NO_DAY];
      closes = [lost, reply(409, { message: 'No business day is open' })];
      latest = { closing: closing('not-mine') };
      open();
      await countAndClose();
      expect(
        await screen.findByText(/already closed on another till/),
      ).toBeInTheDocument();
    });
  });

  describe('a reopened day', () => {
    const closingsRead = () =>
      fetchMock.mock.calls.filter(([url]) => String(url).endsWith('/closings'));

    const NOTE = 'Closing count of a reopened day';
    const COUNTED_AT = '2026-12-27T13:30:00.000Z';

    beforeEach(() => {
      summaries = [summary({ reopeningId: 'again' })];
    });

    it('Reopened_StartsEmptyAndDoesNotAskForTheFirstClosing', async () => {
      open();
      expect(await cash()).toHaveValue('');
      expect(closingsRead()).toHaveLength(0);
    });

    it.each([
      [
        'TheTimeOfTheCount',
        '2026-12-27T13:30:00.000Z',
        'The count from 27 Dec 2026, 9:30 PM is used again unless you correct it. Correct it only if a number in it is wrong: enter what was there at 27 Dec 2026, 9:30 PM.',
      ],
      [
        'AnOlderServer',
        undefined,
        'The saved count is used again unless you correct it. Correct it only if a number in it is wrong: enter what was there at the time of that count.',
      ],
    ])('Reopened_AsksToCheckTheCupsAndLids_%s', async (_case, closingCountCutOffAt, text) => {
      summaries = [summary({ reopeningId: 'first', closingCountCutOffAt })];
      open();
      const note = await screen.findByRole('complementary', {
        name: 'Closing count of a reopened day',
      });
      expect(note).toHaveTextContent(text);
      expect(within(note).getByRole('link')).toHaveAttribute('href', '/pos/closing');
    });

    it.each([
      [
        'TheDayCanBeCountedAgain',
        null,
        'Check the closing count of cups and lids. The count from 27 Dec 2026, 9:30 PM is used again unless you count again or correct it. Count again if somebody entered a sale, a delivery or wastage since: enter what is there now. Correct it only if a number in it is wrong: enter what was there at 27 Dec 2026, 9:30 PM. Check the closing count.',
      ],
      [
        'ALaterDayWasOpened',
        '2026-12-28',
        'The count from 27 Dec 2026, 9:30 PM is used again unless you correct it. Correct it only if a number in it is wrong: enter what was there at 27 Dec 2026, 9:30 PM.',
      ],
    ])('Reopened_SaysWhatToDoWithTheCount_%s', async (_case, laterBusinessDate, text) => {
      summaries = [
        summary({
          reopeningId: 'first',
          closingCountCutOffAt: COUNTED_AT,
          countAgain: { reopeningId: 'first', laterBusinessDate },
        }),
      ];
      open();
      expect(
        await screen.findByRole('complementary', {
          name: 'Closing count of a reopened day',
        }),
      ).toHaveTextContent(text);
    });

    it.each([
      [
        'ItCanBeCountedAgain',
        null,
        'The closing count was corrected. Count again only if somebody entered a sale, a delivery or wastage since 27 Dec 2026, 9:30 PM. Check the closing count.',
      ],
      [
        'ALaterDayWasOpened',
        '2026-12-28',
        'The closing count was corrected. Check the closing count.',
      ],
    ])('Reopened_Corrected_SaysSo_%s', async (_case, laterBusinessDate, text) => {
      summaries = [
        summary({
          reopeningId: 'first',
          closingCountCutOffAt: COUNTED_AT,
          countAgain: {
            reopeningId: 'first',
            laterBusinessDate,
            correctedSince: true,
          },
        }),
      ];
      open();
      const note = await screen.findByRole('complementary', { name: NOTE });
      expect(note.textContent).toBe(text);
    });

    it('Reopened_CountedAgain_SaysToCloseTheDayNow', async () => {
      summaries = [
        summary({
          reopeningId: 'first',
          closingCountCutOffAt: COUNTED_AT,
          countAgain: null,
          isCountedAgain: true,
        }),
      ];
      open();
      const note = await screen.findByRole('complementary', { name: NOTE });
      expect(note.textContent).toBe(
        'Cups and lids were counted again at 27 Dec 2026, 9:30 PM. Close the day now. If somebody enters a sale, a delivery or wastage after this count, the numbers below can be wrong. Then close the day, ask the owner to open it again, and count again.',
      );
    });

    it('Reopened_CountedAgainAndTheCloseGotNoAnswer_AsksOnlyToCheck', async () => {
      const countedAgain = summary({
        reopeningId: 'first',
        closingCountCutOffAt: COUNTED_AT,
        countAgain: null,
        isCountedAgain: true,
      });
      summaries = [countedAgain, lost, countedAgain];
      closes = [lost];
      open();
      expect(await screen.findByText(/Close the day now/)).toBeInTheDocument();
      await countAndClose();
      const check = await screen.findByRole('button', { name: 'Check again' });
      expect(screen.queryByText(/Close the day now/)).not.toBeInTheDocument();
      await userEvent.click(check);
      expect(await screen.findByText(/Close the day now/)).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Check again' })).toBeNull();
    });

    it('Reopened_CountedAgainAndTheTotalIsTooLarge_DoesNotSayToCloseNow', async () => {
      const message =
        'Not closed. The expenses of this day add up to ₱42,949,672.94, which is too much to save. Open Cash & Expenses and tap Amend beside every wrong amount. Then close the day.';
      const countedAgain = summary({
        reopeningId: 'first',
        closingCountCutOffAt: COUNTED_AT,
        countAgain: null,
        isCountedAgain: true,
      });
      summaries = [countedAgain];
      // The first try gets no answer, the second one a clear no.
      closes = [lost, reply(409, { code: 'DAY_TOTAL_TOO_LARGE', message })];
      open();
      await countAndClose();
      await screen.findByText(/could not confirm/);
      await waitFor(() => expect(closeButton()).toBeEnabled());
      await userEvent.click(closeButton());
      await confirm();
      expect(await screen.findByText(message)).toBeVisible();
      expect(screen.queryByText(/could not confirm/)).toBeNull();
      const note = screen.getByRole('complementary', { name: NOTE });
      expect(note).toHaveTextContent(
        'Cups and lids were counted again at 27 Dec 2026, 9:30 PM. If somebody enters a sale,',
      );
      expect(note).not.toHaveTextContent('Close the day now');
    });

    it('Reopened_FirstClosingCountCameAfterIt_SaysNothing', async () => {
      summaries = [
        summary({
          reopeningId: 'first',
          closingCountCutOffAt: COUNTED_AT,
          countAgain: null,
          isCountedAgain: false,
        }),
      ];
      open();
      await cash();
      expect(screen.queryByRole('complementary', { name: NOTE })).toBeNull();
    });

    it('OrdinaryDay_DoesNotAskToCheckTheCount', async () => {
      summaries = [summary()];
      open();
      await cash();
      expect(screen.queryByText(/Check the closing count/)).not.toBeInTheDocument();
    });

    it('Closed_ThenOpenAgain_StartsWithAnEmptyCountAndANewId', async () => {
      summaries = [summary(), summary({ reopeningId: 'again' })];
      open();
      await countAndClose();
      await screen.findByText('Business day closed.');
      currentDay = {
        ...currentDay,
        reopening: {
          id: 'again',
          reopenedByName: 'Ana',
          reason: 'Late expense',
          reopenedAt: '2026-12-27T15:00:00.000Z',
        },
      };
      act(() => void window.dispatchEvent(new Event('focus')));
      expect(await cash()).toHaveValue('');
      expect(screen.queryByText('Business day closed.')).not.toBeInTheDocument();
      await countAndClose();
      await screen.findByText('Business day closed.');
      const [first, second] = sentCloses();
      expect(second!.reopeningId).toBe('again');
      expect(second!.clientGeneratedId).not.toBe(first!.clientGeneratedId);
    });
  });

  it('CashTips_BelowZero_ShowOnlyTheMinusSign', async () => {
    summaries = [summary({ cashTipsCents: -2_000 })];
    open();
    const tips = (await screen.findByText(/Cash tips/)).closest('div')!;
    expect(tips).toHaveTextContent('−₱20.00');
    expect(tips).not.toHaveTextContent('+−');
  });

  it('LastClosedDay_AfterAReload_ShowsTheSizeOfEachCup', async () => {
    summaries = [NO_DAY];
    latest = {
      closing: closing('a', {
        lines: [
          {
            id: 'line',
            inventoryItemId: 'cup',
            itemNameSnapshot: 'Paper cup',
            size: '16oz',
            expectedQty: 4,
            actualQty: 4,
            varianceQty: 0,
          },
        ],
      }),
    };
    open();
    expect(
      await screen.findByRole('rowheader', { name: 'Paper cup · 16oz' }),
    ).toBeInTheDocument();
  });
});
