import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { cents, type SalesRangeReport } from '@coffee-shop/shared';
import userEvent from '@testing-library/user-event';
import { BrowserRouter, Link, MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ExpensesReportPage } from './ExpensesReportPage';
import { DashboardPage } from './DashboardPage';
import { ReportsPage } from './ReportsPage';

vi.mock('../dashboard/AttentionPanel', () => ({
  AttentionPanel: () => 'Owner alerts',
}));

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}

const dashboard = {
  summary: {
    date: '2026-07-25',
    status: 'open',
    orderCount: 39,
    grossSalesCents: 3024000,
    cashSalesCents: 1856000,
    onlineSalesCents: 1168000,
    averageOrderValueCents: 77538,
    cashTipsCents: 142000,
  },
  salesTrend: [
    {
      date: '2026-07-24',
      cashSalesCents: 1975000,
      onlineSalesCents: 1342000,
    },
    {
      date: '2026-07-25',
      cashSalesCents: 1856000,
      onlineSalesCents: 1168000,
    },
  ],
  topProducts: [
    {
      productId: 'latte',
      productName: 'Latte',
      quantitySold: 143,
      cupsSold: 143,
      revenueCents: 5982000,
    },
  ],
};

const report: SalesRangeReport = {
  from: '2026-07-13',
  to: '2026-07-26',
  totals: {
    grossSalesCents: cents(3024000),
    cashSalesCents: cents(1856000),
    onlineSalesCents: cents(1168000),
    tipsCents: cents(142000),
  },
  dailyReconciliation: [
    {
      tradingDayId: 'day-2026-07-25',
      date: '2026-07-25',
      status: 'open',
      openingFloatCents: cents(50000),
      cashSalesCents: cents(1856000),
      onlineSalesCents: cents(1168000),
      grossSalesCents: cents(3024000),
      tipsCents: cents(142000),
      cashInCents: cents(0),
      cashOutCents: cents(0),
      cashExpensesCents: cents(60000),
      outstandingChangeCents: cents(0),
      expectedCashCents: cents(1938000),
      actualCashCents: null,
      varianceCents: null,
      varianceReason: null,
    },
    {
      tradingDayId: 'day-2026-07-24',
      date: '2026-07-24',
      status: 'closed',
      openingFloatCents: cents(75000),
      cashSalesCents: cents(1975000),
      onlineSalesCents: cents(1342000),
      grossSalesCents: cents(3317000),
      tipsCents: cents(134000),
      cashInCents: cents(25000),
      cashOutCents: cents(15000),
      cashExpensesCents: cents(82000),
      outstandingChangeCents: cents(10000),
      expectedCashCents: cents(2047000),
      actualCashCents: cents(0),
      varianceCents: cents(-2047000),
      varianceReason: 'Drawer left at the till overnight',
    },
  ],
  topProducts: [
    {
      productId: 'latte',
      productName: 'Latte',
      quantitySold: 143,
      cupsSold: 143,
      revenueCents: cents(5982000),
    },
  ],
};

function reportWithDayCount(count: number): SalesRangeReport {
  return {
    ...report,
    dailyReconciliation: Array.from({ length: count }, (_, index) => ({
      ...report.dailyReconciliation[0]!,
      tradingDayId: `trading-day-${index + 1}`,
      date: `2026-07-${String(25 - index).padStart(2, '0')}`,
    })),
  };
}

function renderReportsPage(address = '/reports') {
  return render(
    <MemoryRouter initialEntries={[address]}>
      <ReportsPage />
    </MemoryRouter>,
  );
}

function renderDashboard() {
  return render(
    <MemoryRouter>
      <DashboardPage />
    </MemoryRouter>,
  );
}

