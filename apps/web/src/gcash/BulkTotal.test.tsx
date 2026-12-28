import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  cents,
  suggestGcashDeposit,
  type JournalMissingDay,
} from '@coffee-shop/shared';
import { BulkAddPanel } from '../journal/BulkAddPanel';
import { JournalApiError } from '../journal/api';

const api = vi.hoisted(() => ({ saveBulk: vi.fn() }));

vi.mock('../journal/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../journal/api')>();
  return { ...actual, createJournalDepositsBulk: api.saveBulk };
});

function gcashDay(
  businessDate: string,
  online: number,
  { received = 0, sent = 0 } = {},
): JournalMissingDay {
  const { suggestedCents, shortfallCents } = suggestGcashDeposit(
    cents(online),
    cents(received),
    cents(sent),
  );
  return {
    businessDate,
    grossSalesCents: cents(900_000),
    suggestedAmountCents: suggestedCents,
    gcash: {
      onlineSalesCents: cents(online),
      receivedCents: cents(received),
      sentCents: cents(sent),
      shortfallCents,
    },
  };
}

const DAYS = [
  gcashDay('2026-12-23', 35_000),
  gcashDay('2026-12-24', 48_700),
  gcashDay('2026-12-25', 72_900),
  gcashDay('2026-12-26', 63_600, { sent: 5_400 }),
];

const panel = (
  days: JournalMissingDay[] | null,
  {
    ledgerId = 'gcash',
    loading = false,
    onRefresh = vi.fn(),
    onSaved = vi.fn(),
  } = {},
) => (
  <BulkAddPanel
    ledgerId={ledgerId}
    ledgerName="Gcash"
    startDate="2026-12-01"
    days={days}
    loading={loading}
    loadError=""
    onRefresh={onRefresh}
    onSaved={onSaved}
    onUnconfirmed={vi.fn()}
  />
);

