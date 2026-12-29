import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, NavigationType, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  LineDiscountKind,
  LinePreference,
  ServiceType,
  TradingDayStatus,
  cents,
  type BusinessDayList,
  type StaffOrderLedgerOrderWithVoid as StaffOrderLedgerOrder,
  type StaffOrderLedgerWithVoids as StaffOrderLedger,
} from '@coffee-shop/shared';
import { lateRouter } from '../ui/late-router';
import { StaffOrderHistoryPage } from './StaffOrderHistoryPage';

const businessDays: BusinessDayList = {
  items: [
    {
      id: 'day-open',
      businessDate: '2026-07-31',
      status: TradingDayStatus.OPEN,
    },
    {
      id: 'day-closed',
      businessDate: '2026-07-30',
      status: TradingDayStatus.CLOSED,
    },
  ],
  currentOpenBusinessDayId: 'day-open',
};

function order(
  input: Partial<StaffOrderLedgerOrder> &
    Pick<StaffOrderLedgerOrder, 'id' | 'dayOrderNumber' | 'status'>,
): StaffOrderLedgerOrder {
  return {
    clientGeneratedId: `${input.id}-client`,
    customerName: 'Test Customer',
    serviceType: ServiceType.TAKE_OUT,
    cashierName: 'Mika Reyes',
    paymentMethod: 'Cash',
    completedAt: '2026-07-31T12:00:00.000Z',
    totalCents: cents(15_000),
    lines: [
      {
        id: `${input.id}-line`,
        productName: 'Spanish Latte',
        size: 'Large',
        quantity: 1,
        preferences: [],
        preferenceNote: null,
        discountKind: LineDiscountKind.NONE,
        discountCents: cents(0),
        lineTotalCents: cents(15_000),
      },
    ],
    cashPortionCents: cents(15_000),
    onlinePortionCents: null,
    cashReceivedCents: cents(15_000),
    expectedChangeCents: cents(0),
    voidReason: null,
    changeOwedCents: cents(0),
    changeSettled: false,
    changeSettledAt: null,
    voidedAt: null,
    voidedByName: null,
    removedUnpaid: false,
    tipCents: cents(0),
    tipReturnedCents: null,
    cashBack: null,
    ...input,
  };
}

function ledger(
  orders: StaffOrderLedgerOrder[],
  businessDayId = 'day-open',
): StaffOrderLedger {
  return { businessDayId, orders };
}

function response(status: number, body?: unknown): Response {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function LocationProbe() {
  const location = useLocation();
  return <output data-testid="location">{location.pathname}{location.search}</output>;
}

function renderPage(initialEntry = '/pos/orders') {
  return render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <StaffOrderHistoryPage />
      <LocationProbe />
    </MemoryRouter>,
  );
}

const cashBack = (payment: number, tip = 0, change: number | null = 0) => ({
  cashPaymentCents: cents(payment),
  cashTipCents: cents(tip),
  owedChangeCents: change === null ? null : cents(change),
  totalCents: change === null ? null : cents(payment + tip + change),
});

