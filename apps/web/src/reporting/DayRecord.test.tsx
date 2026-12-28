import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DayRecord, ReopenedBadge } from './DayRecord';

const fetchMock = vi.fn<typeof fetch>();
const onChanged = vi.fn();
const lost = new TypeError('Failed to fetch');
const DAY = '2026-12-27';

const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status });
const line = (changes: Record<string, unknown> = {}) => ({
  id: 'line',
  inventoryItemId: 'cup',
  itemNameSnapshot: 'Paper cup',
  size: '16oz',
  expectedQty: 10,
  actualQty: 9,
  varianceQty: -1,
  ...changes,
});
const closing = (changes: Record<string, unknown> = {}) => ({
  id: 'closing-1',
  closingNumber: 1,
  openingFloatCents: 50_000,
  cashSalesCents: 65_000,
  onlineSalesCents: 0,
  cashTipsCents: 0,
  cashInCents: 0,
  cashOutCents: 0,
  cashExpensesCents: 0,
  outstandingChangeCents: 0,
  expectedCashCents: 115_000,
  actualCashCents: 115_000,
  varianceCents: 0,
  varianceReason: null,
  closedByNameSnapshot: 'Mika',
  closedAt: '2026-12-27T13:00:00.000Z',
  lines: [line()],
  reopening: null,
  ...changes,
});
const history = (changes: Record<string, unknown> = {}) => ({
  tradingDayId: 'day-1',
  businessDate: DAY,
  status: 'CLOSED',
  closings: [closing()],
  savedFromThisDay: { journalDeposits: 0, payEntries: 0 },
  ...changes,
});
const reopening = {
  reopenedByName: 'Ana',
  reason: 'The milk <b>expense</b> was missing',
  reopenedAt: '2026-12-28T01:10:00.000Z',
};
const closedTwice = () =>
  history({
    closings: [
      closing({ reopening }),
      closing({
        id: 'closing-2',
        closingNumber: 2,
        cashExpensesCents: 5_000,
        expectedCashCents: 110_000,
        varianceCents: 5_000,
        lines: [line(), line({ inventoryItemId: 'lid', itemNameSnapshot: 'Lid', size: null, expectedQty: null, actualQty: null, varianceQty: null })],
      }),
    ],
  });

/** What each request gets, first to last. The last answer repeats. */
let histories: unknown[];
let reopenings: unknown[];

function answer(answers: unknown[]): Response {
  const value = answers.length > 1 ? answers.shift() : answers[0];
  if (value instanceof Error) throw value;
  return value instanceof Response ? value.clone() : reply(200, value);
}
const sent = () =>
  fetchMock.mock.calls
    .filter(([, init]) => init?.method === 'POST')
    .map(([url, init]) => ({
      path: new URL(String(url)).pathname,
      body: JSON.parse(String(init?.body)) as Record<string, string>,
    }));

function show(day: { status?: 'open' | 'closed'; timesReopened?: number } = {}) {
  return render(
    <MemoryRouter>
      <DayRecord
        day={{ tradingDayId: 'day-1', date: DAY, status: 'closed', ...day }}
        onChanged={onChanged}
      />
    </MemoryRouter>,
  );
}
const openRecord = async () =>
  userEvent.click(
    screen.getByRole('button', { name: 'Closing record of 27 Dec 2026' }),
  );
async function openReopen() {
  show();
  await openRecord();
  await userEvent.click(
    await screen.findByRole('button', { name: 'Reopen this day' }),
  );
  return screen.getByRole('dialog', { name: 'Reopen Sunday, 27 December 2026?' });
}
const reason = () =>
  screen.getByRole('textbox', { name: /Why are you reopening this day/ });
const send = () =>
  userEvent.click(screen.getByRole('button', { name: 'Reopen day' }));
async function reopenFor(text: string) {
  await userEvent.type(reason(), text);
  await send();
}

