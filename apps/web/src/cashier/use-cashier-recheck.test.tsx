import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ActiveCashier, SelectableStaffMember } from '@coffee-shop/shared';
import { createOrder, voidOrder } from '../orders/api';
import {
  clearActiveCashier,
  getActiveCashier,
  listSelectableCashiers,
  selectActiveCashier,
} from './api';
import { CashierControl } from './CashierControl';

vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./api')>()),
  clearActiveCashier: vi.fn(),
  getActiveCashier: vi.fn(),
  listSelectableCashiers: vi.fn(),
  selectActiveCashier: vi.fn(),
}));

const NOTICE = 'Choose the cashier again. If the PIN was changed, enter the new one.';
const bea: ActiveCashier = { id: 'staff-bea', displayName: 'Bea Cruz' };
const mara: SelectableStaffMember = {
  id: 'staff-mara',
  displayName: 'Mara Villanueva',
  requiresPin: false,
};

const indicator = () => document.querySelector('.cashier-indicator')!;
const reads = () => vi.mocked(getActiveCashier).mock.calls.length;

const settle = () => act(async () => {
  await new Promise((resolve) => setTimeout(resolve, 20));
});

function answerOrdersWith(cashierNameSnapshot: string | null) {
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof fetch>(async () =>
      new Response(JSON.stringify({ id: 'order-1', cashierNameSnapshot }), {
        status: 201,
      }),
    ),
  );
}

const saves = {
  'new order': () =>
    createOrder({
      clientGeneratedId: 'order-1',
      deviceId: 'register-1',
      productVariantId: 'variant-1',
    }),
  void: () =>
    voidOrder('order-1', {} as Parameters<typeof voidOrder>[1]),
};

async function showPage(visibilityState: DocumentVisibilityState) {
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(visibilityState);
  document.dispatchEvent(new Event('visibilitychange'));
  await settle();
}

async function renderTill(cashier: ActiveCashier | null) {
  vi.mocked(getActiveCashier).mockResolvedValueOnce(cashier);
  render(<CashierControl />);
  await settle();
  expect(indicator()).toHaveTextContent(
    cashier?.displayName ?? 'No cashier selected',
  );
}

