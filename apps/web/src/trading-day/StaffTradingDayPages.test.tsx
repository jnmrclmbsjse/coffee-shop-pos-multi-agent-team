import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  cents,
  DayType,
  type CurrentOpenBusinessDay,
  type DayClosing,
  type PackagingReconciliationRow,
  type TradingDayClosingSummary,
} from '@coffee-shop/shared';
import { SignedInAs } from '../auth/session-test-utils';
import { StaffWorkspaceLayout } from '../staff/StaffWorkspace';
import {
  CloseBusinessDayPage,
  OpenBusinessDayPage,
} from './StaffTradingDayPages';

const activeStaff = [
  {
    id: '8ce77958-342f-4c1a-a8dd-bc3fcd71a96a',
    displayName: 'Maya Santos',
  },
  {
    id: '061c7a67-e01e-4b20-b2fb-d83f2ce6997e',
    displayName: 'Leo Cruz',
  },
];

const openDay: CurrentOpenBusinessDay = {
  isOpen: true,
  businessDate: '2026-07-30',
  dayType: DayType.NORMAL,
  openingFloatCents: cents(50000),
  openedByDisplayName: 'Maya Santos',
  openedAt: '2026-07-30T23:00:00.000Z',
};

const noOpenDay: CurrentOpenBusinessDay = {
  isOpen: false,
  businessDate: null,
  dayType: null,
  openingFloatCents: null,
  openedByDisplayName: null,
  openedAt: null,
};

function closingSummary(
  overrides: Partial<TradingDayClosingSummary> = {},
): TradingDayClosingSummary {
  return {
    isOpen: true,
    businessDate: '2026-07-30',
    openingFloatCents: cents(50000),
    cashSalesCents: cents(12500),
    onlineSalesCents: cents(8000),
    grossSalesCents: cents(20500),
    cashTipsCents: cents(500),
    cashInCents: cents(0),
    cashOutCents: cents(0),
    cashExpensesCents: cents(0),
    outstandingChangeCents: cents(100),
    expectedCashCents: cents(63100),
    packaging: [],
    hasClosingStockCount: true,
    ...overrides,
  };
}

function packagingRow(
  overrides: Partial<PackagingReconciliationRow> = {},
): PackagingReconciliationRow {
  return {
    inventoryItemId: 'cup-id',
    itemName: '16 oz Cup',
    openingQty: 20,
    deliveriesQty: 0,
    wastageQty: 0,
    soldQty: 5,
    expectedQty: 15,
    actualQty: 13,
    varianceQty: -2,
    ...overrides,
  };
}

function latestClosing(
  overrides: Partial<DayClosing & { businessDate: string }> = {},
): DayClosing & { businessDate: string } {
  return {
    id: 'closing-id',
    tradingDayId: 'day-id',
    cashCountId: 'cash-count-id',
    businessDate: '2026-07-30',
    openingFloatCents: cents(50_000),
    cashSalesCents: cents(12_500),
    onlineSalesCents: cents(8_000),
    cashTipsCents: cents(500),
    cashInCents: cents(1_000),
    cashOutCents: cents(200),
    cashExpensesCents: cents(300),
    outstandingChangeCents: cents(100),
    expectedCashCents: cents(63_600),
    actualCashCents: cents(63_100),
    varianceCents: cents(-500),
    varianceReason: 'Till was short',
    closedByStaffMemberId: activeStaff[0]!.id,
    closedByNameSnapshot: activeStaff[0]!.displayName,
    closedAt: '2026-07-30T13:00:00.000Z',
    lines: [
      {
        id: 'line-id',
        dayClosingId: 'closing-id',
        inventoryItemId: 'cup-id',
        itemNameSnapshot: '16 oz Cup',
        expectedQty: null,
        actualQty: null,
        varianceQty: -1,
      },
    ],
    ...overrides,
  };
}

