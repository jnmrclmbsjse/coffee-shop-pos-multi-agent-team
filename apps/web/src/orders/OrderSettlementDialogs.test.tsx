import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { cents, OrderStatus, ServiceType, type Order } from '@coffee-shop/shared';
import { describe, expect, it, vi } from 'vitest';
import { ChargeSheet } from './OrderSettlementDialogs';

const order: Order = {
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
  subtotalCents: cents(15_000),
  discountCents: cents(0),
  freeUpsizeCents: cents(0),
  taxCents: cents(0),
  totalCents: cents(15_000),
  cashTipCents: cents(0),
  cashReceivedCents: null,
  changeOwedCents: cents(0),
  changeSettledAt: null,
  completedAt: null,
  voidReason: null,
  recordedAt: '2026-08-02T01:00:00.000Z',
  payments: [],
  lines: [],
};

const sheet = (onClose = () => undefined) => (
  <ChargeSheet
    order={order}
    isSaving={false}
    serverError={null}
    onClose={onClose}
    onComplete={vi.fn()}
  />
);

describe('Charge window', () => {
  it('ChargeSheet_WhenThePageUpdates_KeepsTheCursorInTheField', async () => {
    const { rerender } = render(sheet());
    const cash = screen.getByRole('textbox', { name: 'Cash received (optional)' });
    await userEvent.type(cash, '20');
    // The page renders again while cash is typed, for example when a message clears.
    rerender(sheet(() => undefined));
    expect(cash).toHaveFocus();
    await userEvent.keyboard('0');
    expect(cash).toHaveValue('200');
  });

  it('ChargeSheet_WithTooLittleCash_ShowsHowMuchIsShort', async () => {
    render(sheet());
    const cash = screen.getByRole('textbox', { name: 'Cash received (optional)' });
    await userEvent.type(cash, '100');
    const summary = screen.getByText('Cash portion').closest('dl')!;
    expect(summary).toHaveTextContent('Short by₱50.00');
    expect(summary).not.toHaveTextContent('Change due');

    await userEvent.clear(cash);
    expect(summary).toHaveTextContent('Change due₱0.00');
    await userEvent.type(cash, '200');
    expect(summary).toHaveTextContent('Change due₱50.00');
    expect(summary).not.toHaveTextContent('Short by');
  });

  it('ChargeSheet_WithTooLittleCashForASplit_ComparesWithTheCashPortion', async () => {
    render(sheet());
    await userEvent.click(screen.getByRole('tab', { name: 'Split' }));
    await userEvent.type(screen.getByRole('textbox', { name: 'Cash portion' }), '60');
    await userEvent.type(screen.getByRole('textbox', { name: 'Online portion' }), '90');
    await userEvent.type(
      screen.getByRole('textbox', { name: 'Cash received (optional)' }),
      '40',
    );
    expect(screen.getByRole('dialog')).toHaveTextContent('Short by₱20.00');
  });
});