describe('reporting pages', () => {
  const fetchMock = vi.fn<typeof fetch>();

  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date('2026-07-25T16:00:00.000Z'));
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it.each([
    ['valid', '?from=2026-07-01&to=2026-07-07', '2026-07-01', '2026-07-07'],
    ['missing', '?from=2026-07-01', '2026-07-13', '2026-07-26'],
    ['not a date', '?from=2026-02-31&to=soon', '2026-07-13', '2026-07-26'],
    ['reversed', '?from=2026-07-07&to=2026-07-01', '2026-07-13', '2026-07-26'],
  ])(
    'ReportDates_FromTheAddress_OpenOrFallBack (%s)',
    async (_case, search, from, to) => {
      fetchMock.mockResolvedValue(jsonResponse(report));
      renderReportsPage(`/reports${search}`);
      await waitFor(() => expect(fetchMock).toHaveBeenCalled());
      const asked = new URL(String(fetchMock.mock.calls[0]![0])).searchParams;
      expect([asked.get('from'), asked.get('to')]).toEqual([from, to]);
      expect(screen.getByLabelText('From')).toHaveValue(from);
      expect(screen.getByLabelText('To')).toHaveValue(to);
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();

      fireEvent.change(screen.getByLabelText('From'), {
        target: { value: '2026-06-01' },
      });
      expect(screen.getByLabelText('From')).toHaveValue('2026-06-01');
    },
  );

  it('shows the open business date and readable chart values', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(dashboard));
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    renderDashboard();

    expect(
      await screen.findByRole('heading', { name: 'Current trading day' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Owner alerts')).toBeInTheDocument();
    expect(
      screen.getByText('25 Jul', { selector: '.trading-summary strong' }),
    ).toBeInTheDocument();
    expect(screen.getAllByText('₱30,240.00')).not.toHaveLength(0);
    expect(screen.getByText('143 sold')).toBeInTheDocument();

    await user.click(screen.getByText('Read sales values'));
    const values = screen.getByRole('table', { name: 'Sales trend values' });
    expect(within(values).getByText('₱19,750.00')).toBeInTheDocument();
    expect(within(values).getByText('₱13,420.00')).toBeInTheDocument();
  });

  it('Dashboard_ForAReopenedDay_LinksToItsReport', async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        ...dashboard,
        summary: { ...dashboard.summary, status: 'closed', timesReopened: 2 },
      }),
    );
    render(<MemoryRouter><DashboardPage /></MemoryRouter>);
    expect(await screen.findByRole('link', { name: 'Reopened 2 times' })).toHaveAttribute(
      'href',
      '/reports?from=2026-07-25&to=2026-07-25#daily-reconciliation',
    );
    expect(screen.getByText(/Business date/)).toHaveTextContent(/Jul Reopened 2 times$/);
  });

  it('SalesTrend_WithTwoDaysOnOneDate_ShowsBoth', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        ...dashboard,
        salesTrend: dashboard.salesTrend.map((day) => ({
          ...day,
          date: '2026-07-24',
        })),
      }),
    );
    const { container } = renderDashboard();

    const values = await screen.findByRole('table', {
      name: 'Sales trend values',
      hidden: true,
    });
    expect(within(values).getAllByText('24 Jul')).toHaveLength(2);
    expect(container.querySelectorAll('.sales-bar-day')).toHaveLength(2);
    // React says here when two rows share a key.
    expect(logged).not.toHaveBeenCalled();
  });

  it('SalesTrend_WithCashAndOnline_HasAGapOnlyBetweenTwoParts', async () => {
    const [day] = dashboard.salesTrend;
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        ...dashboard,
        salesTrend: [
          day,
          { ...day, onlineSalesCents: 0 },
          { ...day, cashSalesCents: 0 },
        ],
      }),
    );
    const { container } = renderDashboard();

    await screen.findByRole('heading', { name: 'Sales trend' });
    await waitFor(() =>
      expect(
        Array.from(container.querySelectorAll('.sales-bar-online'), (part) =>
          part.classList.contains('has-gap'),
        ),
      ).toEqual([true, false, false]),
    );
  });

  it('shows the explicit dashboard state when no trading day exists', async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ summary: null, salesTrend: [], topProducts: [] }),
    );
    renderDashboard();

    expect(
      await screen.findByText('No trading day data yet.'),
    ).toBeInTheDocument();
    expect(screen.getByText('No sales trend data yet.')).toBeInTheDocument();
    expect(screen.getByText('No sales in the last 14 dates.')).toBeInTheDocument();
    expect(
      screen.queryByRole('link', { name: /trading day/ }),
    ).not.toBeInTheDocument();
  });

  describe('the sales widgets of the Dashboard', () => {
    const TITLES = {
      'trading day': 'Current trading day',
      'sales trend': 'Sales trend',
      'top products': 'Top base products',
    };
    type Name = keyof typeof TITLES;
    const NAMES = Object.keys(TITLES) as Name[];
    const EMPTY = [
      'No trading day data yet.',
      'No sales trend data yet.',
      'No sales in the last 14 dates.',
    ];
    const expectNoFigures = () => {
      expect(screen.queryAllByRole('term')).toEqual([]);
      expect(screen.queryAllByText(/₱/)).toEqual([]);
      for (const words of EMPTY) {
        expect(screen.queryByText(words)).not.toBeInTheDocument();
      }
    };
    const comeBack = (secondsLater: number) => {
      vi.setSystemTime(Date.now() + secondsLater * 1000);
      fireEvent(document, new Event('visibilitychange'));
    };
    const failed = () => new Response('{}', { status: 500 });

    it.each(NAMES)(
      'SalesWidgets_WhenTheRequestFails_RecoverTogether (%s)',
      async (name) => {
        fetchMock.mockResolvedValueOnce(failed());
        renderDashboard();

        expect(await screen.findByRole('alert')).toHaveTextContent(
          'The trading day could not be loaded.',
        );
        for (const each of NAMES) {
          expect(
            screen.getByText(`The ${each} could not be loaded.`),
          ).toBeVisible();
        }
        expect(screen.getByText('Owner alerts')).toBeVisible();
        expectNoFigures();

        let answer: (response: Response) => void = () => {};
        fetchMock.mockReturnValueOnce(
          new Promise((resolve) => {
            answer = resolve;
          }),
        );
        const retry = screen.getByRole('button', { name: `Try again: ${name}` });
        retry.focus();
        fireEvent.click(retry);
        fireEvent.click(retry);
        expect(fetchMock).toHaveBeenCalledTimes(2);
        for (const each of NAMES) {
          expect(screen.getByText(`Loading the ${each}…`)).toBeVisible();
        }
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
        expect(retry).toHaveFocus();
        expectNoFigures();

        answer(jsonResponse(dashboard));
        for (const title of Object.values(TITLES)) {
          expect(await screen.findByRole('heading', { name: title })).toBeVisible();
        }
        expect(screen.getAllByText('₱30,240.00')).not.toHaveLength(0);
        expect(screen.getByText('143 sold')).toBeVisible();
        expect(screen.queryByText(/could not be loaded/)).not.toBeInTheDocument();
        expect(screen.getByRole('heading', { name: TITLES[name] })).toHaveFocus();
      },
    );

    it('SlowSales_WhileAlertsAnswer_HoldNothingBack', () => {
      fetchMock.mockReturnValueOnce(new Promise(() => {}));
      renderDashboard();

      expect(screen.getByText('Owner alerts')).toBeVisible();
      for (const name of NAMES) {
        expect(screen.getByText(`Loading the ${name}…`)).toBeVisible();
      }
      expectNoFigures();
    });

    it('ReportLinks_OnTheDashboard_CarryTheDatesOfTheirWidget', async () => {
      fetchMock.mockResolvedValueOnce(
        jsonResponse({
          ...dashboard,
          summary: { ...dashboard.summary, date: '2026-07-22' },
        }),
      );
      renderDashboard();

      await screen.findByText('143 sold');
      expect(
        screen
          .getAllByRole('link')
          .map((link) => [link.getAttribute('aria-label'), link.getAttribute('href')]),
      ).toEqual([
        [
          'Open report: Current trading day',
          '/reports?from=2026-07-22&to=2026-07-22#daily-reconciliation',
        ],
        [
          'Open report: Sales trend',
          '/reports?from=2026-07-13&to=2026-07-26#daily-reconciliation',
        ],
        [
          'Open report: Top base products',
          '/reports?from=2026-07-13&to=2026-07-26#product-sales',
        ],
      ]);
    });

    it('LatestClosedDay_InAnotherYear_ShowsTheYear', async () => {
      fetchMock.mockResolvedValueOnce(
        jsonResponse({
          ...dashboard,
          summary: { ...dashboard.summary, status: 'closed', date: '2025-12-30' },
        }),
      );
      renderDashboard();

      expect(await screen.findByText('30 Dec 2025')).toBeVisible();
    });

    it('SalesTrend_AcrossTwoMonths_NamesEachMonthOnce', async () => {
      fetchMock.mockResolvedValueOnce(
        jsonResponse({
          ...dashboard,
          salesTrend: ['2026-07-30', '2026-07-31', '2026-08-01', '2026-08-02'].map(
            (date) => ({ ...dashboard.salesTrend[0], date }),
          ),
        }),
      );
      const { container } = renderDashboard();

      await screen.findByText('143 sold');
      expect(
        Array.from(
          container.querySelectorAll('.sales-bar-day'),
          (day) => day.textContent,
        ),
      ).toEqual(['30Jul', '31', '1Aug', '2']);
    });

    it('SalesFigures_WhenTheOwnerComesBack_AreReadAgain', async () => {
      fetchMock.mockResolvedValueOnce(jsonResponse(dashboard));
      renderDashboard();
      await screen.findByText('143 sold');
      fetchMock.mockResolvedValueOnce(
        jsonResponse({
          ...dashboard,
          summary: { ...dashboard.summary, orderCount: 41 },
        }),
      );

      comeBack(30);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      comeBack(31);

      expect(screen.getByText('39')).toBeVisible();
      expect(await screen.findByText('41')).toBeVisible();
    });

    it('SalesFigures_OfYesterday_GoAwayBeforeTheNewAnswer', async () => {
      vi.setSystemTime(new Date('2026-07-26T04:00:00.000Z'));
      fetchMock.mockResolvedValueOnce(jsonResponse(dashboard));
      renderDashboard();
      await screen.findByText('143 sold');
      screen.getByRole('link', { name: /Top base products/ }).focus();

      let answer: (response: Response) => void = () => {};
      fetchMock.mockReturnValueOnce(
        new Promise((resolve) => {
          answer = resolve;
        }),
      );
      comeBack(13 * 3600);
      expectNoFigures();
      for (const name of NAMES) {
        expect(screen.getByText(`Loading the ${name}…`)).toBeVisible();
      }
      expect(
        screen.getByRole('heading', { name: 'Top base products' }),
      ).toHaveFocus();

      answer(jsonResponse(dashboard));
      expect(await screen.findByText('143 sold')).toBeVisible();
    });

    it('SalesFigures_AfterASlowAnswer_AreFromTheStartOfTheRead', async () => {
      let answer: (response: Response) => void = () => {};
      fetchMock.mockReturnValueOnce(
        new Promise((resolve) => {
          answer = resolve;
        }),
      );
      renderDashboard();
      vi.setSystemTime(Date.now() + 5 * 60_000);
      answer(jsonResponse(dashboard));
      await screen.findByText('143 sold');

      fetchMock.mockResolvedValueOnce(failed());
      comeBack(61);
      expect(await screen.findByRole('alert')).toHaveTextContent(
        /They are from 12:00 AM\.$/,
      );
    });

    it('SalesFigures_WhenANewReadFails_StayAndSayFromWhen', async () => {
      fetchMock.mockResolvedValueOnce(jsonResponse(dashboard));
      renderDashboard();
      await screen.findByText('143 sold');
      const link = screen.getByRole('link', { name: /Current trading day/ });
      link.focus();

      fetchMock.mockResolvedValueOnce(failed());
      comeBack(61);
      const note =
        'These figures could not be updated. They are from 12:00 AM.';
      expect(await screen.findByRole('alert')).toHaveTextContent(note);
      expect(screen.getAllByText(note)).toHaveLength(3);
      expect(screen.getAllByRole('term')).toHaveLength(6);
      expect(screen.getByText('143 sold')).toBeVisible();
      expect(link).toHaveFocus();

      fetchMock.mockResolvedValueOnce(failed());
      const retry = screen.getByRole('button', {
        name: 'Try again: top products',
      });
      retry.focus();
      fireEvent.click(retry);
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(screen.getAllByRole('term')).toHaveLength(6);
      expect(await screen.findByRole('alert')).toHaveTextContent(note);
      expect(retry).toHaveFocus();

      fetchMock.mockResolvedValueOnce(jsonResponse(dashboard));
      fireEvent.click(retry);
      await waitFor(() =>
        expect(screen.queryByText(note)).not.toBeInTheDocument(),
      );
      expect(screen.queryByText('Updating…')).not.toBeInTheDocument();
      expect(
        screen.getByRole('heading', { name: 'Top base products' }),
      ).toHaveFocus();
    });

    it.each([
      ['another day', 25 * 3600, 500],
      ['no access', 61, 403],
      ['signed out', 61, 401],
    ])(
      'SalesFigures_WhenTheyCannotStay_GoAway (%s)',
      async (_case, later, status) => {
        fetchMock.mockResolvedValueOnce(jsonResponse(dashboard));
        renderDashboard();
        await screen.findByText('143 sold');

        fetchMock.mockResolvedValueOnce(new Response('{}', { status }));
        comeBack(later);
        expect(await screen.findByRole('alert')).toHaveTextContent(
          'The trading day could not be loaded.',
        );
        expectNoFigures();
      },
    );
  });

  it('renders null cash as unavailable and a recorded zero as money', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(report));
    renderReportsPage();

    const table = await screen.findByRole('table', {
      name: /Daily reconciliation/,
    });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const rows = within(table).getAllByRole('row');
    expect(
      within(rows[1]!).getByLabelText('Actual cash not recorded'),
    ).toHaveTextContent('—');
    expect(
      within(rows[1]!).getByLabelText('Variance not available'),
    ).toHaveTextContent('—');
    expect(within(rows[2]!).getByText('₱0.00')).toBeInTheDocument();
    expect(within(rows[2]!).getByText('Short')).toBeInTheDocument();
    expect(within(rows[2]!).getByText('−₱20,470.00')).toBeInTheDocument();

    await user.click(
      screen.getByRole('button', { name: 'Details for 24 Jul 2026' }),
    );
    const details = within(within(table).getAllByRole('row')[3]!);
    expect(details.getByText('Cash float').nextSibling).toHaveTextContent('₱750.00');
    expect(details.getByText('Cash added to drawer').nextSibling).toHaveTextContent('₱250.00');
    expect(details.getByText('Cash taken from drawer').nextSibling).toHaveTextContent('₱150.00');
    expect(
      details.getByText('Outstanding change').nextSibling,
    ).toHaveTextContent('₱100.00');
    expect(details.getByText('Tips').nextSibling).toHaveTextContent('₱1,340.00');
    expect(
      details.getByText('Cash expenses').nextSibling,
    ).toHaveTextContent('₱820.00');
    expect(
      screen.getByText(
        'Newest day first. Open Details for tips, cash float, cash added to drawer, cash taken from drawer, the reason for a variance, and the closing record, where you can reopen the day. Cash figures include corrections made while the day was open. The CSV file starts with the oldest day and leaves out the cash float.',
      ),
    ).toBeInTheDocument();
  });

  it('shows the variance reason staff recorded at close', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(report));
    renderReportsPage();

    const table = await screen.findByRole('table', {
      name: /Daily reconciliation/,
    });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    await user.click(
      screen.getByRole('button', { name: 'Details for 25 Jul 2026' }),
    );
    expect(within(table).getByText('Variance reason')).toBeInTheDocument();
    expect(within(table).getByText('No reason recorded')).toBeInTheDocument();
    await user.click(
      screen.getByRole('button', { name: 'Details for 24 Jul 2026' }),
    );
    expect(
      within(table).getByText('Drawer left at the till overnight'),
    ).toBeInTheDocument();
  });

  it('pages reconciliation rows by 15 and goes back to page 1 for a new range', async () => {
    const pagedReport = reportWithDayCount(16);
    fetchMock
      .mockResolvedValueOnce(jsonResponse(pagedReport))
      .mockResolvedValueOnce(
        jsonResponse({ ...pagedReport, from: '2026-07-10' }),
      );
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    renderReportsPage();

    const pagination = await screen.findByRole('navigation', {
      name: 'Daily reconciliation pages',
    });
    expect(within(pagination).getByText(/Page 1 of 2/)).toHaveTextContent(
      'Trading days 1–15 of 16',
    );
    expect(screen.getByText('25 Jul 2026')).toBeInTheDocument();
    expect(screen.queryByText('10 Jul 2026')).not.toBeInTheDocument();
    expect(
      within(screen.getByLabelText('Report totals')).getByText('₱30,240.00'),
    ).toBeInTheDocument();

    await user.click(within(pagination).getByRole('button', { name: 'Next' }));
    expect(within(pagination).getByText(/Page 2 of 2/)).toHaveTextContent(
      'Trading days 16–16 of 16',
    );
    expect(screen.getByText('10 Jul 2026')).toBeInTheDocument();
    expect(screen.queryByText('25 Jul 2026')).not.toBeInTheDocument();
    expect(
      within(screen.getByLabelText('Report totals')).getByText('₱30,240.00'),
    ).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('From'), {
      target: { value: '2026-07-10' },
    });
    expect(await screen.findByText(/Page 1 of 2/)).toHaveTextContent(
      'Trading days 1–15 of 16',
    );
  });

  it('shows the drinks sold with fewer or extra shots, with a total', async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        ...report,
        shotChanges: [
          { productVariantId: 'a', productName: 'Latte', size: '16oz', oneLess: 0, oneMore: 3, twoMore: 1, shots: 5 },
          { productVariantId: 'b', productName: 'Mocha', size: '12oz', oneLess: 2, oneMore: 0, twoMore: 0, shots: -2 },
        ],
      } satisfies SalesRangeReport),
    );
    renderReportsPage();

    const table = await screen.findByRole('table', { name: 'Coffee shots' });
    expect(
      within(table).getAllByRole('row').map((row) =>
        [...row.querySelectorAll('th, td')].map((cell) => cell.textContent),
      ),
    ).toEqual([
      ['Product', '1 less', '1 extra', '2 extra', 'Extra shots in total'],
      ['Latte, 16oz', '0', '3', '1', '+5'],
      ['Mocha, 12oz', '2', '0', '0', '−2'],
      ['Total', '2', '3', '1', '+3'],
    ]);
  });

  it('says when no drink had fewer or extra shots', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ ...report, shotChanges: [] }));
    renderReportsPage();
    expect(
      await screen.findByText('Nothing was sold with fewer or extra shots in these dates.'),
    ).toBeVisible();
  });

  it.each([{ shotChanges: null }, {}])(
    'leaves the shots out while no item has a shot amount (%o)',
    async (fields) => {
      fetchMock.mockResolvedValueOnce(jsonResponse({ ...report, ...fields }));
      renderReportsPage();
      await screen.findByLabelText('Report totals');
      expect(screen.queryByText('Coffee shots')).not.toBeInTheDocument();
    },
  );

  it('Report_AfterADayWasReopened_LoadsAgainOnTheSamePage', async () => {
    const closed = reportWithDayCount(20);
    closed.dailyReconciliation = closed.dailyReconciliation.map((day) => ({
      ...day,
      status: 'closed' as const,
    }));
    const reopened = {
      ...closed,
      dailyReconciliation: closed.dailyReconciliation.map((day) => ({
        ...day,
        timesReopened: 1,
      })),
    };
    let isReopened = false;
    fetchMock.mockImplementation(async (url, init) => {
      if (init?.method === 'POST') isReopened = true;
      if (String(url).includes('/closings')) {
        return jsonResponse({
          tradingDayId: 'trading-day-16',
          businessDate: '2026-07-10',
          status: isReopened ? 'OPEN' : 'CLOSED',
          closings: [{ id: 'closing', closingNumber: 1, lines: [], reopening: null, closedAt: '2026-07-10T13:00:00.000Z' }],
          savedFromThisDay: { journalDeposits: 0, payEntries: 0 },
        });
      }
      return jsonResponse(isReopened ? reopened : closed);
    });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    renderReportsPage();
    await user.click(await screen.findByRole('button', { name: 'Next' }));
    await user.click(screen.getAllByRole('button', { name: /^Details for/ })[0]!);
    await user.click(screen.getByRole('button', { name: /^Closing record of/ }));
    await user.click(await screen.findByRole('button', { name: 'Reopen this day' }));
    await user.type(screen.getByRole('textbox', { name: /Why are you/ }), 'Late');
    await user.click(screen.getByRole('button', { name: 'Reopen day' }));
    await screen.findByText(/is open again/);
    await user.click(screen.getByRole('button', { name: 'Done' }));
    expect(await screen.findAllByText('Reopened once')).toHaveLength(5);
    expect(screen.getByText(/Page 2 of 2/)).toBeInTheDocument();
  });

  it('sorts product sales descending and caches the all-time result', async () => {
    const rangeReport: SalesRangeReport = {
      ...report,
      topProducts: [
        {
          productId: 'mocha',
          productName: 'Mocha',
          quantitySold: 2,
          cupsSold: 6,
          revenueCents: cents(60000),
        },
        {
          productId: 'americano',
          productName: 'Americano',
          quantitySold: 4,
          cupsSold: 4,
          revenueCents: cents(60000),
        },
      ],
    };
    const allTimeProducts = [
      {
        productId: 'latte',
        productName: 'Latte',
        quantitySold: 20,
        cupsSold: 24,
        revenueCents: 200000,
      },
      {
        productId: 'americano',
        productName: 'Americano',
        quantitySold: 30,
        cupsSold: 30,
        revenueCents: 150000,
      },
    ];
    fetchMock
      .mockResolvedValueOnce(jsonResponse(rangeReport))
      .mockResolvedValueOnce(jsonResponse(allTimeProducts));
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    renderReportsPage();

    const table = await screen.findByRole('table', { name: 'Product sales' });
    let rows = within(table).getAllByRole('row');
    expect(within(rows[1]!).getByText('Americano')).toBeInTheDocument();
    expect(within(rows[2]!).getByText('Mocha')).toBeInTheDocument();
    expect(
      screen.getByRole('columnheader', { name: /Revenue/ }),
    ).toHaveAttribute('aria-sort', 'descending');
    expect(
      screen.getByRole('columnheader', { name: /Cups/ }),
    ).toHaveAttribute('aria-sort', 'none');

    const rangeFooter = within(table.querySelector('tfoot') as HTMLElement);
    expect(rangeFooter.getByText('Total')).toBeInTheDocument();
    expect(rangeFooter.getByText('6')).toBeInTheDocument();
    expect(rangeFooter.getByText('10')).toBeInTheDocument();
    expect(rangeFooter.getByText('₱1,200.00')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Cups, not sorted' }));
    rows = within(table).getAllByRole('row');
    expect(within(rows[1]!).getByText('Mocha')).toBeInTheDocument();
    expect(
      screen.getByRole('columnheader', { name: /Cups/ }),
    ).toHaveAttribute('aria-sort', 'descending');

    await user.click(screen.getByRole('button', { name: 'Qty sold, not sorted' }));
    rows = within(table).getAllByRole('row');
    expect(within(rows[1]!).getByText('Americano')).toBeInTheDocument();
    expect(
      screen.getByRole('columnheader', { name: /Qty sold/ }),
    ).toHaveAttribute('aria-sort', 'descending');

    const allTimeToggle = screen.getByRole('checkbox', { name: 'Show all time' });
    await user.click(allTimeToggle);
    expect(await screen.findByText('All time')).toBeInTheDocument();
    expect(
      screen.getByText(/The totals, Daily reconciliation and the CSV export/),
    ).toBeInTheDocument();
    rows = within(screen.getByRole('table', { name: 'Product sales' })).getAllByRole(
      'row',
    );
    expect(within(rows[1]!).getByText('Americano')).toBeInTheDocument();
    expect(within(rows[2]!).getByText('Latte')).toBeInTheDocument();
    const allTimeFooter = within(
      screen.getByRole('table', { name: 'Product sales' }).querySelector('tfoot') as HTMLElement,
    );
    expect(allTimeFooter.getByText('50')).toBeInTheDocument();
    expect(allTimeFooter.getByText('54')).toBeInTheDocument();
    expect(allTimeFooter.getByText('₱3,500.00')).toBeInTheDocument();

    await user.click(allTimeToggle);
    await user.click(allTimeToggle);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock).toHaveBeenLastCalledWith(
      'http://localhost:3000/reporting/product-sales/all-time',
      expect.objectContaining({ credentials: 'include' }),
    );
  });

  it('keeps an all-time load failure inside the product-sales panel', async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse(report))
      .mockResolvedValueOnce(new Response(null, { status: 500 }));
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    renderReportsPage();
    await screen.findByRole('table', { name: 'Product sales' });

    await user.click(screen.getByRole('checkbox', { name: 'Show all time' }));

    const productPanel = screen
      .getByRole('heading', { name: 'Product sales' })
      .closest('section')!;
    expect(
      await within(productPanel).findByRole('alert'),
    ).toHaveTextContent('All-time product sales could not be loaded.');
    expect(
      within(screen.getByLabelText('Report totals')).getByText('₱30,240.00'),
    ).toBeInTheDocument();
  });

  it('keeps the last valid results and makes no request for an invalid range', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(report));
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    renderReportsPage();

    await screen.findByText('Daily reconciliation');
    await user.clear(screen.getByLabelText('From'));

    expect(
      screen.getByText('Choose both a From date and a To date.'),
    ).toBeInTheDocument();
    expect(screen.getByText('Daily reconciliation')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Export CSV' })).toBeDisabled();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('re-queries a valid inclusive range and shows both empty states', async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse(report))
      .mockResolvedValueOnce(
        jsonResponse({
          from: '2026-06-01',
          to: '2026-06-02',
          totals: {
            grossSalesCents: 0,
            cashSalesCents: 0,
            onlineSalesCents: 0,
            tipsCents: 0,
          },
          dailyReconciliation: [],
          topProducts: [],
        }),
      );
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    renderReportsPage();
    await screen.findByText('Daily reconciliation');

    const from = screen.getByLabelText('From');
    const to = screen.getByLabelText('To');
    await user.clear(from);
    await user.type(from, '2026-06-01');
    await user.clear(to);
    await user.type(to, '2026-06-02');

    expect(await screen.findByText('No days in this range.')).toBeInTheDocument();
    expect(screen.getByText('No sales in this range.')).toBeInTheDocument();
    expect(
      screen.queryByRole('navigation', { name: 'Daily reconciliation pages' }),
    ).not.toBeInTheDocument();
    await waitFor(() =>
      expect(fetchMock).toHaveBeenLastCalledWith(
        'http://localhost:3000/reporting/report?from=2026-06-01&to=2026-06-02',
        expect.objectContaining({ credentials: 'include' }),
      ),
    );
  });

  it.each([
    ['sales', ReportsPage, '/reporting/report'],
    ['expenses', ExpensesReportPage, '/reporting/expenses'],
  ])(
    'ReportFilter_WhenRepliesArriveOutOfOrder_KeepsNewestRange: %s',
    async (_name, Page, path) => {
      const waiting = new Map<string, () => void>();
      fetchMock.mockImplementation((input) => {
        const url = new URL(String(input));
        const from = url.searchParams.get('from')!;
        const to = url.searchParams.get('to')!;
        return new Promise((resolve) => {
          waiting.set(from, () =>
            resolve(
              jsonResponse(
                url.pathname === path && path.endsWith('expenses')
                  ? { from, to, totalCents: 0, byCategory: [], items: [] }
                  : { ...report, from, to },
              ),
            ),
          );
        });
      });
      render(
        <MemoryRouter>
          <Page />
        </MemoryRouter>,
      );
      await waitFor(() => expect(waiting.has('2026-07-13')).toBe(true));

      fireEvent.change(screen.getByLabelText('From'), {
        target: { value: '2026-06-01' },
      });
      await waitFor(() => expect(waiting.has('2026-06-01')).toBe(true));
      fireEvent.change(screen.getByLabelText('From'), {
        target: { value: '2026-06-10' },
      });
      await waitFor(() => expect(waiting.has('2026-06-10')).toBe(true));

      await act(async () => waiting.get('2026-06-10')!());
      expect(await screen.findByText(/10 Jun 2026 to/)).toBeInTheDocument();
      await act(async () => {
        waiting.get('2026-06-01')!();
        waiting.get('2026-07-13')!();
        await vi.advanceTimersByTimeAsync(50);
      });
      expect(screen.getByText(/10 Jun 2026 to/)).toBeInTheDocument();
      expect(screen.queryByText('Updating…')).not.toBeInTheDocument();
    },
  );

  it('ReportRange_WhenDatesChange_KeepsTheAddressCurrent', async () => {
    fetchMock.mockImplementation(async () => jsonResponse(report));
    function Address() {
      return <output>{useLocation().search}</output>;
    }
    render(
      <MemoryRouter
        initialEntries={['/reports?from=2026-07-01&to=2026-07-15']}
      >
        <ReportsPage />
        <Address />
      </MemoryRouter>,
    );
    const address = document.querySelector('output');
    const change = (label: string, value: string) =>
      fireEvent.change(screen.getByLabelText(label), { target: { value } });
    // Dates that are refused stay out of the address.
    change('From', '2026-07-20');
    expect(address).toHaveTextContent('?from=2026-07-01&to=2026-07-15');
    change('To', '2026-07-26');
    expect(address).toHaveTextContent('?from=2026-07-20&to=2026-07-26');
    await screen.findByRole('table', { name: 'Daily reconciliation' });
  });

  it('ReportRange_ChangedAfterALinkWasPressed_DoesNotPullBack', async () => {
    fetchMock.mockImplementation(async () => jsonResponse(report));
    window.history.pushState(null, '', '/reports');
    render(
      <BrowserRouter>
        <ReportsPage />
      </BrowserRouter>,
    );
    // The browser has moved on and this page is still drawn.
    window.history.pushState(null, '', '/reports/expenses');
    fireEvent.change(screen.getByLabelText('From'), {
      target: { value: '2026-06-01' },
    });
    expect(window.location.pathname).toBe('/reports/expenses');
    window.history.replaceState(null, '', '/');
  });

  it('ReportRange_WhenALinkOpensThisPageAgain_FollowsTheAddress', async () => {
    fetchMock.mockImplementation(async () => jsonResponse(report));
    render(
      <MemoryRouter initialEntries={['/reports?from=2026-07-01&to=2026-07-15']}>
        <Link to="/reports">Menu</Link>
        <Link to="/reports?from=2026-06-01&to=2026-06-02">June</Link>
        <ReportsPage />
      </MemoryRouter>,
    );
    const dates = () => [
      (screen.getByLabelText('From') as HTMLInputElement).value,
      (screen.getByLabelText('To') as HTMLInputElement).value,
    ];
    fireEvent.change(screen.getByLabelText('To'), {
      target: { value: '2026-07-14' },
    });
    expect(dates()).toEqual(['2026-07-01', '2026-07-14']);
    fireEvent.click(screen.getByRole('link', { name: 'June' }));
    expect(dates()).toEqual(['2026-06-01', '2026-06-02']);
    fireEvent.click(screen.getByRole('link', { name: 'Menu' }));
    expect(dates()).toEqual(['2026-07-13', '2026-07-26']);
  });

  it('ReportRange_ForOneDay_NamesTheDayOnce', async () => {
    const day = { from: '2026-07-24', to: '2026-07-24' };
    fetchMock.mockImplementation(async () => jsonResponse({ ...report, ...day }));
    renderReportsPage();
    await screen.findByRole('table', { name: 'Daily reconciliation' });
    expect(document.querySelector('.ui-results')).toHaveTextContent(
      /^Showing 24 Jul 2026$/,
    );
  });

  it('ReportExport_WhenDatesChange_UsesTheDatesOnScreen', async () => {
    fetchMock.mockImplementation(async () => jsonResponse(report));
    renderReportsPage();
    await screen.findByRole('table', { name: 'Daily reconciliation' });
    vi.stubGlobal('URL', Object.assign(URL, {
      createObjectURL: vi.fn(() => 'blob:report'),
      revokeObjectURL: vi.fn(),
    }));
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    fireEvent.change(screen.getByLabelText('From'), {
      target: { value: '2026-07-20' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Export CSV' }));

    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(([url]) =>
          /report\.csv\?from=2026-07-20&to=2026-07-26$/.test(String(url)),
        ),
      ).toBe(true),
    );
  });
});
