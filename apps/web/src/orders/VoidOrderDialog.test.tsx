import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { VoidOrderDialog } from './VoidOrderDialog';

const fetchMock = vi.fn<typeof fetch>();
const onClose = vi.fn();
const onVoided = vi.fn();
const lost = new TypeError('Failed to fetch');

const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status });
const paid = (changes: Record<string, unknown> = {}) => ({
  cashTipCents: 2_000,
  changeOwedCents: 5_000,
  changeSettledAt: null,
  payments: [{ method: 'CASH', amountCents: 15_000 }],
  ...changes,
});
const correction = { recordedAt: '2026-12-27T14:00:00.000Z' };

/** What each request gets, first to last. The last answer repeats. */
let orders: unknown[];
let voids: unknown[];
let day: unknown;
let orderId = 0;

const next = (answers: unknown[]) =>
  answers.length > 1 ? answers.shift() : answers[0];
function answer(value: unknown, status = 200): Response {
  if (value instanceof Error) throw value;
  return value instanceof Response ? value.clone() : reply(status, value);
}
const sentVoids = () =>
  fetchMock.mock.calls
    .filter(([, init]) => init?.method === 'POST')
    .map(([, init]) => JSON.parse(String(init?.body)) as Record<string, string>);

function open(businessDate?: string) {
  return render(
    <VoidOrderDialog
      order={{ clientGeneratedId: `order-${orderId}`, dayOrderNumber: 3 }}
      businessDate={businessDate}
      onClose={onClose}
      onVoided={onVoided}
    />,
  );
}

const voidButton = () =>
  screen.getByRole('button', { name: 'Void completed order' });
const reason = () => screen.getByRole('textbox', { name: 'Reason for void' });
async function voidIt() {
  await waitFor(() => expect(voidButton()).toBeEnabled());
  await userEvent.type(reason(), 'Wrong drink');
  await userEvent.click(voidButton());
}