describe('reading the active cashier again', () => {
  beforeEach(() => {
    vi.mocked(getActiveCashier).mockReset();
    vi.mocked(listSelectableCashiers).mockReset().mockResolvedValue([mara]);
    vi.mocked(selectActiveCashier).mockReset().mockResolvedValue(mara);
    vi.mocked(clearActiveCashier).mockReset().mockResolvedValue(null);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it.each(Object.entries(saves))(
    'drops the name after a %s that was saved without a cashier',
    async (_name, save) => {
      await renderTill(bea);
      answerOrdersWith(null);
      vi.mocked(getActiveCashier).mockResolvedValue(null);

      await save();

      await waitFor(() =>
        expect(indicator()).toHaveTextContent('No cashier selected'),
      );
      expect(screen.getByText(NOTICE)).toBeVisible();
    },
  );

  it('drops the name when the page becomes visible again', async () => {
    await renderTill(bea);
    vi.mocked(getActiveCashier).mockResolvedValue(null);

    await showPage('hidden');
    expect(reads()).toBe(1);
    await showPage('visible');

    expect(indicator()).toHaveTextContent('No cashier selected');
    expect(screen.getByText(NOTICE)).toBeVisible();
  });

  it('does not read again after an order that has its cashier', async () => {
    await renderTill(bea);
    answerOrdersWith(bea.displayName);

    await saves['new order']();
    await settle();

    expect(reads()).toBe(1);
  });

  it('keeps the name when the server still has the cashier', async () => {
    await renderTill(bea);
    answerOrdersWith(null);
    vi.mocked(getActiveCashier).mockResolvedValue({ ...bea });

    await saves['new order']();
    await settle();

    expect(reads()).toBe(2);
    expect(indicator()).toHaveTextContent(bea.displayName);
    expect(screen.queryByText(NOTICE)).not.toBeInTheDocument();
  });

  it('keeps the name when the read fails, and the order is still saved', async () => {
    await renderTill(bea);
    answerOrdersWith(null);
    vi.mocked(getActiveCashier).mockRejectedValue(new Error('offline'));

    await expect(saves['new order']()).resolves.toMatchObject({ id: 'order-1' });
    await settle();

    expect(indicator()).toHaveTextContent(bea.displayName);
    expect(screen.queryByText(NOTICE)).not.toBeInTheDocument();

    vi.mocked(getActiveCashier).mockResolvedValue(null);
    await userEvent.click(screen.getByRole('button', { name: 'Refresh cashier' }));
    expect(await screen.findByText(NOTICE)).toBeVisible();
  });

  it('does not read again for orders taken with no cashier on purpose', async () => {
    await renderTill(null);
    answerOrdersWith(null);

    await saves['new order']();
    await saves['new order']();
    await settle();
    expect(reads()).toBe(1);

    vi.mocked(getActiveCashier).mockResolvedValue(null);
    await showPage('visible');
    expect(reads()).toBe(2);
    expect(screen.queryByText(NOTICE)).not.toBeInTheDocument();
  });

  it('reads once when the cashier is gone, however many orders follow', async () => {
    await renderTill(bea);
    answerOrdersWith(null);
    vi.mocked(getActiveCashier).mockResolvedValue(null);

    await saves['new order']();
    await settle();
    await saves['new order']();
    await settle();

    expect(reads()).toBe(2);
  });

  it('does not let a late answer replace a cashier chosen meanwhile', async () => {
    await renderTill(bea);
    let answerLate: (cashier: ActiveCashier | null) => void = () => undefined;
    vi.mocked(getActiveCashier)
      .mockReturnValueOnce(new Promise((resolve) => { answerLate = resolve; }))
      .mockResolvedValue(mara);
    await showPage('visible');

    await userEvent.click(indicator());
    await userEvent.click(await screen.findByRole('button', { name: /Mara/ }));
    await waitFor(() => expect(indicator()).toHaveTextContent(mara.displayName));
    answerLate(null);
    await settle();

    expect(indicator()).toHaveTextContent(mara.displayName);
    expect(screen.queryByText(NOTICE)).not.toBeInTheDocument();
  });

  it('does not report a late failure after a cashier was chosen', async () => {
    await renderTill(bea);
    let failLate: (reason: Error) => void = () => undefined;
    vi.mocked(getActiveCashier)
      .mockReturnValueOnce(new Promise((_resolve, reject) => { failLate = reject; }))
      .mockResolvedValue(mara);
    await showPage('visible');

    await userEvent.click(indicator());
    await userEvent.click(await screen.findByRole('button', { name: /Mara/ }));
    await waitFor(() => expect(indicator()).toHaveTextContent(mara.displayName));
    failLate(new Error('offline'));
    await settle();

    expect(indicator()).toHaveTextContent(mara.displayName);
    expect(
      screen.queryByRole('button', { name: 'Refresh cashier' }),
    ).not.toBeInTheDocument();
  });

  it.each([
    ['choosing a cashier', /Mara/, mara],
    ['clearing on purpose', 'Clear selection', null],
  ])('removes the notice after %s', async (_name, button, cashier) => {
    await renderTill(bea);
    vi.mocked(getActiveCashier).mockResolvedValue(null);
    await showPage('visible');
    expect(screen.getByText(NOTICE)).toBeVisible();

    vi.mocked(getActiveCashier).mockResolvedValue(cashier);
    await userEvent.click(indicator());
    await userEvent.click(await screen.findByRole('button', { name: button }));

    await waitFor(() =>
      expect(screen.queryByText(NOTICE)).not.toBeInTheDocument(),
    );
  });
});
