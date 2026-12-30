import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { cents, OrderStatus, ServiceType, type Order } from '@coffee-shop/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ChargeSheet } from './OrderSettlementDialogs';

// These tests press at once. tap-guard.test.tsx has the time before a press counts.
vi.mock('../ui/tap-guard', () => {
  const guard = { start: () => undefined, isTooSoon: () => false };
  return { useTapGuard: () => guard };
});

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

const onComplete = vi.fn();
const sheet = (onClose = () => undefined) => (
  <ChargeSheet
    order={order}
    isSaving={false}
    serverError={null}
    onClose={onClose}
    onComplete={onComplete}
  />
);

describe('Charge window', () => {
  const field = (name: string) => screen.getByRole('textbox', { name });
  const press = (name: string) => userEvent.click(screen.getByRole('button', { name }));

  beforeEach(() => onComplete.mockReset());

  it('ChargeSheet_WithTooLittleCash_ExplainsAndSendsNothing', async () => {
    render(sheet());
    const cash = field('Cash received (optional)');
    await userEvent.type(cash, '50');
    await press('Complete cash payment');
    expect(cash).toHaveAccessibleDescription(
      /Cash received is ₱100\.00 short\. Enter the full amount, or use Split\./,
    );
    expect(onComplete).not.toHaveBeenCalled();

    // "Short by" follows the typing, so the error goes away until the next press.
    await userEvent.type(cash, '{Backspace}');
    expect(screen.queryByText(/short\./)).not.toBeInTheDocument();
    await userEvent.clear(cash);
    await userEvent.type(cash, '150');
    await press('Complete cash payment');
    expect(onComplete).toHaveBeenCalledWith(
      expect.objectContaining({ cashReceivedCents: 15_000 }),
    );
  });

  it('ChargeSheet_WithAServerError_ShowsItFirstAndInView', () => {
    const scrolled = vi.fn();
    const original = HTMLElement.prototype.scrollIntoView;
    HTMLElement.prototype.scrollIntoView = scrolled;
    try {
      const { rerender } = render(sheet());
      rerender(
        <ChargeSheet
          order={order}
          isSaving={false}
          serverError="No reply"
          onClose={() => undefined}
          onComplete={onComplete}
        />,
      );
      const alert = screen.getByRole('alert');
      const isAfter = alert.compareDocumentPosition(screen.getByRole('tablist'));
      expect(isAfter & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(scrolled.mock.contexts).toContain(alert);
    } finally {
      HTMLElement.prototype.scrollIntoView = original;
    }
  });

  it('ChargeSheet_WhenAnAmountChanges_SaysSo', async () => {
    const onInputChange = vi.fn();
    render(
      <ChargeSheet
        order={order}
        isSaving={false}
        serverError="Refused"
        onInputChange={onInputChange}
        onClose={vi.fn()}
        onComplete={onComplete}
      />,
    );
    let calls = 0;
    const type = (name: string) => {
      fireEvent.change(field(name), { target: { value: '160' } });
      expect(onInputChange, name).toHaveBeenCalledTimes((calls += 1));
    };
    type('Cash received (optional)');
    type('Tip amount');
    await userEvent.click(screen.getByRole('checkbox', { name: /change still owed/ }));
    type('Amount still owed');
    await userEvent.click(screen.getByRole('tab', { name: 'Split' }));
    expect(onInputChange).toHaveBeenCalledTimes((calls += 1));
    type('Cash portion');
    type('Online portion');
  });

  it('ChargeSheet_EveryAmount_ShowsThePesoSign', async () => {
    render(sheet());
    const hasSign = (name: string) =>
      expect(field(name).parentElement, name).toHaveTextContent('₱');
    await userEvent.type(field('Cash received (optional)'), '200');
    await userEvent.click(screen.getByRole('checkbox', { name: /change still owed/ }));
    hasSign('Cash received (optional)');
    hasSign('Amount still owed');
    hasSign('Tip amount');
    await userEvent.click(screen.getByRole('tab', { name: 'Split' }));
    hasSign('Cash portion');
    hasSign('Online portion');
  });

  it('ChargeSheet_WhenOnePortionIsTyped_FillsTheOther', async () => {
    render(sheet());
    await userEvent.click(screen.getByRole('tab', { name: 'Split' }));
    await userEvent.type(field('Online portion'), '60.50');
    expect(field('Cash portion')).toHaveValue('89.50');

    await userEvent.clear(field('Online portion'));
    expect(field('Cash portion')).toHaveValue('');
    await userEvent.type(field('Online portion'), '151');
    expect(field('Cash portion')).toHaveValue('');
  });

  it('ChargeSheet_WhenTheFilledPortionIsChanged_KeepsWhatWasTyped', async () => {
    render(sheet());
    await userEvent.click(screen.getByRole('tab', { name: 'Split' }));
    await userEvent.type(field('Cash portion'), '60');
    await userEvent.clear(field('Online portion'));
    await userEvent.type(field('Online portion'), '80');
    expect(field('Cash portion')).toHaveValue('60');
    await userEvent.type(field('Cash portion'), '{Backspace}5');
    expect(field('Online portion')).toHaveValue('80');
    expect(screen.getByText('₱5.00 remains to allocate.')).toBeInTheDocument();
  });

  it('ChargeSheet_ShowsTheChangeAboveTheCashField', () => {
    render(sheet());
    expect(
      screen.getByText('Change due').compareDocumentPosition(field('Cash received (optional)')),
    ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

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
    const summary = screen.getByText('Cash to collect').closest('dl')!;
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
    await userEvent.type(
      screen.getByRole('textbox', { name: 'Cash received (optional)' }),
      '40',
    );
    expect(screen.getByRole('dialog')).toHaveTextContent('Short by₱20.00');
  });
});