describe('Void order window', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
    orderId += 1;
    orders = [paid()];
    voids = [correction];
    day = { isOpen: true, businessDate: '2026-12-27' };
    fetchMock.mockImplementation(async (url, init) => {
      const { pathname } = new URL(String(url));
      if (init?.method === 'POST') return answer(next(voids), 201);
      if (pathname === '/trading-day/current') return answer(day);
      if (pathname === `/orders/order-${orderId}`) return answer(next(orders));
      return reply(500, {});
    });
  });

  describe('what to hand back', () => {
    it('HandBack_ForCashTipAndChange_AddsThemUp', async () => {
      open();
      expect(voidButton()).toBeDisabled();
      const heading = await screen.findByRole('heading', {
        name: 'Hand back ₱220.00 in cash',
      });
      expect(heading.parentElement).toHaveTextContent(
        'Cash payment₱150.00Cash tip₱20.00Change still owed₱50.00',
      );
      expect(screen.queryByText(/online payment/)).not.toBeInTheDocument();
      expect(voidButton()).toBeEnabled();
    });

    it('HandBack_WhenTheChangeWasGivenOnAnotherTill_LeavesItOut', async () => {
      orders = [paid({ changeSettledAt: '2026-12-27T05:00:00.000Z', cashTipCents: 0 })];
      open();
      const heading = await screen.findByRole('heading', {
        name: 'Hand back ₱150.00 in cash',
      });
      expect(heading.parentElement).not.toHaveTextContent(/tip|still owed/);
    });

    it('HandBack_ForAnOnlinePayment_SaysThatTheAppDoesNotSendIt', async () => {
      orders = [
        paid({
          cashTipCents: 0,
          changeOwedCents: 0,
          payments: [{ method: 'ONLINE', amountCents: 15_000 }],
        }),
      ];
      open();
      expect(
        await screen.findByRole('heading', { name: 'There is no cash to hand back.' }),
      ).toBeInTheDocument();
      expect(
        screen.getByText(
          'Return the online payment of ₱150.00 separately. This app does not send it.',
        ),
      ).toBeInTheDocument();
      await voidIt();
      await waitFor(() =>
        expect(onVoided).toHaveBeenCalledWith(
          correction,
          'Order #3 marked void. Return the online payment of ₱150.00 separately. Enter a new order for any correction.',
          0,
        ),
      );
    });

    it('HandBack_WhenTheOrderDoesNotLoad_WaitsForTryAgain', async () => {
      orders = [lost, paid()];
      open();
      await userEvent.click(await screen.findByRole('button', { name: 'Try again' }));
      expect(await screen.findByText('Hand back ₱220.00 in cash')).toBeInTheDocument();
      expect(voidButton()).toBeEnabled();
    });
  });

  describe('an order from an earlier day', () => {
    it.each([
      ['2026-12-28T02:00:00Z', 'The cash comes out of the drawer of Sunday, 27 December 2026.'],
      ['2026-12-27T02:00:00Z', "The cash comes out of today's drawer."],
    ])('Drawer_At%s_IsNamed', async (now, text) => {
      vi.useFakeTimers({ toFake: ['Date'], now: Date.parse(now) });
      open('2026-12-20');
      expect(await screen.findByText(text)).toBeInTheDocument();
      vi.useRealTimers();
    });

    it('Drawer_ForAnOrderOfTheOpenDay_IsNotMentioned', async () => {
      open('2026-12-27');
      await screen.findByText('Hand back ₱220.00 in cash');
      expect(screen.queryByText(/The cash comes out/)).not.toBeInTheDocument();
    });
  });

  it('Void_WhenItWorks_RepeatsTheAmount', async () => {
    open();
    await voidIt();
    await waitFor(() =>
      expect(onVoided).toHaveBeenCalledWith(
        correction,
        'Order #3 marked void. Hand back ₱220.00 in cash. Enter a new order for any correction.',
        22_000,
      ),
    );
  });

  it('Void_WhenRefused_HidesTheAmountAndLoadsItAgain', async () => {
    voids = [reply(409, { message: 'Order has already been voided' })];
    open();
    await voidIt();
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Order has already been voided',
    );
    expect(screen.queryByText(/Hand back/)).not.toBeInTheDocument();
    const loads = fetchMock.mock.calls.filter(([, init]) => init?.method !== 'POST');
    expect(loads).toHaveLength(2);
  });

  describe('without an answer', () => {
    it('LostReply_KeepsTheAmountFromBeforeTheVoid', async () => {
      // The void was stored, so the order now counts the change as given.
      orders = [paid(), paid({ changeSettledAt: '2026-12-27T14:00:00.000Z' })];
      voids = [lost, correction];
      open();
      await voidIt();
      expect(await screen.findByRole('alert')).toHaveTextContent(
        'We could not confirm that this order was voided. Do not hand back cash yet. Tap Void completed order again: it will not be voided twice.',
      );
      expect(screen.queryByText(/Hand back ₱/)).not.toBeInTheDocument();
      expect(reason()).toHaveAttribute('readonly');
      const leaving = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(leaving);
      expect(leaving.defaultPrevented).toBe(true);

      await userEvent.click(voidButton());
      await waitFor(() =>
        expect(onVoided).toHaveBeenCalledWith(correction, expect.any(String), 22_000),
      );
      expect(sentVoids()[1]).toEqual(sentVoids()[0]);
    });

    it('LostReply_AfterClosingTheWindow_StillSendsTheSameVoid', async () => {
      orders = [paid(), paid({ changeSettledAt: '2026-12-27T14:00:00.000Z' })];
      voids = [lost, correction];
      const { unmount } = open();
      await voidIt();
      await screen.findByRole('alert');
      await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      expect(onClose).toHaveBeenCalledWith(
        'Order #3 may already be void. Check it in Order History before you hand back cash.',
      );
      unmount();

      open();
      expect(reason()).toHaveValue('Wrong drink');
      await userEvent.click(voidButton());
      await waitFor(() =>
        expect(onVoided).toHaveBeenCalledWith(correction, expect.any(String), 22_000),
      );
      expect(sentVoids()[1]).toEqual(sentVoids()[0]);
    });
  });
});