describe('staff order history page', () => {
  const fetchMock = vi.fn<typeof fetch>();

  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('defaults to the open business day and loads that day with GET requests only', async () => {
    fetchMock.mockImplementation(async (url) => {
      const parsed = new URL(String(url));
      if (parsed.pathname === '/trading-day') {
        return response(200, businessDays);
      }
      if (parsed.pathname === '/reporting/staff-order-ledger/day-open') {
        return response(
          200,
          ledger([
            order({
              id: 'open-order',
              dayOrderNumber: 4,
              status: 'Completed',
              customerName: 'Open Day Guest',
            }),
          ]),
        );
      }
      return response(500);
    });

    renderPage();

    expect(
      await screen.findByRole('heading', {
        name: 'Order #4 · Open Day Guest',
      }),
    ).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Business day' })).toHaveValue(
      'day-open',
    );
    await waitFor(() => {
      expect(screen.getByTestId('location')).toHaveTextContent(
        '/pos/orders?day=day-open',
      );
    });
    expect(
      fetchMock.mock.calls.every(([, init]) => !init?.method || init.method === 'GET'),
    ).toBe(true);
  });

  it('sends the combined URL filters to the API and preserves them across a day switch', async () => {
    fetchMock.mockImplementation(async (url) => {
      const parsed = new URL(String(url));
      if (parsed.pathname === '/trading-day') {
        return response(200, businessDays);
      }
      if (parsed.pathname.startsWith('/reporting/staff-order-ledger/')) {
        return response(
          200,
          ledger([], parsed.pathname.endsWith('day-closed') ? 'day-closed' : 'day-open'),
        );
      }
      return response(500);
    });
    renderPage();

    await screen.findByText('No orders to show');
    fireEvent.change(screen.getByRole('combobox', { name: 'Status' }), {
      target: { value: 'Completed' },
    });
    fireEvent.change(screen.getByRole('combobox', { name: 'Payment' }), {
      target: { value: 'Online' },
    });
    fireEvent.change(screen.getByRole('searchbox', { name: 'Customer name' }), {
      target: { value: '  Senior  ' },
    });

    await waitFor(() => {
      const lastUrl = new URL(String(fetchMock.mock.calls.at(-1)?.[0]));
      expect(lastUrl.pathname).toBe('/reporting/staff-order-ledger/day-open');
      expect(lastUrl.searchParams.get('status')).toBe('Completed');
      expect(lastUrl.searchParams.get('paymentMethod')).toBe('Online');
      expect(lastUrl.searchParams.get('search')).toBe('Senior');
    });
    expect(screen.getByTestId('location')).toHaveTextContent('status=Completed');
    expect(screen.getByTestId('location')).toHaveTextContent('payment=Online');
    expect(screen.getByTestId('location')).toHaveTextContent('search=++Senior++');

    fireEvent.change(screen.getByRole('combobox', { name: 'Business day' }), {
      target: { value: 'day-closed' },
    });

    await waitFor(() => {
      const lastUrl = new URL(String(fetchMock.mock.calls.at(-1)?.[0]));
      expect(lastUrl.pathname).toBe('/reporting/staff-order-ledger/day-closed');
      expect(lastUrl.searchParams.get('status')).toBe('Completed');
      expect(lastUrl.searchParams.get('paymentMethod')).toBe('Online');
      expect(lastUrl.searchParams.get('search')).toBe('Senior');
    });
  });

  describe('when a filter changes before the address of the last one arrives', () => {
    async function openLate(address: string) {
      fetchMock.mockImplementation(async (url) =>
        new URL(String(url)).pathname === '/trading-day'
          ? response(200, businessDays)
          : response(200, ledger([])),
      );
      const router = lateRouter(address);
      render(<StaffOrderHistoryPage />, { wrapper: router.LateRouter });
      await screen.findByText('No orders to show');
      return router;
    }

    const choose = (name: string, value: string) =>
      fireEvent.change(screen.getByRole('combobox', { name }), {
        target: { value },
      });
    const search = (value: string) =>
      fireEvent.change(screen.getByRole('searchbox', { name: 'Customer name' }), {
        target: { value },
      });

    it('keeps the status when the payment follows', async () => {
      const { waiting } = await openLate('/pos/orders?day=day-open');
      choose('Status', 'Completed');
      choose('Payment', 'Online');
      expect(waiting().at(-1)).toBe('?day=day-open&status=Completed&payment=Online');
    });

    it('keeps the search text when a filter follows', async () => {
      const { waiting } = await openLate('/pos/orders?day=day-open');
      search('Senior');
      choose('Status', 'Void');
      expect(waiting().at(-1)).toBe('?day=day-open&search=Senior&status=Void');
    });

    it('keeps every letter that is typed quickly', async () => {
      const { showNext, waiting } = await openLate('/pos/orders?day=day-open');
      const box = screen.getByRole('searchbox', { name: 'Customer name' });
      await userEvent.type(box, 'Ana');
      expect(box).toHaveValue('Ana');
      expect(waiting().at(-1)).toBe('?day=day-open&search=Ana');
      showNext();
      expect(box).toHaveValue('Ana');
      await userEvent.type(box, ' R');
      expect(waiting().at(-1)).toBe('?day=day-open&search=Ana+R');
    });

    it('does not bring back a letter that was typed and deleted', async () => {
      const { showNext } = await openLate('/pos/orders?day=day-open');
      const box = screen.getByRole('searchbox', { name: 'Customer name' });
      await userEvent.type(box, 'A{Backspace}');
      showNext();
      expect(box).toHaveValue('');
      showNext();
      expect(box).toHaveValue('');
    });

    it('shows the text of an address that comes from Back', async () => {
      const { showNext, showOutside } = await openLate('/pos/orders?day=day-open');
      const box = screen.getByRole('searchbox', { name: 'Customer name' });
      search('Ana');
      showNext();
      showOutside('/pos/orders?day=day-open&search=Leo', NavigationType.Pop);
      expect(box).toHaveValue('Leo');
    });

    it('clears every filter, and a choice after that does not bring one back', async () => {
      const { waiting } = await openLate('/pos/orders?day=day-open&status=Void');
      choose('Payment', 'Online');
      fireEvent.click(screen.getAllByRole('button', { name: 'Clear filters' })[0]!);
      expect(waiting().at(-1)).toBe('?day=day-open');
      choose('Payment', 'Cash');
      expect(waiting().at(-1)).toBe('?day=day-open&payment=Cash');
    });

    it('keeps a filter chosen while the business days still load', async () => {
      let sendDays!: (days: Response) => void;
      fetchMock.mockImplementation((url) =>
        new URL(String(url)).pathname === '/trading-day'
          ? new Promise<Response>((resolve) => {
              sendDays = resolve;
            })
          : Promise.resolve(response(200, ledger([]))),
      );
      const router = lateRouter('/pos/orders');
      render(<StaffOrderHistoryPage />, { wrapper: router.LateRouter });
      choose('Status', 'Completed');
      sendDays(response(200, businessDays));
      await waitFor(() =>
        expect(router.waiting().at(-1)).toBe('?status=Completed&day=day-open'),
      );
    });
  });

  it('explains the no-business-day state without requesting a ledger', async () => {
    fetchMock.mockResolvedValueOnce(
      response(200, { items: [], currentOpenBusinessDayId: null }),
    );

    renderPage();

    expect(await screen.findByText('No orders to show')).toBeInTheDocument();
    expect(screen.getByText('No business day has been opened yet.')).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Business day' })).toBeDisabled();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('renders Parked, Void and Split cards without inventing missing facts', async () => {
    const variants = [
      order({
        id: 'parked',
        dayOrderNumber: 7,
        status: 'Parked',
        customerName: null,
        cashierName: null,
        paymentMethod: null,
        completedAt: null,
        cashPortionCents: null,
        onlinePortionCents: null,
        cashReceivedCents: null,
        expectedChangeCents: null,
      }),
      order({
        id: 'split',
        dayOrderNumber: 6,
        status: 'Completed',
        customerName: 'Split Guest',
        paymentMethod: 'Split',
        cashPortionCents: cents(8_000),
        onlinePortionCents: cents(12_000),
        totalCents: cents(20_000),
        cashReceivedCents: cents(10_000),
        expectedChangeCents: cents(2_000),
      }),
      order({
        id: 'void',
        dayOrderNumber: 5,
        status: 'Void',
        customerName: 'Voided Guest',
        voidReason: 'Wrong milk selected',
      }),
      order({
        id: 'discounted',
        dayOrderNumber: 4,
        status: 'Completed',
        customerName: 'Senior Guest',
        paymentMethod: 'Online',
        cashPortionCents: null,
        onlinePortionCents: cents(24_000),
        totalCents: cents(24_000),
        cashReceivedCents: null,
        expectedChangeCents: null,
        lines: [
          {
            id: 'discount-line',
            productName: 'Cappuccino',
            size: 'Regular',
            quantity: 2,
            preferences: [LinePreference.SWEETER, LinePreference.LESS_ICE],
            preferenceNote: 'Extra hot',
            discountKind: LineDiscountKind.PWD,
            discountCents: cents(3_000),
            lineTotalCents: cents(21_000),
          },
        ],
      }),
    ];
    fetchMock.mockImplementation(async (url) => {
      const path = new URL(String(url)).pathname;
      if (path === '/trading-day') return response(200, businessDays);
      return response(200, ledger(variants));
    });

    renderPage();

    const parkedHeading = await screen.findByRole('heading', {
      name: 'Order #7 · Walk-in',
    });
    const parkedCard = parkedHeading.closest('article')!;
    expect(within(parkedCard).getByText('Parked')).toBeInTheDocument();
    expect(within(parkedCard).queryByText('Payment')).not.toBeInTheDocument();
    expect(within(parkedCard).queryByText('Completion')).not.toBeInTheDocument();
    expect(within(parkedCard).queryByText('Cashier')).not.toBeInTheDocument();
    expect(
      within(parkedCard).getByLabelText('Cash received not recorded'),
    ).toHaveTextContent('—');
    expect(
      within(parkedCard).getByLabelText('Expected change not available'),
    ).toHaveTextContent('—');
    expect(parkedCard).not.toHaveTextContent('null');

    const splitCard = screen
      .getByRole('heading', { name: 'Order #6 · Split Guest' })
      .closest('article')!;
    expect(within(splitCard).getByLabelText('Split payment')).toHaveTextContent(
      'Cash₱80.00Online₱120.00',
    );

    const voidCard = screen
      .getByRole('heading', { name: 'Order #5 · Voided Guest' })
      .closest('article')!;
    expect(voidCard).toHaveTextContent('Void reason: Wrong milk selected');
    expect(voidCard).toHaveTextContent('Original payment record');

    const discountCard = screen
      .getByRole('heading', { name: 'Order #4 · Senior Guest' })
      .closest('article')!;
    expect(discountCard).toHaveTextContent('2×');
    expect(discountCard).toHaveTextContent('Cappuccino');
    expect(discountCard).toHaveTextContent('Regular');
    expect(discountCard).toHaveTextContent('PWD discount');
    expect(discountCard).toHaveTextContent('Sweeter, Less ice, Extra hot');
    expect(discountCard).toHaveTextContent('Take-out');
  });

  it('Ledger_WithARemovedOrder_SaysThatNobodyPaidAndWhoRemovedIt', async () => {
    fetchMock.mockImplementation(async (url) =>
      new URL(String(url)).pathname === '/trading-day'
        ? response(200, businessDays)
        : response(
            200,
            ledger([
              order({
                id: 'removed',
                dayOrderNumber: 3,
                status: 'Void',
                paymentMethod: null,
                completedAt: null,
                cashPortionCents: null,
                cashReceivedCents: null,
                expectedChangeCents: null,
                voidReason: 'Customer left',
                voidedAt: '2026-07-31T04:10:00.000Z',
                voidedByName: 'Ana',
                removedUnpaid: true,
              }),
            ]),
          ),
    );
    renderPage();
    const card = await screen.findByRole('article', { name: /Order #3/ });
    expect(within(card).getByText('Removed, not paid')).toBeInTheDocument();
    expect(within(card).queryByText('Void')).not.toBeInTheDocument();
    expect(card).toHaveTextContent('Removed by Ana on 31 Jul 2026 at 12:10 PM');
    expect(card).toHaveTextContent('Reason: Customer left');
    expect(within(card).queryByText('Original payment record')).not.toBeInTheDocument();
  });

  it('shows independently nullable cash settlement facts without recomputing them', async () => {
    const variants = [
      order({
        id: 'exact-cash',
        dayOrderNumber: 18,
        status: 'Completed',
        customerName: 'Exact Cash',
        cashPortionCents: cents(15_000),
        cashReceivedCents: cents(15_000),
        expectedChangeCents: cents(0),
      }),
      order({
        id: 'cash-change',
        dayOrderNumber: 17,
        status: 'Completed',
        customerName: 'Cash Change',
        cashPortionCents: cents(15_000),
        cashReceivedCents: cents(20_000),
        expectedChangeCents: cents(5_000),
      }),
      order({
        id: 'online-only',
        dayOrderNumber: 16,
        status: 'Completed',
        customerName: 'Online Only',
        paymentMethod: 'Online',
        cashPortionCents: null,
        onlinePortionCents: cents(15_000),
        cashReceivedCents: null,
        expectedChangeCents: null,
      }),
      order({
        id: 'split-payment',
        dayOrderNumber: 15,
        status: 'Completed',
        customerName: 'Split Payment',
        paymentMethod: 'Split',
        cashPortionCents: cents(8_000),
        onlinePortionCents: cents(12_000),
        totalCents: cents(20_000),
        cashReceivedCents: cents(10_000),
        expectedChangeCents: cents(2_000),
      }),
      order({
        id: 'parked-order',
        dayOrderNumber: 14,
        status: 'Parked',
        customerName: 'Parked Order',
        paymentMethod: null,
        completedAt: null,
        cashPortionCents: null,
        onlinePortionCents: null,
        cashReceivedCents: null,
        expectedChangeCents: null,
      }),
      order({
        id: 'cash-not-recorded',
        dayOrderNumber: 13,
        status: 'Completed',
        customerName: 'Cash Not Recorded',
        cashReceivedCents: null,
        expectedChangeCents: null,
      }),
      order({
        id: 'received-without-cash',
        dayOrderNumber: 12,
        status: 'Completed',
        customerName: 'Received Without Cash',
        paymentMethod: 'Online',
        cashPortionCents: null,
        onlinePortionCents: cents(15_000),
        cashReceivedCents: cents(50_000),
        expectedChangeCents: null,
      }),
      order({
        id: 'negative-legacy',
        dayOrderNumber: 11,
        status: 'Completed',
        customerName: 'Negative Legacy',
        cashPortionCents: cents(10_000),
        totalCents: cents(10_000),
        cashReceivedCents: cents(9_000),
        expectedChangeCents: cents(-1_000),
      }),
    ];
    fetchMock.mockImplementation(async (url) => {
      const path = new URL(String(url)).pathname;
      if (path === '/trading-day') return response(200, businessDays);
      return response(200, ledger(variants));
    });

    renderPage();

    const card = async (name: string) =>
      (await screen.findByRole('heading', { name })).closest('article')!;
    const exactCash = await card('Order #18 · Exact Cash');
    const exactCashReceivedRow = within(exactCash)
      .getByText('Cash received')
      .closest<HTMLElement>('.staff-order-fact-row')!;
    expect(within(exactCashReceivedRow).getByText('₱150.00')).toBeInTheDocument();
    expect(within(exactCash).getByText('₱0.00')).toBeInTheDocument();
    expect(
      within(exactCash).queryByLabelText('Expected change not available'),
    ).not.toBeInTheDocument();

    const cashChange = await card('Order #17 · Cash Change');
    expect(within(cashChange).getByText('₱200.00')).toBeInTheDocument();
    expect(within(cashChange).getByText('₱50.00')).toBeInTheDocument();

    const onlineOnly = await card('Order #16 · Online Only');
    expect(
      within(onlineOnly).getByLabelText('Cash received not recorded'),
    ).toHaveTextContent('—');
    expect(
      within(onlineOnly).getByLabelText('Expected change not available'),
    ).toHaveTextContent('—');

    const split = await card('Order #15 · Split Payment');
    expect(within(split).getByLabelText('Split payment')).toHaveTextContent(
      'Cash₱80.00Online₱120.00',
    );
    expect(within(split).getByText('₱20.00')).toBeInTheDocument();

    const parked = await card('Order #14 · Parked Order');
    expect(parked).toHaveTextContent('No recorded payment');
    expect(
      within(parked).getByLabelText('Cash received not recorded'),
    ).toBeInTheDocument();
    expect(
      within(parked).getByLabelText('Expected change not available'),
    ).toBeInTheDocument();

    const notRecorded = await card('Order #13 · Cash Not Recorded');
    expect(
      within(notRecorded).getByLabelText('Cash received not recorded'),
    ).toBeInTheDocument();
    expect(
      within(notRecorded).getByLabelText('Expected change not available'),
    ).toBeInTheDocument();

    const independent = await card('Order #12 · Received Without Cash');
    expect(within(independent).getByText('₱500.00')).toBeInTheDocument();
    expect(
      within(independent).getByLabelText('Expected change not available'),
    ).toBeInTheDocument();
    expect(
      within(independent).queryByLabelText('Cash received not recorded'),
    ).not.toBeInTheDocument();

    const negative = await card('Order #11 · Negative Legacy');
    expect(within(negative).getByText('−₱10.00')).toBeInTheDocument();
    expect(within(negative).getByText('Recorded as-is')).toBeInTheDocument();
    expect(
      within(negative).queryByLabelText('Expected change not available'),
    ).not.toBeInTheDocument();

    expect(
      screen.getAllByText(
        'Expected change uses the Cash row only. Online payment and cash tips are not included.',
      ),
    ).toHaveLength(variants.length);
    expect(
      fetchMock.mock.calls.every(([, init]) => !init?.method || init.method === 'GET'),
    ).toBe(true);
  });

  it('distinguishes change given from change still owed and omits a null cashier', async () => {
    fetchMock.mockImplementation(async (url) => {
      const path = new URL(String(url)).pathname;
      if (path === '/trading-day') return response(200, businessDays);
      return response(
        200,
        ledger([
          order({
            id: 'given',
            dayOrderNumber: 2,
            status: 'Completed',
            customerName: 'Given Guest',
            changeOwedCents: cents(5_000),
            changeSettled: true,
          }),
          order({
            id: 'owed',
            dayOrderNumber: 1,
            status: 'Completed',
            customerName: 'Owed Guest',
            cashierName: null,
            changeOwedCents: cents(5_000),
            changeSettled: false,
          }),
        ]),
      );
    });

    renderPage();

    const given = (await screen.findByRole('heading', {
      name: 'Order #2 · Given Guest',
    })).closest('article')!;
    const owed = screen
      .getByRole('heading', { name: 'Order #1 · Owed Guest' })
      .closest('article')!;
    expect(given).toHaveTextContent('Change given₱50.00');
    expect(owed).toHaveTextContent('Change still owed₱50.00');
    expect(within(owed).queryByText('Cashier')).not.toBeInTheDocument();
    expect(owed).not.toHaveTextContent('null');
  });

  it('confirms change handover without changing the original amount owed', async () => {
    const owedOrder = order({
      id: '10000000-0000-4000-8000-000000000001',
      clientGeneratedId: '20000000-0000-4000-8000-000000000001',
      dayOrderNumber: 8,
      status: 'Completed',
      customerName: 'Change Guest',
      changeOwedCents: cents(5_000),
      changeSettled: false,
      changeSettledAt: null,
    });
    fetchMock.mockImplementation(async (url, init) => {
      const path = new URL(String(url)).pathname;
      if (path === '/trading-day') return response(200, businessDays);
      if (path === '/reporting/staff-order-ledger/day-open') {
        return response(200, ledger([owedOrder]));
      }
      if (
        path ===
          `/orders/${owedOrder.clientGeneratedId}/change-settlement` &&
        init?.method === 'POST'
      ) {
        return response(200, {
          ...owedOrder,
          changeSettledAt: '2026-07-31T12:30:00.000Z',
        });
      }
      return response(500);
    });

    renderPage();
    const card = (await screen.findByRole('heading', {
      name: 'Order #8 · Change Guest',
    })).closest('article')!;
    await userEvent.click(
      within(card).getByRole('button', { name: 'Confirm change handed over' }),
    );

    await waitFor(() => {
      expect(within(card).getByText('Change given')).toBeInTheDocument();
      expect(within(card).getByText('₱50.00')).toBeInTheDocument();
    });
    expect(card).toHaveTextContent('Handed over');
    expect(
      screen.getByText(/original ₱50\.00 owed remains on the order/i),
    ).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining(
        `/orders/${owedOrder.clientGeneratedId}/change-settlement`,
      ),
      expect.objectContaining({ method: 'POST' }),
    );
  });

  it('contains correction guidance and no order-mutating control besides void', async () => {
    fetchMock.mockImplementation(async (url) => {
      const path = new URL(String(url)).pathname;
      if (path === '/trading-day') return response(200, businessDays);
      return response(
        200,
        ledger([order({ id: 'read-only', dayOrderNumber: 1, status: 'Completed' })]),
      );
    });

    renderPage();

    await screen.findByRole('heading', { name: 'Order #1 · Test Customer' });
    const guidance = screen.getByTestId('correction-guidance');
    expect(guidance).toHaveTextContent(/voiding the original completed order/i);
    expect(guidance).toHaveTextContent(/entering the corrected order again/i);
    expect(guidance).toHaveTextContent(
      /confirming a change handover records its time without reducing the original amount owed/i,
    );
    expect(within(guidance).queryByRole('button')).not.toBeInTheDocument();
    expect(within(guidance).queryByRole('link')).not.toBeInTheDocument();
    const controls = screen.getByRole('article').querySelectorAll('button, a');
    expect(Array.from(controls, (control) => control.textContent)).toEqual([
      'Void order',
    ]);
    expect(
      screen.queryByRole('button', {
        name: /create|edit|resume|complete|delete|change order/i,
      }),
    ).not.toBeInTheDocument();
  });

  it('ChangeHandover_WithoutAnAnswer_SaysItIsNotConfirmed', async () => {
    const owed = order({
      id: '10000000-0000-4000-8000-000000000003',
      dayOrderNumber: 10,
      status: 'Completed',
      changeOwedCents: cents(5_000),
      changeSettled: false,
    });
    fetchMock.mockImplementation(async (url) => {
      const path = new URL(String(url)).pathname;
      if (path === '/trading-day') return response(200, businessDays);
      if (path.endsWith('/change-settlement')) throw new TypeError('offline');
      return response(200, ledger([owed]));
    });
    renderPage();
    await userEvent.click(
      await screen.findByRole('button', { name: 'Confirm change handed over' }),
    );
    expect(
      await screen.findByText(
        'We could not confirm that the change was recorded. Tap Confirm change handed over again: it will not be recorded twice.',
      ),
    ).toBeInTheDocument();
  });

  describe('voiding from the ledger', () => {
    const completed = order({
      id: '10000000-0000-4000-8000-000000000002',
      clientGeneratedId: '20000000-0000-4000-8000-000000000002',
      dayOrderNumber: 9,
      status: 'Completed',
      customerName: 'Void Guest',
    });

    function serveLedger(
      orders: StaffOrderLedgerOrder[],
      onVoid?: (body: Record<string, unknown>) => Response,
      days: BusinessDayList = businessDays,
    ) {
      const { clientGeneratedId } = orders[0] ?? completed;
      fetchMock.mockImplementation(async (url, init) => {
        const path = new URL(String(url)).pathname;
        if (path === '/trading-day') return response(200, days);
        if (path.startsWith('/reporting/staff-order-ledger/')) {
          return response(200, ledger(orders));
        }
        if (path === `/orders/${clientGeneratedId}`) {
          const [shown] = orders;
          return response(200, {
            cashTipCents: shown!.tipCents,
            changeOwedCents: shown!.changeOwedCents,
            changeSettledAt: shown!.changeSettledAt,
            payments: [{ method: 'CASH', amountCents: 15_000 }],
          });
        }
        if (
          onVoid &&
          path === `/orders/${clientGeneratedId}/void` &&
          init?.method === 'POST'
        ) {
          return onVoid(JSON.parse(String(init.body)) as Record<string, unknown>);
        }
        return response(500);
      });
    }

    async function openVoidDialog() {
      const card = (await screen.findByRole('heading', {
        name: 'Order #9 · Void Guest',
      })).closest('article')!;
      const voidButton = within(card).getByRole('button', { name: 'Void order' });
      expect(voidButton).toHaveClass('is-secondary');
      await userEvent.click(voidButton);
      const dialog = await screen.findByRole('dialog', { name: 'Void this order?' });
      expect(within(dialog).getByRole('button', { name: /^Void/ })).toHaveClass('is-danger');
      await within(dialog).findByText(/^This void will give back ₱/);
      return { card, dialog };
    }

    it('requires a reason, then records the void and marks the card Void', async () => {
      const bodies: Record<string, unknown>[] = [];
      serveLedger([completed], (body) => {
        bodies.push(body);
        return response(201, {
          ...completed,
          clientGeneratedId: body.clientGeneratedId,
          voidReason: 'Wrong drink',
          payments: [],
          cashBack: cashBack(15_000),
        });
      });

      renderPage();
      const { card, dialog } = await openVoidDialog();

      await userEvent.click(
        within(dialog).getByRole('button', { name: 'Void completed order' }),
      );
      expect(
        within(dialog).getByText('Enter a reason before voiding the order.'),
      ).toBeInTheDocument();
      expect(bodies).toHaveLength(0);

      await userEvent.type(
        within(dialog).getByLabelText('Reason for void'),
        '  Wrong drink  ',
      );
      await userEvent.click(
        within(dialog).getByRole('button', { name: 'Void completed order' }),
      );

      await waitFor(() => {
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      });
      expect(bodies).toEqual([
        {
          clientGeneratedId: expect.stringMatching(/^[0-9a-f-]{36}$/),
          deviceId: expect.any(String),
          voidReason: 'Wrong drink',
        },
      ]);
      expect(within(card).getByText('Void', { selector: '.ui-badge' }))
        .toBeInTheDocument();
      expect(card).toHaveTextContent('Void reason: Wrong drink');
      // Beside the order, because the message is at the top of the page.
      expect(
        within(card).getAllByText(
          'Cash back for this void: ₱150.00 (payment). Hand it back once, if this was not done yet.',
        ),
      ).toHaveLength(1);
      // The button that opened the window is gone, so focus stays on its order.
      expect(within(card).getByRole('heading')).toHaveFocus();
      expect(within(card).queryByRole('button', { name: 'Void order' }))
        .not.toBeInTheDocument();
      expect(
        screen.getByText(
          'Order #9 marked void. Hand back ₱150.00 in cash. Enter a new order for any correction.',
        ),
      ).toBeInTheDocument();
    });

    it.each([
      ['still owed at the void', 3_000, 'Change in the cash back', '₱180.00 (₱150.00 payment, ₱30.00 change still owed)'],
      ['paid out on another till', 0, 'Change given', '₱150.00 (payment)'],
    ])('shows change that was %s', async (_name, change, label, amount) => {
      serveLedger([{ ...completed, changeOwedCents: cents(3_000) }], () =>
        response(201, {
          voidReason: 'Wrong drink',
          payments: [],
          cashBack: cashBack(15_000, 0, change),
        }),
      );
      renderPage();
      const { card, dialog } = await openVoidDialog();
      expect(within(card).getByText('Change still owed')).toBeInTheDocument();
      expect(
        within(dialog).getByText('This void will give back ₱180.00 in cash'),
      ).toBeInTheDocument();
      await userEvent.type(within(dialog).getByLabelText('Reason for void'), 'Wrong');
      await userEvent.click(
        within(dialog).getByRole('button', { name: 'Void completed order' }),
      );
      expect(await within(card).findByText(label)).toBeInTheDocument();
      expect(
        within(card).getByText(`Cash back for this void: ${amount}. Hand it back once, if this was not done yet.`),
      ).toBeInTheDocument();
      expect(within(card).queryByText('Change still owed')).not.toBeInTheDocument();
    });

    it.each([
      ['the payment and the tip', cashBack(12_900, 3_500), 'Cash back for this void: ₱164.00 (₱129.00 payment, ₱35.00 tip). Hand it back once, if this was not done yet.'],
      ['only the tip of an online order', cashBack(0, 3_500), 'Cash back for this void: ₱35.00 (tip). Hand it back once, if this was not done yet.'],
      ['no cash', cashBack(0), 'No cash back for this void.'],
      ['change nobody can tell about', cashBack(12_900, 0, null), 'Cash back for this void: ₱129.00 payment. Change of ₱30.00 was owed too. This older record does not say if the customer already got it.'],
    ])('a void order that is loaded names %s', async (_name, stored, text) => {
      serveLedger([
        order({
          id: 'was-void',
          dayOrderNumber: 4,
          status: 'Void',
          voidReason: 'Duplicate',
          changeOwedCents: cents(stored.owedChangeCents === null ? 3_000 : 0),
          changeSettled: stored.owedChangeCents === null,
          changeSettledAt: stored.owedChangeCents === null ? '2026-07-31T12:30:00.000Z' : null,
          cashBack: stored,
        }),
      ]);
      renderPage();
      expect(await screen.findByText(text)).toBeInTheDocument();
      // The void settled the change, so this time is not a handover.
      expect(screen.queryByText(/^Handed over/)).not.toBeInTheDocument();
    });

    it('does not mention change in the void window once it was handed over', async () => {
      serveLedger([
        {
          ...completed,
          changeOwedCents: cents(3_000),
          changeSettled: true,
          changeSettledAt: '2026-07-31T12:30:00.000Z',
        },
      ]);

      renderPage();
      const { dialog } = await openVoidDialog();
      expect(within(dialog).queryByText(/still owed/i)).not.toBeInTheDocument();
    });

    it('keeps the dialog open with the server error and reuses the void ID on retry', async () => {
      const bodies: Record<string, unknown>[] = [];
      serveLedger([completed], (body) => {
        bodies.push(body);
        return bodies.length === 1
          ? response(409, { message: 'No business day is open' })
          : response(201, { voidReason: 'Duplicate', payments: [], cashBack: cashBack(15_000) });
      });

      renderPage();
      const { card, dialog } = await openVoidDialog();
      await userEvent.type(within(dialog).getByLabelText('Reason for void'), 'Duplicate');
      await userEvent.click(
        within(dialog).getByRole('button', { name: 'Void completed order' }),
      );

      expect(await within(dialog).findByText('No business day is open'))
        .toBeInTheDocument();
      expect(within(card).getByText('Completed', { selector: '.ui-badge' }))
        .toBeInTheDocument();

      await userEvent.click(
        within(dialog).getByRole('button', { name: 'Void completed order' }),
      );
      await waitFor(() => {
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      });
      expect(bodies).toHaveLength(2);
      expect(bodies[1]!.clientGeneratedId).toBe(bodies[0]!.clientGeneratedId);
    });

    it('Void_WithoutAnAnswer_SaysItIsNotConfirmedAndKeepsTheId', async () => {
      const ids: unknown[] = [];
      serveLedger([completed], (body) => {
        ids.push(body.clientGeneratedId);
        if (ids.length === 1) throw new TypeError('offline');
        return response(201, { voidReason: 'Twice', payments: [], cashBack: cashBack(15_000) });
      });
      renderPage();
      const { dialog } = await openVoidDialog();
      await userEvent.type(within(dialog).getByLabelText('Reason for void'), 'Twice');
      const confirm = within(dialog).getByRole('button', { name: 'Void completed order' });
      await userEvent.click(confirm);
      expect(
        await within(dialog).findByText(
          'We could not confirm that this order was voided. Do not hand back cash yet. Tap Void completed order again: it will not be voided twice.',
        ),
      ).toBeInTheDocument();
      await userEvent.click(confirm);
      await waitFor(() => expect(ids).toHaveLength(2));
      expect(ids[1]).toBe(ids[0]);
    });

    it('says that an older void left the tip in the drawer', async () => {
      serveLedger([
        order({
          id: 'old-void',
          dayOrderNumber: 4,
          status: 'Void',
          voidReason: 'Duplicate',
          tipCents: cents(2_000),
          tipReturnedCents: cents(0),
          cashBack: cashBack(15_000),
        }),
      ]);
      renderPage();
      expect(
        await screen.findByText(
          'Cash tip ₱20.00, not returned. This order was voided before tips were given back.',
        ),
      ).toBeInTheDocument();
      expect(
        screen.getByText('Cash back for this void: ₱150.00 (payment). Hand it back once, if this was not done yet.'),
      ).toBeInTheDocument();
    });

    it('offers void only on completed orders', async () => {
      serveLedger([
        completed,
        order({ id: 'parked', dayOrderNumber: 10, status: 'Parked', customerName: 'Parked Guest' }),
        order({
          id: 'voided',
          dayOrderNumber: 11,
          status: 'Void',
          customerName: 'Voided Guest',
          voidReason: 'Duplicate',
        }),
      ]);

      renderPage();
      await screen.findByRole('heading', { name: 'Order #9 · Void Guest' });

      const voidButtons = screen.getAllByRole('button', { name: 'Void order' });
      expect(voidButtons).toHaveLength(1);
      expect(voidButtons[0]).toHaveAccessibleDescription('Order #9 · Void Guest');
    });

    it('hides void when no business day is open to record it on', async () => {
      serveLedger([completed], undefined, {
        ...businessDays,
        currentOpenBusinessDayId: null,
      });

      renderPage();
      await screen.findByRole('heading', { name: 'Order #9 · Void Guest' });

      expect(screen.queryByRole('button', { name: 'Void order' })).not.toBeInTheDocument();
    });

    it('offers void only on the open business day, not an earlier one', async () => {
      serveLedger([completed]);

      renderPage('/pos/orders?day=day-closed');
      await screen.findByRole('heading', { name: 'Order #9 · Void Guest' });
      expect(screen.getByRole('combobox', { name: 'Business day' })).toHaveValue(
        'day-closed',
      );
      expect(screen.queryByRole('button', { name: 'Void order' })).not.toBeInTheDocument();

      fireEvent.change(screen.getByRole('combobox', { name: 'Business day' }), {
        target: { value: 'day-open' },
      });
      expect(
        await screen.findByRole('button', { name: 'Void order' }),
      ).toBeInTheDocument();
    });

    it('shows the staff day-scope refusal from the API inside the dialog', async () => {
      const refusal =
        'Staff can only void orders from the business day that is open now. Ask an administrator to void an order from an earlier day.';
      serveLedger([completed], () => response(403, { message: refusal }));

      renderPage();
      const { card, dialog } = await openVoidDialog();
      await userEvent.type(within(dialog).getByLabelText('Reason for void'), 'Late');
      await userEvent.click(
        within(dialog).getByRole('button', { name: 'Void completed order' }),
      );

      expect(await within(dialog).findByText(refusal)).toBeInTheDocument();
      expect(within(card).getByText('Completed', { selector: '.ui-badge' }))
        .toBeInTheDocument();
    });

    it('loads the orders again when the window closes without an answer', async () => {
      serveLedger([completed], () => {
        throw new TypeError('Failed to fetch');
      });

      renderPage();
      const { dialog } = await openVoidDialog();
      await userEvent.type(within(dialog).getByLabelText('Reason for void'), 'Late');
      await userEvent.click(
        within(dialog).getByRole('button', { name: 'Void completed order' }),
      );
      await within(dialog).findByText(/could not confirm that this order was voided/);
      const loads = () =>
        fetchMock.mock.calls.filter(([url]) => String(url).includes('staff-order-ledger'));
      const before = loads().length;
      await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
      expect(await screen.findByText(
        'Order #9 of Fri 31 Jul may already be void. Check its card below. If it says Void, hand back the amount shown there. If it says Completed, tap Void order again. Then tap Dismiss.',
      )).toBeInTheDocument();
      await waitFor(() => expect(loads()).toHaveLength(before + 1));

      // Another day has an order #9 too.
      const day = screen.getByLabelText('Business day');
      await userEvent.selectOptions(day, 'day-closed');
      expect(await screen.findByText(
        'Order #9 of Fri 31 Jul may already be void. Choose that business day to check it.',
      )).toBeInTheDocument();
      expect(screen.queryByText(/Check its card below/)).not.toBeInTheDocument();
      await userEvent.selectOptions(day, 'day-open');
      expect(await screen.findByText(/Check its card below/)).toBeInTheDocument();
    });

    it('Void_InDoubtThenRefused_TakesTheReminderAway', async () => {
      const refusal =
        'Not saved. The money out of the drawer on one day can be at most ₱10,000,000.00.';
      const inDoubt = { ...completed, id: 'full-day', clientGeneratedId: 'full-day' };
      let isRefused = false;
      serveLedger([inDoubt], () => {
        if (!isRefused) throw new TypeError('Failed to fetch');
        return response(409, { message: refusal, reason: 'DAY_TOTAL_TOO_LARGE' });
      });
      renderPage();
      const sendVoid = async (dialog: HTMLElement, result: string | RegExp) => {
        const send = within(dialog).getByRole('button', { name: 'Void completed order' });
        await waitFor(() => expect(send).toBeEnabled());
        await userEvent.click(send);
        await within(dialog).findByText(result);
        await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
      };
      const { dialog } = await openVoidDialog();
      await userEvent.type(within(dialog).getByLabelText('Reason for void'), 'Late');
      await sendVoid(dialog, /could not confirm/);
      expect(await screen.findByText(/may already be void/)).toBeInTheDocument();

      isRefused = true;
      await userEvent.click(await screen.findByRole('button', { name: /^Void order/ }));
      await sendVoid(screen.getByRole('dialog', { name: 'Void this order?' }), refusal);
      expect(screen.queryByText(/may already be void/)).not.toBeInTheDocument();
    });

    describe('with a void in doubt', () => {
      const lost = { ...completed, id: 'lost', customerName: 'Lost' };
      const owed = {
        ...completed,
        id: 'owed',
        dayOrderNumber: 10,
        customerName: 'Owed',
        changeOwedCents: cents(5_000),
        changeSettled: false,
      };
      let orders: StaffOrderLedgerOrder[];
      let answerLost: () => Response;
      let isOtherLost = false;

      const cardOf = async (name: string) =>
        (await screen.findByRole('heading', { name })).closest('article')!;
      const openWindow = async (name: string) => {
        await userEvent.click(
          within(await cardOf(name)).getByRole('button', { name: /^Void order/ }),
        );
        return screen.findByRole('dialog', { name: 'Void this order?' });
      };
      const send = async (dialog: HTMLElement) => {
        const button = within(dialog).getByRole('button', { name: 'Void completed order' });
        await waitFor(() => expect(button).toBeEnabled());
        await userEvent.click(button);
      };
      const reminder = (order: number) =>
        new RegExp(`^Order #${order} .* may already be void`);
      const cancel = (dialog: HTMLElement) =>
        userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));

      /** The page remembers a void in doubt, so each test has its own order. */
      async function leaveInDoubt(clientGeneratedId: string) {
        const otherId = `${clientGeneratedId}-other`;
        orders = [
          { ...lost, clientGeneratedId },
          { ...owed, clientGeneratedId: otherId },
        ];
        answerLost = () => {
          throw new TypeError('Failed to fetch');
        };
        fetchMock.mockImplementation(async (url) => {
          const path = new URL(String(url)).pathname;
          if (path === '/trading-day') return response(200, businessDays);
          if (path === `/orders/${clientGeneratedId}/void`) return answerLost();
          if (path === `/orders/${otherId}/void`) {
            if (isOtherLost) throw new TypeError('Failed to fetch');
            return response(201, {
              voidReason: 'Twice',
              recordedAt: '2026-07-31T12:30:00.000Z',
              cashierNameSnapshot: 'Ana',
              payments: [{ method: 'CASH', amountCents: -15_000 }],
              cashBack: cashBack(15_000),
            });
          }
          if (path.endsWith('/change-settlement')) {
            return response(200, { changeSettledAt: '2026-07-31T12:20:00.000Z' });
          }
          if (path.startsWith('/orders/')) {
            return response(200, {
              cashTipCents: 0,
              changeOwedCents: 0,
              changeSettledAt: null,
              payments: [{ method: 'CASH', amountCents: 15_000 }],
            });
          }
          return response(200, ledger(orders));
        });
        renderPage();
        const dialog = await openWindow('Order #9 · Lost');
        await userEvent.type(within(dialog).getByLabelText('Reason for void'), 'Late');
        await send(dialog);
        await within(dialog).findByText(/could not confirm/);
        await cancel(dialog);
        await screen.findByText(reminder(9));
      }

      it('shows each void in doubt once, and Dismiss takes only its text away', async () => {
        await leaveInDoubt('lost-two');
        isOtherLost = true;
        const dialog = await openWindow('Order #10 · Owed');
        await userEvent.type(within(dialog).getByLabelText('Reason for void'), 'Twice');
        await send(dialog);
        await within(dialog).findByText(/could not confirm/);
        await cancel(dialog);
        isOtherLost = false;
        await screen.findByText(reminder(10));
        await cancel(await openWindow('Order #9 · Lost'));
        expect(await screen.findAllByText(reminder(9))).toHaveLength(1);

        await userEvent.click(
          within(screen.getByText(reminder(9)).parentElement!).getByRole('button', {
            name: 'Dismiss: Order #9 of Fri 31 Jul',
          }),
        );
        expect(screen.queryByText(reminder(9))).not.toBeInTheDocument();
        expect(screen.getByText(reminder(10))).toBeInTheDocument();
        // The window still knows the void, so a second try sends the same one.
        const again = await openWindow('Order #9 · Lost');
        expect(within(again).getByText(/could not confirm/)).toBeInTheDocument();
      });

      it('keeps the reminder when the window is only opened and closed', async () => {
        await leaveInDoubt('lost-cancel');
        await cancel(await openWindow('Order #9 · Lost'));
        await cancel(await openWindow('Order #10 · Owed'));
        expect(screen.getByText(reminder(9))).toBeInTheDocument();
      });

      it('keeps the reminder when another order changes', async () => {
        await leaveInDoubt('lost-other');
        await userEvent.click(
          await screen.findByRole('button', { name: 'Confirm change handed over' }),
        );
        await screen.findByText(/^Change handover recorded for order #10/);
        expect(screen.getByText(reminder(9))).toBeInTheDocument();

        const dialog = await openWindow('Order #10 · Owed');
        await userEvent.type(within(dialog).getByLabelText('Reason for void'), 'Twice');
        await send(dialog);
        await screen.findByText(/^Order #10 marked void/);
        expect(screen.getByText(reminder(9))).toBeInTheDocument();
      });

      it('shows the order as void when another till voided it', async () => {
        await leaveInDoubt('lost-elsewhere');
        answerLost = () => response(409, { message: 'Order has already been voided' });
        const dialog = await openWindow('Order #9 · Lost');
        await send(dialog);
        await within(dialog).findByText('Order has already been voided');
        orders = [{ ...orders[0]!, status: 'Void', cashBack: cashBack(15_000) }, orders[1]!];
        await cancel(dialog);
        expect(await screen.findByText(/^Cash back for this void: ₱150\.00/)).toBeInTheDocument();
        expect(
          within(await cardOf('Order #9 · Lost')).queryByRole('button', { name: /^Void order/ }),
        ).not.toBeInTheDocument();
        expect(screen.queryByText(/may already be void/)).not.toBeInTheDocument();
      });
    });

    it('shows the amount at the top of the card when that void was stored', async () => {
      const lostVoid = { ...completed, id: 'lost-void', clientGeneratedId: 'lost-void' };
      let isStored = false;
      fetchMock.mockImplementation(async (url, init) => {
        const path = new URL(String(url)).pathname;
        if (init?.method === 'POST') {
          isStored = true;
          throw new TypeError('Failed to fetch');
        }
        if (path === '/trading-day') return response(200, businessDays);
        if (path.startsWith('/orders/')) {
          return response(200, {
            cashTipCents: 0,
            changeOwedCents: 0,
            changeSettledAt: null,
            payments: [{ method: 'CASH', amountCents: 15_000 }],
          });
        }
        return response(
          200,
          ledger([
            isStored
              ? {
                  ...lostVoid,
                  status: 'Void',
                  voidReason: 'Late',
                  voidedAt: '2026-07-31T12:30:00.000Z',
                  cashBack: cashBack(15_000),
                }
              : lostVoid,
          ]),
        );
      });
      renderPage();
      const { dialog } = await openVoidDialog();
      await userEvent.type(within(dialog).getByLabelText('Reason for void'), 'Late');
      await userEvent.click(
        within(dialog).getByRole('button', { name: 'Void completed order' }),
      );
      await within(dialog).findByText(/could not confirm/);
      await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
      const amount = await screen.findByText(
        'Cash back for this void: ₱150.00 (payment). Hand it back once, if this was not done yet.',
      );
      expect(amount.closest('.staff-order-hand-back')).toBeInTheDocument();
    });
  });

  it('shows a load error separately from empty results and retries', async () => {
    fetchMock
      .mockResolvedValueOnce(response(500))
      .mockResolvedValueOnce(response(200, businessDays))
      .mockResolvedValueOnce(response(200, ledger([])));
    const user = userEvent.setup();

    renderPage();

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Order history could not be loaded. Try again.',
    );
    expect(screen.queryByText('No orders to show')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByText('No orders to show')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});
