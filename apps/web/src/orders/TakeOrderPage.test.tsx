import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  cents,
  LineDiscountKind,
  LinePreference,
  OrderStatus,
  PaymentMethod,
  ServiceType,
  type CurrentOpenBusinessDay,
  type LineItem,
  type Order,
  type Product,
} from '@coffee-shop/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Link, MemoryRouter, useLocation } from 'react-router-dom';
import { StaffLogoutControl } from '../auth/LogoutControls';
import { SignedInAs } from '../auth/session-test-utils';
import { CatalogApiError } from '../catalog/api';
import type { TillBusinessDay } from '../staff/StaffWorkspace';
import { MaybePaidOrdersProvider } from './MaybePaidOrders';
import { TakeOrderPage } from './TakeOrderPage';
import { VoidOrderDialog } from './VoidOrderDialog';
import { NoAnswerError } from '../connection/fetch-answer';
import { OrderCaptureApiError } from './api';

const mocks = vi.hoisted(() => ({
  businessDay: {
    isOpen: true,
    businessDate: '2026-08-02',
    dayType: 'NORMAL',
    openingFloatCents: 10_000,
    openedByDisplayName: 'Shift Lead',
    openedAt: '2026-08-02T00:00:00.000Z',
  } as TillBusinessDay,
  dayLoadError: false,
  refreshBusinessDay: vi.fn(),
  listCategories: vi.fn(),
  listProducts: vi.fn(),
  updateProductAvailability: vi.fn(),
  createOrder: vi.fn(),
  listParkedOrders: vi.fn(),
  getOrder: vi.fn(),
  updateOrder: vi.fn(),
  addOrderLine: vi.fn(),
  updateOrderLine: vi.fn(),
  incrementOrderLine: vi.fn(),
  decrementOrderLine: vi.fn(),
  removeOrderLine: vi.fn(),
  completeOrder: vi.fn(),
  voidOrder: vi.fn(),
  removeParkedOrder: vi.fn(),
  logout: vi.fn(),
  refreshBusinessDays: vi.fn(),
}));

// These tests press at once. tap-guard.test.tsx has the time before a press counts.
vi.mock('../ui/tap-guard', () => {
  const guard = { start: () => undefined, isTooSoon: () => false };
  return { useTapGuard: () => guard };
});

vi.mock('../auth/api', () => ({ logout: mocks.logout }));

vi.mock('../staff/StaffWorkspace', async () => ({
  ...(await vi.importActual<typeof import('../staff/StaffWorkspace')>(
    '../staff/StaffWorkspace',
  )),
  useStaffWorkspaceBusinessDay: () => ({
    businessDay: mocks.businessDay,
    businessDayLoadError: mocks.dayLoadError,
    retryBusinessDay: vi.fn(),
    refreshBusinessDay: mocks.refreshBusinessDay,
  }),
}));

vi.mock('../auth/device', () => ({ getDeviceId: () => 'test-device' }));

vi.mock('../catalog/api', async () => {
  const actual = await vi.importActual<typeof import('../catalog/api')>(
    '../catalog/api',
  );
  return {
    ...actual,
    listCategories: mocks.listCategories,
    listProducts: mocks.listProducts,
    updateProductAvailability: mocks.updateProductAvailability,
  };
});

vi.mock('./api', async () => {
  const actual = await vi.importActual<typeof import('./api')>('./api');
  return {
    ...actual,
    createOrder: mocks.createOrder,
    listParkedOrders: mocks.listParkedOrders,
    getOrder: mocks.getOrder,
    updateOrder: mocks.updateOrder,
    addOrderLine: mocks.addOrderLine,
    updateOrderLine: mocks.updateOrderLine,
    incrementOrderLine: mocks.incrementOrderLine,
    decrementOrderLine: mocks.decrementOrderLine,
    removeOrderLine: mocks.removeOrderLine,
    completeOrder: mocks.completeOrder,
    voidOrder: mocks.voidOrder,
    removeParkedOrder: mocks.removeParkedOrder,
    refreshBusinessDays: mocks.refreshBusinessDays,
  };
});

const category = {
  id: '10000000-0000-4000-8000-000000000001',
  name: 'Coffee',
  sortWeight: 10,
  active: true,
  freeUpsizeEligible: true,
  productCount: 2,
};

function product(
  id: string,
  name: string,
  available = true,
  freeUpsizeEligible = true,
): Product {
  return {
    id,
    sku: name.toUpperCase().replaceAll(' ', '-'),
    name,
    categoryId: category.id,
    category: { ...category, freeUpsizeEligible },
    packagingServings: 1,
    active: true,
    available,
    variants: [
      {
        id: `${id.slice(0, -1)}9`,
        name: 'M',
        priceCents: cents(15_000),
        sortWeight: 10,
        active: true,
        cupInventoryItemId: null,
        lidInventoryItemId: null,
      },
    ],
  };
}

const latte = product(
  '20000000-0000-4000-8000-000000000001',
  'Signature Latte',
);
const mocha = product(
  '20000000-0000-4000-8000-000000000002',
  'Mocha',
);

function line(
  id: string,
  name: string,
  overrides: Partial<LineItem> = {},
): LineItem {
  const quantity = overrides.quantity ?? 1;
  const unitPriceCents = overrides.unitPriceCents ?? cents(15_000);
  return {
    id,
    productVariantId: `${id.slice(0, -1)}9`,
    quantity,
    unitPriceCents,
    lineGrossCents: cents(unitPriceCents * quantity),
    discountKind: LineDiscountKind.NONE,
    discountCents: cents(0),
    preferences: [],
    preferenceNote: null,
    freeUpsizeCount: 0,
    freeUpsizeCents: cents(0),
    freeUpsizeEligible: true,
    lineTotalCents: cents(unitPriceCents * quantity),
    productNameSnapshot: name,
    variantNameSnapshot: 'M',
    ...overrides,
  };
}

function order(lines: LineItem[] = [line('30000000-0000-4000-8000-000000000001', 'Signature Latte')]): Order {
  const subtotalCents = lines.reduce((sum, item) => sum + item.lineGrossCents, 0);
  const discountCents = lines.reduce((sum, item) => sum + item.discountCents, 0);
  const freeUpsizeCents = lines.reduce((sum, item) => sum + item.freeUpsizeCents, 0);
  return {
    id: '40000000-0000-4000-8000-000000000001',
    clientGeneratedId: '50000000-0000-4000-8000-000000000001',
    locationId: null,
    tradingDayId: '60000000-0000-4000-8000-000000000001',
    cashierStaffMemberId: null,
    cashierNameSnapshot: null,
    kind: 'PURCHASE',
    correctsSaleId: null,
    dayOrderNumber: 12,
    status: OrderStatus.PARKED,
    customerName: null,
    serviceType: ServiceType.DINE_IN,
    subtotalCents: cents(subtotalCents),
    discountCents: cents(discountCents),
    freeUpsizeCents: cents(freeUpsizeCents),
    taxCents: cents(0),
    totalCents: cents(subtotalCents - discountCents - freeUpsizeCents),
    cashTipCents: cents(0),
    cashReceivedCents: null,
    changeOwedCents: cents(0),
    changeSettledAt: null,
    completedAt: null,
    voidReason: null,
    recordedAt: '2026-08-02T01:00:00.000Z',
    payments: [],
    lines,
  };
}

function recalculate(nextLines: LineItem[]): Order {
  return order(nextLines);
}

function completedOrder(
  overrides: Partial<Order> = {},
): Order {
  return {
    ...order(),
    status: OrderStatus.COMPLETED,
    cashReceivedCents: cents(15_000),
    completedAt: '2026-08-02T02:00:00.000Z',
    payments: [
      {
        id: '70000000-0000-4000-8000-000000000001',
        saleId: '40000000-0000-4000-8000-000000000001',
        method: PaymentMethod.CASH,
        amountCents: cents(15_000),
      },
    ],
    ...overrides,
  };
}

const page = (isShown = true) => (
  <SignedInAs staffMemberId={null}>
    <MemoryRouter initialEntries={['/pos/order']}>
      <MaybePaidOrdersProvider>{isShown && <TakeOrderPage />}</MaybePaidOrdersProvider>
      <Link to="/pos/cash">Cash &amp; Expenses</Link>
      <StaffLogoutControl />
    </MemoryRouter>
  </SignedInAs>
);

async function signOut() {
  await userEvent.click(screen.getByRole('button', { name: 'Sign out' }));
  const dialog = screen.getByRole('dialog', { name: 'Sign out of this session?' });
  await userEvent.click(within(dialog).getByRole('button', { name: 'Sign out' }));
}
let view: ReturnType<typeof render>;

function renderPage() {
  view = render(page());
  return view;
}

const NO_REPLY =
  'No reply from the shop system. The payment may already be saved. Tap Complete again to check. It will not charge twice.';

const NOT_PAID = /^Order #12 of Sun 2 Aug is not paid\. Checked at \d+:\d\d [AP]M\.$/;
const MAYBE_PAID = /Order #12 of Sun 2 Aug may already be paid, but this could not be checked/;

const DISMISS = 'Dismiss: Order #12 of Sun 2 Aug';
const CHECK_AGAIN = 'Check again: Order #12 of Sun 2 Aug';

const PAYMENT_MARK = 'ucm.unconfirmed-save.v1.payment';
const EARLIER_DAY_PAYMENT =
  'A payment from an earlier day may already be saved. Do not collect it again. Ask the owner to check that day.';

const NO_OPEN_DAY: CurrentOpenBusinessDay = {
  isOpen: false,
  businessDate: null,
  dayType: null,
  openingFloatCents: null,
  openedByDisplayName: null,
  openedAt: null,
};

/** What a day refresh does when another tablet opened or closed the day. */
function changeDay(day: TillBusinessDay) {
  mocks.businessDay = day;
  view.rerender(page());
}

function sizeButton(): HTMLElement {
  const card = screen
    .getAllByRole('heading', { name: 'Signature Latte' })[0]!
    .closest('article')!;
  return within(card).getByRole('button', { name: /M.*₱150$/ });
}

async function startOrder(nextOrder = order()) {
  mocks.createOrder.mockResolvedValueOnce(nextOrder);
  renderPage();
  await screen.findByRole('heading', { name: 'Signature Latte' });
  const productCard = screen
    .getByRole('heading', { name: 'Signature Latte' })
    .closest('article')!;
  await userEvent.click(within(productCard).getByRole('button', { name: /M.*₱150$/ }));
  await screen.findByRole('heading', { name: 'Order #12' });
  return nextOrder;
}

function orderLine(name: string): HTMLElement {
  return screen
    .getAllByRole('heading', { name })
    .at(-1)!
    .closest('article')!;
}

async function openEditWindow(name = 'Signature Latte') {
  await userEvent.click(screen.getByRole('button', { name: `Edit ${name}, M` }));
  return screen.getByRole('dialog', { name: `Edit ${name}, M` });
}

beforeEach(() => {
  mocks.dayLoadError = false;
  mocks.businessDay = {
    isOpen: true,
    businessDate: '2026-08-02',
    dayType: 'NORMAL',
    openingFloatCents: 10_000,
    openedByDisplayName: 'Shift Lead',
    openedAt: '2026-08-02T00:00:00.000Z',
  } as CurrentOpenBusinessDay;
  vi.clearAllMocks();
  mocks.completeOrder.mockReset();
  mocks.voidOrder.mockReset();
  mocks.getOrder.mockReset();
  mocks.refreshBusinessDays.mockResolvedValue({
    items: [
      { id: order().tradingDayId, businessDate: '2026-08-02', status: 'OPEN' },
      { id: 'next-day', businessDate: '2026-08-03', status: 'OPEN' },
    ],
    currentOpenBusinessDayId: null,
  });
  mocks.listCategories.mockResolvedValue([category]);
  mocks.listProducts.mockResolvedValue([latte, mocha]);
  mocks.listParkedOrders.mockResolvedValue([]);
  mocks.updateOrder.mockImplementation(
    async (_id: string, input: Partial<Order>) => ({ ...order(), ...input }),
  );
  mocks.updateProductAvailability.mockImplementation(
    async (id: string, available: boolean) => ({
      ...[latte, mocha].find((item) => item.id === id)!,
      available,
    }),
  );
});