describe('the closing record of a day', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
    vi.useFakeTimers({ toFake: ['Date'], now: Date.parse('2026-12-28T02:00:00Z') });
    histories = [history()];
    reopenings = [reply(201, { id: 'reopening' })];
    fetchMock.mockImplementation(async (url, init) => {
      const { pathname } = new URL(String(url));
      if (pathname === '/trading-day/day-1/closings') return answer(histories);
      if (init?.method === 'POST') return answer(reopenings);
      return reply(500, {});
    });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  describe('in the row of the day', () => {
    it.each([
      [1, 'Reopened once'],
      [2, 'Reopened 2 times'],
    ])('Row_Reopened%iTimes_SaysSo', (timesReopened, text) => {
      render(<ReopenedBadge times={timesReopened} />);
      expect(screen.getByText(text)).toBeInTheDocument();
    });

    it('Row_OfADayThatWasNeverClosed_ShowsNothing', () => {
      show({ status: 'open', timesReopened: 0 });
      expect(screen.queryByRole('button')).not.toBeInTheDocument();
    });

    it('Row_FromAnOlderApi_StillOpensTheRecord', () => {
      render(<ReopenedBadge times={undefined} />);
      show();
      expect(screen.queryByText(/^Reopened/)).not.toBeInTheDocument();
      expect(screen.getByRole('button')).toHaveTextContent('Closing record');
    });
  });

  describe('old and new figures', () => {
    it('Figures_OfTwoClosings_StandSideBySideWithTheChangesMarked', async () => {
      histories = [closedTwice()];
      show({ timesReopened: 1 });
      await openRecord();
      const table = await screen.findByRole('table');
      expect(screen.getByRole('dialog')).toHaveAccessibleDescription('Closed 2 times');
      const row = (name: string) =>
        within(table).getByRole('rowheader', { name }).closest('tr')!;
      expect(row('Expected cash')).toHaveTextContent('Expected cash₱1,150.00₱1,100.00Changed');
      expect(row('Counted cash')).toHaveTextContent(/^Counted cash₱1,150\.00₱1,150\.00$/);
      expect(row('Paper cup · 16oz')).toHaveTextContent('Expected 10, counted 9, difference −1');
      expect(row('Lid')).toHaveTextContent('Not in this closingNo expected count, not countedChanged');
    });

    it('History_BetweenTwoClosings_NamesWhoReopenedItAndWhy', async () => {
      histories = [closedTwice()];
      show({ timesReopened: 1 });
      await openRecord();
      const steps = await screen.findAllByRole('listitem');
      expect(steps.map(({ textContent }) => textContent)).toEqual([
        'Closed by Mika on 27 Dec 2026 at 9:00 PM',
        'Reopened by Ana on 28 Dec 2026 at 9:10 AM: The milk <b>expense</b> was missing',
        'Closed by Mika on 27 Dec 2026 at 9:00 PM',
      ]);
    });

    it('Record_WhenItDoesNotLoad_OffersTryAgain', async () => {
      histories = [lost, history()];
      show();
      await openRecord();
      await userEvent.click(await screen.findByRole('button', { name: 'Try again' }));
      expect(await screen.findByRole('table')).toBeInTheDocument();
    });

    it('Record_OfADayThatIsOpenAgain_HasNoReopenButton', async () => {
      histories = [history({ status: 'OPEN', closings: [closing({ reopening })] })];
      show({ status: 'open', timesReopened: 1 });
      await openRecord();
      expect(await screen.findByText(/^Open now/)).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Reopen this day' })).not.toBeInTheDocument();
    });
  });

  describe('before reopening', () => {
    it('Reopen_SaysWhatItMeans', async () => {
      histories = [history({ savedFromThisDay: { journalDeposits: 2, payEntries: 3 } })];
      const dialog = await openReopen();
      for (const text of [
        'Staff can add and change orders, payments, cash and counts on this day again until it is closed. The closing you have now is kept. Your name, the reason and the time are saved and cannot be removed.',
        'While this day is open, today cannot be open.',
        'Anything sold now goes into 27 Dec. Reopen before the shop opens or after it closes.',
        'Already saved from this day: 2 journal deposits and 3 pay entries. They do not change by themselves. Check them after you close the day again. Payslips you already gave out do not change either.',
        'Staff can read this reason while the day is open.',
      ]) {
        expect(dialog).toHaveTextContent(text);
      }
      expect(reason()).toHaveAttribute('maxlength', '255');
      expect(reason().tagName).toBe('INPUT');
    });

    it.each([
      [{ journalDeposits: 0, payEntries: 1 }, 'Already saved from this day: 1 pay entry. It does not change by itself. Check it after'],
      [{ journalDeposits: 2, payEntries: 0 }, 'Already saved from this day: 2 journal deposits. They do not'],
    ])('Reopen_WithSaved%o_LeavesOutWhatIsZero', async (savedFromThisDay, text) => {
      histories = [history({ savedFromThisDay })];
      expect(await openReopen()).toHaveTextContent(text);
    });

    it('Reopen_WithNothingSaved_StillSaysWhatDoesNotChange', async () => {
      const dialog = await openReopen();
      expect(dialog).toHaveTextContent(
        'Saved deposits, pay entries and payslips do not change by themselves.',
      );
      expect(dialog).not.toHaveTextContent('Already saved');
    });

    it('Reopen_OfToday_DoesNotSayThatTodayCannotBeOpen', async () => {
      vi.setSystemTime(Date.parse('2026-12-27T14:00:00Z'));
      expect(await openReopen()).not.toHaveTextContent('today cannot be open');
    });
  });

  it('Reopen_WithAReason_SendsItAndLoadsTheReportOnClosing', async () => {
    histories = [history(), history({ status: 'OPEN', closings: [closing({ reopening })] })];
    await openReopen();
    await send();
    expect(screen.getByText('Write why you are reopening this day.')).toBeInTheDocument();
    expect(sent()).toHaveLength(0);

    await reopenFor('  The milk expense was missing  ');
    expect(
      (await screen.findByText('Sunday, 27 December 2026 is open again.')).closest(
        '[role="status"]',
      ),
    ).toHaveTextContent('Staff close it again on the till when the changes are done.');
    expect(screen.getByRole('status', { name: '' })).toHaveFocus();
    expect(sent()).toEqual([
      {
        path: '/trading-day/day-1/reopen',
        body: {
          clientGeneratedId: expect.stringMatching(/^[0-9a-f-]{36}$/),
          reason: 'The milk expense was missing',
        },
      },
    ]);
    expect(await screen.findByText(/^Open now/)).toBeInTheDocument();
    expect(onChanged).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(onChanged).toHaveBeenCalledOnce();
  });

  it('Record_ClosedWithoutAChange_DoesNotLoadTheReport', async () => {
    show();
    await openRecord();
    await userEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(onChanged).not.toHaveBeenCalled();
  });

  describe('refusals', () => {
    it.each([
      ['2026-12-26', ''],
      // Today. Closed, it needs an admin again.
      [
        '2026-12-28',
        ' Afterwards, reopen 28 Dec 2026 here too if the shop still sells today. Staff cannot open it again.',
      ],
    ])('OtherDayOpen_On%s_SaysWhoClosesIt', async (openBusinessDate, more) => {
      const message = 'Close that day first. Only one day can be open at a time.';
      reopenings = [reply(409, { code: 'OTHER_DAY_OPEN', message, openBusinessDate })];
      await openReopen();
      await reopenFor('Late');
      expect(await screen.findByText(message)).toBeInTheDocument();
      // The till is for staff logins, so an admin gets no link to it.
      expect(
        screen.getByText(`Staff close a day on the till: Menu, then Close Day.${more}`),
      ).toBeInTheDocument();
      expect(screen.queryByRole('link')).not.toBeInTheDocument();
    });

    it('DayAlreadyOpen_LoadsTheRecordAgain', async () => {
      histories = [history(), history({ status: 'OPEN' })];
      reopenings = [
        reply(409, { code: 'DAY_ALREADY_OPEN', message: '27 Dec 2026 is already open.' }),
      ];
      await openReopen();
      await reopenFor('Late');
      expect(await screen.findByText('27 Dec 2026 is already open.')).toBeInTheDocument();
      expect(await screen.findByText(/^Open now/)).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Reopen this day' })).not.toBeInTheDocument();
    });

    it('BadReason_ShowsAtTheField', async () => {
      const text = 'The reason is too long. Use 255 characters or fewer.';
      reopenings = [reply(400, { message: [text] })];
      await openReopen();
      await reopenFor('Late');
      await screen.findByText(text);
      expect(reason()).toHaveAccessibleDescription(new RegExp(text));
      expect(reason()).toHaveFocus();
    });

    it('Forbidden_SaysThatOnlyAnAdminCan', async () => {
      reopenings = [reply(403, { message: 'Forbidden resource' })];
      await openReopen();
      await reopenFor('Late');
      expect(await screen.findByRole('alert')).toHaveTextContent(
        'Only an admin can reopen a day.',
      );
    });
  });

  describe('without an answer', () => {
    it('LostReply_SendsTheSameRequestAgain', async () => {
      reopenings = [lost, reply(201, { id: 'reopening' })];
      await openReopen();
      await reopenFor('Late');
      expect(await screen.findByRole('alert')).toHaveTextContent(
        'We could not confirm that this day was reopened.Tap Reopen day again: it will not be reopened twice.',
      );
      expect(screen.getByRole('alert')).toHaveFocus();
      expect(reason()).toHaveAttribute('readonly');
      const leaving = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(leaving);
      expect(leaving.defaultPrevented).toBe(true);
      await send();
      await screen.findByText(/is open again/);
      expect(sent()[1]).toEqual(sent()[0]);
    });

    it('LostReply_ThenKeepClosed_ShowsWhatIsStored', async () => {
      histories = [history(), history({ status: 'OPEN', closings: [closing({ reopening })] })];
      reopenings = [lost];
      await openReopen();
      await reopenFor('Late');
      await screen.findByRole('alert');
      await userEvent.click(screen.getByRole('button', { name: 'Keep closed' }));
      expect(await screen.findByText(/^This day may be open again/)).toBeInTheDocument();
      expect(await screen.findByText(/^Open now/)).toBeInTheDocument();
      await userEvent.click(screen.getByRole('button', { name: 'Done' }));
      await waitFor(() => expect(onChanged).toHaveBeenCalledOnce());
    });
  });
});
