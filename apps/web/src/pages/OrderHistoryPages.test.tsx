import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  LineDiscountKind,
  LinePreference,
  ServiceType,
  cents,
  type OrderHistoryDetailWithVoid as OrderHistoryDetail,
} from '@coffee-shop/shared';
import { formatMoney } from '../ui/format';
import { OrderHistoryPage } from './OrderHistoryPage';
import { OrderHistoryDetailPage } from './OrderHistoryDetailPage';

const completedId = 'f82df0bd-a75b-4e8d-9f93-54dc8bc24446';
const parkedId = 'b3ac6b77-6207-47c0-9277-c1d0d7cbefba';
const voidId = '27df3ef7-5f1b-4e1f-b9bb-e2135ff27750';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

const orderList = {
  items: [
    {
      id: completedId,
      businessDay: '2026-07-28',
      dayOrderNumber: 3,
      customerName: null,
      serviceType: ServiceType.TAKE_OUT,
      status: 'Completed',
      paymentMethod: 'Split',
      totalCents: 24000,
      tipCents: 0,
      changeOwedCents: 5000,
      changeSettled: false,
      completedAt: '2026-07-28T06:15:00.000Z',
    },
    {
      id: parkedId,
      businessDay: '2026-07-28',
      dayOrderNumber: 2,
      customerName: 'Miguel Santos',
      serviceType: ServiceType.DINE_IN,
      status: 'Parked',
      paymentMethod: null,
      totalCents: 18000,
      tipCents: 0,
      changeOwedCents: 0,
      changeSettled: null,
      completedAt: null,
    },
    {
      id: voidId,
      businessDay: '2026-07-27',
      dayOrderNumber: 1,
      customerName: 'Lea Mendoza',
      serviceType: ServiceType.TAKE_OUT,
      status: 'Void',
      paymentMethod: 'Cash',
      totalCents: 25000,
      tipCents: 2000,
      changeOwedCents: 3000,
      changeSettled: true,
      completedAt: '2026-07-27T04:10:00.000Z',
    },
  ],
  page: 1,
  pageSize: 10,
  totalItems: 23,
  totalPages: 3,
};

const completedClientGeneratedId = '6c1d1c4e-0b0e-4c39-9b9f-6f3a1b2c3d4e';

const splitDetail: OrderHistoryDetail = {
  id: completedId,
  clientGeneratedId: completedClientGeneratedId,
  businessDay: '2026-07-28',
  dayOrderNumber: 3,
  customerName: null,
  status: 'Completed',
  serviceType: ServiceType.DINE_IN,
  paymentMethod: 'Split',
  lines: [
    {
      id: 'line-1',
      productName: 'Café Latte',
      size: 'Large',
      quantity: 2,
      preferences: [],
      preferenceNote: null,
      discountKind: LineDiscountKind.PWD,
      discountCents: cents(6000),
      lineTotalCents: cents(24000),
    },
  ],
  subtotalCents: cents(30000),
  totalDiscountCents: cents(6000),
  totalCents: cents(24000),
  cashPortionCents: cents(12000),
  onlinePortionCents: cents(12000),
  tipCents: cents(1000),
  cashReceivedCents: cents(15000),
  changeOwedCents: cents(3000),
  changeSettledAt: '2026-07-28T06:16:00.000Z',
  completedAt: '2026-07-28T06:15:00.000Z',
  voidReason: null,
  voidedAt: null,
  voidedByName: null,
  removedUnpaid: false,
  tipReturnedCents: null,
  cashBack: null,
};

const cashBack = {
  cashPaymentCents: cents(12_000),
  cashTipCents: cents(1_000),
  owedChangeCents: cents(0),
  totalCents: cents(13_000),
};

/** The order as the void window loads it, and the day that is open. */
function whatVoidLoads(
  url: Parameters<typeof fetch>[0],
  changes: Record<string, unknown> = {},
) {
  const { pathname } = new URL(String(url));
  if (pathname === '/trading-day/current') {
    return jsonResponse({ isOpen: true, businessDate: '2026-07-30' });
  }
  if (!pathname.startsWith('/orders/')) return null;
  return jsonResponse({
    cashTipCents: splitDetail.tipCents,
    changeOwedCents: splitDetail.changeOwedCents,
    changeSettledAt: splitDetail.changeSettledAt,
    payments: [
      { method: 'CASH', amountCents: splitDetail.cashPortionCents },
      { method: 'ONLINE', amountCents: splitDetail.onlinePortionCents },
    ],
    ...changes,
  });
}