function response(status: number, body?: unknown): Response {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function renderOpenPage(signedInStaffMemberId: string | null = null) {
  return render(
    <SignedInAs staffMemberId={signedInStaffMemberId}>
      <MemoryRouter>
        <OpenBusinessDayPage />
      </MemoryRouter>
    </SignedInAs>,
  );
}

function renderClosePage(signedInStaffMemberId: string | null = null) {
  return render(
    <SignedInAs staffMemberId={signedInStaffMemberId}>
      <MemoryRouter>
        <CloseBusinessDayPage />
      </MemoryRouter>
    </SignedInAs>,
  );
}

const OTHER_VALUES =
  'A day was already open with other values. Check the date and the float.';

async function confirmClose(user: ReturnType<typeof userEvent.setup>) {
  await user.click(
    within(screen.getByRole('dialog')).getByRole('button', {
      name: /^Close day/,
    }),
  );
}

describe('staff business-day pages', () => {
  const fetchMock = vi.fn<typeof fetch>();

  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('shows the opening form when no day is open and reports every missing field', async () => {
    fetchMock.mockImplementation(async (url) => {
      const path = new URL(String(url)).pathname;
      if (path === '/trading-day/current') return response(200, noOpenDay);
      if (path === '/inventory/counts/staff') return response(200, activeStaff);
      return response(500);
    });
    const user = userEvent.setup();

    // 4:30 PM on 2 August in UTC is already 3 August in the shop.
    vi.useFakeTimers({ toFake: ['Date'], now: Date.parse('2026-08-02T16:30:00Z') });
    renderOpenPage();

    const date = await screen.findByLabelText('Business date *');
    expect(date).toHaveValue('2026-08-03');
    await user.clear(date);
    await user.click(screen.getByRole('button', { name: 'Open day' }));

    expect(screen.getByText('Choose a business date.')).toBeInTheDocument();
    expect(
      screen.getByText('Choose Normal day or Peak day.'),
    ).toBeInTheDocument();
    expect(
      screen.getByText('Enter the opening cash float.'),
    ).toBeInTheDocument();
    expect(
      screen.getByText('Choose the staff member opening the day.'),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Business date *')).toHaveFocus();
    expect(
      fetchMock.mock.calls.filter(
        ([, init]) => init?.method === 'POST',
      ),
    ).toHaveLength(0);
  });

  it('defaults Opened by to the signed-in staff member', async () => {
    fetchMock.mockImplementation(async (url) => {
      const path = new URL(String(url)).pathname;
      if (path === '/trading-day/current') return response(200, noOpenDay);
      if (path === '/inventory/counts/staff') return response(200, activeStaff);
      return response(500);
    });

    renderOpenPage(activeStaff[1]!.id);

    const openedBy = await screen.findByLabelText('Opened by *');
    expect(openedBy).toHaveValue(activeStaff[1]!.id);
  });

  it('keeps Opened by unselected when the signed-in user is not on the roster', async () => {
    fetchMock.mockImplementation(async (url) => {
      const path = new URL(String(url)).pathname;
      if (path === '/trading-day/current') return response(200, noOpenDay);
      if (path === '/inventory/counts/staff') return response(200, activeStaff);
      return response(500);
    });

    renderOpenPage('4a2a2f4e-0f2a-4a1e-9a0d-6d7c2c0e0000');

    expect(await screen.findByLabelText('Opened by *')).toHaveValue('');
  });

  it('lets the signed-in default be changed to another staff member', async () => {
    fetchMock.mockImplementation(async (url) => {
      const path = new URL(String(url)).pathname;
      if (path === '/trading-day/current') return response(200, noOpenDay);
      if (path === '/inventory/counts/staff') return response(200, activeStaff);
      return response(500);
    });
    const user = userEvent.setup();

    renderOpenPage(activeStaff[1]!.id);

    const openedBy = await screen.findByLabelText('Opened by *');
    await user.selectOptions(openedBy, activeStaff[0]!.id);

    expect(openedBy).toHaveValue(activeStaff[0]!.id);
  });

  it.each([
    ['-0.01', 'Opening cash float cannot be negative.'],
    ['12.345', 'Enter a valid amount in pesos with up to two centavos digits.'],
    ['1000000.01', 'The float can be at most ₱1,000,000.00.'],
  ])('rejects an opening float of %s', async (value, message) => {
    fetchMock.mockImplementation(async (url) => {
      const path = new URL(String(url)).pathname;
      if (path === '/trading-day/current') return response(200, noOpenDay);
      if (path === '/inventory/counts/staff') return response(200, activeStaff);
      return response(500);
    });
    const user = userEvent.setup();

    renderOpenPage();

    fireEvent.change(await screen.findByLabelText('Business date *'), {
      target: { value: '2026-07-31' },
    });
    await user.click(screen.getByRole('radio', { name: 'Normal day' }));
    await user.type(screen.getByLabelText('Opening cash float *'), value);
    await user.selectOptions(
      screen.getByLabelText('Opened by *'),
      activeStaff[0]!.id,
    );
    await user.click(screen.getByRole('button', { name: 'Open day' }));

    expect(screen.getByText(message)).toBeInTheDocument();
    expect(
      fetchMock.mock.calls.filter(
        ([, init]) => init?.method === 'POST',
      ),
    ).toHaveLength(0);
  });

  it.each([
    [
      'WasStored',
      {
        ...openDay,
        businessDate: '2026-07-31',
        dayType: DayType.PEAK,
      },
      null,
    ],
    [
      'IsUnknown',
      noOpenDay,
      'We could not confirm that the day was opened. Tap Open day again: it will not be opened twice.',
    ],
  ])('OpenDay_WithoutAnAnswerThat%s_ShowsTheTrueDay', async (_name, stored, message) => {
    let current: object = noOpenDay;
    fetchMock.mockImplementation(async (url) => {
      const path = new URL(String(url)).pathname;
      if (path === '/trading-day/current') return response(200, current);
      if (path === '/inventory/counts/staff') return response(200, activeStaff);
      current = stored;
      throw new TypeError('offline');
    });
    const user = userEvent.setup();
    renderOpenPage();
    fireEvent.change(await screen.findByLabelText('Business date *'), {
      target: { value: '2026-07-31' },
    });
    await user.click(await screen.findByRole('radio', { name: 'Peak day' }));
    await user.type(screen.getByLabelText('Opening cash float *'), '500');
    await user.selectOptions(
      screen.getByLabelText('Opened by *'),
      activeStaff[0]!.id,
    );
    await user.click(screen.getByRole('button', { name: 'Open day' }));

    if (message) {
      expect(await screen.findByText(message)).toBeInTheDocument();
    } else {
      await waitFor(() =>
        expect(
          screen.queryByRole('button', { name: 'Open day' }),
        ).not.toBeInTheDocument(),
      );
      expect(screen.queryByText(OTHER_VALUES)).not.toBeInTheDocument();
    }
  });

  it.each([
    ['TheSameDay', {}, false],
    ['AnotherDate', { businessDate: '2026-07-29' }, true],
    ['AnotherDayType', { dayType: DayType.PEAK }, true],
    ['AnotherFloat', { openingFloatCents: cents(50_001) }, true],
    ['AnotherOpener', { openedByDisplayName: 'Leo Cruz' }, true],
  ])('OpenDay_RefusedWith%s_SaysWhenTheValuesDiffer', async (_name, other, differs) => {
    let current: CurrentOpenBusinessDay = noOpenDay;
    fetchMock.mockImplementation(async (url) => {
      const path = new URL(String(url)).pathname;
      if (path === '/trading-day/current') return response(200, current);
      if (path === '/inventory/counts/staff') return response(200, activeStaff);
      current = { ...openDay, ...other };
      return response(409, { message: 'A business day is already open' });
    });
    const user = userEvent.setup();
    renderOpenPage(activeStaff[0]!.id);
    fireEvent.change(await screen.findByLabelText('Business date *'), {
      target: { value: '2026-07-30' },
    });
    await user.click(screen.getByRole('radio', { name: 'Normal day' }));
    await user.type(screen.getByLabelText('Opening cash float *'), '500');
    await user.click(screen.getByRole('button', { name: 'Open day' }));

    expect(await screen.findByText('Day open')).toBeInTheDocument();
    if (differs) {
      expect(screen.getByRole('alert')).toHaveTextContent(OTHER_VALUES);
    } else {
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    }
  });

  it('submits integer cents once and disables opening while the request is in flight', async () => {
    let finishOpen: ((value: Response) => void) | undefined;
    fetchMock.mockImplementation(async (url, init) => {
      const path = new URL(String(url)).pathname;
      if (path === '/trading-day/current') return response(200, noOpenDay);
      if (path === '/inventory/counts/staff') return response(200, activeStaff);
      if (path === '/trading-day/open' && init?.method === 'POST') {
        return new Promise<Response>((resolve) => {
          finishOpen = resolve;
        });
      }
      return response(500);
    });
    const user = userEvent.setup();

    renderOpenPage();

    fireEvent.change(await screen.findByLabelText('Business date *'), {
      target: { value: '2026-07-31' },
    });
    await user.click(screen.getByRole('radio', { name: 'Peak day' }));
    await user.type(screen.getByLabelText('Opening cash float *'), '500.25');
    await user.selectOptions(
      screen.getByLabelText('Opened by *'),
      activeStaff[0]!.id,
    );
    await user.click(screen.getByRole('button', { name: 'Open day' }));

    expect(
      screen.getByRole('button', { name: 'Opening day…' }),
    ).toHaveAttribute('aria-disabled', 'true');
    expect(fetchMock).toHaveBeenLastCalledWith(
      'http://localhost:3000/trading-day/open',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({
          businessDate: '2026-07-31',
          dayType: DayType.PEAK,
          openingFloatCents: 50025,
          openedByStaffMemberId: activeStaff[0]!.id,
        }),
      }),
    );

    finishOpen?.(response(201, { ...openDay, dayType: DayType.PEAK }));
    expect(
      await screen.findByRole('heading', { name: '30 Jul 2026' }),
    ).toBeInTheDocument();
  });

  describe('the business date', () => {
    const openedWith = () =>
      fetchMock.mock.calls
        .filter(([, init]) => init?.method === 'POST')
        .map(([, init]) => JSON.parse(String(init?.body)));

    /** 28 December in the shop. `opened` answers POST /trading-day/open. */
    async function fillIn(
      opened: () => Response,
      currentAfter: CurrentOpenBusinessDay = noOpenDay,
    ) {
      vi.useFakeTimers({ toFake: ['Date'], now: Date.parse('2026-12-28T02:00:00Z') });
      fetchMock.mockImplementation(async (url, init) => {
        const path = new URL(String(url)).pathname;
        if (path === '/trading-day/current') {
          return response(200, openedWith().length ? currentAfter : noOpenDay);
        }
        if (path === '/inventory/counts/staff') return response(200, activeStaff);
        if (init?.method === 'POST') return opened();
        return response(500);
      });
      const user = userEvent.setup();
      renderOpenPage(activeStaff[0]!.id);
      await user.click(await screen.findByRole('radio', { name: 'Normal day' }));
      await user.type(screen.getByLabelText('Opening cash float *'), '500');
      return user;
    }
    const chooseDate = (value: string) =>
      fireEvent.change(screen.getByLabelText('Business date *'), { target: { value } });
    const tapOpen = (user: ReturnType<typeof userEvent.setup>) =>
      user.click(screen.getByRole('button', { name: 'Open day' }));

    it('OpenDay_WithTheDateLeftAlone_LetsTheServerChooseIt', async () => {
      const user = await fillIn(() => response(201, openDay));
      expect(screen.queryByText(/This is not today/)).not.toBeInTheDocument();
      await tapOpen(user);
      await screen.findByText('Day open');
      expect(openedWith()).toHaveLength(1);
      expect(openedWith()[0]).not.toHaveProperty('businessDate');
    });

    it('OpenDay_ForAMissedDay_WarnsAndSendsIt', async () => {
      const user = await fillIn(() => response(201, openDay));
      const date = screen.getByLabelText('Business date *');
      expect(date).toHaveAttribute('min', '2026-12-21');
      expect(date).toHaveAttribute('max', '2026-12-28');
      chooseDate('2026-12-21');
      expect(date).toHaveAccessibleDescription(
        'This is not today. Orders and cash go into Monday, 21 December 2026. Use an earlier date only for a day you missed.',
      );
      await tapOpen(user);
      expect(openedWith()[0]).toHaveProperty('businessDate', '2026-12-21');
    });

    it.each(['2026-12-20', '2026-12-29', '2027-12-28'])(
      'OpenDay_On%s_DoesNotSayThatOrdersGoThere',
      async (value) => {
        await fillIn(() => response(500));
        chooseDate(value);
        expect(screen.queryByText(/Orders and cash go into/)).toBeNull();
      },
    );

    it('OpenDay_ThatWasClosedAlready_SaysHowItOpensAgain', async () => {
      const message =
        '28 Dec 2026 was already closed. Ask an admin to reopen it: Reports, Details of that day, Closing record, Reopen this day.';
      const user = await fillIn(() => response(409, { message }));
      await tapOpen(user);
      expect(await screen.findByText(message)).toBeInTheDocument();
      expect(screen.getByLabelText('Opening cash float *')).toHaveValue('500');
      // It is about the date that was sent.
      chooseDate('2026-12-26');
      expect(screen.queryByText(message)).toBeNull();
    });

    it('OpenDay_OutOfRange_TakesTheLimitsOfTheServer', async () => {
      const message = 'Choose a business date from 22 Dec 2026 to today, 29 Dec 2026.';
      const user = await fillIn(() =>
        response(400, {
          code: 'BUSINESS_DATE_OUT_OF_RANGE',
          message,
          earliestDate: '2026-12-22',
          latestDate: '2026-12-29',
        }),
      );
      chooseDate('2026-12-21');
      await tapOpen(user);
      const date = screen.getByLabelText('Business date *');
      expect(await screen.findByText(message)).toHaveAttribute('id', 'businessDate-error');
      expect(date).toHaveFocus();
      expect(date).toHaveAttribute('min', '2026-12-22');
      expect(date).toHaveAttribute('max', '2026-12-29');
    });

    it('OpenDay_WithALostReply_ShowsTheDayThatWasOpened', async () => {
      const lost = () => {
        throw new TypeError('Failed to fetch');
      };
      const user = await fillIn(lost, openDay);
      await tapOpen(user);
      expect(await screen.findByText('Day open')).toBeInTheDocument();
      expect(openedWith()).toHaveLength(1);
    });

    it('OpenDay_WithALostReplyAndNoDay_SaysToTapAgain', async () => {
      const lost = () => {
        throw new TypeError('Failed to fetch');
      };
      const user = await fillIn(lost);
      await tapOpen(user);
      expect(
        await screen.findByText(/Tap Open day again: it will not be opened twice/),
      ).toBeInTheDocument();
    });
  });

  it('OpenDay_LeftOpen_FollowsTheHeader', async () => {
    const message = '28 Dec 2026 was already closed. Ask an admin to reopen it.';
    let current: CurrentOpenBusinessDay = noOpenDay;
    fetchMock.mockImplementation(async (url, init) => {
      const path = new URL(String(url)).pathname;
      if (init?.method === 'POST') return response(409, { message });
      if (path === '/trading-day/current') return response(200, current);
      if (path === '/inventory/counts/staff') return response(200, activeStaff);
      return response(500);
    });
    const user = userEvent.setup();
    render(
      <SignedInAs staffMemberId={activeStaff[0]!.id}>
        <MemoryRouter initialEntries={['/pos/open']}>
          <Routes>
            <Route element={<StaffWorkspaceLayout />}>
              <Route path="/pos/open" element={<OpenBusinessDayPage />} />
            </Route>
          </Routes>
        </MemoryRouter>
      </SignedInAs>,
    );
    await user.click(await screen.findByRole('radio', { name: 'Normal day' }));
    await user.type(screen.getByLabelText('Opening cash float *'), '500');
    await user.click(screen.getByRole('button', { name: 'Open day' }));
    await screen.findByText(message);

    const headerRefreshes = () => act(async () => void fireEvent.focus(window));
    current = openDay;
    await headerRefreshes();
    expect(await screen.findByText('Day open')).toBeInTheDocument();
    expect(screen.queryByText(message)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Open day' })).toBeNull();

    current = noOpenDay;
    await headerRefreshes();
    expect(await screen.findByRole('button', { name: 'Open day' })).toBeInTheDocument();
    expect(screen.queryByText(message)).toBeNull();
    expect(screen.getByLabelText('Opened by *')).toHaveValue(activeStaff[0]!.id);
  });

  it('shows all open-day summary fields and no opening control when a day is open', async () => {
    fetchMock.mockResolvedValueOnce(response(200, openDay));

    renderOpenPage();

    expect(
      await screen.findByRole('heading', { name: '30 Jul 2026' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Normal day')).toBeInTheDocument();
    expect(screen.getByText('₱500.00')).toBeInTheDocument();
    expect(screen.getByText('Maya Santos')).toBeInTheDocument();
    expect(screen.getByText('7:00 AM')).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /open day/i }),
    ).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Business date *')).not.toBeInTheDocument();
  });

  it('shows the advisory link without blocking close when no closing count exists', async () => {
    fetchMock.mockImplementation(async (url) => {
      const path = new URL(String(url)).pathname;
      if (path === '/trading-day/current/closing-summary') {
        return response(
          200,
          closingSummary({
            hasClosingStockCount: false,
            packaging: [
              {
                inventoryItemId: 'cup-id',
                itemName: '16 oz Cup',
                openingQty: 0,
                deliveriesQty: 0,
                wastageQty: 0,
                soldQty: 0,
                expectedQty: 0,
                actualQty: null,
                varianceQty: null,
              },
            ],
          }),
        );
      }
      if (path === '/inventory/counts/staff') return response(200, activeStaff);
      return response(500);
    });

    renderClosePage();

    const link = await screen.findByRole('link', {
      name: 'Do the closing count.',
    });
    expect(link).toHaveAttribute('href', '/pos/closing');
    expect(screen.getByText('— no closing count')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Close day' })).toBeEnabled();
  });

  it('says that the expected cups are shown after the count', async () => {
    fetchMock.mockImplementation(async (url) => {
      const path = new URL(String(url)).pathname;
      if (path === '/trading-day/current/closing-summary') {
        return response(
          200,
          closingSummary({
            packaging: [
              {
                inventoryItemId: 'cup-id',
                itemName: '16 oz Cup',
                expectedQty: null,
                actualQty: null,
                varianceQty: null,
                expectedAfterCount: true,
              },
            ],
          }),
        );
      }
      if (path === '/inventory/counts/staff') return response(200, activeStaff);
      return response(500);
    });

    renderClosePage();

    const row = (await screen.findByRole('rowheader', { name: '16 oz Cup' }))
      .closest('tr')!;
    expect(
      within(row)
        .getAllByRole('cell')
        .map((cell) => cell.textContent),
    ).toEqual([
      '— shown after the count',
      '— not in count',
      '— needs count',
    ]);
  });

  it('distinguishes unknown packaging quantities from a genuine zero', async () => {
    fetchMock.mockImplementation(async (url) => {
      const path = new URL(String(url)).pathname;
      if (path === '/trading-day/current/closing-summary') {
        return response(
          200,
          closingSummary({
            packaging: [
              {
                inventoryItemId: 'unknown-opening',
                itemName: '12 oz Cup',
                openingQty: null,
                deliveriesQty: 0,
                wastageQty: 0,
                soldQty: 0,
                expectedQty: null,
                actualQty: 4,
                varianceQty: null,
              },
              {
                inventoryItemId: 'genuine-zero',
                itemName: '12 oz Lid',
                openingQty: 0,
                deliveriesQty: 0,
                wastageQty: 0,
                soldQty: 0,
                expectedQty: 0,
                actualQty: 0,
                varianceQty: 0,
              },
              {
                inventoryItemId: 'unknown-actual',
                itemName: '16 oz Cup',
                openingQty: 8,
                deliveriesQty: 0,
                wastageQty: 0,
                soldQty: 0,
                expectedQty: 8,
                actualQty: null,
                varianceQty: null,
              },
            ],
          }),
        );
      }
      if (path === '/inventory/counts/staff') return response(200, activeStaff);
      return response(500);
    });

    renderClosePage();

    const table = await screen.findByRole('table');
    expect(within(table).getByText('— no opening count')).toBeInTheDocument();
    expect(within(table).getByText('— not in count')).toBeInTheDocument();
    expect(within(table).getByText('0 Balanced')).toBeInTheDocument();
    const zeroRow = within(table)
      .getByRole('rowheader', { name: '12 oz Lid' })
      .closest('tr');
    expect(zeroRow).not.toBeNull();
    expect(within(zeroRow!).getAllByText('0')).toHaveLength(2);
    expect(
      screen.queryByText('No closing count submitted yet.'),
    ).not.toBeInTheDocument();
  });

  it('defaults Closed by to the signed-in staff member', async () => {
    fetchMock.mockImplementation(async (url) => {
      const path = new URL(String(url)).pathname;
      if (path === '/trading-day/current/closing-summary') {
        return response(200, closingSummary());
      }
      if (path === '/inventory/counts/staff') return response(200, activeStaff);
      return response(500);
    });

    renderClosePage(activeStaff[1]!.id);

    expect(await screen.findByLabelText('Closed by *')).toHaveValue(
      activeStaff[1]!.id,
    );
  });

  it('keeps Closed by unselected when the signed-in user is not on the roster', async () => {
    fetchMock.mockImplementation(async (url) => {
      const path = new URL(String(url)).pathname;
      if (path === '/trading-day/current/closing-summary') {
        return response(200, closingSummary());
      }
      if (path === '/inventory/counts/staff') return response(200, activeStaff);
      return response(500);
    });

    renderClosePage('4a2a2f4e-0f2a-4a1e-9a0d-6d7c2c0e0000');

    expect(await screen.findByLabelText('Closed by *')).toHaveValue('');
  });

  it('lets the signed-in Closed by default be changed', async () => {
    fetchMock.mockImplementation(async (url) => {
      const path = new URL(String(url)).pathname;
      if (path === '/trading-day/current/closing-summary') {
        return response(200, closingSummary());
      }
      if (path === '/inventory/counts/staff') return response(200, activeStaff);
      return response(500);
    });
    const user = userEvent.setup();

    renderClosePage(activeStaff[1]!.id);

    const closedBy = await screen.findByLabelText('Closed by *');
    await user.selectOptions(closedBy, activeStaff[0]!.id);

    expect(closedBy).toHaveValue(activeStaff[0]!.id);
  });

  it('renders every cash-summary term, including excluded online sales and zeroes', async () => {
    fetchMock.mockImplementation(async (url) => {
      const path = new URL(String(url)).pathname;
      if (path === '/trading-day/current/closing-summary') {
        return response(200, closingSummary());
      }
      if (path === '/inventory/counts/staff') return response(200, activeStaff);
      return response(500);
    });

    renderClosePage();

    await screen.findByRole('heading', { name: 'Cash summary' });
    for (const label of [
      'Cash float',
      'Cash sales',
      'Online sales (excluded)',
      'Cash tips',
      'Cash added to drawer',
      'Cash taken from drawer',
      'Expenses (cash)',
      'Change owed (still in drawer)',
      'Expected cash',
    ]) {
      expect(screen.getByText(label)).toBeInTheDocument();
    }
    expect(
      screen.getByText('Does not contribute to expected cash.'),
    ).toBeInTheDocument();
    expect(screen.getAllByText('+₱0.00')).toHaveLength(1);
    expect(screen.getAllByText('−₱0.00')).toHaveLength(2);
  });

  it('updates discrepancy live for balanced, short, and over counts', async () => {
    fetchMock.mockImplementation(async (url) => {
      const path = new URL(String(url)).pathname;
      if (path === '/trading-day/current/closing-summary') {
        return response(200, closingSummary({ expectedCashCents: cents(10000) }));
      }
      if (path === '/inventory/counts/staff') return response(200, activeStaff);
      return response(500);
    });
    const user = userEvent.setup();

    renderClosePage();

    const input = await screen.findByLabelText('Actual cash counted *');
    await user.type(input, '100.00');
    expect(screen.getByText('₱0.00 Balanced')).toBeInTheDocument();
    await user.clear(input);
    await user.type(input, '95.50');
    expect(screen.getByText('▾ Short ₱4.50')).toBeInTheDocument();
    await user.clear(input);
    await user.type(input, '104.50');
    expect(screen.getByText('▴ Over ₱4.50')).toBeInTheDocument();
  });

  it('rejects missing close fields without submitting', async () => {
    fetchMock.mockImplementation(async (url) => {
      const path = new URL(String(url)).pathname;
      if (path === '/trading-day/current/closing-summary') {
        return response(200, closingSummary());
      }
      if (path === '/inventory/counts/staff') return response(200, activeStaff);
      return response(500);
    });
    const user = userEvent.setup();

    renderClosePage();

    await user.click(await screen.findByRole('button', { name: 'Close day' }));

    expect(screen.getByText('Enter the actual cash counted.')).toBeInTheDocument();
    expect(
      screen.getByText('Choose the staff member closing the day.'),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Actual cash counted *')).toHaveFocus();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(
      fetchMock.mock.calls.filter(
        ([url, init]) =>
          new URL(String(url)).pathname === '/trading-day/close' &&
          init?.method === 'POST',
      ),
    ).toHaveLength(0);
  });

  it('lists only a cash discrepancy and starts focus on the heading', async () => {
    fetchMock.mockImplementation(async (url) => {
      const path = new URL(String(url)).pathname;
      if (path === '/trading-day/current/closing-summary') {
        return response(200, closingSummary());
      }
      if (path === '/inventory/counts/staff') return response(200, activeStaff);
      return response(500);
    });
    const user = userEvent.setup();

    renderClosePage(activeStaff[0]!.id);
    await user.type(await screen.findByLabelText('Actual cash counted *'), '630.00');
    await user.click(screen.getByRole('button', { name: 'Close day' }));

    const dialog = screen.getByRole('dialog', {
      name: 'Close Thursday, 30 July 2026 with these discrepancies?',
    });
    expect(within(dialog).getByText('Cash in drawer')).toBeInTheDocument();
    expect(within(dialog).getByText('▾ Short ₱1.00')).toBeInTheDocument();
    expect(
      within(dialog).getByText(
        'These discrepancies will be recorded with the close and visible to administrators in the daily reconciliation and cup / lid reports.',
      ),
    ).toBeInTheDocument();
    expect(
      within(dialog).getByRole('heading', {
        name: 'Close Thursday, 30 July 2026 with these discrepancies?',
      }),
    ).toHaveFocus();
  });

  it('lists discrepant packaging and omits balanced cash and packaging', async () => {
    fetchMock.mockImplementation(async (url) => {
      const path = new URL(String(url)).pathname;
      if (path === '/trading-day/current/closing-summary') {
        return response(
          200,
          closingSummary({
            packaging: [
              packagingRow(),
              packagingRow({
                inventoryItemId: 'lid-id',
                itemName: '16 oz Lid',
                expectedQty: 12,
                actualQty: 12,
                varianceQty: 0,
              }),
            ],
          }),
        );
      }
      if (path === '/inventory/counts/staff') return response(200, activeStaff);
      return response(500);
    });
    const user = userEvent.setup();

    renderClosePage(activeStaff[0]!.id);
    await user.type(await screen.findByLabelText('Actual cash counted *'), '631.00');
    await user.click(screen.getByRole('button', { name: 'Close day' }));

    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('16 oz Cup')).toBeInTheDocument();
    expect(within(dialog).getByText('15')).toBeInTheDocument();
    expect(within(dialog).getByText('13')).toBeInTheDocument();
    expect(within(dialog).getByText('▾ Short 2')).toBeInTheDocument();
    expect(within(dialog).queryByText('16 oz Lid')).not.toBeInTheDocument();
    expect(within(dialog).queryByText('Cash in drawer')).not.toBeInTheDocument();
  });

  it('ClosingItems_WithSizes_ShowTheSizeBeforeAndAfterClosing', async () => {
    const closing = latestClosing({
      lines: [
        {
          id: 'line-id',
          dayClosingId: 'closing-id',
          inventoryItemId: 'cup-id',
          itemNameSnapshot: 'Paper cup',
          expectedQty: 15,
          actualQty: 13,
          varianceQty: -2,
        },
      ],
    });
    fetchMock.mockImplementation(async (url, init) => {
      const path = new URL(String(url)).pathname;
      if (path === '/trading-day/current/closing-summary') {
        return response(200, closingSummary({
          packaging: [
            packagingRow({ itemName: 'Paper cup' }),
            packagingRow({ inventoryItemId: 'cup-12-id', itemName: 'Paper cup' }),
          ],
        }));
      }
      if (path === '/inventory/counts/closing-sheet') {
        return response(200, {
          items: [
            { id: 'cup-id', name: 'Paper cup', size: '16oz' },
            { id: 'cup-12-id', name: 'Paper cup', size: '12oz' },
          ],
        });
      }
      if (path === '/inventory/counts/staff') return response(200, activeStaff);
      if (path === '/trading-day/close' && init?.method === 'POST') {
        return response(201, closing);
      }
      if (path === '/trading-day/latest-closing') return response(200, { closing });
      return response(500);
    });
    const user = userEvent.setup();
    renderClosePage(activeStaff[0]!.id);
    expect(await screen.findByRole('rowheader', { name: 'Paper cup · 16oz' })).toBeInTheDocument();
    expect(screen.getByRole('rowheader', { name: 'Paper cup · 12oz' })).toBeInTheDocument();

    await user.type(screen.getByLabelText('Actual cash counted *'), '631.00');
    await user.click(screen.getByRole('button', { name: 'Close day' }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('Paper cup · 12oz')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Close day anyway' }));
    expect(await screen.findByRole('heading', { name: 'Last closed day' })).toBeInTheDocument();
    expect(screen.getByRole('rowheader', { name: 'Paper cup · 16oz' })).toBeInTheDocument();
  });

  it('renders an unknown packaging balance with its missing-count detail', async () => {
    fetchMock.mockImplementation(async (url) => {
      const path = new URL(String(url)).pathname;
      if (path === '/trading-day/current/closing-summary') {
        return response(
          200,
          closingSummary({
            packaging: [
              packagingRow({
                expectedQty: null,
                actualQty: 13,
                varianceQty: null,
              }),
            ],
          }),
        );
      }
      if (path === '/inventory/counts/staff') return response(200, activeStaff);
      return response(500);
    });
    const user = userEvent.setup();

    renderClosePage(activeStaff[0]!.id);
    await user.type(await screen.findByLabelText('Actual cash counted *'), '631.00');
    await user.click(screen.getByRole('button', { name: 'Close day' }));

    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('— no opening count')).toBeInTheDocument();
    expect(within(dialog).getByText('— needs opening count')).toBeInTheDocument();
  });

  it.each([
    [
      'no full count to start from',
      {
        expectedQty: null,
        actualQty: 85,
        closingCount: { counterQty: 35, storageQty: 50, totalQty: 85 },
      },
      ['— no full count yet', '85', '— no full count to compare'],
      '— no full count to compare',
    ],
    [
      'a closing count without storage',
      {
        expectedQty: 90,
        actualQty: null,
        closingCount: { counterQty: 35, storageQty: null, totalQty: null },
      },
      ['90', '— storage not counted', '— needs count'],
      '— needs counter and storage',
    ],
    [
      'a closing count without the counter',
      {
        expectedQty: 90,
        actualQty: null,
        closingCount: { counterQty: null, storageQty: 50, totalQty: null },
      },
      ['90', '— counter not counted', '— needs count'],
      '— needs counter and storage',
    ],
    [
      'an item left out of the closing count',
      { expectedQty: 90, actualQty: null, closingCount: null },
      ['90', '— not in count', '— needs count'],
      '— needs counter and storage',
    ],
  ])(
    'StorageCount_%s_SaysWhatIsMissing',
    async (_case, figures, [expected, actual, balance], detail) => {
      fetchMock.mockImplementation(async (url) => {
        const path = new URL(String(url)).pathname;
        if (path === '/trading-day/current/closing-summary') {
          return response(
            200,
            closingSummary({
              packaging: [
                packagingRow({
                  basis: 'COUNTER_AND_STORAGE',
                  varianceQty: null,
                  ...figures,
                }),
              ],
            }),
          );
        }
        if (path === '/inventory/counts/staff') return response(200, activeStaff);
        return response(500);
      });
      const user = userEvent.setup();

      renderClosePage(activeStaff[0]!.id);
      const row = await screen.findByRole('row', { name: /16 oz Cup/ });
      expect(
        within(row).getAllByRole('cell').map((cell) => cell.textContent),
      ).toEqual([expected, actual, balance]);

      await user.type(screen.getByLabelText('Actual cash counted *'), '631.00');
      await user.click(screen.getByRole('button', { name: 'Close day' }));
      expect(
        within(screen.getByRole('dialog'))
          .getAllByRole('definition')
          .map((figure) => figure.textContent),
      ).toEqual([expected, actual, detail]);
    },
  );

  it('Go back preserves close fields and does not call the close API', async () => {
    fetchMock.mockImplementation(async (url) => {
      const path = new URL(String(url)).pathname;
      if (path === '/trading-day/current/closing-summary') {
        return response(200, closingSummary());
      }
      if (path === '/inventory/counts/staff') return response(200, activeStaff);
      return response(500);
    });
    const user = userEvent.setup();

    renderClosePage();
    await user.type(await screen.findByLabelText('Actual cash counted *'), '630.00');
    await user.type(
      screen.getByLabelText('Discrepancy reason (optional)'),
      'Drawer recount needed',
    );
    await user.selectOptions(
      screen.getByLabelText('Closed by *'),
      activeStaff[1]!.id,
    );
    await user.click(screen.getByRole('button', { name: 'Close day' }));
    await user.click(screen.getByRole('button', { name: 'Go back' }));

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Actual cash counted *')).toHaveValue('630.00');
    expect(screen.getByLabelText('Discrepancy reason (optional)')).toHaveValue(
      'Drawer recount needed',
    );
    expect(screen.getByLabelText('Closed by *')).toHaveValue(activeStaff[1]!.id);
    expect(screen.getByRole('button', { name: 'Close day' })).toHaveFocus();
    expect(
      fetchMock.mock.calls.filter(
        ([url, init]) =>
          new URL(String(url)).pathname === '/trading-day/close' &&
          init?.method === 'POST',
      ),
    ).toHaveLength(0);
  });

  it('dismisses with Escape or Close, but not a press outside, without closing the day', async () => {
    fetchMock.mockImplementation(async (url) => {
      const path = new URL(String(url)).pathname;
      if (path === '/trading-day/current/closing-summary') {
        return response(200, closingSummary());
      }
      if (path === '/inventory/counts/staff') return response(200, activeStaff);
      return response(500);
    });
    const user = userEvent.setup();

    renderClosePage(activeStaff[0]!.id);
    await user.type(await screen.findByLabelText('Actual cash counted *'), '630.00');
    const closeButton = screen.getByRole('button', { name: 'Close day' });
    await user.click(closeButton);
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    await user.click(closeButton);
    const dialog = screen.getByRole('dialog');
    fireEvent.mouseDown(dialog.parentElement!);
    expect(dialog).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(closeButton).toHaveFocus();
    expect(
      fetchMock.mock.calls.filter(
        ([url, init]) =>
          new URL(String(url)).pathname === '/trading-day/close' &&
          init?.method === 'POST',
      ),
    ).toHaveLength(0);
  });

  it('confirms one close with a null reason and disables both dialog actions', async () => {
    fetchMock.mockImplementation(async (url, init) => {
      const path = new URL(String(url)).pathname;
      if (path === '/trading-day/current/closing-summary') {
        return response(200, closingSummary());
      }
      if (path === '/inventory/counts/staff') return response(200, activeStaff);
      if (path === '/trading-day/close' && init?.method === 'POST') {
        return new Promise<Response>(() => undefined);
      }
      return response(500);
    });
    const user = userEvent.setup();

    renderClosePage(activeStaff[0]!.id);
    await user.type(await screen.findByLabelText('Actual cash counted *'), '630.00');
    await user.click(screen.getByRole('button', { name: 'Close day' }));
    await user.click(screen.getByRole('button', { name: 'Close day anyway' }));

    const dialog = screen.getByRole('dialog');
    const goBack = within(dialog).getByRole('button', { name: 'Go back' });
    expect(goBack).toHaveAttribute('aria-disabled', 'true');
    await user.click(goBack);
    expect(dialog).toBeInTheDocument();
    expect(
      within(dialog).getByRole('button', { name: 'Closing day…' }),
    ).toHaveAttribute('aria-disabled', 'true');
    const closeCalls = fetchMock.mock.calls.filter(
      ([url, init]) =>
        new URL(String(url)).pathname === '/trading-day/close' &&
        init?.method === 'POST',
    );
    expect(closeCalls).toHaveLength(1);
    expect(JSON.parse(String(closeCalls[0]![1]?.body))).toEqual({
      clientGeneratedId: expect.any(String),
      actualCashCents: 63000,
      varianceReason: null,
      closedByStaffMemberId: activeStaff[0]!.id,
      expectedCashCents: 63100,
      businessDate: '2026-07-30',
      reopeningId: null,
    });
  });

  it('CloseDay_RefusedAfterAChangedAmount_ShowsTheStoredClosing', async () => {
    let closes = 0;
    let firstId = '';
    fetchMock.mockImplementation(async (url, init) => {
      const path = new URL(String(url)).pathname;
      if (path === '/trading-day/current/closing-summary') {
        return response(200, closingSummary({ isOpen: closes < 2 }));
      }
      if (path === '/inventory/counts/staff') return response(200, activeStaff);
      if (path === '/trading-day/latest-closing') {
        return response(200, {
          closing: { ...latestClosing(), id: firstId, businessDate: closingSummary().businessDate },
        });
      }
      if (path === '/trading-day/close' && init?.method === 'POST') {
        closes += 1;
        // The first one is stored, and its reply is lost.
        if (closes === 1) {
          firstId = (JSON.parse(String(init.body)) as { clientGeneratedId: string }).clientGeneratedId;
          throw new TypeError('offline');
        }
        return response(409, { message: 'No business day is open' });
      }
      return response(500);
    });
    const user = userEvent.setup();
    renderClosePage(activeStaff[0]!.id);
    const amount = await screen.findByLabelText('Actual cash counted *');
    for (const value of ['630.00', '640.00']) {
      await user.clear(amount);
      await user.type(amount, value);
      await user.click(screen.getByRole('button', { name: 'Close day' }));
      await user.click(screen.getByRole('button', { name: 'Close day anyway' }));
      await waitFor(() =>
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument(),
      );
    }

    expect(
      await screen.findByText('Business day closed.'),
    ).toBeInTheDocument();
    expect(await screen.findByText('Till was short')).toBeInTheDocument();
    expect(screen.queryByText('No business day is open')).not.toBeInTheDocument();
  });

  it('reuses the close attempt id after a failed confirmed close', async () => {
    let closeAttempts = 0;
    fetchMock.mockImplementation(async (url, init) => {
      const path = new URL(String(url)).pathname;
      if (path === '/trading-day/current/closing-summary') {
        return response(200, closingSummary());
      }
      if (path === '/inventory/counts/staff') return response(200, activeStaff);
      if (path === '/trading-day/close' && init?.method === 'POST') {
        closeAttempts += 1;
        return closeAttempts === 1
          ? response(500)
          : new Promise<Response>(() => undefined);
      }
      return response(500);
    });
    const user = userEvent.setup();

    renderClosePage(activeStaff[0]!.id);
    await user.type(await screen.findByLabelText('Actual cash counted *'), '630.00');
    await user.click(screen.getByRole('button', { name: 'Close day' }));
    await user.click(screen.getByRole('button', { name: 'Close day anyway' }));
    expect(
      await screen.findByText(/It will not be closed twice/),
    ).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Close day' }));
    await user.click(screen.getByRole('button', { name: 'Close day anyway' }));
    await waitFor(() => expect(closeAttempts).toBe(2));

    const attemptIds = fetchMock.mock.calls
      .filter(
        ([url, init]) =>
          new URL(String(url)).pathname === '/trading-day/close' &&
          init?.method === 'POST',
      )
      .map(([, init]) => JSON.parse(String(init?.body)).clientGeneratedId);
    expect(attemptIds[0]).toBe(attemptIds[1]);
  });

  it.each([
    ['-1.00', 'Actual cash counted cannot be negative.'],
    ['1.001', 'Enter a valid amount in pesos with up to two centavos digits.'],
    ['1000000.01', 'The cash counted can be at most ₱1,000,000.00.'],
  ])('rejects an actual cash count of %s', async (value, message) => {
    fetchMock.mockImplementation(async (url) => {
      const path = new URL(String(url)).pathname;
      if (path === '/trading-day/current/closing-summary') {
        return response(200, closingSummary());
      }
      if (path === '/inventory/counts/staff') return response(200, activeStaff);
      return response(500);
    });
    const user = userEvent.setup();

    renderClosePage();

    await user.type(await screen.findByLabelText('Actual cash counted *'), value);
    await user.selectOptions(
      screen.getByLabelText('Closed by *'),
      activeStaff[0]!.id,
    );
    await user.click(screen.getByRole('button', { name: 'Close day' }));

    expect(screen.getByText(message)).toBeInTheDocument();
  });

  it('submits close in cents and makes the action unavailable in flight', async () => {
    fetchMock.mockImplementation(async (url, init) => {
      const path = new URL(String(url)).pathname;
      if (path === '/trading-day/current/closing-summary') {
        return response(
          200,
          closingSummary({
            packaging: [
              packagingRow({
                expectedQty: 15,
                actualQty: 15,
                varianceQty: 0,
              }),
            ],
          }),
        );
      }
      if (path === '/inventory/counts/staff') return response(200, activeStaff);
      if (path === '/trading-day/close' && init?.method === 'POST') {
        return new Promise<Response>(() => undefined);
      }
      return response(500);
    });
    const user = userEvent.setup();

    renderClosePage();

    await user.type(await screen.findByLabelText('Actual cash counted *'), '631.00');
    await user.type(screen.getByLabelText('Discrepancy reason (optional)'), ' Balanced ');
    await user.selectOptions(
      screen.getByLabelText('Closed by *'),
      activeStaff[1]!.id,
    );
    await user.click(screen.getByRole('button', { name: 'Close day' }));

    await confirmClose(user);
    expect(
      within(screen.getByRole('dialog')).getByRole('button', {
        name: 'Closing day…',
      }),
    ).toHaveAttribute('aria-disabled', 'true');
    const closeCall = fetchMock.mock.calls.find(
      ([url, init]) =>
        new URL(String(url)).pathname === '/trading-day/close' &&
        init?.method === 'POST',
    );
    expect(closeCall).toBeDefined();
    expect(JSON.parse(String(closeCall?.[1]?.body))).toEqual({
      clientGeneratedId: expect.any(String),
      actualCashCents: 63100,
      varianceReason: 'Balanced',
      closedByStaffMemberId: activeStaff[1]!.id,
      expectedCashCents: 63100,
      businessDate: '2026-07-30',
      reopeningId: null,
    });
  });

  it('explains that there is no day to close and offers no submission', async () => {
    fetchMock.mockImplementation(async (url) => {
      const path = new URL(String(url)).pathname;
      if (path === '/trading-day/current/closing-summary') {
        return response(200, {
          ...closingSummary(),
          isOpen: false,
          businessDate: null,
        });
      }
      if (path === '/trading-day/latest-closing') {
        return response(200, { closing: null });
      }
      return response(500);
    });

    renderClosePage();

    expect(
      await screen.findByText('No business day is open to close.'),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Close day' }),
    ).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Actual cash counted *')).not.toBeInTheDocument();
  });

  it('shows the latest stored closing and packaging when no day is open', async () => {
    fetchMock.mockImplementation(async (url) => {
      const path = new URL(String(url)).pathname;
      if (path === '/trading-day/current/closing-summary') {
        return response(200, {
          ...closingSummary(),
          isOpen: false,
          businessDate: null,
        });
      }
      if (path === '/trading-day/latest-closing') {
        return response(200, { closing: latestClosing() });
      }
      return response(500);
    });

    renderClosePage();

    expect(
      await screen.findByRole('heading', { name: 'Last closed day' }),
    ).toBeInTheDocument();
    expect(screen.getByText('30 Jul 2026')).toBeInTheDocument();
    expect(screen.getByText('Maya Santos')).toBeInTheDocument();
    expect(screen.getByText('Actual cash counted')).toBeInTheDocument();
    expect(screen.getByText('₱631.00')).toBeInTheDocument();
    expect(screen.getByText('▾ Short ₱5.00')).toBeInTheDocument();
    expect(screen.getByText('Till was short')).toBeInTheDocument();
    for (const label of [
      'Opening float',
      'Cash sales',
      'Online sales (excluded)',
      'Cash tips',
      'Cash added to drawer',
      'Cash taken from drawer',
      'Expenses (cash)',
      'Change owed (still in drawer)',
      'Expected cash',
    ]) {
      expect(screen.getByText(label)).toBeInTheDocument();
    }
    const row = screen.getByRole('row', { name: /16 oz Cup/ });
    expect(within(row).getAllByRole('cell').map((cell) => cell.textContent)).toEqual([
      'Short 1',
    ]);
    expect(screen.queryByRole('button', { name: 'Close day' })).not.toBeInTheDocument();
  });

  it('never shows the cup amounts of the last closed day, only the difference', async () => {
    const [line] = latestClosing().lines;
    const closing = latestClosing({
      // As an older server sends it.
      lines: [
        { ...line!, expectedQty: 154, actualQty: 154, varianceQty: 0 },
        {
          ...line!,
          inventoryItemId: 'lid-id',
          itemNameSnapshot: 'Lid',
          varianceQty: null,
        },
      ],
    });
    fetchMock.mockImplementation(async (url) => {
      const path = new URL(String(url)).pathname;
      if (path === '/trading-day/current/closing-summary') {
        return response(200, {
          ...closingSummary(),
          isOpen: false,
          businessDate: null,
        });
      }
      if (path === '/trading-day/latest-closing') {
        return response(200, { closing });
      }
      return response(500);
    });

    renderClosePage();

    const row = await screen.findByRole('row', { name: /16 oz Cup/ });
    expect(row).toHaveTextContent('No difference');
    expect(screen.getByRole('row', { name: /^Lid/ })).toHaveTextContent('Not compared');
    expect(document.body).not.toHaveTextContent('154');
  });

  it('CloseDay_WhenItWorks_ShowsTheAnswerAndNotTheLatestClosing', async () => {
    fetchMock.mockImplementation(async (url, init) => {
      const path = new URL(String(url)).pathname;
      if (path === '/trading-day/current/closing-summary') {
        return response(200, closingSummary());
      }
      if (path === '/inventory/counts/staff') return response(200, activeStaff);
      if (path === '/trading-day/close') {
        const { clientGeneratedId: id } = JSON.parse(String(init?.body));
        return response(201, latestClosing({ id, varianceReason: 'From the answer' }));
      }
      // An older day was closed again, so the latest closing is another day.
      if (path === '/trading-day/latest-closing') {
        return response(200, { closing: latestClosing({ businessDate: '2026-07-31' }) });
      }
      return response(500);
    });
    const user = userEvent.setup();

    renderClosePage(activeStaff[0]!.id);
    await user.type(await screen.findByLabelText('Actual cash counted *'), '631.00');
    await user.click(screen.getByRole('button', { name: 'Close day' }));
    await confirmClose(user);

    expect(await screen.findByText('Business day closed.')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Last closed day' })).toBeInTheDocument();
    expect(screen.getByText('From the answer')).toBeInTheDocument();
    expect(screen.getByText('30 Jul 2026')).toBeInTheDocument();
    expect(
      fetchMock.mock.calls.filter(([url]) => String(url).includes('latest-closing')),
    ).toHaveLength(0);
  });
});