describe('Take Order workspace', () => {
  it('keeps a sold-out product visible and prevents adding its size', async () => {
    mocks.listProducts.mockResolvedValueOnce([{ ...latte, available: false }]);
    renderPage();

    const heading = await screen.findByRole('heading', { name: 'Signature Latte' });
    const card = heading.closest('article')!;
    expect(within(card).getByText('Sold out')).toBeInTheDocument();
    expect(within(card).getByRole('button', { name: /M.*₱150$/ })).toBeDisabled();
    expect(mocks.createOrder).not.toHaveBeenCalled();
  });

  it.each([
    [
      'GetsNoAnswer',
      new TypeError('offline'),
      'We could not confirm that Signature Latte was changed. Tap it again.',
    ],
    [
      'GetsAServerError',
      new CatalogApiError(504, []),
      'We could not confirm that Signature Latte was changed. Tap it again.',
    ],
    [
      'IsRefused',
      new CatalogApiError(404, []),
      'Availability could not be changed. Try again.',
    ],
  ])('SoldOut_That%s_SaysWhatIsKnown', async (_name, error, text) => {
    mocks.updateProductAvailability.mockRejectedValueOnce(error);
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: 'Edit sold out' }));
    await userEvent.click(screen.getByRole('switch', { name: 'Sold out: Signature Latte' }));
    expect(await screen.findByText(text)).toBeInTheDocument();
  });

  it('changes availability in sold-out mode and shows the returned state', async () => {
    renderPage();
    const card = (await screen.findByRole('heading', { name: 'Signature Latte' })).closest('article')!;
    expect(within(card).queryByRole('switch')).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Edit sold out' }));
    const soldOut = within(card).getByRole('switch', { name: 'Sold out: Signature Latte' });
    expect(soldOut).not.toBeChecked();
    await userEvent.click(soldOut);

    expect(mocks.updateProductAvailability).toHaveBeenCalledWith(latte.id, false);
    await waitFor(() => expect(soldOut).toBeChecked());
    await userEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(screen.queryByRole('switch')).not.toBeInTheDocument();
    expect(within(card).getByText('Sold out')).toBeInTheDocument();
    expect(within(card).getByRole('button', { name: /M.*₱150$/ })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Edit sold out' })).toHaveFocus();
  });

  it('SoldOutMode_WhenActive_StopsAddingItems', async () => {
    await startOrder();
    await userEvent.click(screen.getByRole('button', { name: 'Edit sold out' }));
    const card = screen.getAllByRole('heading', { name: 'Signature Latte' })[0]!.closest('article')!;
    await userEvent.click(within(card).getByRole('button', { name: /M.*₱150$/ }));

    expect(mocks.addOrderLine).not.toHaveBeenCalled();
    expect(screen.getByText('Editing sold out')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Done' })).toBeInTheDocument();
    // The order can still be parked and charged.
    expect(screen.getByRole('button', { name: 'Park' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Charge ₱150.00' })).toBeEnabled();
  });

  it('increases, decreases, and removes a line using server-returned orders', async () => {
    const initial = await startOrder();
    mocks.incrementOrderLine.mockResolvedValueOnce(
      recalculate([{ ...initial.lines[0]!, quantity: 2, lineGrossCents: cents(30_000), lineTotalCents: cents(30_000) }]),
    );
    mocks.decrementOrderLine.mockResolvedValueOnce(initial);
    mocks.removeOrderLine.mockResolvedValueOnce(null);

    await userEvent.click(screen.getByRole('button', { name: 'Increase Signature Latte quantity' }));
    expect(await screen.findByLabelText('Quantity 2')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Decrease Signature Latte quantity' }));
    expect(await screen.findByLabelText('Quantity 1')).toBeInTheDocument();

    await openEditWindow();
    await userEvent.click(screen.getByRole('button', { name: 'Remove Signature Latte' }));
    expect(await screen.findByText('Order is empty')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'New order' })).toBeInTheDocument();
    expect(screen.getByText('Empty order discarded.')).toBeInTheDocument();

    const firstClientId = mocks.createOrder.mock.calls[0]![0].clientGeneratedId;
    mocks.createOrder.mockResolvedValueOnce({ ...order(), dayOrderNumber: 13 });
    const productCard = screen
      .getByRole('heading', { name: 'Signature Latte' })
      .closest('article')!;
    await userEvent.click(within(productCard).getByRole('button', { name: /M.*₱150$/ }));
    expect(await screen.findByRole('heading', { name: 'Order #13' })).toBeInTheDocument();
    expect(mocks.createOrder.mock.calls[1]![0].clientGeneratedId).toBe(firstClientId);
  });

  it('saves preferences only on the selected line', async () => {
    const first = line('30000000-0000-4000-8000-000000000001', 'Signature Latte');
    const second = line('30000000-0000-4000-8000-000000000002', 'Mocha');
    await startOrder(order([first, second]));
    mocks.updateOrderLine.mockImplementationOnce(async (_orderId, lineId, input) =>
      order([
        lineId === first.id ? { ...first, ...input } : first,
        lineId === second.id ? { ...second, ...input } : second,
      ]),
    );

    const firstLine = screen.getAllByRole('heading', { name: 'Signature Latte' }).at(-1)!.closest('article')!;
    await openEditWindow();
    await userEvent.click(screen.getByRole('checkbox', { name: 'Sweeter' }));
    await userEvent.click(screen.getByRole('button', { name: 'Save line' }));

    await waitFor(() => expect(within(firstLine).getByText(/Sweeter/)).toBeInTheDocument());
    const secondLine = screen.getAllByRole('heading', { name: 'Mocha' }).at(-1)!.closest('article')!;
    expect(within(secondLine).queryByText(/Sweeter/)).not.toBeInTheDocument();
  });

  it('applies a discount only to the selected line', async () => {
    const first = line('30000000-0000-4000-8000-000000000001', 'Signature Latte');
    const second = line('30000000-0000-4000-8000-000000000002', 'Mocha');
    await startOrder(order([first, second]));
    mocks.updateOrderLine.mockImplementationOnce(async (_orderId, lineId, input) => {
      const discounted = { ...first, ...input, discountCents: cents(3_000), lineTotalCents: cents(12_000) };
      return order([lineId === first.id ? discounted : first, second]);
    });

    const firstLine = screen.getAllByRole('heading', { name: 'Signature Latte' }).at(-1)!.closest('article')!;
    await openEditWindow();
    await userEvent.click(screen.getByRole('radio', { name: 'PWD' }));
    await userEvent.click(screen.getByRole('button', { name: 'Save line' }));

    await waitFor(() => expect(within(firstLine).getByText(/PWD/)).toBeInTheDocument());
    const secondLine = screen.getAllByRole('heading', { name: 'Mocha' }).at(-1)!.closest('article')!;
    expect(within(secondLine).queryByText(/PWD/)).not.toBeInTheDocument();
  });

  it('keeps free upsize unavailable when the order has no eligible line', async () => {
    const ineligible = line('30000000-0000-4000-8000-000000000001', 'Milk Chocolate', {
      freeUpsizeEligible: false,
    });
    await startOrder(order([ineligible]));

    await openEditWindow('Milk Chocolate');
    expect(screen.getByRole('radio', { name: 'PWD' })).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Free upsize count' })).not.toBeInTheDocument();
  });

  it('renders server totals in the required deduction order without a negative zero', async () => {
    const pricedLine = line('30000000-0000-4000-8000-000000000001', 'Signature Latte', {
      lineGrossCents: cents(15_000),
      freeUpsizeCount: 1,
      freeUpsizeCents: cents(3_000),
      discountKind: LineDiscountKind.SENIOR,
      discountCents: cents(2_400),
      lineTotalCents: cents(9_600),
    });
    await startOrder(order([pricedLine]));

    const totals = screen.getByText('Subtotal').closest('dl')!;
    expect([...totals.querySelectorAll('dt')].map((node) => node.textContent)).toEqual([
      'Subtotal',
      'Free upsize',
      'Discounts',
      'Amount due',
    ]);
    expect(totals).toHaveTextContent('₱150.00');
    expect(totals).toHaveTextContent('−₱30.00');
    expect(totals).toHaveTextContent('−₱24.00');
    expect(totals).toHaveTextContent('₱96.00');
    expect(totals).not.toHaveTextContent('−₱0.00');
  });

  it('EditItem_WhenSaved_SendsAllChangesOnce', async () => {
    const initial = await startOrder(order([
      line('30000000-0000-4000-8000-000000000001', 'Signature Latte', { quantity: 2 }),
    ]));
    mocks.updateOrderLine.mockImplementationOnce(async (_orderId, _lineId, input) =>
      order([{ ...initial.lines[0]!, ...input }]),
    );
    const dialog = await openEditWindow();
    expect(within(dialog).getByRole('heading', { name: 'Edit Signature Latte, M' })).toHaveFocus();
    await userEvent.click(screen.getByRole('checkbox', { name: 'Less ice' }));
    await userEvent.type(screen.getByLabelText(/Preparation note/), ' Extra hot ');
    await userEvent.click(screen.getByRole('radio', { name: 'Senior' }));
    await userEvent.click(screen.getByRole('button', { name: 'Increase free upsize count' }));
    await userEvent.click(screen.getByRole('button', { name: 'Save line' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(mocks.updateOrderLine).toHaveBeenCalledTimes(1);
    expect(mocks.updateOrderLine).toHaveBeenCalledWith(
      initial.clientGeneratedId,
      initial.lines[0]!.id,
      {
        preferences: ['LESS_ICE'],
        preferenceNote: 'Extra hot',
        discountKind: LineDiscountKind.SENIOR,
        freeUpsizeCount: 1,
      },
    );
    expect(orderLine('Signature Latte')).toHaveTextContent('Note: Extra hot');
    expect(screen.getByRole('button', { name: 'Edit Signature Latte, M' })).toHaveFocus();
  });

  describe('coffee shots', () => {
    const shots = () => screen.queryByRole('group', { name: 'Coffee shots' });
    const latteWith = (overrides: Partial<LineItem>) =>
      order([line('30000000-0000-4000-8000-000000000001', 'Signature Latte', overrides)]);

    it('Shots_OnCoffee_SendOnlyWhatChanged', async () => {
      const initial = await startOrder(latteWith({ takesShots: true, shotChange: 0 }));
      mocks.updateOrderLine.mockImplementationOnce(async (_orderId, _lineId, input) =>
        order([{ ...initial.lines[0]!, ...input }]),
      );
      await openEditWindow();
      const group = shots()!;
      expect(
        within(group).getAllByRole('radio').map((radio) => radio.closest('label')!.textContent),
      ).toEqual(['1 less', 'Normal', '1 extra', '2 extra']);
      expect(within(group).getByRole('radio', { name: 'Normal' })).toBeChecked();
      expect(group).not.toHaveAccessibleDescription();
      await userEvent.click(within(group).getByRole('radio', { name: '1 extra' }));
      await userEvent.click(screen.getByRole('button', { name: 'Save line' }));

      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      expect(mocks.updateOrderLine).toHaveBeenCalledExactlyOnceWith(
        initial.clientGeneratedId,
        initial.lines[0]!.id,
        { shotChange: 1 },
      );
      expect(orderLine('Signature Latte')).toHaveTextContent('1 extra shot');
    });

    it('Shots_BackToNormal_AreSentAsNone', async () => {
      const initial = await startOrder(latteWith({ takesShots: true, shotChange: -1 }));
      expect(orderLine('Signature Latte')).toHaveTextContent('1 less shot');
      mocks.updateOrderLine.mockImplementationOnce(async (_orderId, _lineId, input) =>
        order([{ ...initial.lines[0]!, ...input }]),
      );
      await openEditWindow();
      expect(screen.getByRole('radio', { name: '1 less' })).toBeChecked();
      await userEvent.click(screen.getByRole('radio', { name: 'Normal' }));
      await userEvent.click(screen.getByRole('button', { name: 'Save line' }));

      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      expect(mocks.updateOrderLine.mock.calls[0]![2]).toEqual({ shotChange: 0 });
      expect(orderLine('Signature Latte')).not.toHaveTextContent('shot');
    });

    it.each([
      ['a drink without coffee', { takesShots: false, shotChange: 0 }],
      ['an answer from before the shots', {}],
    ])('Shots_On%s_AreNotAsked', async (_name, fields) => {
      const initial = await startOrder(latteWith(fields));
      mocks.updateOrderLine.mockResolvedValueOnce(initial);
      await openEditWindow();
      expect(shots()).not.toBeInTheDocument();
      await userEvent.click(screen.getByRole('checkbox', { name: 'Less ice' }));
      await userEvent.click(screen.getByRole('checkbox', { name: 'Stronger' }));
      await userEvent.click(screen.getByRole('button', { name: 'Save line' }));

      await waitFor(() => expect(mocks.updateOrderLine).toHaveBeenCalledTimes(1));
      expect(mocks.updateOrderLine.mock.calls[0]![2]).toEqual({
        preferences: ['LESS_ICE', 'STRONGER'],
      });
    });

    it.each([
      [
        { quantity: 3 },
        'For each of the 3 drinks. For only one: close this, set the quantity to 1, choose the shots, then add the other drinks again.',
      ],
      [{ packagingServingsSnapshot: 2 }, 'In total for the 2 drinks, not for each drink.'],
      [
        { quantity: 2, packagingServingsSnapshot: 2 },
        'In total for each set of 2 drinks, not for each drink.',
      ],
    ])('Shots_OnMoreThanOneDrink_SayWhichDrinks (%o)', async (fields, text) => {
      await startOrder(latteWith({ takesShots: true, ...fields }));
      await openEditWindow();
      expect(shots()).toHaveAccessibleDescription(text);
    });

    it('Stronger_OnCoffee_IsAnExtraShotInstead', async () => {
      await startOrder(latteWith({ takesShots: true }));
      await openEditWindow();
      expect(screen.getAllByRole('checkbox').map((box) => box.closest('label')!.textContent)).toEqual(
        ['Sweeter', 'Less sweet', 'Less ice'],
      );
    });

    it('Stronger_SavedBeforeTheShots_CanBeTakenOff', async () => {
      const initial = await startOrder(
        latteWith({ takesShots: true, preferences: [LinePreference.STRONGER] }),
      );
      mocks.updateOrderLine.mockResolvedValueOnce(initial);
      await openEditWindow();
      await userEvent.click(screen.getByRole('checkbox', { name: 'Stronger' }));
      expect(screen.getByRole('checkbox', { name: 'Stronger' })).not.toBeChecked();
      await userEvent.click(screen.getByRole('radio', { name: '1 extra' }));
      await userEvent.click(screen.getByRole('button', { name: 'Save line' }));
      await waitFor(() => expect(mocks.updateOrderLine).toHaveBeenCalledTimes(1));
      expect(mocks.updateOrderLine.mock.calls[0]![2]).toEqual({
        preferences: [],
        shotChange: 1,
      });
    });

    it('Shots_WhenOneReplyIsLost_AreSentAgainUnchanged', async () => {
      const initial = await startOrder(latteWith({ takesShots: true }));
      mocks.updateOrderLine
        .mockRejectedValueOnce(new TypeError('Failed to fetch'))
        .mockResolvedValueOnce(order([{ ...initial.lines[0]!, shotChange: 2 }]));
      mocks.getOrder.mockResolvedValue(initial);
      await openEditWindow();
      await userEvent.click(screen.getByRole('radio', { name: '2 extra' }));
      await userEvent.click(screen.getByRole('button', { name: 'Save line' }));

      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      expect(mocks.updateOrderLine.mock.calls.map((call) => call[2])).toEqual([
        { shotChange: 2 },
        { shotChange: 2 },
      ]);
      expect(orderLine('Signature Latte')).toHaveTextContent('2 extra shots');
    });
  });

  it('EditItem_WhenNothingChanged_ClosesWithoutSaving', async () => {
    await startOrder();
    await openEditWindow();
    await userEvent.click(screen.getByRole('button', { name: 'Save line' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(mocks.updateOrderLine).not.toHaveBeenCalled();
  });

  it('EditItem_WhenSaveIsRefused_KeepsEdits', async () => {
    await startOrder();
    mocks.updateOrderLine.mockRejectedValueOnce(
      new OrderCaptureApiError(400, ['The note is too long.']),
    );
    const dialog = await openEditWindow();
    await userEvent.type(screen.getByLabelText(/Preparation note/), 'Extra hot');
    await userEvent.click(screen.getByRole('radio', { name: 'PWD' }));
    await userEvent.click(screen.getByRole('button', { name: 'Save line' }));

    expect(await within(dialog).findByRole('alert')).toHaveTextContent('The note is too long.');
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expect(screen.getByLabelText(/Preparation note/)).toHaveValue('Extra hot');
    expect(screen.getByRole('radio', { name: 'PWD' })).toBeChecked();
  });

  it('DecreaseQuantity_WhenUpsizeNeedsIt_StaysDisabled', async () => {
    await startOrder(order([
      line('30000000-0000-4000-8000-000000000001', 'Signature Latte', {
        quantity: 2,
        freeUpsizeCount: 2,
        freeUpsizeCents: cents(6_000),
      }),
    ]));
    const decrease = screen.getByRole('button', { name: 'Decrease Signature Latte quantity' });
    expect(decrease).toBeDisabled();
    expect(decrease).toHaveAccessibleDescription(
      'Reduce the free upsize count before reducing quantity.',
    );
  });

  it('ResumedOrder_WithOtherCashier_ShowsItsOwnCashier', async () => {
    const parked = { ...order(), cashierNameSnapshot: 'Mara' };
    mocks.listParkedOrders.mockResolvedValue([parked]);
    mocks.getOrder.mockResolvedValue(parked);
    renderPage();
    expect(await screen.findByText('Cashier: Set on first item')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Parked (1)' }));
    await userEvent.click(screen.getByRole('button', { name: 'Resume order #12' }));
    expect(await screen.findByText('Cashier: Mara')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Order #12' })).toHaveFocus();
  });

  it('ParkedWindow_WhileAnOrderIsOpen_SaysWhyResumeIsUnavailable', async () => {
    mocks.listParkedOrders.mockResolvedValue([{ ...order(), id: 'other', dayOrderNumber: 9 }]);
    await startOrder();
    await userEvent.click(screen.getByRole('button', { name: 'Parked (1)' }));
    expect(screen.getByRole('dialog')).toHaveAccessibleDescription(
      'Park the current order before resuming another.',
    );
    expect(screen.getByRole('button', { name: 'Resume order #9' })).toBeDisabled();
  });

  /** A server reply the test releases by hand. */
  function held<T>() {
    let release!: (value: T) => void;
    let fail!: (error: Error) => void;
    const promise = new Promise<T>((resolve, reject) => {
      release = resolve;
      fail = reject;
    });
    return { promise, release, fail };
  }

  it('AddItem_WhenTappedFast_SavesEveryTap', async () => {
    const created = held<Order>();
    mocks.createOrder.mockReturnValueOnce(created.promise);
    const quantity = (count: number) =>
      order([line('30000000-0000-4000-8000-000000000001', 'Signature Latte', { quantity: count })]);
    mocks.addOrderLine
      .mockResolvedValueOnce(quantity(2))
      .mockResolvedValueOnce(quantity(3));
    renderPage();
    const card = (await screen.findByRole('heading', { name: 'Signature Latte' })).closest('article')!;
    const size = within(card).getByRole('button', { name: /M.*₱150$/ });
    await userEvent.tripleClick(size);
    expect(mocks.createOrder).toHaveBeenCalledTimes(1);

    created.release(quantity(1));
    expect(await screen.findByLabelText('Quantity 3')).toBeInTheDocument();
    expect(mocks.createOrder).toHaveBeenCalledTimes(1);
    expect(mocks.addOrderLine).toHaveBeenCalledTimes(2);
  });

  it('ChangeQuantity_WhenTappedFast_StopsWhenTheLineIsGone', async () => {
    const initial = await startOrder(order([
      line('30000000-0000-4000-8000-000000000001', 'Signature Latte', { quantity: 2 }),
    ]));
    mocks.decrementOrderLine
      .mockResolvedValueOnce(order([{ ...initial.lines[0]!, quantity: 1 }]))
      .mockResolvedValueOnce(null);
    await userEvent.tripleClick(
      screen.getByRole('button', { name: 'Decrease Signature Latte quantity' }),
    );
    expect(await screen.findByText('Order is empty')).toBeInTheDocument();
    expect(mocks.decrementOrderLine).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('CustomerName_WhileSaving_BlocksNoButton', async () => {
    const initial = await startOrder();
    const named = held<Order>();
    mocks.updateOrder.mockReset();
    mocks.updateOrder.mockReturnValueOnce(named.promise);
    mocks.addOrderLine.mockResolvedValueOnce({
      ...order([{ ...initial.lines[0]!, quantity: 2 }]),
      customerName: 'Mina',
    });
    await userEvent.type(screen.getByRole('textbox', { name: /Customer name/ }), 'Mina');
    // Tapping a size leaves the name field, which saves the name.
    const card = screen.getAllByRole('heading', { name: 'Signature Latte' })[0]!.closest('article')!;
    await userEvent.click(within(card).getByRole('button', { name: /M.*₱150$/ }));
    named.release({ ...initial, customerName: 'Mina' });
    expect(await screen.findByLabelText('Quantity 2')).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: /Customer name/ })).toHaveValue('Mina');
  });

  it('Park_WhileTheNameSaves_ParksAndKeepsTheNextOrderEmpty', async () => {
    const initial = await startOrder();
    const named = held<Order>();
    mocks.updateOrder.mockReset();
    mocks.updateOrder.mockReturnValueOnce(named.promise);
    mocks.listParkedOrders.mockResolvedValue([{ ...initial, customerName: 'Mina' }]);
    await userEvent.type(screen.getByRole('textbox', { name: /Customer name/ }), 'Mina');
    await userEvent.click(screen.getByRole('button', { name: 'Park' }));
    expect(screen.getByRole('heading', { name: 'New order' })).toBeInTheDocument();

    named.release({ ...initial, customerName: 'Mina' });
    expect(await screen.findByRole('button', { name: 'Parked (1)' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'New order' })).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: /Customer name/ })).toHaveValue('');
  });

  it('CustomerName_TypedWhileAnItemSaves_IsKept', async () => {
    const initial = await startOrder();
    const added = held<Order>();
    mocks.addOrderLine.mockReturnValueOnce(added.promise);
    const card = screen.getAllByRole('heading', { name: 'Signature Latte' })[0]!.closest('article')!;
    await userEvent.click(within(card).getByRole('button', { name: /M.*₱150$/ }));
    await userEvent.type(screen.getByRole('textbox', { name: /Customer name/ }), 'Mi');
    added.release(order([{ ...initial.lines[0]!, quantity: 2 }]));
    expect(await screen.findByLabelText('Quantity 2')).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: /Customer name/ })).toHaveValue('Mi');
  });

  it('ErrorMessage_WhenDismissed_GoesAway', async () => {
    mocks.createOrder.mockRejectedValueOnce(new Error('offline'));
    renderPage();
    const card = (await screen.findByRole('heading', { name: 'Signature Latte' })).closest('article')!;
    await userEvent.click(within(card).getByRole('button', { name: /M.*₱150$/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent('could not be saved');
    await userEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('explains that an order cannot start when no business day is open', async () => {
    mocks.businessDay = {
      isOpen: false,
      businessDate: null,
      dayType: null,
      openingFloatCents: null,
      openedByDisplayName: null,
      openedAt: null,
    };
    renderPage();

    expect(await screen.findByRole('heading', { name: 'No business day is open' })).toBeInTheDocument();
    expect(screen.getByText(/An order cannot be started/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open business day' })).toHaveAttribute('href', '/pos/open');
    expect(mocks.listProducts).not.toHaveBeenCalled();
  });

  it('shows no cashier as a supported order attribution', async () => {
    await startOrder(order());

    expect(screen.getByText('Cashier: No cashier')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('treats blank cash received as exact and shows the completed breakdown', async () => {
    const completed = completedOrder();
    await startOrder();
    mocks.completeOrder.mockResolvedValueOnce(completed);

    await userEvent.click(screen.getByRole('button', { name: 'Charge ₱150.00' }));
    expect(screen.getByRole('textbox', { name: 'Cash received (optional)' })).toHaveValue('');
    await userEvent.click(screen.getByRole('button', { name: 'Complete cash payment' }));

    await screen.findByRole('heading', { name: 'Order #12 completed' });
    expect(mocks.completeOrder).toHaveBeenCalledWith(
      order().clientGeneratedId,
      expect.objectContaining({
        payments: [{ method: PaymentMethod.CASH, amountCents: cents(15_000) }],
        cashReceivedCents: null,
      }),
    );
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('Amount due₱150.00');
    expect(dialog).toHaveTextContent('Cash payment₱150.00');
  });

  it('explains cash received below the tender without asking the server', async () => {
    await startOrder();
    await userEvent.click(screen.getByRole('button', { name: 'Charge ₱150.00' }));
    await userEvent.type(
      screen.getByRole('textbox', { name: 'Cash received (optional)' }),
      '100.00',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Complete cash payment' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Cash received is ₱50.00 short.',
    );
    expect(mocks.completeOrder).not.toHaveBeenCalled();
  });

  it('says in plain words that an amount is too large, and keeps it', async () => {
    await startOrder();
    mocks.completeOrder.mockRejectedValueOnce(
      new OrderCaptureApiError(400, [
        'cashReceivedCents must not exceed 100000000',
      ]),
    );

    await userEvent.click(screen.getByRole('button', { name: 'Charge ₱150.00' }));
    const received = screen.getByRole('textbox', {
      name: 'Cash received (optional)',
    });
    await userEvent.type(received, '15000000');
    await userEvent.click(screen.getByRole('button', { name: 'Complete cash payment' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'One of the amounts is more than ₱1,000,000.00. Check the amounts, then try again.',
    );
    expect(received).toHaveValue('15000000');
  });

  it('hides cash fields for Online and keeps the cash tip separate from amount due', async () => {
    const completed = completedOrder({
      cashTipCents: cents(2_000),
      cashReceivedCents: null,
      payments: [
        {
          id: '70000000-0000-4000-8000-000000000002',
          saleId: '40000000-0000-4000-8000-000000000001',
          method: PaymentMethod.ONLINE,
          amountCents: cents(15_000),
        },
      ],
    });
    await startOrder();
    mocks.completeOrder.mockResolvedValueOnce(completed);

    await userEvent.click(screen.getByRole('button', { name: 'Charge ₱150.00' }));
    await userEvent.click(screen.getByRole('tab', { name: 'Online' }));
    expect(screen.queryByRole('textbox', { name: 'Cash received (optional)' })).not.toBeInTheDocument();
    expect(screen.queryByText('Change due')).not.toBeInTheDocument();
    const tip = screen.getByRole('textbox', { name: 'Tip amount' });
    await userEvent.clear(tip);
    await userEvent.type(tip, '20.00');
    await userEvent.click(screen.getByRole('button', { name: 'Complete online payment' }));

    expect(mocks.completeOrder).toHaveBeenCalledWith(
      order().clientGeneratedId,
      {
        payments: [{ method: PaymentMethod.ONLINE, amountCents: cents(15_000) }],
        cashTipCents: cents(2_000),
        changeOwedCents: cents(0),
        completionId: expect.any(String),
      },
    );
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('Amount due₱150.00');
    expect(dialog).toHaveTextContent('Cash tip (separate)₱20.00');
  });

  it('rejects split portions that are negative or do not match the amount due', async () => {
    await startOrder();
    await userEvent.click(screen.getByRole('button', { name: 'Charge ₱150.00' }));
    await userEvent.click(screen.getByRole('tab', { name: 'Split' }));
    const cash = screen.getByRole('textbox', { name: 'Cash portion' });
    const online = screen.getByRole('textbox', { name: 'Online portion' });

    await userEvent.type(cash, '-1.00');
    await userEvent.type(online, '151.00');
    await userEvent.click(screen.getByRole('button', { name: 'Complete split payment' }));
    expect(screen.getByText('Cash and Online portions cannot be negative.')).toBeInTheDocument();
    expect(mocks.completeOrder).not.toHaveBeenCalled();

    await userEvent.clear(cash);
    await userEvent.type(cash, '50.00');
    await userEvent.clear(online);
    await userEvent.type(online, '50.00');
    await userEvent.click(screen.getByRole('button', { name: 'Complete split payment' }));
    expect(screen.getByText('₱50.00 remains to allocate.')).toBeInTheDocument();
    expect(mocks.completeOrder).not.toHaveBeenCalled();

    mocks.completeOrder.mockResolvedValueOnce(
      completedOrder({
        cashReceivedCents: cents(5_000),
        payments: [
          {
            id: '70000000-0000-4000-8000-000000000003',
            saleId: '40000000-0000-4000-8000-000000000001',
            method: PaymentMethod.CASH,
            amountCents: cents(5_000),
          },
          {
            id: '70000000-0000-4000-8000-000000000004',
            saleId: '40000000-0000-4000-8000-000000000001',
            method: PaymentMethod.ONLINE,
            amountCents: cents(10_000),
          },
        ],
      }),
    );
    await userEvent.clear(online);
    await userEvent.type(online, '100.00');
    await userEvent.click(screen.getByRole('button', { name: 'Complete split payment' }));
    const completedDialog = await screen.findByRole('dialog');
    expect(completedDialog).toHaveTextContent('Cash payment₱50.00');
    expect(completedDialog).toHaveTextContent('Online payment₱100.00');
  });

  it('records change owed deliberately and keeps it visible in completion', async () => {
    const completed = completedOrder({
      cashReceivedCents: cents(20_000),
      changeOwedCents: cents(3_000),
    });
    await startOrder();
    mocks.completeOrder.mockResolvedValueOnce(completed);

    await userEvent.click(screen.getByRole('button', { name: 'Charge ₱150.00' }));
    await userEvent.type(
      screen.getByRole('textbox', { name: 'Cash received (optional)' }),
      '200.00',
    );
    await userEvent.click(screen.getByRole('checkbox', { name: /Record change still owed/ }));
    const owed = screen.getByRole('textbox', { name: /Amount still owed/ });
    await userEvent.clear(owed);
    await userEvent.type(owed, '30.00');
    await userEvent.click(screen.getByRole('button', { name: 'Complete cash payment' }));

    expect(mocks.completeOrder).toHaveBeenCalledWith(
      order().clientGeneratedId,
      expect.objectContaining({ changeOwedCents: cents(3_000) }),
    );
    expect(await screen.findByRole('dialog')).toHaveTextContent(
      'Change still owed₱30.00',
    );
  });

  it('requires a void reason and sends a stable idempotency id', async () => {
    const completed = completedOrder();
    const correction = completedOrder({
      id: '80000000-0000-4000-8000-000000000001',
      clientGeneratedId: '90000000-0000-4000-8000-000000000001',
      kind: 'VOID',
      correctsSaleId: completed.id,
      dayOrderNumber: 13,
      voidReason: 'Wrong drink',
    });
    await startOrder();
    mocks.completeOrder.mockResolvedValueOnce(completed);
    mocks.voidOrder.mockResolvedValueOnce({
      ...correction,
      cashBack: {
        cashPaymentCents: 15_000,
        cashTipCents: 1_000,
        owedChangeCents: 0,
        totalCents: 16_000,
      },
    });
    mocks.getOrder.mockResolvedValue({ ...completed, cashTipCents: cents(2_000) });
    await userEvent.click(screen.getByRole('button', { name: 'Charge ₱150.00' }));
    await userEvent.click(screen.getByRole('button', { name: 'Complete cash payment' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Void order' }));

    await screen.findByText('This void will give back ₱170.00 in cash');
    await userEvent.click(screen.getByRole('button', { name: 'Void completed order' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Enter a reason');
    expect(mocks.voidOrder).not.toHaveBeenCalled();

    await userEvent.type(screen.getByRole('textbox', { name: 'Reason for void' }), ' Wrong drink ');
    await userEvent.click(screen.getByRole('button', { name: 'Void completed order' }));
    expect(mocks.voidOrder).toHaveBeenCalledWith(
      completed.clientGeneratedId,
      expect.objectContaining({ voidReason: 'Wrong drink' }),
    );
    expect(await screen.findByRole('heading', { name: 'Order #12 is void' })).toBeInTheDocument();
    expect(screen.getByText(/original remains visible as void/i)).toBeInTheDocument();
    // The answer of the server, not what the window worked out before.
    expect(screen.getByText('Hand back in cash').parentElement).toHaveTextContent('₱160.00');
    expect(screen.queryByText('Change due')).not.toBeInTheDocument();
  });

  describe('when a business day arrives', () => {
    const today = mocks.businessDay;
    const NEXT = {
      ...today,
      id: 'next-day',
      businessDate: '2026-08-03',
      openedAt: '2026-08-03T00:00:00.000Z',
    };

    /** A page that is drawn and taken away again loses the tap on it. */
    it.each<[string, (TillBusinessDay | null)[]]>([
      ['the first day', [null, today]],
      ['a day after no open day', [NO_OPEN_DAY, today]],
      ['another day', [today, NEXT]],
      ['the same day after it was closed', [today, NO_OPEN_DAY, today]],
    ])('draws the page once for %s', async (_when, days) => {
      const show = (day: TillBusinessDay | null) =>
        changeDay(day as TillBusinessDay);
      const last = days.at(-1)!;
      mocks.businessDay = days[0] as TillBusinessDay;
      view = render(page());
      for (const day of days.slice(0, -1)) {
        show(day);
        await waitFor(() =>
          expect(screen.queryByText('Loading Take Order') !== null).toBe(day === null),
        );
      }

      let drawn = 0;
      const observer = new MutationObserver((records) => {
        drawn += records
          .flatMap(({ addedNodes }) => [...addedNodes])
          .filter(({ textContent }) => /Discard empty order/.test(textContent ?? ''))
          .length;
      });
      observer.observe(document.body, { childList: true, subtree: true });
      show(last);
      await screen.findByRole('heading', { name: 'Signature Latte' });
      await waitFor(() => expect(drawn).toBeGreaterThan(0));
      observer.disconnect();
      expect(drawn).toBe(1);
    });
  });

  describe('a void that got no answer', () => {
    const MAY_BE_VOID =
      'Order #12 of Sun 2 Aug may already be void. Open Order History and check it. If it says Void, hand back the amount shown there. If it says Completed, tap Void order again.';
    const REMINDER = `${MAY_BE_VOID} Then tap Dismiss.`;

    beforeEach(() => {
      mocks.businessDay = { ...mocks.businessDay, id: order().tradingDayId };
    });

    async function openVoidWindow(clientGeneratedId: string, tradingDayId = order().tradingDayId) {
      const completed = completedOrder({ clientGeneratedId, tradingDayId });
      await startOrder({ ...order(), tradingDayId });
      mocks.completeOrder.mockResolvedValueOnce(completed);
      mocks.getOrder.mockResolvedValue(completed);
      await userEvent.click(screen.getByRole('button', { name: 'Charge ₱150.00' }));
      await userEvent.click(screen.getByRole('button', { name: 'Complete cash payment' }));
      await userEvent.click(await screen.findByRole('button', { name: 'Void order' }));
      await screen.findByText('This void will give back ₱150.00 in cash');
      await userEvent.type(screen.getByRole('textbox', { name: 'Reason for void' }), 'Wrong drink');
      return completed;
    }

    async function loseTheVoid(clientGeneratedId: string, tradingDayId?: string) {
      const completed = await openVoidWindow(clientGeneratedId, tradingDayId);
      mocks.voidOrder.mockRejectedValueOnce(new TypeError('Failed to fetch'));
      await userEvent.click(screen.getByRole('button', { name: 'Void completed order' }));
      await screen.findByText(/could not confirm that this order was voided/);
      return completed;
    }

    async function cancelAndStartNew() {
      await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      await userEvent.click(
        within(screen.getByRole('dialog')).getByRole('button', { name: 'Start new order' }),
      );
    }

    it('says that an order may be void, also after a new order is started', async () => {
      await loseTheVoid('may-be-void');
      await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      const completedWindow = screen.getByRole('dialog', { name: 'Order #12 completed' });
      // Nothing to dismiss in the window.
      expect(within(completedWindow).getByRole('alert').textContent).toBe(MAY_BE_VOID);
      await userEvent.click(within(completedWindow).getByRole('button', { name: 'Start new order' }));
      expect(await screen.findByText(REMINDER)).toBeInTheDocument();

      // The next order starts as always, and the reminder stays beside it.
      mocks.createOrder.mockResolvedValueOnce({ ...order(), id: 'next', clientGeneratedId: 'next', dayOrderNumber: 13 });
      await userEvent.click(sizeButton());
      await screen.findByRole('heading', { name: 'Order #13' });
      // Not in the messages that lie over the products.
      expect(screen.getByText(REMINDER).closest('.take-order-notices')).toBeInTheDocument();
      view.rerender(page(false));
      view.rerender(page());
      await screen.findByRole('heading', { name: 'Signature Latte' });
      const kept = screen.getByText(REMINDER);
      await userEvent.click(
        within(kept.closest<HTMLElement>('.take-order-error')!).getByRole('button', { name: 'Dismiss' }),
      );
      expect(screen.queryByText(REMINDER)).not.toBeInTheDocument();
    });

    it('names the day on the next day, when another order has the same number', async () => {
      vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-08-03T04:00:00.000Z') });
      try {
        await loseTheVoid('void-of-yesterday');
        await cancelAndStartNew();
        await screen.findByText(REMINDER);
        changeDay({
          ...mocks.businessDay,
          id: 'next-day',
          businessDate: '2026-08-03',
          openedAt: '2026-08-03T00:00:00.000Z',
        });
        await screen.findByRole('heading', { name: 'Signature Latte' });
        mocks.createOrder.mockResolvedValueOnce({
          ...order(),
          id: 'today',
          clientGeneratedId: 'today',
          tradingDayId: 'next-day',
        });
        await userEvent.click(sizeButton());
        await screen.findByRole('heading', { name: 'Order #12' });
        expect(
          await screen.findByText(
            'Order #12 of Sun 2 Aug may already be void. Do not void order #12 of today. Ask the owner to check order #12 of Sun 2 Aug.',
          ),
        ).toBeInTheDocument();
        expect(screen.queryByText(/tap Void order again/)).not.toBeInTheDocument();
      } finally {
        vi.useRealTimers();
      }
    });

    it.each([
      [
        'the open day is not today',
        { id: 'next-day', businessDate: '2026-08-03' },
        'Order #12 of Sun 2 Aug may already be void. Do not void order #12 of Mon 3 Aug. Ask the owner to check order #12 of Sun 2 Aug.',
      ],
      [
        'no day is open',
        NO_OPEN_DAY,
        'Order #12 of Sun 2 Aug may already be void. Ask the owner to check order #12 of Sun 2 Aug.',
      ],
    ])('names the day when %s', async (when, day, text) => {
      await loseTheVoid(`void-when-${when}`);
      await cancelAndStartNew();
      await screen.findByText(REMINDER);
      changeDay({ ...mocks.businessDay, id: undefined, ...day });
      await waitFor(() => expect(screen.getByText(text)).toBeInTheDocument());
    });

    it('knows the open day by its date when the answer has no ID', async () => {
      mocks.businessDay = { ...mocks.businessDay, id: undefined };
      await loseTheVoid('void-without-a-day-id');
      await cancelAndStartNew();
      expect(await screen.findByText(REMINDER)).toBeInTheDocument();
      expect(screen.queryByText(/Do not void/)).not.toBeInTheDocument();
    });

    it('does not send anybody to the wrong order while the day is not known', async () => {
      await loseTheVoid('void-of-an-unknown-day', 'unknown-day');
      await cancelAndStartNew();
      expect(
        await screen.findByText(
          'Order #12 of another day may already be void. Do not void order #12 of Sun 2 Aug. Ask the owner to check order #12 of another day.',
        ),
      ).toBeInTheDocument();
    });

    it('stops saying that an order may be void once Order History has the answer', async () => {
      const completed = await loseTheVoid('void-answered-elsewhere');
      await cancelAndStartNew();
      await screen.findByText(REMINDER);
      view.rerender(page(false));

      mocks.voidOrder.mockRejectedValueOnce(new OrderCaptureApiError(409, ['Already void']));
      const history = render(
        <VoidOrderDialog order={completed} orderDate="2026-08-02" whereToCheck="" onClose={vi.fn()} onVoided={vi.fn()} />,
      );
      await userEvent.click(screen.getByRole('button', { name: 'Void completed order' }));
      await screen.findByText('Already void');
      history.unmount();
      view.rerender(page());
      await screen.findByRole('heading', { name: 'Signature Latte' });
      expect(screen.queryByText(/may already be void/)).not.toBeInTheDocument();
    });

    it('is kept when the page is left from the window without an answer', async () => {
      await loseTheVoid('void-left-without-answer');
      view.rerender(page(false));
      view.rerender(page());
      await screen.findByRole('heading', { name: 'Signature Latte' });
      expect(screen.getByText(REMINDER)).toBeInTheDocument();
    });

    it('is kept when the page is left while the void is sent, also when its answer comes', async () => {
      const completed = await openVoidWindow('void-left-while-sent');
      let arrive: (order: Order) => void = () => undefined;
      mocks.voidOrder.mockReturnValueOnce(new Promise((resolve) => (arrive = resolve)));
      await userEvent.click(screen.getByRole('button', { name: 'Void completed order' }));
      view.rerender(page(false));
      await act(async () => arrive(completed));
      view.rerender(page());
      await screen.findByRole('heading', { name: 'Signature Latte' });
      expect(screen.getByText(REMINDER)).toBeInTheDocument();
    });

    it('needs no reminder when nothing was sent', async () => {
      await openVoidWindow('void-not-sent');
      view.rerender(page(false));
      view.rerender(page());
      await screen.findByRole('heading', { name: 'Signature Latte' });
      expect(screen.queryByText(/may already be void/)).not.toBeInTheDocument();
    });
  });

  it('Void_WithoutAnAnswer_SaysItIsNotConfirmed', async () => {
    const completed = completedOrder({ clientGeneratedId: 'void-without-answer' });
    await startOrder();
    mocks.completeOrder.mockResolvedValueOnce(completed);
    mocks.getOrder.mockResolvedValue(completed);
    mocks.voidOrder.mockRejectedValue(new TypeError('offline'));
    await userEvent.click(screen.getByRole('button', { name: 'Charge ₱150.00' }));
    await userEvent.click(screen.getByRole('button', { name: 'Complete cash payment' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Void order' }));
    await screen.findByText('This void will give back ₱150.00 in cash');
    await userEvent.type(screen.getByRole('textbox', { name: 'Reason for void' }), 'Twice');
    await userEvent.click(screen.getByRole('button', { name: 'Void completed order' }));
    expect(
      await screen.findByText(
        'We could not confirm that this order was voided. Do not hand back cash yet. Tap Void completed order again: it will not be voided twice.',
      ),
    ).toBeInTheDocument();
  });

  it('includes change still owed in the refund when the order is voided', async () => {
    const completed = completedOrder({
      cashReceivedCents: cents(20_000),
      changeOwedCents: cents(3_000),
      changeSettledAt: null,
    });
    await startOrder();
    mocks.completeOrder.mockResolvedValueOnce(completed);
    mocks.getOrder.mockResolvedValue(completed);
    mocks.voidOrder.mockResolvedValueOnce({
      ...completedOrder({
        kind: 'VOID',
        correctsSaleId: completed.id,
        voidReason: 'Wrong drink',
      }),
      cashBack: {
        cashPaymentCents: 15_000,
        cashTipCents: 0,
        owedChangeCents: 3_000,
        totalCents: 18_000,
      },
    });
    await userEvent.click(screen.getByRole('button', { name: 'Charge ₱150.00' }));
    await userEvent.click(screen.getByRole('button', { name: 'Complete cash payment' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Void order' }));

    expect(await screen.findByText('This void will give back ₱180.00 in cash')).toBeInTheDocument();

    await userEvent.type(screen.getByRole('textbox', { name: 'Reason for void' }), 'Wrong drink');
    await userEvent.click(screen.getByRole('button', { name: 'Void completed order' }));
    await screen.findByRole('heading', { name: 'Order #12 is void' });
    expect(screen.getByText('Hand back in cash').parentElement).toHaveTextContent('₱180.00');
    expect(screen.getByText('Change in the cash back')).toBeInTheDocument();
    expect(screen.queryByText(/still owed/i)).not.toBeInTheDocument();
  });

  it('reuses the same client-generated order id when completion is retried', async () => {
    await startOrder();
    mocks.completeOrder
      .mockRejectedValueOnce(new Error('connection lost'))
      .mockResolvedValueOnce(completedOrder());
    await userEvent.click(screen.getByRole('button', { name: 'Charge ₱150.00' }));
    const completeButton = screen.getByRole('button', { name: 'Complete cash payment' });
    await userEvent.click(completeButton);
    await screen.findByText(NO_REPLY);
    await userEvent.click(completeButton);
    await screen.findByRole('heading', { name: 'Order #12 completed' });

    expect(mocks.completeOrder).toHaveBeenCalledTimes(2);
    expect(mocks.completeOrder.mock.calls[0]![0]).toBe(order().clientGeneratedId);
    expect(mocks.completeOrder.mock.calls[1]![0]).toBe(order().clientGeneratedId);
  });

  it('Resume_WhileTheFirstItemSaves_Waits', async () => {
    const created = held<Order>();
    mocks.createOrder.mockReturnValueOnce(created.promise);
    mocks.listParkedOrders.mockResolvedValue([
      { ...order(), id: 'parked', clientGeneratedId: 'parked', dayOrderNumber: 8 },
    ]);
    renderPage();
    await screen.findByRole('heading', { name: 'Signature Latte' });
    await userEvent.click(sizeButton());
    await userEvent.click(screen.getByRole('button', { name: 'Parked (1)' }));
    const resume = screen.getByRole('button', { name: 'Resume order #8' });
    expect(resume).toHaveAttribute('aria-disabled', 'true');
    await userEvent.click(resume);
    expect(mocks.getOrder).not.toHaveBeenCalled();

    created.release(order());
    expect(await screen.findByRole('heading', { name: 'Order #12' })).toBeInTheDocument();
  });

  it('CompletePayment_WhenPressedTwiceAtOnce_PaysOnce', async () => {
    await startOrder();
    mocks.completeOrder.mockResolvedValue(completedOrder());
    await userEvent.click(screen.getByRole('button', { name: 'Charge ₱150.00' }));
    const form = screen
      .getByRole('button', { name: 'Complete cash payment' })
      .closest('form')!;
    act(() => {
      fireEvent.submit(form);
      fireEvent.submit(form);
    });
    await screen.findByRole('dialog', { name: 'Order #12 completed' });
    expect(mocks.completeOrder).toHaveBeenCalledTimes(1);
  });

  it('CompletePayment_WhileTheNameSaves_WaitsForIt', async () => {
    const initial = await startOrder();
    const named = held<Order>();
    mocks.updateOrder.mockReset();
    mocks.updateOrder.mockReturnValueOnce(named.promise);
    mocks.completeOrder.mockResolvedValue(completedOrder({ customerName: 'Mina' }));
    await userEvent.type(screen.getByRole('textbox', { name: /Customer name/ }), 'Mina');
    await userEvent.click(screen.getByRole('button', { name: 'Charge ₱150.00' }));
    await userEvent.click(screen.getByRole('button', { name: 'Complete cash payment' }));
    expect(mocks.completeOrder).not.toHaveBeenCalled();

    named.release({ ...initial, customerName: 'Mina' });
    await screen.findByRole('dialog', { name: 'Order #12 completed' });
    expect(mocks.completeOrder).toHaveBeenCalledTimes(1);
  });

  describe('when the reply to a payment is lost', () => {
    async function loseTheReply() {
      const initial = await startOrder();
      mocks.completeOrder.mockRejectedValueOnce(new TypeError('Failed to fetch'));
      await userEvent.click(screen.getByRole('button', { name: 'Charge ₱150.00' }));
      await userEvent.type(
        screen.getByRole('textbox', { name: 'Cash received (optional)' }),
        '200',
      );
      await userEvent.click(screen.getByRole('button', { name: 'Complete cash payment' }));
      expect(await screen.findByRole('alert')).toHaveTextContent(NO_REPLY);
      return initial;
    }
    const cancel = () => userEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    it('PaymentReplyLost_ThenCompleteAgain_ShowsTheStoredPayment', async () => {
      await loseTheReply();
      mocks.completeOrder.mockResolvedValueOnce(
        completedOrder({ cashReceivedCents: cents(20_000) }),
      );
      await userEvent.click(screen.getByRole('button', { name: 'Complete cash payment' }));
      const dialog = await screen.findByRole('dialog', { name: 'Order #12 completed' });
      expect(dialog).toHaveTextContent('Change due₱50.00');
      const [first, second] = mocks.completeOrder.mock.calls;
      expect(second![1].completionId).toBe(first![1].completionId);
    });

    it('PaymentReplyLost_ThenCancel_ShowsAPaidOrderAsCompleted', async () => {
      await loseTheReply();
      mocks.getOrder.mockResolvedValueOnce(
        completedOrder({ cashReceivedCents: cents(20_000) }),
      );
      await cancel();
      const dialog = await screen.findByRole('dialog', { name: 'Order #12 completed' });
      expect(dialog).toHaveTextContent('Change due₱50.00');
      expect(sizeButton()).toBeDisabled();
    });

    it('PaymentReplyLost_ThenCancelAnUnpaidOrder_KeepsItOpen', async () => {
      mocks.getOrder.mockResolvedValueOnce(await loseTheReply());
      await cancel();
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      expect(screen.getByRole('button', { name: 'Charge ₱150.00' })).toBeEnabled();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    it('PaymentReplyLost_ThenCancelWithoutAConnection_WarnsTheCashier', async () => {
      await loseTheReply();
      mocks.getOrder.mockRejectedValueOnce(new TypeError('Failed to fetch'));
      await cancel();
      expect(await screen.findByRole('alert')).toHaveTextContent(
        MAYBE_PAID,
      );
      // Still not known, so the next Cancel asks again.
      mocks.getOrder.mockResolvedValueOnce(completedOrder());
      await userEvent.click(screen.getByRole('button', { name: 'Charge ₱150.00' }));
      expect(screen.getByRole('alert')).toHaveTextContent(NO_REPLY);
      await cancel();
      expect(
        await screen.findByRole('dialog', { name: 'Order #12 completed' }),
      ).toBeInTheDocument();
    });

    it.each([502, 503, 504])('Payment_WithStatus%s_CountsAsALostReply', async (status) => {
      await startOrder();
      mocks.completeOrder.mockRejectedValueOnce(
        new OrderCaptureApiError(status, ['Bad gateway']),
      );
      await userEvent.click(screen.getByRole('button', { name: 'Charge ₱150.00' }));
      await userEvent.click(screen.getByRole('button', { name: 'Complete cash payment' }));
      expect(await screen.findByRole('alert')).toHaveTextContent(NO_REPLY);
      mocks.getOrder.mockResolvedValueOnce(completedOrder());
      await cancel();
      expect(
        await screen.findByRole('dialog', { name: 'Order #12 completed' }),
      ).toBeInTheDocument();
    });

    it('PaymentReplyLost_WhenAnInputChanges_KeepsTheMessage', async () => {
      await loseTheReply();
      await userEvent.click(screen.getByRole('tab', { name: 'Online' }));
      expect(screen.getByRole('alert')).toHaveTextContent(NO_REPLY);
      await userEvent.type(screen.getByRole('textbox', { name: 'Tip amount' }), '1');
      expect(screen.getByRole('alert')).toHaveTextContent(NO_REPLY);
    });

    it('PaymentReplyLost_ThenPark_WarnsTheCashier', async () => {
      await loseTheReply();
      mocks.getOrder.mockRejectedValueOnce(new TypeError('Failed to fetch'));
      await cancel();
      await userEvent.click(await screen.findByRole('button', { name: DISMISS }));
      await userEvent.click(screen.getByRole('button', { name: 'Park' }));
      expect(screen.getByRole('heading', { name: 'New order' })).toBeInTheDocument();
      expect(screen.getByRole('alert')).toHaveTextContent(MAYBE_PAID);
    });

    /** Cancel, then a check that fails: nobody knows if order 12 is paid. */
    async function loseTheReplyAndTheCheck() {
      const initial = await loseTheReply();
      mocks.getOrder.mockRejectedValueOnce(new TypeError('Failed to fetch'));
      await cancel();
      await screen.findByText(MAYBE_PAID);
      return initial;
    }

    it('MaybePaid_WhenTheDayIsNotKnownYet_AddsItOnceItIs', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      try {
        mocks.refreshBusinessDays.mockRejectedValueOnce(new TypeError('Failed to fetch'));
        await loseTheReply();
        mocks.getOrder.mockRejectedValueOnce(new TypeError('Failed to fetch'));
        await cancel();
        expect(await screen.findByRole('alert')).toHaveTextContent(
          'Order #12 may already be paid',
        );
        await act(() => vi.advanceTimersByTimeAsync(10_000));
        expect(screen.getByRole('alert')).toHaveTextContent(MAYBE_PAID);
      } finally {
        vi.useRealTimers();
      }
    });

    it('MaybePaid_ForTwoOrders_WarnsAndDismissesEachOne', async () => {
      await loseTheReplyAndTheCheck();
      await userEvent.click(screen.getByRole('button', { name: 'Park' }));
      mocks.createOrder.mockResolvedValueOnce({
        ...order(),
        id: 'second',
        clientGeneratedId: 'second',
        dayOrderNumber: 13,
      });
      await userEvent.click(sizeButton());
      await screen.findByRole('heading', { name: 'Order #13' });
      mocks.completeOrder.mockRejectedValueOnce(new TypeError('Failed to fetch'));
      mocks.getOrder.mockRejectedValueOnce(new TypeError('Failed to fetch'));
      await userEvent.click(screen.getByRole('button', { name: 'Charge ₱150.00' }));
      await userEvent.click(screen.getByRole('button', { name: 'Complete cash payment' }));
      await screen.findByText(NO_REPLY);
      await cancel();

      const second = await screen.findByText(/Order #13 of Sun 2 Aug may already be paid/);
      const first = screen.getByText(MAYBE_PAID);
      await userEvent.click(
        within(first.closest<HTMLElement>('.take-order-error')!).getByRole('button', { name: DISMISS }),
      );
      expect(first).not.toBeInTheDocument();
      expect(second).toBeInTheDocument();
    });

    it.each([
      ['TheCheckFailed', () => loseTheReplyAndTheCheck()],
      ['TheReplyWasLost', () => loseTheReply()],
    ])('MaybePaid_WhenThePageIsLeftAfter%s_StaysForTheNextVisit', async (_when, lose) => {
      await lose();
      view.rerender(page(false));
      expect(screen.queryByText(MAYBE_PAID)).not.toBeInTheDocument();
      view.rerender(page());
      await screen.findByRole('heading', { name: 'Signature Latte' });
      expect(screen.getByText(MAYBE_PAID)).toBeInTheDocument();
    });

    it('PaymentReplyLost_WhenTheOrderWasDiscarded_ClearsItWithoutAWarning', async () => {
      await loseTheReply();
      mocks.getOrder.mockRejectedValueOnce(new OrderCaptureApiError(404, ['Not found']));
      await cancel();
      expect(await screen.findByRole('heading', { name: 'New order' })).toBeInTheDocument();
      expect(screen.getByRole('alert')).toHaveTextContent(
        'Order #12 was discarded and can no longer be opened.',
      );
      expect(screen.queryByText(MAYBE_PAID)).not.toBeInTheDocument();
    });

    it('MaybePaid_WhenResumedAfterTheDayClosed_IsNotToBeEnteredAgain', async () => {
      await loseTheReplyAndTheCheck();
      mocks.listParkedOrders.mockResolvedValue([order()]);
      await userEvent.click(screen.getByRole('button', { name: 'Park' }));
      await userEvent.click(await screen.findByRole('button', { name: 'Parked (1)' }));
      changeDay(NO_OPEN_DAY);
      await userEvent.click(screen.getByRole('button', { name: 'Resume order #12' }));
      const dialog = screen.getByRole('dialog', { name: 'Parked orders' });
      expect(within(dialog).getByRole('alert')).toHaveTextContent(MAYBE_PAID);
      expect(screen.queryByText(/enter it again/)).not.toBeInTheDocument();
    });

    it('MaybePaid_WhenDismissedAndResumedAfterTheDayClosed_IsNotToBeEnteredAgain', async () => {
      await loseTheReplyAndTheCheck();
      mocks.listParkedOrders.mockResolvedValue([order()]);
      await userEvent.click(screen.getByRole('button', { name: 'Park' }));
      await userEvent.click(screen.getByRole('button', { name: DISMISS }));
      await userEvent.click(await screen.findByRole('button', { name: 'Parked (1)' }));
      changeDay(NO_OPEN_DAY);
      await userEvent.click(screen.getByRole('button', { name: 'Resume order #12' }));
      expect(
        within(screen.getByRole('dialog', { name: 'Parked orders' })).getByRole('alert'),
      ).toHaveTextContent(
        'The business day has been closed. Open a business day before the next order.',
      );
      expect(screen.queryByText(/enter it again/)).not.toBeInTheDocument();
    });

    describe.each([
      ['OnTheOrderPage', false],
      ['OnTheFullPage', true],
    ])('CheckAgain_%s', (_where, dayIsClosed) => {
      async function parkAndCheckAgain() {
        await loseTheReplyAndTheCheck();
        await userEvent.click(screen.getByRole('button', { name: 'Park' }));
        if (dayIsClosed) {
          changeDay(NO_OPEN_DAY);
          await screen.findByRole('heading', { name: 'No business day is open' });
        }
        return () => userEvent.click(screen.getByRole('button', { name: CHECK_AGAIN }));
      }

      it.each([
        ['Paid', () => Promise.resolve(completedOrder()), 'Order #12 of Sun 2 Aug was paid.'],
        ['Unpaid', () => Promise.resolve(order()), NOT_PAID],
        [
          'Discarded',
          () => Promise.reject(new OrderCaptureApiError(404, ['Not found'])),
          'Order #12 was discarded and can no longer be opened.',
        ],
      ])('When%s_ClearsTheWarningAndSaysSo', async (_result, reply, text) => {
        const checkAgain = await parkAndCheckAgain();
        mocks.getOrder.mockImplementationOnce(reply);
        await checkAgain();
        expect(await screen.findByText(text)).toBeInTheDocument();
        expect(screen.queryByText(MAYBE_PAID)).not.toBeInTheDocument();
      });

      it('TheResult_StaysUntilItIsDismissed', async () => {
        const checkAgain = await parkAndCheckAgain();
        mocks.getOrder.mockResolvedValueOnce(completedOrder());
        vi.useFakeTimers({ shouldAdvanceTime: true });
        try {
          await checkAgain();
          const result = await screen.findByText('Order #12 of Sun 2 Aug was paid.');
          await act(() => vi.advanceTimersByTimeAsync(60_000));
          expect(result).toBeInTheDocument();
          await userEvent.click(screen.getByRole('button', { name: DISMISS }));
          expect(result).not.toBeInTheDocument();
        } finally {
          vi.useRealTimers();
        }
      });

      it('WhenUnpaid_SaysWhenItWasChecked', async () => {
        const checkAgain = await parkAndCheckAgain();
        mocks.getOrder.mockResolvedValueOnce(order());
        vi.useFakeTimers({
          shouldAdvanceTime: true,
          now: new Date('2026-08-02T14:05:00+08:00'),
        });
        try {
          await checkAgain();
          const text = 'Order #12 of Sun 2 Aug is not paid. Checked at 2:05 PM.';
          const result = await screen.findByText(text);
          await act(() => vi.advanceTimersByTimeAsync(600_000));
          expect(result).toHaveTextContent(text);
        } finally {
          vi.useRealTimers();
        }
      });

      it('WithoutAnAnswer_KeepsTheWarningAndSaysSo', async () => {
        const checkAgain = await parkAndCheckAgain();
        mocks.getOrder.mockRejectedValueOnce(new TypeError('Failed to fetch'));
        await checkAgain();
        expect(await screen.findByText('Still no answer. Try again later.')).toBeInTheDocument();
        expect(screen.getByText(MAYBE_PAID)).toBeInTheDocument();
      });
    });

    /** Answers a request that was left open. */
    function slowOrder() {
      let answer!: (current: Order) => void;
      mocks.getOrder.mockReturnValueOnce(
        new Promise<Order>((resolve) => {
          answer = resolve;
        }),
      );
      return (current: Order) => act(async () => answer(current));
    }

    it('CheckAgain_ForTheOrderOnTheScreen_LocksItUntilTheAnswer', async () => {
      await loseTheReplyAndTheCheck();
      const answer = slowOrder();
      await userEvent.click(screen.getByRole('button', { name: CHECK_AGAIN }));
      const controls = () => [
        screen.getByRole('textbox', { name: /Customer name/ }),
        ...within(screen.getByRole('group', { name: 'Order type' })).getAllByRole('button'),
        screen.getByRole('button', { name: /^Increase/ }),
        screen.getByRole('button', { name: /^Decrease/ }),
      ];
      const edit = () => screen.queryByRole('button', { name: 'Edit Signature Latte, M' });
      for (const control of controls()) expect(control).toBeDisabled();
      expect(edit()).not.toBeInTheDocument();
      await answer(order());
      for (const control of controls()) expect(control).toBeEnabled();
      expect(edit()).toBeInTheDocument();
      expect(screen.getByText(NOT_PAID)).toBeInTheDocument();
    });

    it('CheckAgain_WhileAChangeIsSaving_AsksOnlyAfterIt', async () => {
      await loseTheReplyAndTheCheck();
      let save!: (current: Order) => void;
      mocks.updateOrder.mockReturnValueOnce(
        new Promise<Order>((resolve) => {
          save = resolve;
        }),
      );
      await userEvent.type(screen.getByRole('textbox', { name: /Customer name/ }), 'Mi');
      const asked = mocks.getOrder.mock.calls.length;
      const named = { ...order(), customerName: 'Mi' };
      const answer = slowOrder();
      await userEvent.click(screen.getByRole('button', { name: CHECK_AGAIN }));
      expect(mocks.updateOrder).toHaveBeenCalled();
      expect(mocks.getOrder).toHaveBeenCalledTimes(asked);
      await act(async () => save(named));
      await waitFor(() => expect(mocks.getOrder).toHaveBeenCalledTimes(asked + 1));
      await answer(named);
    });

    it('CheckAgain_WhenAnOldAnswerComesAfterANewerWarning_KeepsTheWarning', async () => {
      await loseTheReplyAndTheCheck();
      mocks.listParkedOrders.mockResolvedValue([order()]);
      await userEvent.click(screen.getByRole('button', { name: 'Park' }));
      const answer = slowOrder();
      await userEvent.click(screen.getByRole('button', { name: CHECK_AGAIN }));

      // Meanwhile the order is opened again, and its payment gets no reply again.
      mocks.getOrder.mockResolvedValueOnce(order());
      await userEvent.click(await screen.findByRole('button', { name: 'Parked (1)' }));
      await userEvent.click(screen.getByRole('button', { name: 'Resume order #12' }));
      await screen.findByRole('heading', { name: 'Order #12' });
      mocks.completeOrder.mockRejectedValueOnce(new TypeError('Failed to fetch'));
      mocks.getOrder.mockRejectedValueOnce(new TypeError('Failed to fetch'));
      await userEvent.click(screen.getByRole('button', { name: 'Charge ₱150.00' }));
      await userEvent.click(screen.getByRole('button', { name: 'Complete cash payment' }));
      await screen.findByText(NO_REPLY);
      await cancel();
      await screen.findByText(MAYBE_PAID);

      await answer(order());
      expect(screen.getByText(MAYBE_PAID)).toBeInTheDocument();
      expect(screen.queryByText(/is not paid/)).not.toBeInTheDocument();
    });

    it('CheckAgain_WhenTheUnpaidOrderIsThenPaid_TakesTheOldResultAway', async () => {
      await loseTheReplyAndTheCheck();
      mocks.getOrder.mockResolvedValueOnce(order());
      await userEvent.click(screen.getByRole('button', { name: CHECK_AGAIN }));
      const result = await screen.findByText(NOT_PAID);
      mocks.completeOrder.mockResolvedValueOnce(completedOrder());
      await userEvent.click(screen.getByRole('button', { name: 'Charge ₱150.00' }));
      await userEvent.click(screen.getByRole('button', { name: 'Complete cash payment' }));
      await screen.findByRole('dialog', { name: 'Order #12 completed' });
      expect(result).not.toBeInTheDocument();
    });

    it('CheckAgain_ForTheOrderOnTheScreen_ShowsItAsCompleted', async () => {
      await loseTheReplyAndTheCheck();
      mocks.getOrder.mockResolvedValueOnce(
        completedOrder({ cashReceivedCents: cents(20_000) }),
      );
      await userEvent.click(screen.getByRole('button', { name: CHECK_AGAIN }));
      expect(
        await screen.findByRole('dialog', { name: 'Order #12 completed' }),
      ).toHaveTextContent('Change due₱50.00');
    });

    it('MaybePaid_WhenTheParkedListFails_KeepsTheWarning', async () => {
      await loseTheReplyAndTheCheck();
      mocks.listParkedOrders.mockRejectedValueOnce(new TypeError('Failed to fetch'));
      await userEvent.click(screen.getByRole('button', { name: 'Park' }));
      expect(await screen.findByText(/parked list could not be refreshed/)).toBeInTheDocument();
      expect(screen.getByText(MAYBE_PAID)).toBeInTheDocument();
    });

    it('MaybePaid_WhenParkedAfterTheDayClosed_WarnsOnTheFullPage', async () => {
      await loseTheReplyAndTheCheck();
      changeDay(NO_OPEN_DAY);
      await userEvent.click(screen.getByRole('button', { name: 'Park' }));
      expect(
        await screen.findByRole('heading', { name: 'No business day is open' }),
      ).toBeInTheDocument();
      expect(screen.getByRole('alert')).toHaveTextContent(MAYBE_PAID);

      mocks.dayLoadError = true;
      view.rerender(page());
      expect(
        screen.getByRole('heading', { name: 'Business day could not be checked' }),
      ).toBeInTheDocument();
      expect(screen.getByRole('alert')).toHaveTextContent(MAYBE_PAID);

      await userEvent.click(screen.getByRole('button', { name: DISMISS }));
      expect(screen.queryByText(MAYBE_PAID)).not.toBeInTheDocument();
    });

    it('MaybePaid_WhenTheDayCloses_DoesNotSayToEnterTheOrderAgain', async () => {
      await loseTheReplyAndTheCheck();
      changeDay(NO_OPEN_DAY);
      expect(screen.getByText(/The business day has been closed/)).toBeInTheDocument();
      await userEvent.click(screen.getByRole('button', { name: DISMISS }));
      expect(screen.queryByText(/enter it again/)).not.toBeInTheDocument();
    });

    it('MaybePaid_WhenTheDayIsRefreshed_KeepsTheWarning', async () => {
      await loseTheReplyAndTheCheck();
      // The order is newer than this, so it stays on the screen.
      changeDay({ ...mocks.businessDay, openedAt: '2026-08-02T00:30:00.000Z' });
      await waitFor(() => expect(mocks.listParkedOrders).toHaveBeenCalledTimes(2));
      expect(await screen.findByRole('button', { name: 'Charge ₱150.00' })).toBeEnabled();
      expect(screen.getByText(MAYBE_PAID)).toBeInTheDocument();
    });

    it('MaybePaid_WhenTheCashierGoesOn_KeepsTheWarning', async () => {
      mocks.listParkedOrders.mockResolvedValue([{ ...order(), id: 'other', dayOrderNumber: 3 }]);
      await loseTheReplyAndTheCheck();
      await userEvent.click(screen.getByRole('button', { name: 'Take-out' }));
      expect(screen.getByText(MAYBE_PAID)).toBeInTheDocument();
      await userEvent.click(screen.getByRole('button', { name: 'Parked (1)' }));
      await userEvent.click(screen.getByRole('button', { name: 'Close' }));
      expect(screen.getByText(MAYBE_PAID)).toBeInTheDocument();
      await userEvent.click(screen.getByRole('button', { name: 'Edit sold out' }));
      await userEvent.click(screen.getAllByRole('switch')[0]!);
      expect(await screen.findByText(/marked sold out/)).toBeInTheDocument();
      expect(screen.getByText(MAYBE_PAID)).toBeInTheDocument();
    });

    it('MaybePaid_WhenTheOrderIsOpenedAgain_ClearsTheWarning', async () => {
      const initial = await loseTheReplyAndTheCheck();
      mocks.listParkedOrders.mockResolvedValue([initial]);
      await userEvent.click(screen.getByRole('button', { name: 'Park' }));
      await userEvent.click(await screen.findByRole('button', { name: 'Parked (1)' }));
      mocks.getOrder.mockResolvedValueOnce(initial);
      await userEvent.click(screen.getByRole('button', { name: 'Resume order #12' }));
      expect(await screen.findByRole('heading', { name: 'Order #12' })).toBeInTheDocument();
      expect(screen.queryByText(MAYBE_PAID)).not.toBeInTheDocument();
    });

    it('MaybePaid_WhenThePaymentIsKnown_ClearsTheWarning', async () => {
      await loseTheReplyAndTheCheck();
      mocks.completeOrder.mockResolvedValueOnce(completedOrder());
      await userEvent.click(screen.getByRole('button', { name: 'Charge ₱150.00' }));
      await userEvent.click(screen.getByRole('button', { name: 'Complete cash payment' }));
      await screen.findByRole('dialog', { name: 'Order #12 completed' });
      expect(screen.queryByText(MAYBE_PAID)).not.toBeInTheDocument();
    });

    it.each([
      [
        'Paid',
        new OrderCaptureApiError(409, ['Completed orders cannot be changed']),
        /Order #12 was already charged/,
      ],
      [
        'Removed',
        new OrderCaptureApiError(409, ['Removed.'], 'SAVED_ENTRY_REMOVED'),
        'This order was removed. Start a new order.',
      ],
    ])('MaybePaid_WhenAChangeFindsIt%s_ClearsTheWarning', async (_label, refusal, told) => {
      await loseTheReplyAndTheCheck();
      mocks.addOrderLine.mockRejectedValueOnce(refusal);
      mocks.getOrder.mockResolvedValue(completedOrder());
      await userEvent.click(sizeButton());
      expect(await screen.findByText(told)).toBeInTheDocument();
      expect(screen.queryByText(MAYBE_PAID)).not.toBeInTheDocument();
    });

    it('MaybePaid_WhenAChangeIsAlsoLostAndANewDayOpens_ShowsThePayment', async () => {
      const lost = new TypeError('Failed to fetch');
      const initial = await loseTheReplyAndTheCheck();
      mocks.addOrderLine.mockRejectedValueOnce(lost).mockRejectedValueOnce(lost);
      mocks.getOrder.mockRejectedValueOnce(lost);
      await userEvent.click(sizeButton());
      expect(await screen.findByText(/^No reply from the shop/)).toBeInTheDocument();
      expect(screen.getByText(MAYBE_PAID)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Charge ₱150.00' })).toBeDisabled();

      // Nothing is decided about the old order while its last change is open.
      changeDay({
        ...mocks.businessDay,
        businessDate: '2026-08-03',
        openedAt: '2026-08-03T00:00:00.000Z',
      });
      expect(screen.getByRole('heading', { name: 'Order #12' })).toBeInTheDocument();

      mocks.addOrderLine.mockRejectedValueOnce(
        new OrderCaptureApiError(409, ['The business day is closed']),
      );
      mocks.getOrder.mockReset();
      mocks.getOrder
        .mockResolvedValueOnce(initial)
        .mockResolvedValueOnce(completedOrder({ cashReceivedCents: cents(20_000) }));
      await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
      expect(
        await screen.findByRole('dialog', { name: 'Order #12 completed' }),
      ).toHaveTextContent('Change due₱50.00');
      expect(screen.queryByText(MAYBE_PAID)).not.toBeInTheDocument();
    });

    const leave = () =>
      fireEvent.click(screen.getByRole('link', { name: 'Cash & Expenses', hidden: true }));
    const asksBeforeReload = () => {
      const unload = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(unload);
      return unload.defaultPrevented;
    };
    async function parkUnchecked() {
      await loseTheReply();
      mocks.getOrder.mockRejectedValueOnce(new TypeError('Failed to fetch'));
      mocks.listParkedOrders.mockResolvedValue([order()]);
      await cancel();
      await screen.findByRole('button', { name: DISMISS });
      await userEvent.click(screen.getByRole('button', { name: 'Park' }));
      await screen.findByRole('button', { name: 'Parked (1)' });
    }

    it('LeavingThePage_WhileAPaymentIsUnknown_IsQuestioned', async () => {
      const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
      await loseTheReply();
      leave();
      expect(confirm).toHaveBeenCalledExactlyOnceWith(
        'A payment may already be saved. If you leave, check Order History before you collect it again. Leave this page?',
      );
      expect(asksBeforeReload()).toBe(true);

      mocks.completeOrder.mockResolvedValueOnce(completedOrder());
      await userEvent.click(screen.getByRole('button', { name: 'Complete cash payment' }));
      await screen.findByRole('dialog', { name: 'Order #12 completed' });
      leave();
      expect(confirm).toHaveBeenCalledOnce();
      expect(asksBeforeReload()).toBe(false);
      expect(window.sessionStorage).toHaveLength(0);
      confirm.mockRestore();
    });

    it('LeavingThePage_WhileAPaymentIsSent_IsQuestioned', async () => {
      await startOrder();
      const paid = held<Order>();
      mocks.completeOrder.mockReturnValueOnce(paid.promise);
      await userEvent.click(screen.getByRole('button', { name: 'Charge ₱150.00' }));
      await userEvent.click(screen.getByRole('button', { name: 'Complete cash payment' }));
      expect(asksBeforeReload()).toBe(true);
      expect(window.sessionStorage).toHaveLength(1);
      paid.release(completedOrder());
      await screen.findByRole('dialog', { name: 'Order #12 completed' });
      expect(asksBeforeReload()).toBe(false);
      expect(window.sessionStorage).toHaveLength(0);
    });

    it('ReopenedPage_AfterAnUnknownPayment_SaysSoUntilDismissed', async () => {
      await loseTheReply();
      // The day, and nothing about the order.
      expect({ ...window.sessionStorage }).toEqual({
        [PAYMENT_MARK]: `payment ${mocks.businessDay.openedAt}`,
      });
      view.unmount();
      renderPage();
      expect(await screen.findByRole('alert')).toHaveTextContent(
        'An earlier payment may already be saved. Check Order History before you collect a payment again.',
      );
      await userEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(window.sessionStorage).toHaveLength(0);
    });

    it.each([
      ['OnTheNextDay', 'payment 2026-08-01T00:00:00.000Z'],
      ['WithoutADay', 'payment'],
    ])('ReopenedPage_%s_SendsStaffToTheOwner', async (_when, mark) => {
      window.sessionStorage.setItem(PAYMENT_MARK, mark);
      renderPage();
      expect(await screen.findByRole('alert')).toHaveTextContent(EARLIER_DAY_PAYMENT);
      await userEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
      expect(window.sessionStorage).toHaveLength(0);
    });

    it('UnknownPayment_OfAParkedOrder_StaysThroughTheNextOrder', async () => {
      await parkUnchecked();
      mocks.createOrder.mockResolvedValueOnce({
        ...order(), id: 'next', clientGeneratedId: 'next', dayOrderNumber: 13,
      });
      await userEvent.click(sizeButton());
      await screen.findByRole('heading', { name: 'Order #13' });
      expect(screen.getByRole('alert')).toHaveTextContent(MAYBE_PAID);
      expect(asksBeforeReload()).toBe(true);

      await userEvent.click(screen.getByRole('button', { name: DISMISS }));
      expect(asksBeforeReload()).toBe(false);
      expect(window.sessionStorage).toHaveLength(0);
    });

    it('UnknownPayment_WhenTheParkedOrderIsStillUnpaid_IsAnswered', async () => {
      await parkUnchecked();
      mocks.getOrder.mockResolvedValueOnce(order());
      await userEvent.click(screen.getByRole('button', { name: 'Parked (1)' }));
      await userEvent.click(screen.getByRole('button', { name: 'Resume order #12' }));
      await screen.findByRole('heading', { name: 'Order #12' });
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(asksBeforeReload()).toBe(false);
      expect(window.sessionStorage).toHaveLength(0);
    });

    it('UnknownPayment_AfterItsWindowClosed_AsksOnlyBeforeAReload', async () => {
      const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
      await parkUnchecked();
      // The warning goes along to the next page, but a reload loses it.
      leave();
      expect(confirm).not.toHaveBeenCalled();
      view.rerender(page(false));
      expect(asksBeforeReload()).toBe(true);
      expect(window.sessionStorage).toHaveLength(1);
      confirm.mockRestore();
    });

    it('UnknownPayment_WhenANewDayOpens_KeepsTheDayItWasMadeOn', async () => {
      await parkUnchecked();
      const { openedAt } = mocks.businessDay;
      changeDay({ ...mocks.businessDay, openedAt: '2026-08-03T00:00:00.000Z' });
      await screen.findByRole('heading', { name: 'Signature Latte' });
      expect({ ...window.sessionStorage }).toEqual({ [PAYMENT_MARK]: `payment ${openedAt}` });
      view.unmount();
      renderPage();
      expect(await screen.findByRole('alert')).toHaveTextContent(EARLIER_DAY_PAYMENT);
    });

    it('ReopenedPage_WithNoDayOpen_SendsStaffToTheOwner', async () => {
      window.sessionStorage.setItem(PAYMENT_MARK, 'payment');
      mocks.businessDay = NO_OPEN_DAY;
      renderPage();
      expect(await screen.findByRole('alert')).toHaveTextContent(EARLIER_DAY_PAYMENT);
      expect(screen.getByRole('heading', { name: 'No business day is open' })).toBeInTheDocument();
    });

    it('Payment_RefusedForATooLargeAmount_LeavesNoReminder', async () => {
      const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
      await startOrder();
      mocks.completeOrder.mockRejectedValueOnce(
        new OrderCaptureApiError(400, ['cashReceivedCents must not exceed 100000000']),
      );
      await userEvent.click(screen.getByRole('button', { name: 'Charge ₱150.00' }));
      await userEvent.click(screen.getByRole('button', { name: 'Complete cash payment' }));
      expect(await screen.findByRole('alert')).toHaveTextContent(/^One of the amounts is more than/);
      expect(screen.queryByText(/may already be|could not confirm/)).not.toBeInTheDocument();
      expect(window.sessionStorage).toHaveLength(0);
      expect(asksBeforeReload()).toBe(false);

      await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      expect(mocks.getOrder).not.toHaveBeenCalled();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      leave();
      expect(confirm).not.toHaveBeenCalled();
      confirm.mockRestore();
    });

    it.each([
      ['AtOnce', false],
      ['AfterALostReply', true],
    ])('DayIsFull_%s_LeavesNoReminder', async (_case, isLostFirst) => {
      const message =
        'Not saved. The money into the drawer on one day can be at most ₱10,000,000.00.';
      if (isLostFirst) await loseTheReply();
      else {
        await startOrder();
        await userEvent.click(screen.getByRole('button', { name: 'Charge ₱150.00' }));
      }
      mocks.completeOrder.mockRejectedValueOnce(
        new OrderCaptureApiError(409, [message], 'DAY_TOTAL_TOO_LARGE'),
      );
      // The connection is slow, so the order cannot be read.
      mocks.getOrder.mockRejectedValue(new TypeError('Failed to fetch'));
      await userEvent.click(screen.getByRole('button', { name: 'Complete cash payment' }));
      expect(await screen.findByText(message)).toBeInTheDocument();
      await cancel();
      expect(screen.queryByText(/may already be/)).not.toBeInTheDocument();
      expect(window.sessionStorage).toHaveLength(0);
      expect(screen.getByRole('heading', { name: 'Order #12' })).toBeInTheDocument();
    });

    it('AlreadyPaid_WhenTheCheckFails_IsAskedAgainOnCancel', async () => {
      await startOrder();
      mocks.completeOrder.mockRejectedValueOnce(
        new OrderCaptureApiError(409, ['Order is already completed']),
      );
      mocks.getOrder.mockRejectedValueOnce(new TypeError('Failed to fetch'));
      await userEvent.click(screen.getByRole('button', { name: 'Charge ₱150.00' }));
      await userEvent.click(screen.getByRole('button', { name: 'Complete cash payment' }));
      expect(await screen.findByRole('alert')).toHaveTextContent('Order is already completed');
      mocks.getOrder.mockResolvedValueOnce(completedOrder());
      await cancel();
      expect(
        await screen.findByRole('dialog', { name: 'Order #12 completed' }),
      ).toBeInTheDocument();
    });

    it('AlreadyPaid_WhenTheCheckFailsAndThePageIsLeft_WarnsOnTheNextVisit', async () => {
      await startOrder();
      mocks.completeOrder.mockRejectedValueOnce(
        new OrderCaptureApiError(409, ['Order is already completed']),
      );
      mocks.getOrder.mockRejectedValueOnce(new TypeError('Failed to fetch'));
      await userEvent.click(screen.getByRole('button', { name: 'Charge ₱150.00' }));
      await userEvent.click(screen.getByRole('button', { name: 'Complete cash payment' }));
      await screen.findByText('Order is already completed');
      view.rerender(page(false));
      view.rerender(page());
      await screen.findByRole('heading', { name: 'Signature Latte' });
      expect(screen.getByText(MAYBE_PAID)).toBeInTheDocument();
    });

    it('PaymentRefused_WhenTheAmountChanges_ClearsTheError', async () => {
      await startOrder();
      mocks.completeOrder.mockRejectedValueOnce(
        new OrderCaptureApiError(400, ['The payment was refused']),
      );
      await userEvent.click(screen.getByRole('button', { name: 'Charge ₱150.00' }));
      await userEvent.click(screen.getByRole('button', { name: 'Complete cash payment' }));
      expect(await screen.findByRole('alert')).toHaveTextContent('The payment was refused');
      await userEvent.type(
        screen.getByRole('textbox', { name: 'Cash received (optional)' }),
        '2',
      );
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      // An answer came, so Cancel has nothing to ask.
      await cancel();
      expect(mocks.getOrder).not.toHaveBeenCalled();
    });
  });

  it('FirstItem_WhenSlow_SaysAdding', async () => {
    const created = held<Order>();
    mocks.createOrder.mockReturnValueOnce(created.promise);
    renderPage();
    await screen.findByRole('heading', { name: 'Signature Latte' });
    fireEvent.click(sizeButton());
    await act(() => new Promise((resolve) => setTimeout(resolve, 300)));
    expect(screen.getByText('Order is empty')).toBeInTheDocument();
    expect(await screen.findByText('Adding…', {}, { timeout: 2_000 })).toBeInTheDocument();
    expect(screen.queryByText('Order is empty')).not.toBeInTheDocument();
    created.release(order());
    expect(await screen.findByRole('heading', { name: 'Order #12' })).toBeInTheDocument();
    expect(screen.queryByText('Adding…')).not.toBeInTheDocument();
  });

  it('Change_WhenSlow_SaysSavingNearTheTotal', async () => {
    await startOrder();
    const added = held<Order>();
    mocks.addOrderLine.mockReturnValueOnce(added.promise);
    fireEvent.click(sizeButton());
    await act(() => new Promise((resolve) => setTimeout(resolve, 1_500)));
    expect(screen.queryByText('Saving…')).not.toBeInTheDocument();
    const saving = await screen.findByText('Saving…', {}, { timeout: 2_000 });
    expect(saving.closest('dt')).toHaveTextContent('Amount due');
    added.release(order());
    await waitFor(() => expect(screen.queryByText('Saving…')).not.toBeInTheDocument());
  });

  describe('when a change gets no answer', () => {
    const LOST = new TypeError('Failed to fetch');
    const NO_CONNECTION =
      'No reply from the shop system. Your last change may not be saved. Tap Try again before you take payment.';
    const CHECK_ORDER =
      'We could not confirm your last change to Order #12. Check the items before you take payment.';
    const latteLine = () => order().lines[0]!;
    const twoLattes = () => order([line(latteLine().id, 'Signature Latte', { quantity: 2 })]);
    const plus = () => screen.getByRole('button', { name: /^Increase/ });
    const minus = () => screen.getByRole('button', { name: /^Decrease/ });
    const charge = () => screen.getByRole('button', { name: /^Charge/ });
    /** The new total shows just before the page knows that nothing is saving. */
    const everythingIsSaved = () =>
      waitFor(() => expect(charge()).not.toHaveAttribute('aria-busy'));
    const requestIds = (save: ReturnType<typeof vi.fn>) =>
      save.mock.calls.map((call) => (call.at(-1) as { requestId?: string }).requestId);
    const refusal = (status: number, reason: string | null, savedId: string | null = null) =>
      new OrderCaptureApiError(status, ['The server says no.'], reason, savedId);

    beforeEach(() => {
      for (const save of [
        mocks.createOrder,
        mocks.addOrderLine,
        mocks.incrementOrderLine,
        mocks.decrementOrderLine,
        mocks.removeOrderLine,
        mocks.updateOrderLine,
        mocks.updateOrder,
        mocks.getOrder,
      ]) save.mockReset();
    });

    it('AddItem_WhenTappedTwice_SendsTwoIds', async () => {
      await startOrder();
      mocks.addOrderLine.mockResolvedValue(twoLattes());
      await userEvent.click(sizeButton());
      await userEvent.click(sizeButton());
      await waitFor(() => expect(mocks.addOrderLine).toHaveBeenCalledTimes(2));

      const ids = [...requestIds(mocks.createOrder), ...requestIds(mocks.addOrderLine)];
      expect(ids.every(Boolean)).toBe(true);
      expect(new Set(ids).size).toBe(3);
      expect(ids).not.toContain(mocks.createOrder.mock.calls[0]![0].clientGeneratedId);
    });

    it('PlusAndMinus_WhenTappedTwice_SendTwoIds', async () => {
      const three = order([line(latteLine().id, 'Signature Latte', { quantity: 3 })]);
      await startOrder(three);
      mocks.incrementOrderLine.mockResolvedValue(three);
      mocks.decrementOrderLine.mockResolvedValue(three);
      for (const button of [plus, plus, minus, minus]) await userEvent.click(button());
      await waitFor(() => expect(mocks.decrementOrderLine).toHaveBeenCalledTimes(2));

      for (const save of [mocks.incrementOrderLine, mocks.decrementOrderLine]) {
        const [first, second] = requestIds(save);
        expect(first).toBeTruthy();
        expect(second).toBeTruthy();
        expect(second).not.toBe(first);
      }
    });

    it('Change_ThatWaitedTheWholeLimit_ShowsTryAgainAtOnce', async () => {
      const timeout = new NoAnswerError(false, true);
      await startOrder();
      mocks.addOrderLine.mockRejectedValueOnce(timeout).mockResolvedValue(twoLattes());
      await userEvent.click(sizeButton());
      expect(await screen.findByText(NO_CONNECTION)).toBeInTheDocument();
      expect(mocks.addOrderLine).toHaveBeenCalledTimes(1);
      expect(mocks.getOrder).not.toHaveBeenCalled();

      await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
      await waitFor(() => expect(screen.queryByText(NO_CONNECTION)).not.toBeInTheDocument());
      const [first, second] = requestIds(mocks.addOrderLine);
      expect(second).toBe(first);
    });

    it('Edit_ThatWaitedTheWholeLimit_ShowsTryAgainBeforeItReadsTheOrder', async () => {
      const initial = await startOrder();
      mocks.updateOrderLine.mockRejectedValueOnce(new NoAnswerError(false, true));
      const dialog = await openEditWindow();
      await userEvent.click(screen.getByRole('radio', { name: 'Senior' }));
      await userEvent.click(within(dialog).getByRole('button', { name: 'Save line' }));
      expect(await within(dialog).findByText(NO_CONNECTION)).toBeInTheDocument();
      expect(mocks.updateOrderLine).toHaveBeenCalledTimes(1);
      expect(mocks.getOrder).not.toHaveBeenCalled();

      // The order says that the change arrived, so it is not sent again.
      mocks.getOrder.mockResolvedValue(
        order([{ ...initial.lines[0]!, discountKind: LineDiscountKind.SENIOR }]),
      );
      await userEvent.click(within(dialog).getByRole('button', { name: 'Try again' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      expect(mocks.updateOrderLine).toHaveBeenCalledTimes(1);
    });

    it('Name_ThatWaitedTheWholeLimit_IsReportedAtOnce', async () => {
      await startOrder();
      mocks.updateOrder.mockRejectedValue(new NoAnswerError(false, true));
      await userEvent.type(screen.getByLabelText(/^Customer name/), 'Ana');
      await userEvent.tab();
      expect(
        await screen.findByText(
          'The customer name of Order #12 may not be saved. Enter it again.',
        ),
      ).toBeInTheDocument();
      expect(mocks.updateOrder).toHaveBeenCalledTimes(1);
      expect(mocks.getOrder).not.toHaveBeenCalled();
    });

    it('AnotherItem_WhenTheReplyIsLost_IsSentAgainUnchanged', async () => {
      await startOrder();
      mocks.addOrderLine.mockRejectedValueOnce(LOST).mockResolvedValueOnce(twoLattes());
      await userEvent.click(sizeButton());
      expect(await screen.findByRole('button', { name: 'Charge ₱300.00' })).toBeEnabled();
      expect(mocks.addOrderLine).toHaveBeenCalledTimes(2);
      expect(requestIds(mocks.addOrderLine)[0]).toBeTruthy();
      expect(mocks.addOrderLine.mock.calls[1]).toEqual(mocks.addOrderLine.mock.calls[0]);
    });

    it.each([
      ['no reply', LOST],
      ['a gateway error', new OrderCaptureApiError(504, ['Gateway timeout'])],
    ])('FirstItem_After%s_IsSentAgainUnchanged', async (_label, failure) => {
      mocks.createOrder.mockRejectedValueOnce(failure);
      await startOrder();
      expect(mocks.createOrder).toHaveBeenCalledTimes(2);
      expect(mocks.createOrder.mock.calls[1]).toEqual(mocks.createOrder.mock.calls[0]);
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    it('PlusAndMinus_WhenAReplyIsLost_SendTheSameIdAgain', async () => {
      await startOrder();
      mocks.incrementOrderLine.mockRejectedValueOnce(LOST).mockResolvedValueOnce(twoLattes());
      await userEvent.click(plus());
      await waitFor(() => expect(mocks.incrementOrderLine).toHaveBeenCalledTimes(2));
      mocks.decrementOrderLine.mockRejectedValueOnce(LOST).mockResolvedValueOnce(order());
      await userEvent.click(screen.getByRole('button', { name: /^Decrease/ }));
      await waitFor(() => expect(mocks.decrementOrderLine).toHaveBeenCalledTimes(2));

      for (const save of [mocks.incrementOrderLine, mocks.decrementOrderLine]) {
        const [first, second] = requestIds(save);
        expect(first).toBeTruthy();
        expect(second).toBe(first);
      }
    });

    it('Plus_WhenOnlyTheOrderCanBeRead_IsSentOnceMoreToBeCertain', async () => {
      await startOrder();
      mocks.incrementOrderLine
        .mockRejectedValueOnce(LOST)
        .mockRejectedValueOnce(LOST)
        .mockResolvedValueOnce(twoLattes());
      // Read just before the first request arrived.
      mocks.getOrder.mockResolvedValue(order());
      await userEvent.click(plus());
      expect(await screen.findByRole('button', { name: 'Charge ₱300.00' })).toBeEnabled();
      expect(mocks.incrementOrderLine).toHaveBeenCalledTimes(3);
      expect(new Set(requestIds(mocks.incrementOrderLine)).size).toBe(1);
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    it('Plus_WhenNoReplyComesAtAll_WarnsUntilDismissed', async () => {
      await startOrder();
      mocks.incrementOrderLine.mockRejectedValue(LOST);
      mocks.getOrder.mockResolvedValue(twoLattes());
      await userEvent.click(plus());
      expect(await screen.findByRole('button', { name: 'Charge ₱300.00' })).toBeEnabled();
      expect(screen.getByRole('alert')).toHaveTextContent(CHECK_ORDER);

      mocks.addOrderLine.mockResolvedValue(order());
      await userEvent.click(sizeButton());
      await screen.findByRole('button', { name: 'Charge ₱150.00' });
      expect(screen.getByRole('alert')).toHaveTextContent(CHECK_ORDER);
      await userEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    async function pay() {
      mocks.completeOrder.mockResolvedValueOnce(completedOrder());
      await userEvent.click(charge());
      await userEvent.click(screen.getByRole('button', { name: /^Complete/ }));
      await screen.findByRole('dialog', { name: /complete/i });
    }

    it('Payment_ClearsTheWarningsOfTheOrder', async () => {
      await startOrder();
      mocks.incrementOrderLine.mockRejectedValue(LOST);
      mocks.updateOrder.mockRejectedValue(LOST);
      mocks.getOrder.mockResolvedValue(order());
      await userEvent.click(plus());
      await screen.findByText(CHECK_ORDER);
      await userEvent.click(screen.getByRole('button', { name: 'Take-out' }));
      await waitFor(() => expect(screen.getAllByRole('alert')).toHaveLength(2));
      await pay();
      expect(screen.queryByText(/Order #12 may not be saved/)).not.toBeInTheDocument();
      expect(screen.queryByText(CHECK_ORDER)).not.toBeInTheDocument();
    });

    async function loseAChange() {
      await startOrder();
      mocks.incrementOrderLine.mockRejectedValue(LOST);
      mocks.getOrder.mockResolvedValue(order());
      await userEvent.click(plus());
      await screen.findByText(CHECK_ORDER);
    }

    it('Remove_ClearsTheWarningsOfTheOrder', async () => {
      await loseAChange();
      mocks.listParkedOrders.mockResolvedValue([order()]);
      mocks.removeParkedOrder.mockResolvedValue(completedOrder());
      await userEvent.click(screen.getByRole('button', { name: 'Park' }));
      await userEvent.click(await screen.findByRole('button', { name: 'Parked (1)' }));
      expect(screen.getByText(CHECK_ORDER)).toBeInTheDocument();
      await userEvent.click(screen.getByRole('button', { name: 'Remove order #12' }));
      const dialog = screen.getByRole('dialog', { name: 'Remove order #12?' });
      await userEvent.type(within(dialog).getByRole('textbox'), 'Customer left');
      await userEvent.click(within(dialog).getByRole('button', { name: 'Remove order' }));
      await screen.findByText('Order #12 removed.');
      expect(screen.queryByText(CHECK_ORDER)).not.toBeInTheDocument();
    });

    it('NewDay_ClearsTheWarningOfAnOrderFromBefore', async () => {
      await loseAChange();
      changeDay({
        ...mocks.businessDay,
        businessDate: '2026-08-03',
        openedAt: '2026-08-03T00:00:00.000Z',
      });
      await screen.findByText('A new business day is open, so this is a new order.');
      expect(screen.queryByText(CHECK_ORDER)).not.toBeInTheDocument();
    });

    it('FirstItem_WhenNothingWasStored_IsSentOnceMore', async () => {
      mocks.createOrder.mockRejectedValueOnce(LOST).mockRejectedValueOnce(LOST);
      mocks.getOrder.mockRejectedValue(new OrderCaptureApiError(404, ['Order not found']));
      await startOrder();
      expect(mocks.createOrder).toHaveBeenCalledTimes(3);
      expect(new Set(requestIds(mocks.createOrder)).size).toBe(1);
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    it('FirstItem_WhenNoReplyComesAtAll_SaysToTapAgain', async () => {
      renderPage();
      await screen.findByRole('heading', { name: 'Signature Latte' });
      mocks.createOrder.mockRejectedValue(LOST);
      mocks.getOrder.mockRejectedValue(new OrderCaptureApiError(404, ['Order not found']));
      await userEvent.click(sizeButton());
      expect(await screen.findByRole('alert')).toHaveTextContent(
        'We could not confirm that the item was added. Tap it again: it will not be added twice.',
      );
      expect(screen.getByRole('heading', { name: 'New order' })).toBeInTheDocument();

      // The same order ID is what keeps the second tap from starting another.
      mocks.createOrder.mockResolvedValue(order());
      await userEvent.click(sizeButton());
      await screen.findByRole('heading', { name: 'Order #12' });
      const orderIds = mocks.createOrder.mock.calls.map(([input]) => input.clientGeneratedId);
      expect(new Set(orderIds).size).toBe(1);
    });

    const TAP_AGAIN = /Tap it again: it will not be added twice/;
    async function loseTheFirstItem() {
      renderPage();
      await screen.findByRole('heading', { name: 'Signature Latte' });
      mocks.createOrder.mockRejectedValue(LOST);
      mocks.getOrder.mockRejectedValue(new OrderCaptureApiError(404, ['Order not found']));
      await userEvent.click(sizeButton());
      await screen.findByText(TAP_AGAIN);
    }

    const inParked =
      'The item may be saved in a parked order. Check Parked before you add it again.';

    it.each([
      ['AnotherOrder', 'another', true],
      ['ThatVeryOrder', null, false],
    ])('FirstItem_NotConfirmed_ThenOpening%s_WarnsOnlyWhenItIsNotShown', async (_what, id, isWarned) => {
      await loseTheFirstItem();
      const firstId = mocks.createOrder.mock.calls[0]![0].clientGeneratedId;
      const parked = { ...order(), clientGeneratedId: id ?? firstId };
      mocks.listParkedOrders.mockResolvedValue([parked]);
      changeDay({ ...mocks.businessDay, isOpen: false });
      changeDay({ ...mocks.businessDay, isOpen: true });
      mocks.getOrder.mockResolvedValue(parked);
      await userEvent.click(await screen.findByRole('button', { name: 'Parked (1)' }));
      await userEvent.click(screen.getByRole('button', { name: 'Resume order #12' }));
      await screen.findByRole('heading', { name: 'Order #12' });
      expect(screen.queryAllByText(inParked)).toHaveLength(isWarned ? 1 : 0);
      expect(window.sessionStorage).toHaveLength(isWarned ? 1 : 0);
    });

    it('FirstItem_NotConfirmed_KeepsTheReminderWhenTheMessageIsDismissed', async () => {
      await loseTheFirstItem();
      await userEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
      expect(screen.queryByText(TAP_AGAIN)).not.toBeInTheDocument();
      expect(window.sessionStorage).toHaveLength(1);

      mocks.createOrder.mockResolvedValue(order());
      await userEvent.click(sizeButton());
      await screen.findByRole('heading', { name: 'Order #12' });
      await waitFor(() => expect(window.sessionStorage).toHaveLength(0));
    });

    it('FirstItem_DiscardedWhileNotConfirmed_SendsStaffToParked', async () => {
      await loseTheFirstItem();
      const { clientGeneratedId } = mocks.createOrder.mock.calls[0]![0];
      const late = { ...order(), clientGeneratedId };
      mocks.listParkedOrders.mockResolvedValue([late]);
      await userEvent.click(screen.getByRole('button', { name: 'Discard empty order' }));
      expect(screen.getByRole('alert')).toHaveTextContent(inParked);
      expect(screen.queryByText(TAP_AGAIN)).not.toBeInTheDocument();
      expect(screen.queryByText('Empty order discarded.')).not.toBeInTheDocument();

      mocks.getOrder.mockResolvedValue(late);
      await userEvent.click(await screen.findByRole('button', { name: 'Parked (1)' }));
      expect(screen.getByText(inParked)).toBeInTheDocument();
      await userEvent.click(screen.getByRole('button', { name: 'Resume order #12' }));
      await screen.findByRole('heading', { name: 'Order #12' });
      expect(screen.queryByText(inParked)).not.toBeInTheDocument();
    });

    const NEXT_DAY = {
      ...mocks.businessDay,
      businessDate: '2026-08-03',
      openedAt: '2026-08-03T00:00:00.000Z',
    };

    it('NewDay_WhileAFirstItemGetsNoAnswer_ClearsTheMessage', async () => {
      renderPage();
      await screen.findByRole('heading', { name: 'Signature Latte' });
      mocks.createOrder.mockRejectedValue(LOST);
      const read = held<Order>();
      mocks.getOrder.mockReturnValue(read.promise);
      await userEvent.click(sizeButton());
      await waitFor(() => expect(mocks.getOrder).toHaveBeenCalledOnce());
      changeDay(NEXT_DAY);
      read.fail(new OrderCaptureApiError(404, ['Order not found']));
      await waitFor(() => expect(mocks.createOrder).toHaveBeenCalledTimes(3));
      await waitFor(() =>
        expect(screen.getByRole('button', { name: 'Discard empty order' })).toBeEnabled(),
      );
      expect(screen.queryByText(TAP_AGAIN)).not.toBeInTheDocument();
    });

    const second = () => ({
      ...order(),
      id: 'second',
      clientGeneratedId: 'second',
      dayOrderNumber: 13,
    });
    const CHECK_SECOND = CHECK_ORDER.replace('12', '13');

    /** Leaves both orders parked, each with a change that got no answer. */
    async function parkTwoUnconfirmed() {
      mocks.incrementOrderLine.mockRejectedValue(LOST);
      mocks.listParkedOrders.mockResolvedValue([order(), second()]);
      for (const next of [order(), second()]) {
        mocks.createOrder.mockResolvedValueOnce(next);
        mocks.getOrder.mockResolvedValue(next);
        await userEvent.click(sizeButton());
        await screen.findByRole('heading', { name: `Order #${next.dayOrderNumber}` });
        await userEvent.click(plus());
        await screen.findByText(new RegExp(`change to Order #${next.dayOrderNumber}`));
        await userEvent.click(screen.getByRole('button', { name: 'Park' }));
        await screen.findByRole('button', { name: 'Parked (2)' });
      }
    }

    it('Warnings_OfTwoOrders_AreBothShown', async () => {
      renderPage();
      await screen.findByRole('heading', { name: 'Signature Latte' });
      await parkTwoUnconfirmed();
      expect(screen.getAllByRole('alert').map((alert) => alert.textContent)).toEqual([
        CHECK_ORDER,
        CHECK_SECOND,
      ]);

      await userEvent.click(screen.getAllByRole('button', { name: 'Dismiss' })[0]!);
      expect(screen.getByRole('alert')).toHaveTextContent(CHECK_SECOND);
    });

    it.each([
      ['Paid', () => mocks.getOrder.mockResolvedValue({
        ...second(),
        status: OrderStatus.COMPLETED,
      })],
      ['Gone', () => mocks.getOrder.mockRejectedValue(new OrderCaptureApiError(404, ['No']))],
    ])('Resume_OfAnOrderThatIs%s_ClearsOnlyItsWarning', async (_state, answer) => {
      renderPage();
      await screen.findByRole('heading', { name: 'Signature Latte' });
      await parkTwoUnconfirmed();
      answer();
      await userEvent.click(screen.getByRole('button', { name: 'Parked (2)' }));
      await userEvent.click(screen.getByRole('button', { name: 'Resume order #13' }));
      await waitFor(() => expect(screen.queryByText(CHECK_SECOND)).not.toBeInTheDocument());
      expect(screen.getByText(CHECK_ORDER)).toBeInTheDocument();
    });

    it('NewDay_ClearsTheWarningsOfTheOldDay', async () => {
      renderPage();
      await screen.findByRole('heading', { name: 'Signature Latte' });
      await parkTwoUnconfirmed();
      changeDay(NEXT_DAY);
      await screen.findByRole('heading', { name: 'Signature Latte' });
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    it('LeavingThePage_IsQuestionedOnlyWhileAChangeIsUnknown', async () => {
      const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
      const leave = () => fireEvent.click(screen.getByRole('link', { name: 'Cash & Expenses' }));
      await startOrder();
      leave();
      expect(confirm).not.toHaveBeenCalled();

      mocks.incrementOrderLine.mockRejectedValue(LOST);
      mocks.getOrder.mockRejectedValue(LOST);
      await userEvent.click(plus());
      await screen.findByRole('alert');
      leave();
      expect(confirm).toHaveBeenCalledExactlyOnceWith(
        expect.stringMatching(/may not be saved yet.*Leave this page\?$/),
      );

      mocks.incrementOrderLine.mockResolvedValue(twoLattes());
      await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
      await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
      await everythingIsSaved();
      leave();
      expect(confirm).toHaveBeenCalledTimes(1);
      confirm.mockRestore();
    });

    const ORDER_MARK = 'ucm.unconfirmed-save.v1.order';

    it('ReopenedPage_AfterAChangeWithoutAnAnswer_SaysSoUntilDismissed', async () => {
      const text =
        'Your last change to an order may not be saved. Open the order from Parked and check the items before you take payment.';
      await startOrder();
      expect(window.sessionStorage).toHaveLength(0);
      mocks.incrementOrderLine.mockRejectedValue(LOST);
      mocks.getOrder.mockRejectedValue(LOST);
      await userEvent.click(plus());
      await screen.findByText(NO_CONNECTION);
      expect({ ...window.sessionStorage }).toEqual({
        [ORDER_MARK]: `order ${mocks.businessDay.openedAt}`,
      });

      view.unmount();
      renderPage();
      expect(await screen.findByRole('alert')).toHaveTextContent(text);
      await userEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(window.sessionStorage).toHaveLength(0);
    });

    it('ReopenedPage_OnTheNextDay_SaysNothingAboutTheOldOrder', async () => {
      await startOrder();
      mocks.incrementOrderLine.mockRejectedValue(LOST);
      mocks.getOrder.mockRejectedValue(LOST);
      await userEvent.click(plus());
      await screen.findByText(NO_CONNECTION);
      view.unmount();
      mocks.businessDay = NEXT_DAY;
      renderPage();
      await screen.findByRole('heading', { name: 'Signature Latte' });
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(window.sessionStorage).toHaveLength(0);
    });

    it.each([
      ['AfterADismissedWarning', async () => {
        mocks.incrementOrderLine.mockRejectedValue(LOST);
        mocks.getOrder.mockResolvedValue(order());
        await userEvent.click(plus());
        await screen.findByText(CHECK_ORDER);
        expect(window.sessionStorage).toHaveLength(1);
        await userEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
      }],
      ['AfterASavedChange', async () => {
        mocks.incrementOrderLine.mockResolvedValue(twoLattes());
        await userEvent.click(plus());
        await screen.findByRole('button', { name: 'Charge ₱300.00' });
        await everythingIsSaved();
      }],
    ])('ReopenedPage_%s_SaysNothing', async (_when, change) => {
      await startOrder();
      await change();
      expect(window.sessionStorage).toHaveLength(0);
    });

    it('LeavingThePage_WhileATapIsSent_IsQuestioned', async () => {
      const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
      const leave = () => fireEvent.click(screen.getByRole('link', { name: 'Cash & Expenses' }));
      await startOrder();
      const tap = held<Order>();
      mocks.incrementOrderLine.mockReturnValueOnce(tap.promise);
      await userEvent.click(plus());
      leave();
      expect(confirm).toHaveBeenCalledOnce();

      tap.release(twoLattes());
      await screen.findByRole('button', { name: 'Charge ₱300.00' });
      await everythingIsSaved();
      leave();
      const unload = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(unload);
      expect(confirm).toHaveBeenCalledOnce();
      expect(unload.defaultPrevented).toBe(false);
      confirm.mockRestore();
    });

    it('SignOut_WhileAChangeIsUnknown_IsQuestioned', async () => {
      const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
      await startOrder();
      mocks.incrementOrderLine.mockRejectedValue(LOST);
      mocks.getOrder.mockRejectedValue(LOST);
      await userEvent.click(plus());
      await screen.findByText(NO_CONNECTION);
      await signOut();
      expect(confirm).toHaveBeenCalledExactlyOnceWith(
        expect.stringMatching(/^A change to an order may not be saved\..*Sign out\?$/),
      );
      expect(mocks.logout).not.toHaveBeenCalled();
      expect(screen.getByText(NO_CONNECTION)).toBeInTheDocument();
      confirm.mockRestore();
    });

    it('SignOut_WithAnOpenWarning_IsQuestioned', async () => {
      const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
      await startOrder();
      mocks.incrementOrderLine.mockRejectedValue(LOST);
      mocks.getOrder.mockResolvedValue(order());
      await userEvent.click(plus());
      await screen.findByText(CHECK_ORDER);
      await everythingIsSaved();
      await signOut();
      expect(confirm).toHaveBeenCalledExactlyOnceWith(
        expect.stringMatching(/^A change to an order may not be saved\..*Sign out\?$/),
      );
      expect(mocks.logout).not.toHaveBeenCalled();
      confirm.mockRestore();
    });

    it('SignOut_WhileATapIsSent_NamesTheOpenReminders', async () => {
      const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
      window.sessionStorage.setItem('ucm.unconfirmed-save.v1.cash', 'entry');
      await startOrder();
      const tap = held<Order>();
      mocks.incrementOrderLine.mockReturnValueOnce(tap.promise);
      await userEvent.click(plus());
      await signOut();
      expect(confirm).toHaveBeenCalledExactlyOnceWith(
        expect.stringMatching(/A cash entry may not be saved\..*Sign out\?$/),
      );
      expect(mocks.logout).not.toHaveBeenCalled();
      tap.release(twoLattes());
      await everythingIsSaved();
      confirm.mockRestore();
    });

    it('SignOut_WhenEverythingIsSaved_IsNotQuestioned', async () => {
      const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
      await startOrder();
      await signOut();
      expect(mocks.logout).toHaveBeenCalledOnce();
      expect(confirm).not.toHaveBeenCalled();
      confirm.mockRestore();
    });

    it('NoConnection_BlocksTheOrderUntilTryAgainWorks', async () => {
      await startOrder();
      mocks.incrementOrderLine.mockRejectedValue(LOST);
      mocks.getOrder.mockRejectedValue(LOST);
      await userEvent.click(plus());

      expect(await screen.findByRole('alert')).toHaveTextContent(NO_CONNECTION);
      expect(sizeButton()).toBeDisabled();
      expect(plus()).toBeDisabled();
      await userEvent.click(charge());
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

      // The message goes and comes back, so a second failure is noticed.
      const repeat = held<Order>();
      mocks.incrementOrderLine.mockReturnValueOnce(repeat.promise);
      await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(screen.getByText('Trying again…')).toBeInTheDocument();
      expect(mocks.incrementOrderLine).toHaveBeenCalledTimes(3);
      repeat.fail(LOST);
      expect(await screen.findByRole('alert')).toHaveTextContent(NO_CONNECTION);

      mocks.incrementOrderLine.mockResolvedValue(twoLattes());
      await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
      expect(await screen.findByRole('button', { name: 'Charge ₱300.00' })).toBeEnabled();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(sizeButton()).toBeEnabled();
      expect(new Set(requestIds(mocks.incrementOrderLine)).size).toBe(1);
    });

    it('FirstItem_WhenTheOrderHadStarted_ShowsWhatIsInIt', async () => {
      renderPage();
      await screen.findByRole('heading', { name: 'Signature Latte' });
      mocks.createOrder.mockRejectedValue(
        refusal(409, 'ALREADY_SAVED_DIFFERENTLY', order().id),
      );
      mocks.getOrder.mockResolvedValue(order());
      await userEvent.click(sizeButton());
      expect(await screen.findByRole('heading', { name: 'Order #12' })).toBeInTheDocument();
      expect(screen.getByRole('alert')).toHaveTextContent(
        'This order was already started. It has: 1 × Signature Latte, M. Your last tap was not added. Tap the item again if you need it.',
      );
    });

    it('AnyChange_WhenTheOrderWasRemoved_StartsAgain', async () => {
      await startOrder();
      mocks.addOrderLine.mockRejectedValue(refusal(409, 'SAVED_ENTRY_REMOVED'));
      await userEvent.click(sizeButton());
      expect(await screen.findByRole('heading', { name: 'New order' })).toBeInTheDocument();
      expect(screen.getByRole('alert')).toHaveTextContent(
        'This order was removed. Start a new order.',
      );

      mocks.createOrder.mockResolvedValue(order());
      await userEvent.click(sizeButton());
      await screen.findByRole('heading', { name: 'Order #12' });
      const [first, second] = mocks.createOrder.mock.calls.map(([input]) => input);
      expect(second.clientGeneratedId).not.toBe(first.clientGeneratedId);
    });

    it('Plus_WhenTheOrderIsGone_StartsAgain', async () => {
      await startOrder();
      const notFound = new OrderCaptureApiError(404, ['Order not found']);
      mocks.incrementOrderLine.mockRejectedValue(notFound);
      mocks.getOrder.mockRejectedValue(notFound);
      await userEvent.click(plus());
      expect(await screen.findByRole('heading', { name: 'New order' })).toBeInTheDocument();
      expect(screen.getByRole('alert')).toHaveTextContent(
        'This order was removed. Start a new order.',
      );
    });

    it('RepeatedTap_WhenAnotherTillWasPaid_ShowsTheOrderAsPaid', async () => {
      await startOrder();
      mocks.incrementOrderLine
        .mockRejectedValueOnce(LOST)
        .mockResolvedValueOnce(completedOrder());
      await userEvent.click(plus());
      expect(await screen.findByRole('alert')).toHaveTextContent(
        'Order #12 was already charged. Do not collect payment for it again.',
      );
      expect(screen.queryByRole('button', { name: /^Charge/ })).not.toBeInTheDocument();
    });

    it('RemoveLine_WhenTheReplyIsLost_TreatsAMissingLineAsRemoved', async () => {
      const both = order([
        latteLine(),
        line('30000000-0000-4000-8000-000000000002', 'Mocha'),
      ]);
      await startOrder(both);
      mocks.removeOrderLine
        .mockRejectedValueOnce(LOST)
        .mockRejectedValueOnce(new OrderCaptureApiError(404, ['Order line not found']));
      mocks.getOrder.mockResolvedValue(order());
      const dialog = await openEditWindow('Mocha');
      await userEvent.click(within(dialog).getByRole('button', { name: 'Remove Mocha' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      expect(screen.getByRole('button', { name: 'Charge ₱150.00' })).toBeEnabled();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    it('OrderType_WhenEveryReplyIsLost_ShowsWhatIsStored', async () => {
      await startOrder();
      mocks.updateOrder.mockRejectedValue(LOST);
      mocks.getOrder.mockResolvedValue(order());
      const takeOut = screen.getByRole('button', { name: 'Take-out' });
      await userEvent.click(takeOut);
      expect(await screen.findByRole('alert')).toHaveTextContent(
        'The order type of Order #12 may not be saved. Choose it again.',
      );
      expect(takeOut).toHaveAttribute('aria-pressed', 'false');
      expect(mocks.updateOrder).toHaveBeenCalledTimes(2);

      // It arrived after all, so the next tap only has to look.
      mocks.getOrder.mockResolvedValue({ ...order(), serviceType: ServiceType.TAKE_OUT });
      await userEvent.click(takeOut);
      await waitFor(() => expect(takeOut).toHaveAttribute('aria-pressed', 'true'));
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(mocks.updateOrder).toHaveBeenCalledTimes(2);
    });

    describe('when another till may have changed the same value', () => {
      const setLine = (overrides: Partial<LineItem>) =>
        order([line(latteLine().id, 'Signature Latte', overrides)]);
      const senior = { discountKind: LineDiscountKind.SENIOR };
      const nameField = () => screen.getByRole('textbox', { name: /Customer name/ });
      const sentChoices = () => mocks.updateOrderLine.mock.calls.map((call) => call[2]);

      async function saveLine(choose: (dialog: HTMLElement) => Promise<void>) {
        const dialog = screen.queryByRole('dialog') ?? (await openEditWindow());
        await choose(dialog);
        await userEvent.click(within(dialog).getByRole('button', { name: 'Save line' }));
      }
      const chooseDiscount = (name: string) => (dialog: HTMLElement) =>
        userEvent.click(within(dialog).getByRole('radio', { name }));
      const typeNote = (dialog: HTMLElement) =>
        userEvent.type(within(dialog).getByLabelText(/Preparation note/), 'Extra hot');

      it('EditItem_WhenTheOrderHasTheChange_CountsAsSaved', async () => {
        await startOrder();
        mocks.updateOrderLine.mockRejectedValue(LOST);
        mocks.getOrder.mockResolvedValue(setLine(senior));
        await saveLine(chooseDiscount('Senior'));
        await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
        expect(mocks.updateOrderLine).toHaveBeenCalledOnce();
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      });

      it('EditItem_WhenAnotherTillChangedIt_IsNotSentAgain', async () => {
        await startOrder();
        mocks.updateOrderLine.mockRejectedValueOnce(LOST);
        mocks.getOrder.mockResolvedValue(setLine({
          discountKind: LineDiscountKind.PWD,
          discountCents: cents(3_000),
        }));
        await saveLine(chooseDiscount('Senior'));
        await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
        expect(mocks.updateOrderLine).toHaveBeenCalledOnce();
        expect(screen.getByRole('alert')).toHaveTextContent(
          'Another till changed the same item in Order #12, so your change may not be saved. Check the items before you take payment.',
        );
        expect(screen.getByRole('button', { name: 'Charge ₱120.00' })).toBeEnabled();
      });

      it('EditItem_SavedAgain_KeepsTheDiscountOfAnotherTill', async () => {
        await startOrder();
        mocks.updateOrderLine.mockRejectedValueOnce(LOST).mockRejectedValueOnce(LOST);
        mocks.getOrder.mockResolvedValue(setLine(senior));
        await saveLine(typeNote);
        await screen.findByText(/Tap Save line again/);

        mocks.updateOrderLine.mockResolvedValue(setLine(senior));
        await saveLine(async () => undefined);
        await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
        expect(sentChoices()).toEqual(Array(3).fill({ preferenceNote: 'Extra hot' }));
      });

      it('EditItem_SavedAgain_LooksAtTheOrderFirst', async () => {
        await startOrder();
        mocks.updateOrderLine.mockRejectedValue(LOST);
        mocks.getOrder.mockResolvedValue(order());
        await saveLine(chooseDiscount('Senior'));
        await screen.findByText(/Tap Save line again/);

        mocks.getOrder.mockResolvedValue(setLine({ discountKind: LineDiscountKind.PWD }));
        await saveLine(async () => undefined);
        await screen.findByText(/Another till changed the same item/);
        expect(mocks.updateOrderLine).toHaveBeenCalledTimes(2);
      });

      it('EditItem_ChangedAfterNoAnswer_ReplacesItsOwnFirstTry', async () => {
        await startOrder();
        mocks.updateOrderLine.mockRejectedValue(LOST);
        mocks.getOrder.mockResolvedValue(order());
        await saveLine(chooseDiscount('Senior'));
        await screen.findByText(/Tap Save line again/);

        // The first try arrived late. Staff want no discount now.
        mocks.getOrder.mockResolvedValue(setLine(senior));
        mocks.updateOrderLine.mockResolvedValue(order());
        await saveLine(chooseDiscount('None'));
        await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
        expect(sentChoices().at(-1)).toEqual({ discountKind: LineDiscountKind.NONE });
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      });

      it('EditItem_ChangedBackAfterNoAnswer_IsSentThoughTheOrderHasIt', async () => {
        await startOrder();
        mocks.updateOrderLine.mockRejectedValue(LOST);
        mocks.getOrder.mockResolvedValue(order());
        await saveLine(chooseDiscount('Senior'));
        await screen.findByText(/Tap Save line again/);

        // The order still has no discount, but the first try can arrive later.
        await saveLine(chooseDiscount('None'));
        await waitFor(() => expect(mocks.updateOrderLine).toHaveBeenCalledTimes(3));
        await screen.findByText(/Tap Save line again/);

        mocks.updateOrderLine.mockResolvedValue(order());
        await saveLine(async () => undefined);
        await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
        expect(sentChoices().slice(2)).toEqual(
          Array(2).fill({ discountKind: LineDiscountKind.NONE }),
        );
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      });

      it('CustomerName_ChangedBackAfterNoAnswer_IsSentThoughTheOrderHasIt', async () => {
        await startOrder({ ...order(), customerName: 'Rosa' });
        mocks.updateOrder.mockRejectedValue(LOST);
        mocks.getOrder.mockResolvedValue({ ...order(), customerName: 'Rosa' });
        const enter = async (name: string) => {
          await userEvent.clear(nameField());
          await userEvent.type(nameField(), name);
          await userEvent.tab();
        };
        await enter('Mina');
        await screen.findByText(/The customer name of Order #12 may not be saved/);

        mocks.updateOrder.mockResolvedValue({ ...order(), customerName: 'Rosa' });
        await enter('Rosa');
        await waitFor(() => expect(mocks.updateOrder).toHaveBeenCalledTimes(3));
        expect(mocks.updateOrder).toHaveBeenLastCalledWith(
          order().clientGeneratedId,
          { customerName: 'Rosa' },
        );
      });

      it('CustomerName_WhenTheOrderHasIt_CountsAsSaved', async () => {
        await startOrder();
        mocks.updateOrder.mockRejectedValue(LOST);
        mocks.getOrder.mockResolvedValue({ ...order(), customerName: 'Mina' });
        await userEvent.type(nameField(), 'Mina');
        await userEvent.tab();
        await waitFor(() => expect(mocks.getOrder).toHaveBeenCalledOnce());
        await waitFor(() => expect(nameField()).toHaveValue('Mina'));
        expect(mocks.updateOrder).toHaveBeenCalledOnce();
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      });

      it('CustomerName_WhenAnotherTillChangedIt_ShowsThatName', async () => {
        await startOrder();
        mocks.updateOrder.mockRejectedValue(LOST);
        mocks.getOrder.mockResolvedValue({ ...order(), customerName: 'Rosa' });
        await userEvent.type(nameField(), 'Mina');
        await userEvent.tab();
        expect(await screen.findByRole('alert')).toHaveTextContent(
          'Another till changed the customer name of Order #12. Check it.',
        );
        expect(nameField()).toHaveValue('Rosa');
        await userEvent.click(nameField());
        await userEvent.tab();
        expect(mocks.updateOrder).toHaveBeenCalledOnce();
      });

      it('CustomerName_TypedAgain_ClearsTheMessageOnlyWhenItIsStored', async () => {
        await startOrder();
        mocks.updateOrder.mockRejectedValue(LOST);
        mocks.getOrder.mockResolvedValue(order());
        await userEvent.type(nameField(), 'Mina');
        await userEvent.tab();
        const text = /The customer name of Order #12 may not be saved/;
        await screen.findByText(text);
        const enterAgain = async () => {
          await userEvent.click(nameField());
          await userEvent.tab();
        };

        mocks.getOrder.mockRejectedValue(LOST);
        await enterAgain();
        await waitFor(() => expect(mocks.getOrder).toHaveBeenCalledTimes(3));
        expect(await screen.findByText(text)).toBeInTheDocument();

        mocks.getOrder.mockResolvedValue({ ...order(), customerName: 'Mina' });
        await enterAgain();
        await waitFor(() => expect(mocks.getOrder).toHaveBeenCalledTimes(4));
        await waitFor(() => expect(screen.queryByText(text)).not.toBeInTheDocument());
        expect(mocks.updateOrder).toHaveBeenCalledTimes(2);
      });

      it('CustomerName_WhenALaterAnswerHasIt_ClearsTheMessage', async () => {
        await startOrder();
        mocks.updateOrder.mockRejectedValue(LOST);
        mocks.getOrder.mockRejectedValue(LOST);
        const item = held<Order>();
        mocks.addOrderLine.mockReturnValue(item.promise);
        await userEvent.type(nameField(), 'Mina');
        // The tap takes the focus, so the name is sent before the item.
        await userEvent.click(sizeButton());
        await screen.findByText(/The customer name of Order #12 may not be saved/);
        item.release({ ...twoLattes(), customerName: 'Mina' });
        await screen.findByRole('button', { name: 'Charge ₱300.00' });
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      });
    });

    it('CustomerName_WithoutAConnection_DoesNotBlockTheOrder', async () => {
      await startOrder();
      mocks.updateOrder.mockRejectedValue(LOST);
      mocks.getOrder.mockRejectedValue(LOST);
      const name = screen.getByRole('textbox', { name: /Customer name/ });
      await userEvent.type(name, 'Mina');
      await userEvent.tab();
      expect(await screen.findByRole('alert')).toHaveTextContent(
        'The customer name of Order #12 may not be saved. Enter it again.',
      );
      expect(name).toHaveValue('Mina');
      expect(charge()).toBeEnabled();
      expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();

      mocks.getOrder.mockResolvedValue(order());
      mocks.updateOrder.mockResolvedValue({ ...order(), customerName: 'Mina' });
      await userEvent.click(name);
      await userEvent.tab();
      await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
      expect(mocks.updateOrder).toHaveBeenLastCalledWith(expect.any(String), {
        customerName: 'Mina',
      });
    });

    it('EditItem_WhenOneReplyIsLost_IsSentAgainUnchanged', async () => {
      await startOrder();
      mocks.updateOrderLine.mockRejectedValueOnce(LOST).mockResolvedValueOnce(order());
      mocks.getOrder.mockResolvedValue(order());
      const dialog = await openEditWindow();
      await userEvent.type(screen.getByLabelText(/Preparation note/), 'Extra hot');
      await userEvent.click(within(dialog).getByRole('button', { name: 'Save line' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      const [first, second] = mocks.updateOrderLine.mock.calls;
      expect(mocks.updateOrderLine).toHaveBeenCalledTimes(2);
      expect(second).toEqual(first);
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    it('EditItem_WhenEveryReplyIsLost_KeepsEditsAndSaysSo', async () => {
      await startOrder();
      mocks.updateOrderLine.mockRejectedValue(LOST);
      mocks.getOrder.mockResolvedValue(order());
      const dialog = await openEditWindow();
      await userEvent.type(screen.getByLabelText(/Preparation note/), 'Extra hot');
      await userEvent.click(within(dialog).getByRole('radio', { name: 'PWD' }));
      await userEvent.click(within(dialog).getByRole('button', { name: 'Save line' }));
      expect(await within(dialog).findByRole('alert')).toHaveTextContent(
        'We could not confirm that this change was saved. Tap Save line again: it will not be saved twice.',
      );
      expect(screen.getAllByRole('alert')).toHaveLength(1);
      expect(screen.getByLabelText(/Preparation note/)).toHaveValue('Extra hot');
      expect(within(dialog).getByRole('radio', { name: 'PWD' })).toBeChecked();

      // The discount can still arrive, so closing the window keeps a warning.
      await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
      expect(screen.getByRole('alert')).toHaveTextContent(CHECK_ORDER);
    });

    it('RemoveLine_WhenEveryReplyIsLost_NamesItsOwnButton', async () => {
      await startOrder();
      mocks.removeOrderLine.mockRejectedValue(LOST);
      mocks.getOrder.mockResolvedValue(order());
      const dialog = await openEditWindow();
      await userEvent.click(within(dialog).getByRole('button', { name: /^Remove/ }));
      expect(await within(dialog).findByRole('alert')).toHaveTextContent(
        'We could not confirm that this item was removed. Tap Remove again.',
      );
    });

    it('EditItem_WithoutAConnection_OffersTryAgainInTheWindow', async () => {
      await startOrder();
      mocks.updateOrderLine.mockRejectedValue(LOST);
      mocks.getOrder.mockRejectedValue(LOST);
      const dialog = await openEditWindow();
      await userEvent.click(within(dialog).getByRole('radio', { name: 'Senior' }));
      await userEvent.click(within(dialog).getByRole('button', { name: 'Save line' }));
      expect(await within(dialog).findByRole('alert')).toHaveTextContent(NO_CONNECTION);
      expect(screen.getAllByRole('alert')).toHaveLength(1);
      expect(within(dialog).getByRole('radio', { name: 'Senior' })).toBeChecked();

      mocks.updateOrderLine.mockResolvedValue(order());
      mocks.getOrder.mockResolvedValue(order());
      await userEvent.click(within(dialog).getByRole('button', { name: 'Try again' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });
  });

  describe('sent here from Close Day to take payment', () => {
    function arriveFor(resumeOrderId: string, isFromCloseDay = true) {
      view = render(
        <MemoryRouter initialEntries={[{ pathname: '/pos/order', state: { resumeOrderId, isFromCloseDay } }]}>
          <MaybePaidOrdersProvider>
            <TakeOrderPage />
          </MaybePaidOrdersProvider>
          <ShowState />
        </MemoryRouter>,
      );
    }
    const ShowState = () => <output data-testid="state">{JSON.stringify(useLocation().state)}</output>;

    it('TakePayment_ForAParkedOrder_OpensItOnce', async () => {
      mocks.listParkedOrders.mockResolvedValue([order()]);
      mocks.getOrder.mockResolvedValue(order());
      arriveFor(order().clientGeneratedId);
      expect(await screen.findByRole('heading', { name: 'Order #12' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Charge ₱150.00' })).toBeEnabled();
      expect(mocks.getOrder).toHaveBeenCalledOnce();
      // A reload must not open it again.
      await waitFor(() => expect(screen.getByTestId('state')).toHaveTextContent('null'));
    });

    it.each([true, false])('TakePayment_WhenPaid_LeadsBackToCloseDay (%s)', async (isFromCloseDay) => {
      mocks.listParkedOrders.mockResolvedValue([order()]);
      mocks.getOrder.mockResolvedValue(order());
      mocks.completeOrder.mockResolvedValueOnce(completedOrder());
      arriveFor(order().clientGeneratedId, isFromCloseDay);
      await userEvent.click(await screen.findByRole('button', { name: 'Charge ₱150.00' }));
      await userEvent.click(screen.getByRole('button', { name: /^Complete/ }));
      const dialog = await screen.findByRole('dialog', { name: 'Order #12 completed' });
      const back = within(dialog).queryByRole('link', { name: 'Back to Close Day' });
      if (isFromCloseDay) expect(back).toHaveAttribute('href', '/pos/close');
      else expect(back).toBeNull();
    });

    it('TakePayment_ForAnOrderPaidSince_SaysSo', async () => {
      mocks.listParkedOrders.mockResolvedValue([]);
      arriveFor(order().clientGeneratedId);
      expect(await screen.findByText(/That order is not parked any more/)).toBeInTheDocument();
      expect(mocks.getOrder).not.toHaveBeenCalled();
    });
  });

  describe('removing an unpaid order', () => {
    async function removeParked() {
      mocks.listParkedOrders.mockResolvedValueOnce([order()]);
      renderPage();
      await userEvent.click(await screen.findByRole('button', { name: 'Parked (1)' }));
      await userEvent.click(screen.getByRole('button', { name: 'Remove order #12' }));
      const dialog = screen.getByRole('dialog', { name: 'Remove order #12?' });
      await userEvent.type(within(dialog).getByRole('textbox'), 'Customer left');
      await userEvent.click(within(dialog).getByRole('button', { name: 'Remove order' }));
    }

    it('Remove_FromTheParkedWindow_TakesTheOrderOffTheList', async () => {
      mocks.removeParkedOrder.mockResolvedValue(completedOrder());
      mocks.listParkedOrders.mockRejectedValue(new TypeError('Failed to fetch'));
      await removeParked();
      expect(await screen.findByText('Order #12 removed.')).toBeInTheDocument();
      expect(screen.getByText('No parked orders.')).toBeInTheDocument();
      expect(screen.getByRole('dialog', { name: 'Parked orders' })).toContainElement(
        document.activeElement as HTMLElement,
      );
      expect(mocks.removeParkedOrder).toHaveBeenCalledWith(
        order().clientGeneratedId,
        expect.objectContaining({ deviceId: 'test-device', voidReason: 'Customer left' }),
      );
    });

    it('Remove_WhenAnotherTillWasFirst_SaysWhyAndLoadsTheListAgain', async () => {
      mocks.removeParkedOrder.mockRejectedValue(
        new OrderCaptureApiError(409, ['This order is already paid, so it cannot be removed.']),
      );
      const other = { ...order(), id: 'other-id', dayOrderNumber: 14 };
      mocks.listParkedOrders.mockResolvedValue([other]);
      await removeParked();
      expect(await screen.findByText(/already paid, so it cannot be removed/)).toBeInTheDocument();
      expect(await screen.findByRole('button', { name: 'Resume order #14' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Resume order #12' })).not.toBeInTheDocument();
    });
  });

  describe('when the business day changes on another tablet', () => {
    const CLOSED = /The business day has been closed/;
    const nextDay = {
      ...mocks.businessDay,
      businessDate: '2026-08-03',
      openedAt: '2026-08-03T00:00:00.000Z',
    };

    it('DayClosed_WithTheChangeDueShowing_KeepsIt', async () => {
      await startOrder();
      mocks.completeOrder.mockResolvedValue(
        completedOrder({ cashReceivedCents: cents(20_000) }),
      );
      await userEvent.click(screen.getByRole('button', { name: 'Charge ₱150.00' }));
      await userEvent.click(screen.getByRole('button', { name: 'Complete cash payment' }));
      const dialog = await screen.findByRole('dialog', { name: 'Order #12 completed' });

      changeDay(NO_OPEN_DAY);
      expect(within(dialog).getByText('Change due')).toBeInTheDocument();
      expect(within(dialog).getByText('₱50.00')).toBeInTheDocument();
      expect(screen.getByText(CLOSED)).toBeInTheDocument();

      await userEvent.click(within(dialog).getByRole('button', { name: 'Start new order' }));
      expect(
        await screen.findByRole('heading', { name: 'No business day is open' }),
      ).toBeInTheDocument();
    });

    it('DayClosed_WhileAPaymentSaves_StillShowsTheResult', async () => {
      await startOrder();
      const paid = held<Order>();
      mocks.completeOrder.mockReturnValueOnce(paid.promise);
      await userEvent.click(screen.getByRole('button', { name: 'Charge ₱150.00' }));
      await userEvent.click(screen.getByRole('button', { name: 'Complete cash payment' }));

      changeDay(NO_OPEN_DAY);
      expect(screen.getByRole('dialog', { name: /Amount due/ })).toBeInTheDocument();
      paid.release(completedOrder());
      expect(
        await screen.findByRole('dialog', { name: 'Order #12 completed' }),
      ).toBeInTheDocument();
    });

    it('DayClosed_WithAnUnpaidOrder_BlocksChangesButNotPark', async () => {
      const initial = await startOrder();
      changeDay(NO_OPEN_DAY);

      expect(
        screen.getByText(
          'The business day has been closed. Check order #12 in Order History before you enter it again: it may already be paid.',
        ),
      ).toBeInTheDocument();
      expect(sizeButton()).toBeDisabled();
      expect(
        screen.getByRole('button', { name: 'Increase Signature Latte quantity' }),
      ).toBeDisabled();
      expect(screen.getByRole('textbox', { name: /Customer name/ })).toBeDisabled();
      expect(screen.getByRole('button', { name: 'Take-out' })).toBeDisabled();
      expect(screen.getByRole('button', { name: 'Charge ₱150.00' })).toBeDisabled();

      mocks.listParkedOrders.mockResolvedValue([initial]);
      await userEvent.click(screen.getByRole('button', { name: 'Park' }));
      expect(
        await screen.findByRole('heading', { name: 'No business day is open' }),
      ).toBeInTheDocument();
    });

    it('DayClosed_WithTheParkedWindowOpen_KeepsItButOpensNoOrder', async () => {
      mocks.listParkedOrders.mockResolvedValue([order()]);
      renderPage();
      await userEvent.click(await screen.findByRole('button', { name: 'Parked (1)' }));
      changeDay(NO_OPEN_DAY);
      await userEvent.click(screen.getByRole('button', { name: 'Resume order #12' }));
      expect(screen.getByRole('alert')).toHaveTextContent(
        'The business day has been closed. Check order #12 in Order History before you enter it again: it may already be paid.',
      );
      expect(mocks.getOrder).not.toHaveBeenCalled();
    });

    it('DayClosed_ThenOpenedAgain_KeepsTheOrder', async () => {
      await startOrder();
      const sameDay = mocks.businessDay;
      changeDay(NO_OPEN_DAY);
      changeDay({ ...sameDay });
      expect(screen.getByRole('heading', { name: 'Order #12' })).toBeInTheDocument();
      expect(screen.queryByText(CLOSED)).not.toBeInTheDocument();
      await waitFor(() => expect(sizeButton()).toBeEnabled());
    });

    /** The order was started after the new day opened, before this page knew. */
    const orderOfTheNextDay = (overrides: Partial<Order> = {}) => ({
      ...order(),
      recordedAt: '2026-08-02T20:30:00.000-04:00',
      ...overrides,
    });

    describe('when an earlier day is open again', () => {
      const LATER_DAY = '60000000-0000-4000-8000-000000000001';
      const later = { ...mocks.businessDay, id: LATER_DAY };
      const again = (reopeningId: string) => ({
        ...mocks.businessDay,
        id: 'earlier-day',
        businessDate: '2026-08-01',
        openedAt: '2026-08-01T00:00:00.000Z',
        reopening: {
          id: reopeningId,
          reopenedByName: 'Ana',
          reason: 'Late expense',
          reopenedAt: '2026-08-02T05:00:00.000Z',
        },
      });
      const CHECK_FIRST =
        'An earlier business day is open again, so this is a new order. Check order #12 in Order History before you enter it again: it may already be paid.';

      it.each([
        ['AfterTheLaterDay', later],
        ['OnATillThatHadItOpenBefore', again('first')],
      ])('Reopened_%s_TakesTheOrderOfTheLaterDayOff', async (_when, before) => {
        mocks.businessDay = before;
        await startOrder();
        changeDay(again('second'));
        expect(await screen.findByRole('heading', { name: 'New order' })).toBeInTheDocument();
        expect(screen.getByRole('alert')).toHaveTextContent(CHECK_FIRST);
        expect(screen.queryByText(/A new business day is open/)).not.toBeInTheDocument();
      });

      it('Reopened_WithAnOrderOfThatDay_KeepsIt', async () => {
        mocks.businessDay = { ...again('first'), reopening: null };
        await startOrder({ ...order(), tradingDayId: 'earlier-day' });
        changeDay(again('second'));
        await waitFor(() => expect(mocks.listParkedOrders).toHaveBeenCalledTimes(2));
        expect(screen.getByRole('heading', { name: 'Order #12' })).toBeInTheDocument();
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      });

      it('Reopened_WithTheChangeDueShowing_KeepsIt', async () => {
        mocks.businessDay = later;
        await startOrder();
        mocks.completeOrder.mockResolvedValue(completedOrder());
        await userEvent.click(screen.getByRole('button', { name: 'Charge ₱150.00' }));
        await userEvent.click(screen.getByRole('button', { name: 'Complete cash payment' }));
        await screen.findByRole('dialog', { name: 'Order #12 completed' });
        changeDay(again('first'));
        expect(screen.getByRole('dialog', { name: 'Order #12 completed' })).toBeInTheDocument();
      });

      it('Reopened_WithAnUnknownPayment_ChecksItFirst', async () => {
        mocks.businessDay = later;
        await startOrder();
        mocks.completeOrder.mockRejectedValueOnce(new TypeError('Failed to fetch'));
        await userEvent.click(screen.getByRole('button', { name: 'Charge ₱150.00' }));
        await userEvent.click(screen.getByRole('button', { name: 'Complete cash payment' }));
        await screen.findByText(NO_REPLY);
        mocks.getOrder.mockResolvedValueOnce(completedOrder());
        changeDay(again('first'));
        expect(
          await screen.findByRole('dialog', { name: 'Order #12 completed' }),
        ).toBeInTheDocument();
      });

      describe('with a change that got no answer', () => {
        const LOST = new TypeError('Failed to fetch');
        const SETTLED =
          'Your last change to Order #12 may not be saved, and its business day was closed after that. Check Order History before you enter it again.';
        const LEFT_SETTLED =
          'Your last change to an order may not be saved, and its business day was closed after that. Check Order History before you enter the order again.';
        const beforeClosing = { ...again('first'), reopening: null };
        const ofEarlierDay = { ...order(), tradingDayId: 'earlier-day' };

        async function parkAnUnconfirmedOrder(stored = order()) {
          await startOrder(stored);
          mocks.incrementOrderLine.mockRejectedValue(LOST);
          mocks.getOrder.mockResolvedValue(stored);
          mocks.listParkedOrders.mockResolvedValue([stored]);
          await userEvent.click(screen.getByRole('button', { name: /^Increase/ }));
          await screen.findByText(/^We could not confirm your last change to Order #12/);
          await userEvent.click(screen.getByRole('button', { name: 'Park' }));
          await screen.findByRole('button', { name: 'Parked (1)' });
          mocks.listParkedOrders.mockResolvedValue([]);
        }

        it.each([
          ['TheSameDay', beforeClosing, ofEarlierDay],
          ['AnEarlierDay', later, { ...order(), tradingDayId: LATER_DAY }],
        ])('Reopened_%s_SendsStaffToOrderHistoryAndNotToParked', async (_what, before, stored) => {
          mocks.businessDay = before;
          await parkAnUnconfirmedOrder(stored);
          changeDay(again('first'));
          expect(await screen.findByText(SETTLED)).toBeInTheDocument();
          expect(screen.getAllByRole('alert')).toHaveLength(1);
          // Nothing is left to confirm, so a reload says nothing wrong.
          expect(window.sessionStorage).toHaveLength(0);

          changeDay({ ...mocks.businessDay, id: 'next', openedAt: '2026-08-03T00:00:00.000Z', reopening: null });
          await waitFor(() => expect(screen.queryByText(SETTLED)).not.toBeInTheDocument());
        });

        it('Reopened_WithAnOrderFromAfterTheReopening_KeepsItsWarning', async () => {
          mocks.businessDay = beforeClosing;
          await parkAnUnconfirmedOrder({
            ...ofEarlierDay,
            recordedAt: '2026-08-02T05:01:00.000Z',
          });
          changeDay(again('first'));
          await waitFor(() => expect(mocks.listParkedOrders).toHaveBeenCalledTimes(3));
          expect(screen.getByRole('alert')).toHaveTextContent(/^We could not confirm/);
        });

        it.each([
          ['TheSameDay', beforeClosing],
          ['AnEarlierDay', later],
        ])('ReopenedPage_WhenItHas%s_SendsStaffToOrderHistory', async (_what, before) => {
          window.sessionStorage.setItem('ucm.unconfirmed-save.v1.order', `order ${before.openedAt}`);
          mocks.businessDay = again('first');
          renderPage();
          expect(await screen.findByRole('alert')).toHaveTextContent(LEFT_SETTLED);
          await userEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
          expect(window.sessionStorage).toHaveLength(0);
        });

        it('ReopenedPage_AfterAChangeInTheReopenedDay_StillPointsToParked', async () => {
          mocks.businessDay = again('first');
          await startOrder(ofEarlierDay);
          mocks.incrementOrderLine.mockRejectedValue(LOST);
          mocks.getOrder.mockRejectedValue(LOST);
          await userEvent.click(screen.getByRole('button', { name: /^Increase/ }));
          await screen.findByText(/^No reply from the shop system/);
          view.unmount();
          renderPage();
          expect(await screen.findByRole('alert')).toHaveTextContent(/Open the order from Parked/);
        });

        it.each([
          ['TheSameDay', beforeClosing, /^An earlier payment may already be saved\. Check Order History/],
          ['AnEarlierDay', later, 'A payment from another day may already be saved. Do not collect it again. Ask the owner to check that day.'],
        ])('ReopenedPage_WithAnUnknownPaymentAnd%s_IsTrueForThatDay', async (_what, before, text) => {
          window.sessionStorage.setItem(PAYMENT_MARK, `payment ${before.openedAt}`);
          mocks.businessDay = again('first');
          renderPage();
          expect(await screen.findByRole('alert')).toHaveTextContent(text);
        });
      });

      it('NewDay_WithTheOrderOfThatDay_KeepsItWhateverTheTimeSays', async () => {
        mocks.businessDay = { ...later, id: 'day-before' };
        await startOrder();
        changeDay({ ...later, openedAt: '2026-08-02T10:00:00.000Z' });
        await waitFor(() => expect(mocks.listParkedOrders).toHaveBeenCalledTimes(2));
        expect(screen.getByRole('heading', { name: 'Order #12' })).toBeInTheDocument();
      });
    });

    it('Day_WhenAnOrderStartsAndEnds_IsAskedAgain', async () => {
      const initial = await startOrder();
      await waitFor(() => expect(mocks.refreshBusinessDay).toHaveBeenCalledTimes(1));
      mocks.listParkedOrders.mockResolvedValue([initial]);
      await userEvent.click(screen.getByRole('button', { name: 'Park' }));
      await screen.findByRole('heading', { name: 'New order' });
      expect(mocks.refreshBusinessDay).toHaveBeenCalledTimes(2);
    });

    it('NewDay_WithItsOwnOrderPaid_KeepsTheChangeDue', async () => {
      await startOrder(orderOfTheNextDay());
      mocks.completeOrder.mockResolvedValue(completedOrder({
        recordedAt: orderOfTheNextDay().recordedAt,
        cashReceivedCents: cents(20_000),
      }));
      await userEvent.click(screen.getByRole('button', { name: 'Charge ₱150.00' }));
      await userEvent.click(screen.getByRole('button', { name: 'Complete cash payment' }));
      await screen.findByRole('dialog', { name: 'Order #12 completed' });
      changeDay(nextDay);
      expect(screen.getByRole('dialog', { name: 'Order #12 completed' })).toHaveTextContent(
        'Change due₱50.00',
      );
    });

    it('NewDay_AfterAnOldOrderWasPaid_KeepsTheChangeDue', async () => {
      await startOrder();
      mocks.completeOrder.mockResolvedValue(
        completedOrder({ cashReceivedCents: cents(20_000) }),
      );
      await userEvent.click(screen.getByRole('button', { name: 'Charge ₱150.00' }));
      await userEvent.click(screen.getByRole('button', { name: 'Complete cash payment' }));
      await screen.findByRole('dialog', { name: 'Order #12 completed' });
      changeDay(nextDay);
      expect(screen.getByRole('dialog', { name: 'Order #12 completed' })).toHaveTextContent(
        'Change due₱50.00',
      );
    });

    it('NewDay_WithALostPaymentReply_KeepsTheOrderAndTheWarning', async () => {
      await startOrder(orderOfTheNextDay());
      mocks.completeOrder.mockRejectedValueOnce(new TypeError('Failed to fetch'));
      await userEvent.click(screen.getByRole('button', { name: 'Charge ₱150.00' }));
      await userEvent.click(screen.getByRole('button', { name: 'Complete cash payment' }));
      await screen.findByText(NO_REPLY);
      changeDay(nextDay);
      expect(screen.getByText(NO_REPLY)).toBeInTheDocument();
      expect(screen.getByRole('heading', { name: 'Order #12' })).toBeInTheDocument();
    });

    describe('with a lost payment reply for an old order', () => {
      async function openNextDay() {
        await startOrder();
        mocks.completeOrder.mockRejectedValueOnce(new TypeError('Failed to fetch'));
        await userEvent.click(screen.getByRole('button', { name: 'Charge ₱150.00' }));
        await userEvent.click(screen.getByRole('button', { name: 'Complete cash payment' }));
        await screen.findByText(NO_REPLY);
        changeDay(nextDay);
      }

      it('NewDay_WhenTheOldOrderWasPaid_ShowsTheChangeDue', async () => {
        mocks.getOrder.mockResolvedValueOnce(
          completedOrder({ cashReceivedCents: cents(20_000) }),
        );
        await openNextDay();
        expect(
          await screen.findByRole('dialog', { name: 'Order #12 completed' }),
        ).toHaveTextContent('Change due₱50.00');
        expect(screen.queryByText(MAYBE_PAID)).not.toBeInTheDocument();
      });

      it('NewDay_WhenTheOldOrderWasNotPaid_ClearsItWithoutAWarning', async () => {
        mocks.getOrder.mockResolvedValueOnce(order());
        await openNextDay();
        expect(await screen.findByRole('heading', { name: 'New order' })).toBeInTheDocument();
        expect(mocks.getOrder).toHaveBeenCalledTimes(1);
        expect(screen.getByText(/A new business day is open/)).toBeInTheDocument();
        expect(screen.queryByText(MAYBE_PAID)).not.toBeInTheDocument();
      });

      it('NewDay_WhenTheCheckFails_ClearsItAndKeepsAWarning', async () => {
        mocks.getOrder.mockRejectedValueOnce(new TypeError('Failed to fetch'));
        await openNextDay();
        expect(await screen.findByRole('heading', { name: 'New order' })).toBeInTheDocument();
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        mocks.createOrder.mockResolvedValueOnce(orderOfTheNextDay({ dayOrderNumber: 1 }));
        await waitFor(() => expect(sizeButton()).toBeEnabled());
        await userEvent.click(sizeButton());
        expect(await screen.findByRole('heading', { name: 'Order #1' })).toBeInTheDocument();
        expect(screen.getByRole('alert')).toHaveTextContent(MAYBE_PAID);
      });

      it('NewDay_WithTheSameOrderNumber_TellsTheTwoOrdersApart', async () => {
        mocks.getOrder.mockRejectedValueOnce(new TypeError('Failed to fetch'));
        await openNextDay();
        mocks.createOrder.mockResolvedValueOnce(
          orderOfTheNextDay({ tradingDayId: 'next-day' }),
        );
        await waitFor(() => expect(sizeButton()).toBeEnabled());
        await userEvent.click(sizeButton());
        expect(await screen.findByRole('heading', { name: 'Order #12' })).toBeInTheDocument();
        expect(screen.getByRole('alert')).toHaveTextContent('Order #12 of Sun 2 Aug may');
      });

      it('NewDay_WhileTheOldOrderIsChecked_AddsNothingToIt', async () => {
        const checked = held<Order>();
        mocks.getOrder.mockReturnValueOnce(checked.promise);
        await openNextDay();
        expect(await screen.findByRole('button', { name: 'Checking…' })).toBeInTheDocument();
        expect(sizeButton()).toBeDisabled();
        checked.release(order());
        await waitFor(() => expect(sizeButton()).toBeEnabled());
      });
    });

    it('NewDay_WhileItsFirstItemSaves_ShowsTheOrder', async () => {
      const created = held<Order>();
      mocks.createOrder.mockReturnValueOnce(created.promise);
      renderPage();
      await screen.findByRole('heading', { name: 'Signature Latte' });
      await userEvent.click(sizeButton());
      changeDay(nextDay);
      created.release(orderOfTheNextDay());
      expect(await screen.findByRole('heading', { name: 'Order #12' })).toBeInTheDocument();
      expect(screen.queryByText(/A new business day is open/)).not.toBeInTheDocument();
    });

    it('NewDay_WhileAnOldFirstItemSaves_SaysWhyTheOrderIsEmpty', async () => {
      const created = held<Order>();
      mocks.createOrder.mockReturnValueOnce(created.promise);
      renderPage();
      await screen.findByRole('heading', { name: 'Signature Latte' });
      await userEvent.click(sizeButton());
      changeDay(nextDay);
      created.release(order());
      expect(await screen.findByText(/A new business day is open/)).toBeInTheDocument();
      expect(screen.getByRole('heading', { name: 'New order' })).toBeInTheDocument();
    });

    it('NewDay_WhileAPaymentSaves_ShowsTheResult', async () => {
      await startOrder();
      const paid = held<Order>();
      mocks.completeOrder.mockReturnValueOnce(paid.promise);
      await userEvent.click(screen.getByRole('button', { name: 'Charge ₱150.00' }));
      await userEvent.click(screen.getByRole('button', { name: 'Complete cash payment' }));
      changeDay(nextDay);
      expect(screen.getByRole('dialog', { name: /Amount due/ })).toBeInTheDocument();
      paid.release(completedOrder());
      expect(
        await screen.findByRole('dialog', { name: 'Order #12 completed' }),
      ).toBeInTheDocument();
    });

    it.each([
      ['TheDayCheck', () => { mocks.dayLoadError = true; view.rerender(page()); }],
      ['TheCatalog', () => {
        mocks.listCategories.mockRejectedValue(new TypeError('Failed to fetch'));
        changeDay({ ...mocks.businessDay, openedAt: '2026-08-02T00:00:00.500Z' });
      }],
    ])('Failure_Of%s_KeepsAnOpenOrder', async (_what, fail) => {
      await startOrder(orderOfTheNextDay());
      fail();
      await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
      expect(screen.getByRole('heading', { name: 'Order #12' })).toBeInTheDocument();
      expect(screen.queryByText(/could not be/)).not.toBeInTheDocument();
    });

    it.each([
      ['AfterTheOldOneClosed', [NO_OPEN_DAY, nextDay]],
      ['WhileTheTabletSlept', [nextDay]],
    ])('NewDay_%s_StartsEmptyWithItsOwnParkedOrders', async (_when, days) => {
      await startOrder();
      await userEvent.click(screen.getByRole('button', { name: 'Charge ₱150.00' }));
      mocks.listParkedOrders.mockResolvedValue([
        { ...order(), id: 'next', clientGeneratedId: 'next', dayOrderNumber: 1 },
      ]);
      for (const day of days) changeDay(day);

      expect(await screen.findByRole('button', { name: 'Parked (1)' })).toBeEnabled();
      expect(screen.getByRole('heading', { name: 'New order' })).toBeInTheDocument();
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(screen.getByText(/A new business day is open/)).toBeInTheDocument();

      const firstId = mocks.createOrder.mock.calls[0]![0].clientGeneratedId;
      mocks.createOrder.mockResolvedValueOnce(order());
      await userEvent.click(sizeButton());
      await waitFor(() => expect(mocks.createOrder).toHaveBeenCalledTimes(2));
      expect(mocks.createOrder.mock.calls[1]![0].clientGeneratedId).not.toBe(firstId);
    });
  });

  describe('parked orders that are already paid', () => {
    async function resumeParkedOrder() {
      mocks.listParkedOrders.mockResolvedValue([order()]);
      renderPage();
      await userEvent.click(await screen.findByRole('button', { name: 'Parked (1)' }));
      await userEvent.click(screen.getByRole('button', { name: 'Resume order #12' }));
    }

    it('drops a resumed order from the parked list once it is paid', async () => {
      mocks.getOrder.mockResolvedValue(order());
      mocks.completeOrder.mockResolvedValue(completedOrder());
      await resumeParkedOrder();
      await userEvent.click(await screen.findByRole('button', { name: 'Charge ₱150.00' }));
      mocks.listParkedOrders.mockResolvedValue([]);
      await userEvent.click(screen.getByRole('button', { name: 'Complete cash payment' }));
      const dialog = await screen.findByRole('dialog', { name: 'Order #12 completed' });
      await userEvent.click(within(dialog).getByRole('button', { name: 'Start new order' }));

      await waitFor(() =>
        expect(screen.getByRole('button', { name: 'Parked (0)' })).toBeDisabled(),
      );
    });

    it('refuses to resume an order another till has already paid', async () => {
      mocks.getOrder.mockResolvedValue(completedOrder());
      await resumeParkedOrder();

      expect(
        await screen.findByText('Order #12 was already charged. Do not collect payment for it again. Check Order History.'),
      ).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /^Resume/ })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /^Charge/ })).toBeDisabled();
    });

    it('does not open a parked order it could not re-check', async () => {
      mocks.getOrder.mockRejectedValue(new Error('offline'));
      await resumeParkedOrder();

      expect(
        await screen.findByText('Order #12 could not be opened. Check the connection and try again.'),
      ).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /^Resume/ })).toBeEnabled();
    });

    it('warns the cashier when the server says the order was already paid', async () => {
      mocks.getOrder.mockResolvedValueOnce(order()).mockResolvedValueOnce(completedOrder());
      mocks.completeOrder.mockRejectedValue(
        new OrderCaptureApiError(409, [
          'This order is already paid. Do not collect payment again.',
        ]),
      );
      await resumeParkedOrder();
      await userEvent.click(await screen.findByRole('button', { name: 'Charge ₱150.00' }));
      await userEvent.click(screen.getByRole('button', { name: 'Complete cash payment' }));

      expect(
        await screen.findByText('Order #12 was already charged. Do not collect payment for it again. Check Order History.'),
      ).toBeInTheDocument();
      expect(screen.queryByText('Payment recorded')).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Complete cash payment' })).not.toBeInTheDocument();

      await userEvent.click(screen.getByRole('button', { name: 'Start new order' }));
      expect(screen.queryByText(/was already charged/)).not.toBeInTheDocument();
    });

    it('sends one payment id for retries and a new one for the next order', async () => {
      await startOrder();
      mocks.completeOrder
        .mockRejectedValueOnce(new Error('connection lost'))
        .mockResolvedValue(completedOrder());
      await userEvent.click(screen.getByRole('button', { name: 'Charge ₱150.00' }));
      const pay = screen.getByRole('button', { name: 'Complete cash payment' });
      await userEvent.click(pay);
      await screen.findByText(NO_REPLY);
      await userEvent.click(pay);
      const dialog = await screen.findByRole('dialog', { name: 'Order #12 completed' });
      const [first, second] = mocks.completeOrder.mock.calls.map(
        (call) => (call[1] as { completionId?: string }).completionId,
      );
      expect(first).toEqual(expect.any(String));
      expect(second).toBe(first);

      await userEvent.click(within(dialog).getByRole('button', { name: 'Start new order' }));
      mocks.createOrder.mockResolvedValueOnce(order());
      const card = screen
        .getByRole('heading', { name: 'Signature Latte' })
        .closest('article')!;
      await userEvent.click(within(card).getByRole('button', { name: /M.*₱150$/ }));
      await userEvent.click(await screen.findByRole('button', { name: 'Charge ₱150.00' }));
      await userEvent.click(screen.getByRole('button', { name: 'Complete cash payment' }));
      await waitFor(() => expect(mocks.completeOrder).toHaveBeenCalledTimes(3));
      expect(mocks.completeOrder.mock.calls[2]![1].completionId).not.toBe(first);
    });
  });
});