function renderList(path = '/order-history') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/order-history" element={<OrderHistoryPage />} />
        <Route
          path="/order-history/:id"
          element={<OrderHistoryDetailPage />}
        />
      </Routes>
    </MemoryRouter>,
  );
}

function renderDetail(
  detail: OrderHistoryDetail,
  path = `/order-history/${completedId}`,
) {
  const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse(detail));
  vi.stubGlobal('fetch', fetchMock);
  renderList(path);
  return fetchMock;
}

describe('Order History pages', () => {
  const fetchMock = vi.fn<typeof fetch>();

  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('renders presentation-only labels without changing stored money', async () => {
    fetchMock.mockResolvedValue(jsonResponse(orderList));
    renderList();

    const table = await screen.findByRole('table', {
      name: 'Order history across business days',
    });
    expect(within(table).getByText('Walk-in')).toBeInTheDocument();
    expect(within(table).getAllByText('Take-out')).toHaveLength(2);
    expect(within(table).getByText('Dine-in')).toBeInTheDocument();
    expect(within(table).getByText('Split (Cash + Online)')).toBeInTheDocument();
    expect(within(table).getByText('Outstanding')).toBeInTheDocument();
    expect(within(table).getByText('Settled')).toBeInTheDocument();
    expect(within(table).getByText('₱240.00')).toBeInTheDocument();
    expect(within(table).getByText('₱0.00')).toBeInTheDocument();

    const parkedRow = within(table).getByText('Parked').closest('tr');
    expect(parkedRow).not.toBeNull();
    expect(within(parkedRow!).getByLabelText('Tip not available')).toHaveTextContent(
      '—',
    );
    expect(
      within(parkedRow!).getByLabelText('Change owed not available'),
    ).toHaveTextContent('—');

    const voidRow = within(table).getByText('Void').closest('tr');
    expect(voidRow).not.toBeNull();
    expect(
      within(voidRow!).getByLabelText('Completed time not available'),
    ).toHaveTextContent('—');
    expect(fetchMock).toHaveBeenCalledWith(
      'http://localhost:3000/reporting/order-history?sort=businessDay&direction=desc&page=1&pageSize=10',
      expect.objectContaining({ credentials: 'include' }),
    );
  });

  it('sends search, filters, sort, page size, and paging to the API', async () => {
    fetchMock.mockImplementation(async () => jsonResponse(orderList));
    const user = userEvent.setup();
    renderList('/order-history?page=2');
    await screen.findByRole('table', {
      name: 'Order history across business days',
    });

    await user.selectOptions(screen.getByLabelText('Status'), 'Completed');
    await user.selectOptions(screen.getByLabelText('Payment'), 'Split');
    await user.selectOptions(screen.getByLabelText('Service'), 'DINE_IN');
    await user.type(screen.getByLabelText('Customer'), 'Ana');
    await user.selectOptions(screen.getByLabelText('Rows per page'), '25');
    await user.click(
      screen.getByRole('button', { name: 'Order total, not sorted' }),
    );

    await waitFor(() =>
      expect(fetchMock).toHaveBeenLastCalledWith(
        'http://localhost:3000/reporting/order-history?status=Completed&paymentMethod=Split&serviceType=DINE_IN&search=Ana&sort=total&direction=asc&page=1&pageSize=25',
        expect.objectContaining({ credentials: 'include' }),
      ),
    );

    await user.click(screen.getByRole('button', { name: 'Next' }));
    await waitFor(() =>
      expect(fetchMock).toHaveBeenLastCalledWith(
        expect.stringContaining('page=2'),
        expect.objectContaining({ credentials: 'include' }),
      ),
    );
  });

  it('restores a valid service filter from the URL and falls back to All for an invalid value', async () => {
    fetchMock.mockImplementation(async () => jsonResponse(orderList));
    const user = userEvent.setup();
    const { unmount } = renderList(
      '/order-history?serviceType=TAKE_OUT&page=2',
    );

    expect(await screen.findByLabelText('Service')).toHaveValue('TAKE_OUT');
    expect(fetchMock).toHaveBeenLastCalledWith(
      'http://localhost:3000/reporting/order-history?serviceType=TAKE_OUT&sort=businessDay&direction=desc&page=2&pageSize=10',
      expect.objectContaining({ credentials: 'include' }),
    );

    await user.selectOptions(screen.getByLabelText('Service'), 'DINE_IN');
    await waitFor(() =>
      expect(fetchMock).toHaveBeenLastCalledWith(
        'http://localhost:3000/reporting/order-history?serviceType=DINE_IN&sort=businessDay&direction=desc&page=1&pageSize=10',
        expect.objectContaining({ credentials: 'include' }),
      ),
    );

    unmount();
    fetchMock.mockClear();
    renderList('/order-history?serviceType=CURBSIDE');

    expect(await screen.findByLabelText('Service')).toHaveValue('');
    expect(fetchMock).toHaveBeenLastCalledWith(
      'http://localhost:3000/reporting/order-history?sort=businessDay&direction=desc&page=1&pageSize=10',
      expect.objectContaining({ credentials: 'include' }),
    );
  });

  it('keeps a search when the page size changes before the page re-renders', async () => {
    fetchMock.mockImplementation(async () => jsonResponse(orderList));
    renderList();
    await screen.findByRole('table', {
      name: 'Order history across business days',
    });

    // Two changes in one batch: the second handler runs before the page
    // re-renders with the first. A fast hand, a barcode wedge or an automated
    // test can all do this. Building the next query from the render-time URL
    // would drop the search here and list every order.
    const customer = screen.getByLabelText('Customer');
    const rowsPerPage = screen.getByLabelText('Rows per page');
    act(() => {
      fireEvent.change(customer, { target: { value: 'Buyer' } });
      fireEvent.change(rowsPerPage, { target: { value: '50' } });
    });

    await waitFor(() =>
      expect(fetchMock).toHaveBeenLastCalledWith(
        'http://localhost:3000/reporting/order-history?search=Buyer&sort=businessDay&direction=desc&page=1&pageSize=50',
        expect.objectContaining({ credentials: 'include' }),
      ),
    );
  });

  it('OrderHistory_WhenTooNarrow_ShowsTipAndChangeOwedInDetails', async () => {
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(560);
    vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockReturnValue(1080);
    fetchMock.mockResolvedValue(jsonResponse(orderList));
    renderList();

    await screen.findByRole('table');
    const headings = screen
      .getAllByRole('columnheader')
      .map((heading) => heading.textContent);
    expect(headings).not.toContain('Tip');
    expect(headings).not.toContain('Change owed');
    const order = orderList.items.find((item) => item.status === 'Completed')!;
    await userEvent.click(
      screen.getByRole('button', {
        name: new RegExp(`^Details for order ${order.dayOrderNumber},`),
      }),
    );
    expect(screen.getByText('Tip').nextSibling).toHaveTextContent(
      formatMoney(order.tipCents),
    );
    expect(screen.getByText('Change owed').nextSibling).toHaveTextContent(
      formatMoney(order.changeOwedCents),
    );
  });

  it('OrderHistory_WhenNothingMatches_ClearsTheFilters', async () => {
    fetchMock.mockImplementation(async (input) =>
      jsonResponse(
        String(input).includes('status=')
          ? { items: [], page: 1, pageSize: 10, totalItems: 0, totalPages: 0 }
          : orderList,
      ),
    );
    renderList('/order-history?status=Void&search=Ana');
    expect(
      await screen.findByRole('heading', { name: 'No orders match' }),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(await screen.findByRole('table')).toBeInTheDocument();
    expect(screen.getByLabelText('Customer')).toHaveValue('');
    expect(screen.getByLabelText('Status')).toHaveValue('');
  });

  it('shows the exact empty state and preserves controls after an API error', async () => {
    fetchMock
      .mockResolvedValueOnce(
        jsonResponse({
          items: [],
          page: 1,
          pageSize: 10,
          totalItems: 0,
          totalPages: 0,
        }),
      )
      .mockRejectedValueOnce(new Error('network'));
    const user = userEvent.setup();
    renderList();

    expect(await screen.findByText('No sales orders')).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText('Status'), 'Void');
    expect(
      await screen.findByText('Order history could not be loaded. Try again.'),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Status')).toHaveValue('Void');

    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        items: [],
        page: 1,
        pageSize: 10,
        totalItems: 0,
        totalPages: 0,
      }),
    );
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(
      await screen.findByRole('heading', { name: 'No orders match' }),
    ).toBeInTheDocument();
    expect(
      screen.queryByText('Order history could not be loaded. Try again.'),
    ).not.toBeInTheDocument();
    expect(String(fetchMock.mock.lastCall![0])).toContain('status=Void');
  });

  it('opens a read-only split and PWD detail with empty preferences while retaining list URL state', async () => {
    const detailFetch = renderDetail(
      splitDetail,
      `/order-history/${completedId}?status=Completed&page=2`,
    );

    expect(
      await screen.findByRole('heading', { name: 'Order 3' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Walk-in')).toBeInTheDocument();
    expect(screen.getByText('Dine-in')).toBeInTheDocument();
    expect(screen.getByText('Split (Cash + Online)')).toBeInTheDocument();
    expect(screen.getByText('PWD')).toBeInTheDocument();
    expect(
      screen.getByRole('columnheader', { name: 'Shots and preferences' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('cell', { name: '—' })).toBeInTheDocument();
    expect(screen.getByText('Included in Total discount')).toBeInTheDocument();
    expect(
      screen.getByText(
        'Cash and online portions exclude tip and together equal Total.',
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to Order History' })).toHaveAttribute(
      'href',
      '/order-history?status=Completed&page=2',
    );
    expect(
      screen.queryByRole('button', { name: /create|edit|delete|reopen/i }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Void order' })).toBeInTheDocument();
    expect(detailFetch).toHaveBeenCalledWith(
      `http://localhost:3000/reporting/order-history/${completedId}`,
      expect.objectContaining({ credentials: 'include' }),
    );
  });

  it('Void_WithoutAnAnswer_SaysItIsNotConfirmed', async () => {
    const lostVoid = { ...splitDetail, clientGeneratedId: 'void-without-answer' };
    fetchMock.mockImplementation(async (url, init) => {
      if (init?.method === 'POST') throw new TypeError('offline');
      return whatVoidLoads(url) ?? jsonResponse(lostVoid);
    });
    renderList(`/order-history/${completedId}`);
    await userEvent.click(await screen.findByRole('button', { name: 'Void order' }));
    await screen.findByText(/^This void will give back ₱/);
    await userEvent.type(screen.getByLabelText('Reason for void'), 'Twice');
    await userEvent.click(screen.getByRole('button', { name: 'Void completed order' }));
    expect(
      await screen.findByText(
        'We could not confirm that this order was voided. Do not hand back cash yet. Tap Void completed order again: it will not be voided twice.',
      ),
    ).toBeInTheDocument();
  });

  it('Void_WithoutAnAnswer_LoadsTheOrderAgainWhenTheWindowCloses', async () => {
    const lostVoid = { ...splitDetail, clientGeneratedId: 'void-then-cancel' };
    let stored = false;
    let readsFail = false;
    fetchMock.mockImplementation(async (url, init) => {
      if (init?.method === 'POST') {
        stored = true;
        throw new TypeError('offline');
      }
      const loads = whatVoidLoads(url);
      if (loads) return loads;
      if (readsFail) return jsonResponse({}, 500);
      return jsonResponse(
        stored ? { ...lostVoid, status: 'Void', voidReason: 'Twice', cashBack } : lostVoid,
      );
    });
    renderList(`/order-history/${completedId}`);
    const voidAndCancel = async () => {
      await userEvent.click(await screen.findByRole('button', { name: 'Void order' }));
      await userEvent.type(await screen.findByLabelText('Reason for void'), 'Twice');
      const confirm = screen.getByRole('button', { name: 'Void completed order' });
      await waitFor(() => expect(confirm).toBeEnabled());
      await userEvent.click(confirm);
      await screen.findByText(/could not confirm/);
      await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    };
    await voidAndCancel();
    expect(
      await screen.findByText(
        'Order #3 of Tue 28 Jul may already be void. Check its status on this page. If it says Void, hand back the amount shown there. If it says Completed, tap Void order again.',
      ),
    ).toBeInTheDocument();
    expect(
      await screen.findByText(
        'Cash back for this void: ₱130.00 (₱120.00 payment, ₱10.00 tip). Hand it back once, if this was not done yet.',
      ),
    ).toBeInTheDocument();

    // A failed reading must not leave the old Completed badge on the page.
    cleanup();
    stored = false;
    lostVoid.clientGeneratedId = 'void-then-no-reading';
    renderList(`/order-history/${completedId}`);
    await screen.findByRole('button', { name: 'Void order' });
    readsFail = true;
    await voidAndCancel();
    expect(await screen.findByText(/^Order details could not be loaded/)).toBeInTheDocument();
    expect(screen.queryByText('Completed', { selector: '.ui-badge' })).not.toBeInTheDocument();

    // Try again reads the order, and the advice stays.
    readsFail = false;
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText(/^Cash back for this void/)).toBeInTheDocument();
    expect(screen.getByText(/^Order #3 of Tue 28 Jul may already be void/)).toBeInTheDocument();
    expect(screen.queryByText(/could not be loaded/)).not.toBeInTheDocument();
  });

  it('Void_InDoubtThenRefused_TakesTheReminderAway', async () => {
    const refusal =
      'Not saved. The money out of the drawer on one day can be at most ₱10,000,000.00.';
    let isRefused = false;
    let elsewhere = {};
    fetchMock.mockImplementation(async (url, init) => {
      if (init?.method === 'POST') {
        if (!isRefused) throw new TypeError('offline');
        return jsonResponse({ message: refusal, reason: 'DAY_TOTAL_TOO_LARGE' }, 409);
      }
      return (
        whatVoidLoads(url) ??
        jsonResponse({
          ...splitDetail,
          ...elsewhere,
          clientGeneratedId: 'void-on-a-full-day',
        })
      );
    });
    renderList(`/order-history/${completedId}`);
    const sendVoid = async (result: string | RegExp) => {
      const send = screen.getByRole('button', { name: 'Void completed order' });
      await waitFor(() => expect(send).toBeEnabled());
      await userEvent.click(send);
      await screen.findByText(result);
      await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    };
    await userEvent.click(await screen.findByRole('button', { name: 'Void order' }));
    await userEvent.type(await screen.findByLabelText('Reason for void'), 'Twice');
    await sendVoid(/could not confirm/);
    expect(await screen.findByText(/may already be void/)).toBeInTheDocument();
    await userEvent.click(await screen.findByRole('button', { name: 'Void order' }));
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(await screen.findByText(/may already be void/)).toBeInTheDocument();

    isRefused = true;
    await userEvent.click(await screen.findByRole('button', { name: 'Void order' }));
    elsewhere = { status: 'Void', voidReason: 'Voided at the other till' };
    await sendVoid(refusal);
    expect(screen.queryByText(/may already be void/)).not.toBeInTheDocument();
    // Another till can be the reason, so the page reads the order again.
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Void order' })).not.toBeInTheDocument(),
    );
    expect(await screen.findByText('Voided at the other till')).toBeInTheDocument();
  });

  it('offers no other try for an order that is not there', async () => {
    fetchMock.mockImplementation(async () => jsonResponse({}, 404));
    renderList(`/order-history/${completedId}`);
    await screen.findByText('This sales order could not be found.');
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
  });

  it('shows preferences in canonical order followed by the note', async () => {
    renderDetail({
      ...splitDetail,
      lines: [
        {
          ...splitDetail.lines[0]!,
          preferences: [
            LinePreference.LESS_ICE,
            LinePreference.SWEETER,
            LinePreference.STRONGER,
          ],
          preferenceNote: 'Extra hot',
        },
      ],
    });

    expect(
      await screen.findByText('Sweeter, Stronger, Less ice, Extra hot'),
    ).toBeInTheDocument();
  });

  it('shows parked values and a void completion as unavailable', async () => {
    const parkedDetail: OrderHistoryDetail = {
      ...splitDetail,
      id: parkedId,
      status: 'Parked',
      paymentMethod: null,
      cashPortionCents: null,
      onlinePortionCents: null,
      cashReceivedCents: null,
      changeSettledAt: null,
      completedAt: null,
    };
    renderDetail(parkedDetail, `/order-history/${parkedId}`);

    await screen.findByRole('heading', { name: 'Order 3' });
    const summary = screen.getByRole('heading', {
      name: 'Payment summary',
    }).closest('section');
    expect(summary).not.toBeNull();
    expect(within(summary!).getAllByText('—').length).toBeGreaterThanOrEqual(7);

    cleanup();
    vi.unstubAllGlobals();
    const voidDetail: OrderHistoryDetail = {
      ...splitDetail,
      id: voidId,
      status: 'Void',
      paymentMethod: 'Cash',
      voidReason: 'Duplicate order entered at the counter.',
    };
    renderDetail(voidDetail, `/order-history/${voidId}`);

    await screen.findByText('Duplicate order entered at the counter.');
    const completedTerm = screen.getAllByText('Completed', {
      selector: 'dt',
    }).at(-1);
    expect(completedTerm?.parentElement).toHaveTextContent('—');
  });

  it('History_WithARemovedOrder_ShowsWhoRemovedItAndNoPayment', async () => {
    const removal = {
      status: 'Void',
      paymentMethod: null,
      completedAt: null,
      voidedAt: '2026-12-28T04:10:00.000Z',
      voidedByName: null,
      removedUnpaid: true,
    } as const;
    const told = 'Removed on 28 Dec 2026 at 12:10 PM. No cashier was selected.';
    fetchMock.mockResolvedValue(
      jsonResponse({
        ...orderList,
        items: [{ ...orderList.items[2], ...removal }],
      }),
    );
    renderList();
    const row = (await screen.findByText('Removed, not paid')).closest('tr')!;
    expect(row).toHaveTextContent(told);
    expect(within(row).getByLabelText('Tip not available')).toBeInTheDocument();
    expect(within(row).queryByText('Void')).not.toBeInTheDocument();
    cleanup();

    renderDetail(
      { ...splitDetail, ...removal, voidReason: 'Customer left' },
      `/order-history/${voidId}`,
    );
    const heading = await screen.findByRole('heading', { name: 'Removed, not paid' });
    expect(heading.parentElement).toHaveTextContent(told);
    expect(heading.parentElement).toHaveTextContent('Customer left');
    const summary = screen.getByRole('region', { name: 'Payment summary' });
    expect(within(summary).getAllByText('—').length).toBeGreaterThanOrEqual(7);
  });

  it('does not list change on a voided order as outstanding', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({
        ...orderList,
        items: orderList.items
          .filter((item) => item.status === 'Void')
          .map((item) => ({ ...item, changeSettled: false })),
      }),
    );
    renderList();

    const table = await screen.findByRole('table', {
      name: 'Order history across business days',
    });
    expect(within(table).getByText('Settled')).toBeInTheDocument();
    expect(within(table).queryByText('Outstanding')).not.toBeInTheDocument();
  });

  it('says only what is known about change on an order that an older version voided', async () => {
    renderDetail(
      {
        ...splitDetail,
        id: voidId,
        status: 'Void',
        voidReason: 'Charged twice',
        cashBack: { ...cashBack, owedChangeCents: null, totalCents: null },
      },
      `/order-history/${voidId}`,
    );
    expect((await screen.findByText('Change settled')).parentElement).toHaveTextContent(
      'Not recorded',
    );
    expect(
      screen.getByText(
        'Cash back for this void: ₱120.00 payment, ₱10.00 tip. Change of ₱30.00 was owed too. This older record does not say if the customer already got it.',
      ),
    ).toBeInTheDocument();
  });

  it('shows change still owed as settled once the order is voided', async () => {
    const recordedAt = '2026-07-28T08:45:00.000Z';
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async (url, init) =>
        init?.method === 'POST'
          ? jsonResponse(
              {
                voidReason: 'Charged twice',
                recordedAt,
                payments: [],
                cashBack: { ...cashBack, owedChangeCents: 3_000, totalCents: 16_000 },
              },
              201,
            )
          : (whatVoidLoads(url, { changeSettledAt: null }) ??
            jsonResponse({ ...splitDetail, changeSettledAt: null })),
      ),
    );
    const user = userEvent.setup();
    renderList(`/order-history/${completedId}`);

    await user.click(await screen.findByRole('button', { name: 'Void order' }));
    const dialog = await screen.findByRole('dialog', { name: 'Void this order?' });
    await within(dialog).findByText(/^This void will give back ₱/);
    expect(
      await within(dialog).findByText('Change still owed'),
    ).toBeInTheDocument();
    expect(
      within(dialog).getByText(/^The cash comes out of the drawer of Thursday, 30 July 2026\./),
    ).toBeInTheDocument();
    const settled = screen.getByText('Change settled').parentElement;
    expect(settled).toHaveTextContent('—');

    await user.type(within(dialog).getByLabelText('Reason for void'), 'Charged twice');
    await user.click(
      within(dialog).getByRole('button', { name: 'Void completed order' }),
    );
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
    expect(settled).toHaveTextContent('In the cash back');
    expect(
      screen.getByText(
        'Cash back for this void: ₱160.00 (₱120.00 payment, ₱10.00 tip, ₱30.00 change still owed). Hand it back once, if this was not done yet.',
      ),
    ).toBeInTheDocument();
  });

  it('voids a completed order with a required reason and shows it as Void', async () => {
    const bodies: Record<string, unknown>[] = [];
    const fetchMock = vi.fn<typeof fetch>(async (url, init) => {
      const path = new URL(String(url)).pathname;
      if (path === `/reporting/order-history/${completedId}`) {
        return jsonResponse(splitDetail);
      }
      if (
        path === `/orders/${completedClientGeneratedId}/void` &&
        init?.method === 'POST'
      ) {
        bodies.push(JSON.parse(String(init.body)) as Record<string, unknown>);
        return jsonResponse(
          {
            voidReason: 'Charged twice',
            payments: [{ method: 'ONLINE', amountCents: -12_000 }],
            cashBack,
          },
          201,
        );
      }
      return whatVoidLoads(url) ?? jsonResponse({}, 500);
    });
    vi.stubGlobal('fetch', fetchMock);
    const user = userEvent.setup();
    renderList(`/order-history/${completedId}`);

    await user.click(await screen.findByRole('button', { name: 'Void order' }));
    const dialog = await screen.findByRole('dialog', { name: 'Void this order?' });
    await within(dialog).findByText(/^This void will give back ₱/);
    await user.click(
      within(dialog).getByRole('button', { name: 'Void completed order' }),
    );
    expect(
      within(dialog).getByText('Enter a reason before voiding the order.'),
    ).toBeInTheDocument();
    expect(bodies).toHaveLength(0);

    await user.type(within(dialog).getByLabelText('Reason for void'), 'Charged twice');
    await user.click(
      within(dialog).getByRole('button', { name: 'Void completed order' }),
    );

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
    expect(bodies).toEqual([
      {
        clientGeneratedId: expect.stringMatching(/^[0-9a-f-]{36}$/),
        deviceId: expect.any(String),
        voidReason: 'Charged twice',
      },
    ]);
    expect(screen.getByText('Void', { selector: '.ui-badge' })).toBeInTheDocument();
    expect(screen.getByText('Charged twice')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Void order' })).not.toBeInTheDocument();
    expect(
      screen.getByText(
        'Order #3 marked void. Hand back ₱130.00 in cash. Return the online payment of ₱120.00 separately. Enter a new order for any correction.',
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        'Cash back for this void: ₱130.00 (₱120.00 payment, ₱10.00 tip). Hand it back once, if this was not done yet.',
      ),
    ).toBeInTheDocument();
  });

  it('never reuses one order\'s void ID for the next order shown in the same view', async () => {
    const secondDetail: OrderHistoryDetail = {
      ...splitDetail,
      id: parkedId,
      clientGeneratedId: '9a1d1c4e-0b0e-4c39-9b9f-6f3a1b2c3d4f',
      dayOrderNumber: 7,
    };
    const voids: { path: string; clientGeneratedId: unknown }[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async (url, init) => {
        const path = new URL(String(url)).pathname;
        if (path === `/reporting/order-history/${completedId}`) {
          return jsonResponse(splitDetail);
        }
        if (path === `/reporting/order-history/${parkedId}`) {
          return jsonResponse(secondDetail);
        }
        if (init?.method === 'POST') {
          const body = JSON.parse(String(init.body)) as Record<string, unknown>;
          voids.push({ path, clientGeneratedId: body.clientGeneratedId });
          return jsonResponse(
            { voidReason: body.voidReason, payments: [], cashBack },
            201,
          );
        }
        return whatVoidLoads(url) ?? jsonResponse({}, 500);
      }),
    );
    function GoToSecond() {
      const navigate = useNavigate();
      return (
        <button type="button" onClick={() => navigate(`/order-history/${parkedId}`)}>
          Go to second
        </button>
      );
    }
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={[`/order-history/${completedId}`]}>
        <GoToSecond />
        <Routes>
          <Route path="/order-history/:id" element={<OrderHistoryDetailPage />} />
        </Routes>
      </MemoryRouter>,
    );

    async function voidShownOrder(reason: string) {
      await user.click(await screen.findByRole('button', { name: 'Void order' }));
      const dialog = await screen.findByRole('dialog', { name: 'Void this order?' });
      await within(dialog).findByText(/^This void will give back ₱/);
      await user.type(within(dialog).getByLabelText('Reason for void'), reason);
      await user.click(
        within(dialog).getByRole('button', { name: 'Void completed order' }),
      );
      await waitFor(() => {
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      });
    }

    await voidShownOrder('First');
    await user.click(screen.getByRole('button', { name: 'Go to second' }));
    await screen.findByRole('heading', { name: 'Order 7' });
    expect(screen.queryByText(/marked void/)).not.toBeInTheDocument();
    await voidShownOrder('Second');

    expect(voids.map(({ path }) => path)).toEqual([
      `/orders/${completedClientGeneratedId}/void`,
      `/orders/${secondDetail.clientGeneratedId}/void`,
    ]);
    expect(voids[1]!.clientGeneratedId).not.toBe(voids[0]!.clientGeneratedId);
  });

  it('shows the server refusal inside the void dialog', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async (url, init) =>
        init?.method === 'POST'
          ? jsonResponse({ message: 'No business day is open' }, 409)
          : (whatVoidLoads(url) ?? jsonResponse(splitDetail)),
      ),
    );
    const user = userEvent.setup();
    renderList(`/order-history/${completedId}`);

    await user.click(await screen.findByRole('button', { name: 'Void order' }));
    const dialog = await screen.findByRole('dialog', { name: 'Void this order?' });
    await within(dialog).findByText(/^This void will give back ₱/);
    await user.type(within(dialog).getByLabelText('Reason for void'), 'Duplicate');
    await user.click(
      within(dialog).getByRole('button', { name: 'Void completed order' }),
    );

    expect(await within(dialog).findByText('No business day is open')).toBeInTheDocument();
    expect(screen.getByText('Completed', { selector: '.ui-badge' })).toBeInTheDocument();
  });

  it('offers no void action on parked or already-void orders', async () => {
    renderDetail(
      { ...splitDetail, id: parkedId, status: 'Parked', completedAt: null },
      `/order-history/${parkedId}`,
    );
    await screen.findByRole('heading', { name: 'Order 3' });
    expect(screen.queryByRole('button', { name: 'Void order' })).not.toBeInTheDocument();

    cleanup();
    vi.unstubAllGlobals();
    renderDetail(
      { ...splitDetail, id: voidId, status: 'Void', voidReason: 'Duplicate' },
      `/order-history/${voidId}`,
    );
    await screen.findByRole('heading', { name: 'Order 3' });
    expect(screen.queryByRole('button', { name: 'Void order' })).not.toBeInTheDocument();
  });
});