describe('the total to move in Bulk add', () => {
  const user = userEvent.setup();
  const totals = () => document.querySelectorAll<HTMLElement>('.gcash-total');
  const top = () => totals()[0]!;
  const bottom = () => totals()[1]!;
  // By id: the next Journal writes its dates another way.
  const amount = (day: number) =>
    document.getElementById(`journal-bulk-amount-2026-12-${day}`)!;
  const tick = (day: number) =>
    user.click(
      within(
        amount(day).closest<HTMLElement>('.journal-bulk-row')!,
      ).getByRole('checkbox'),
    );
  async function type(day: number, value: string) {
    await user.clear(amount(day));
    if (value) await user.type(amount(day), value);
  }
  /** What people read, without the hidden text that keeps the room. */
  const shown = (element: HTMLElement) => {
    const copy = element.cloneNode(true) as HTMLElement;
    copy.querySelectorAll('[aria-hidden="true"]').forEach((node) => node.remove());
    return copy.textContent;
  };
  const expectBoth = (text: string) => {
    expect(shown(top())).toBe(text);
    expect(shown(bottom())).toBe(text);
  };

  beforeEach(() => {
    api.saveBulk.mockReset();
  });

  it('Total_TicksAndEdits_MatchTopAndBottom', async () => {
    render(panel(DAYS));
    await tick(23);
    expect(screen.getByText('3 of 4 selected')).toBeInTheDocument();
    expectBoth('Total to move ₱1,798.00');

    await tick(24);
    expectBoth('Total to move ₱1,311.00');
    await type(26, '600.5');
    expectBoth('Total to move ₱1,329.50');
    await tick(25);
    await tick(26);
    expectBoth('Total to move ₱0.00');
    await tick(23);
    expect(screen.getByText('1 of 4 selected')).toBeInTheDocument();
    expectBoth('Total to move ₱350.00');
  });

  it('Total_InvalidAmount_ShowsFixMessage', async () => {
    render(panel(DAYS));
    for (const wrong of ['', '1,000', '12.345', '-5', 'abc']) {
      await type(26, wrong);
      expectBoth('Fix 1 amount to see the total');
    }
    // The row says which and why: the list can be long.
    expect(amount(26)).toBeInvalid();
    expect(amount(26)).toHaveAccessibleDescription(
      /Enter the amount without commas, such as 1000\.50\.$/,
    );
    expect(amount(25)).toBeValid();
    await type(25, '');
    expect(amount(25)).toBeInvalid();
    expect(amount(25)).not.toHaveAccessibleDescription(/Enter/);
    expectBoth('Fix 2 amounts to see the total');
    await tick(25);
    expectBoth('Fix 1 amount to see the total');
    await type(26, '0');
    expectBoth('Total to move ₱837.00');
  });

  it('Total_LedgerChanged_ClearsList', async () => {
    const view = render(panel(DAYS));
    await type(26, '1');
    // The page keeps the days of the last ledger until the new ones arrive.
    view.rerender(panel(DAYS, { ledgerId: 'rent' }));
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.queryByText(/Total to move|₱/)).toBeNull();
    expect(screen.getByText(/Loading business days/)).toBeVisible();

    view.rerender(panel([gcashDay('2026-12-26', 100)], { ledgerId: 'rent' }));
    expect(amount(26)).toHaveValue('1.00');
    expectBoth('Total to move ₱1.00');
  });

  it('shows no days of the last ledger when it opens before the new ones arrive', () => {
    const view = render(panel(DAYS, { loading: true }));
    expect(screen.queryByRole('checkbox')).toBeNull();
    view.rerender(panel([DAYS[0]!]));
    expectBoth('Total to move ₱350.00');
  });

  it('says where each suggestion comes from, without swaps of zero', () => {
    render(
      panel([
        ...DAYS,
        gcashDay('2026-12-27', 10_000, { received: 2_000, sent: 500 }),
      ]),
    );
    expect(
      screen.getByText('Online ₱636.00 − GCash sent ₱54.00'),
    ).toBeVisible();
    expect(screen.getByText('Online ₱729.00')).toBeVisible();
    expect(
      screen.getByText('Online ₱100.00 + GCash received ₱20.00 − GCash sent ₱5.00'),
    ).toBeVisible();
    expect(screen.queryByText(/Gross/)).toBeNull();
  });

  it('names what a day leaves out, and keeps its zero ticked', async () => {
    render(
      panel([
        gcashDay('2026-12-24', 0, { sent: 20_000 }),
        gcashDay('2026-12-25', 72_900),
        gcashDay('2026-12-26', -25_000),
      ]),
    );
    expect(amount(24)).toHaveValue('0.00');
    expect(
      screen.getByText('₱250.00 more was refunded online than came in.'),
    ).toBeVisible();
    expect(
      screen.getByText(
        '₱200.00 more GCash was sent than came in from sales and customers.',
      ),
    ).toBeVisible();
    expect(shown(top())).toBe(
      'Total to move ₱729.00Does not include ₱450.00 that went out on 2 of the ticked days. Record a withdrawal for each.',
    );
    // This bar stays on the screen, so it is low.
    expect(shown(bottom())).toBe('Total to move ₱729.00');
    await tick(26);
    expect(shown(top())).toBe(
      'Total to move ₱729.00Does not include ₱200.00 that went out on 24 Dec. Record a withdrawal for it.',
    );
    await tick(24);
    expectBoth('Total to move ₱729.00');
  });

  it('tells the page which ticked days still need a withdrawal', async () => {
    api.saveBulk.mockResolvedValue([]);
    const onSaved = vi.fn();
    const short = gcashDay('2026-12-24', 0, { sent: 20_000 });
    render(
      panel(
        [short, DAYS[2]!, gcashDay('2026-12-26', 0, { sent: 5_000 })],
        { onSaved },
      ),
    );
    await tick(26);
    await user.click(
      screen.getByRole('button', { name: 'Save selected deposits' }),
    );
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(2, [short]));
  });

  it('announces only the total at the top', () => {
    render(panel(DAYS));
    expect(top()).toHaveAttribute('aria-live', 'polite');
    expect(bottom()).not.toHaveAttribute('aria-live');
    expect(bottom().closest('[aria-live]')).toBeNull();
  });

  it('follows a suggestion that changed, but never an amount that was typed', async () => {
    const without = DAYS.map((day) => ({
      ...day,
      gcash: undefined,
      suggestedAmountCents: null,
    }));
    const view = render(panel(without));
    await user.type(amount(25), '7');
    expectBoth('Total to move ₱0.00');
    // The owner switched the suggestion on.
    view.rerender(panel(DAYS));
    expect(amount(26)).toHaveValue('582.00');
    expect(amount(25)).toHaveValue('7');
    expectBoth('Total to move ₱1,419.00');
    await tick(23);
    view.rerender(
      panel([...DAYS.slice(1), gcashDay('2026-12-23', 40_000)]),
    );
    expect(amount(23)).toHaveValue('400.00');
    expectBoth('Total to move ₱1,069.00');
  });

  it.each([
    ['no answer', new TypeError('Failed to fetch')],
    ['a gateway error', new JournalApiError(502, ['Bad gateway'])],
  ])('says after %s that nobody knows, and loads the list again', async (_name, error) => {
    api.saveBulk.mockRejectedValue(error);
    const onRefresh = vi.fn();
    render(panel(DAYS, { onRefresh }));
    await user.click(
      screen.getByRole('button', { name: 'Save selected deposits' }),
    );
    expect(
      await screen.findByText(/could not confirm that these deposits were saved/),
    ).toBeVisible();
    expect(screen.queryByText(/not saved/i, { selector: 'strong, h3' })).toBeNull();
    await waitFor(() => expect(onRefresh).toHaveBeenCalledTimes(1));
  });

  it.each([
    ['saved', () => Promise.resolve([])],
    ['refused', () => Promise.reject(new JournalApiError(409, ['Taken']))],
    ['lost', () => Promise.reject(new TypeError('Failed to fetch'))],
  ])('waits for the new list after a %s save', async (_name, answer) => {
    api.saveBulk.mockImplementation(answer);
    const view = render(panel(DAYS));
    const save = () =>
      screen.getByRole('button', { name: 'Save selected deposits' });
    // Saved days leave the list at once, so one day stays to look at.
    await user.click(screen.getAllByRole('checkbox').at(-1)!);
    await user.dblClick(save());
    await waitFor(() => expect(save()).toBeDisabled());
    await user.click(save());
    expect(api.saveBulk).toHaveBeenCalledTimes(1);

    view.rerender(panel(DAYS.slice(0, 2)));
    expect(save()).toBeEnabled();
  });

  it('keeps room for every text, so a tick moves nothing', () => {
    render(panel([gcashDay('2026-12-24', 0, { sent: 20_000 })]));
    const room = within(top()).getAllByText(/Does not include/);
    expect(room.length).toBeGreaterThan(1);
    expect(room.filter((node) => node.closest('[aria-hidden="true"]'))).toHaveLength(
      room.length - 1,
    );
  });
});
