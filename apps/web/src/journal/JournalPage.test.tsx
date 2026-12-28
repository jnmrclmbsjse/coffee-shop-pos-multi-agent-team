import {
  cents,
  JournalSuggestionKind,
  type JournalDeposit,
  type JournalLedgerBalance,
  type JournalMissingDay,
} from '@coffee-shop/shared';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { JournalPage } from './JournalPage';
import { JournalApiError, type JournalLedgerDetail } from './api';

const api = vi.hoisted(() => ({
  createDeposit: vi.fn(),
  createLedger: vi.fn(),
  createWithdrawal: vi.fn(),
  deleteDeposit: vi.fn(),
  deleteWithdrawal: vi.fn(),
  getLedger: vi.fn(),
  getRate: vi.fn(),
  listLedgers: vi.fn(),
  listMissingDays: vi.fn(),
  saveBulk: vi.fn(),
  updateDeposit: vi.fn(),
  updateLedger: vi.fn(),
  updateRate: vi.fn(),
  updateWithdrawal: vi.fn(),
}));

vi.mock('./api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./api')>();
  return {
    ...actual,
    createJournalDeposit: api.createDeposit,
    createJournalLedger: api.createLedger,
    createJournalWithdrawal: api.createWithdrawal,
    deleteJournalDeposit: api.deleteDeposit,
    deleteJournalWithdrawal: api.deleteWithdrawal,
    createJournalDepositsBulk: api.saveBulk,
    getJournalLedger: api.getLedger,
    getJournalSuggestionRate: api.getRate,
    listJournalLedgers: api.listLedgers,
    listJournalMissingDays: api.listMissingDays,
    updateJournalDeposit: api.updateDeposit,
    updateJournalLedger: api.updateLedger,
    updateJournalSuggestionRate: api.updateRate,
    updateJournalWithdrawal: api.updateWithdrawal,
  };
});

const rent: JournalLedgerBalance = {
  id: 'ledger-rent',
  name: 'Rent',
  startDate: '2026-09-01',
  startingBalanceCents: cents(10_000),
  balanceCents: cents(-5_000),
  suggestionKind: JournalSuggestionKind.RENT_PERCENT_OF_ROUNDED_GROSS,
  isBuiltIn: true,
  locationId: null,
  createdAt: '2026-09-01T00:00:00.000Z',
};

const zeroDeposit: JournalDeposit = {
  id: 'deposit-zero',
  ledgerId: rent.id,
  businessDate: '2026-10-01',
  amountCents: cents(0),
  note: null,
  locationId: null,
  recordedByUserId: 'admin-1',
  recordedAt: '2026-10-01T10:00:00.000Z',
  updatedByUserId: 'admin-1',
  updatedAt: '2026-10-01T10:00:00.000Z',
};

const detail: JournalLedgerDetail = {
  ...rent,
  deposits: [zeroDeposit],
  withdrawals: [
    {
      id: 'withdrawal-1',
      ledgerId: rent.id,
      withdrawnOn: '2026-09-30',
      amountCents: cents(15_000),
      note: 'September rent transfer',
      locationId: null,
      recordedByUserId: 'admin-1',
      recordedAt: '2026-09-30T10:00:00.000Z',
      updatedByUserId: 'admin-1',
      updatedAt: '2026-09-30T10:00:00.000Z',
    },
  ],
};

const manual: JournalLedgerBalance = {
  id: 'ledger-manual',
  name: 'Staff meals',
  startDate: '2026-09-01',
  startingBalanceCents: cents(0),
  balanceCents: cents(0),
  suggestionKind: JournalSuggestionKind.NONE,
  isBuiltIn: false,
  locationId: null,
  createdAt: '2026-09-01T00:00:00.000Z',
};

/** A real ₱0 suggestion — Chair below its gross threshold. */
const zeroSuggestionDay: JournalMissingDay = {
  businessDate: '2026-10-02',
  grossSalesCents: cents(79_900),
  suggestedAmountCents: cents(0),
};

const positiveSuggestionDay: JournalMissingDay = {
  businessDate: '2026-10-03',
  grossSalesCents: cents(780_000),
  suggestedAmountCents: cents(80_000),
};

/** No suggestion at all — a fully manual ledger. */
const noSuggestionDay: JournalMissingDay = {
  businessDate: '2026-10-04',
  grossSalesCents: cents(500_000),
  suggestedAmountCents: null,
};

const gcash: JournalLedgerBalance = {
  ...manual,
  id: 'ledger-gcash',
  name: 'Gcash',
  suggestionKind: JournalSuggestionKind.ONLINE_SALES,
};

const shortDay = (businessDate: string, sent: number): JournalMissingDay => ({
  businessDate,
  grossSalesCents: cents(500_000),
  suggestedAmountCents: cents(0),
  gcash: {
    onlineSalesCents: cents(0),
    receivedCents: cents(0),
    sentCents: cents(sent),
    shortfallCents: cents(sent),
  },
});

function renderPage(
  options: {
    ledgers?: JournalLedgerBalance[];
    ledgerDetail?: JournalLedgerDetail;
    missingDays?: JournalMissingDay[];
  } = {},
) {
  api.listLedgers.mockResolvedValue(options.ledgers ?? [rent]);
  api.getLedger.mockResolvedValue(options.ledgerDetail ?? detail);
  api.listMissingDays.mockResolvedValue(options.missingDays ?? []);
  return render(<JournalPage />);
}

describe('JournalPage', () => {
  beforeEach(() => {
    vi.useRealTimers();
    Object.values(api).forEach((mock) => mock.mockReset());
  });

  it('shows the server balance as negative and keeps a saved zero deposit visible', async () => {
    renderPage();

    expect(await screen.findByRole('heading', { name: 'Rent' })).toBeInTheDocument();
    expect(screen.getAllByText('−₱50.00')).toHaveLength(2);
    expect(screen.getByText('Negative balance')).toBeInTheDocument();
    expect(screen.getByText('₱0.00')).toBeInTheDocument();
    expect(screen.getByText('Saved ₱0.00 deposit')).toBeInTheDocument();
    expect(screen.getByText('No note')).toBeInTheDocument();
  });

  it('records a zero deposit without treating the amount field as empty', async () => {
    renderPage();
    await screen.findByRole('heading', { name: 'Rent' });
    api.createDeposit.mockResolvedValue({ ...zeroDeposit, id: 'deposit-new' });

    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Record deposit' }));
    const dialog = screen.getByRole('dialog', { name: 'Record deposit' });
    fireEvent.change(within(dialog).getByLabelText(/Business day/), {
      target: { value: '2026-10-02' },
    });
    await user.type(within(dialog).getByLabelText(/Amount/), '0');
    await user.click(within(dialog).getByRole('button', { name: 'Save deposit' }));

    await waitFor(() => {
      expect(api.createDeposit).toHaveBeenCalledWith('ledger-rent', {
        businessDate: '2026-10-02',
        amountCents: cents(0),
        note: null,
      });
    });
    expect(await screen.findByText('Deposit ₱0.00 was recorded.')).toBeInTheDocument();
    expect(api.listLedgers).toHaveBeenCalledTimes(2);
    expect(api.getLedger).toHaveBeenCalledTimes(2);
  });

  it('surfaces a duplicate-day conflict without closing the editor', async () => {
    renderPage();
    await screen.findByRole('heading', { name: 'Rent' });
    api.createDeposit.mockRejectedValue(
      new JournalApiError(
        409,
        ['A deposit is already recorded for 2026-10-01'],
        'businessDate',
        'DUPLICATE_JOURNAL_DEPOSIT',
      ),
    );

    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Record deposit' }));
    const dialog = screen.getByRole('dialog', { name: 'Record deposit' });
    fireEvent.change(within(dialog).getByLabelText(/Business day/), {
      target: { value: '2026-10-01' },
    });
    await user.type(within(dialog).getByLabelText(/Amount/), '100');
    await user.click(within(dialog).getByRole('button', { name: 'Save deposit' }));

    expect(
      await within(dialog).findByText(
        'Rent already has a deposit for October 1, 2026. The existing deposit was not changed.',
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: 'Record deposit' })).toBeInTheDocument();
  });

  it('moves the start date forward so earlier closed days stop being outstanding', async () => {
    renderPage({ missingDays: [positiveSuggestionDay] });
    await screen.findByRole('heading', { name: 'Rent' });
    api.updateLedger.mockResolvedValue({
      ...rent,
      startDate: '2026-10-06',
      startingBalanceCents: cents(250_000),
    });

    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Change start date' }));
    const dialog = screen.getByRole('dialog', { name: 'Change Rent start date' });
    expect(within(dialog).queryByLabelText(/Ledger name/)).not.toBeInTheDocument();
    expect(within(dialog).getByLabelText(/Starting balance/)).toHaveValue('100.00');
    fireEvent.change(within(dialog).getByLabelText(/Start date/), {
      target: { value: '2026-10-06' },
    });
    await user.clear(within(dialog).getByLabelText(/Starting balance/));
    await user.type(within(dialog).getByLabelText(/Starting balance/), '2500');
    api.listMissingDays.mockResolvedValue([]);
    await user.click(within(dialog).getByRole('button', { name: 'Save changes' }));

    await waitFor(() =>
      expect(api.updateLedger).toHaveBeenCalledWith('ledger-rent', {
        startDate: '2026-10-06',
        startingBalanceCents: cents(250_000),
      }),
    );
    expect(
      await screen.findByText(
        'Rent now starts October 6, 2026. Closed days before it are no longer outstanding.',
      ),
    ).toBeInTheDocument();
    await waitFor(() => expect(api.listMissingDays).toHaveBeenCalledTimes(2));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('keeps the start-date dialog open when a deposit is recorded after the new date', async () => {
    renderPage();
    await screen.findByRole('heading', { name: 'Rent' });
    api.updateLedger.mockRejectedValue(
      new JournalApiError(
        400,
        ['startDate must be on or before the earliest recorded deposit (2026-10-01)'],
        'startDate',
        'START_DATE_AFTER_RECORDED_DEPOSIT',
        '2026-10-01',
      ),
    );

    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Change start date' }));
    const dialog = screen.getByRole('dialog', { name: 'Change Rent start date' });
    fireEvent.change(within(dialog).getByLabelText(/Start date/), {
      target: { value: '2026-10-06' },
    });
    await user.click(within(dialog).getByRole('button', { name: 'Save changes' }));

    expect(
      await within(dialog).findByText(
        'A deposit is already recorded for October 1, 2026. Choose that date or earlier, or delete that deposit first.',
      ),
    ).toBeInTheDocument();
  });

  it('retries a selected ledger after its detail request fails', async () => {
    api.listLedgers.mockResolvedValue([rent]);
    api.getLedger
      .mockRejectedValueOnce(new Error('network unavailable'))
      .mockResolvedValueOnce(detail);
    api.listMissingDays.mockResolvedValue([]);
    render(<JournalPage />);

    expect(await screen.findByText('Ledger could not be loaded')).toBeInTheDocument();

    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByRole('heading', { name: 'Rent' })).toBeInTheDocument();
    expect(api.getLedger).toHaveBeenCalledTimes(2);
  });

  it('explains that deleting a deposit makes its day un-recorded and refetches', async () => {
    renderPage();
    await screen.findByRole('heading', { name: 'Rent' });
    api.deleteDeposit.mockResolvedValue(undefined);

    const user = userEvent.setup();
    await user.click(
      screen.getByRole('button', { name: 'Delete deposit from October 1, 2026' }),
    );
    const dialog = screen.getByRole('dialog', { name: 'Delete deposit?' });
    expect(
      within(dialog).getByText(
        'Deleting this deposit makes October 1, 2026 un-recorded again.',
      ),
    ).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Delete deposit' }));

    await waitFor(() => expect(api.deleteDeposit).toHaveBeenCalledWith('deposit-zero'));
    expect(await screen.findByText('Deposit was deleted.')).toBeInTheDocument();
    expect(api.listLedgers).toHaveBeenCalledTimes(2);
    expect(api.getLedger).toHaveBeenCalledTimes(2);
  });

  it('renders a null suggestion differently from a real zero suggestion', async () => {
    renderPage({
      ledgers: [manual],
      ledgerDetail: { ...manual, deposits: [], withdrawals: [] },
      missingDays: [noSuggestionDay],
    });
    await screen.findByRole('heading', { name: 'Staff meals' });

    const manualRow = screen
      .getByRole('cell', { name: 'October 4, 2026' })
      .closest('tr')!;
    expect(
      within(manualRow).getByText('No suggestion available'),
    ).toBeInTheDocument();
    // The silent defect this guards: a `null` suggestion must never read as ₱0.00.
    expect(within(manualRow).queryByText(/₱0\.00 suggested/)).toBeNull();
    expect(within(manualRow).getByText('Not recorded')).toBeInTheDocument();

    api.getLedger.mockResolvedValue({ ...rent, deposits: [], withdrawals: [] });
    api.listLedgers.mockResolvedValue([rent]);
    api.listMissingDays.mockResolvedValue([zeroSuggestionDay]);
    render(<JournalPage />);

    const zeroRow = (await screen.findAllByRole('cell', { name: 'October 2, 2026' }))[0]!
      .closest('tr')!;
    expect(
      within(zeroRow).getByText('₱0.00 suggested, not saved'),
    ).toBeInTheDocument();
  });

  it('switches a ledger without a rule to online sales, and loads it again', async () => {
    renderPage({
      ledgers: [manual],
      ledgerDetail: { ...manual, deposits: [], withdrawals: [] },
      missingDays: [noSuggestionDay],
    });
    await screen.findByRole('heading', { name: 'Staff meals' });
    const switched = {
      ...manual,
      suggestionKind: JournalSuggestionKind.ONLINE_SALES,
    };
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(JSON.stringify(switched)));
    api.listLedgers.mockResolvedValue([switched]);
    api.listMissingDays.mockClear();

    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Suggestion settings' }));
    await user.click(
      screen.getByRole('radio', { name: /^Suggest from online sales/ }),
    );
    const save = screen.getByRole('button', { name: 'Save settings' });
    await waitFor(() =>
      expect(save).not.toHaveAttribute('aria-disabled', 'true'),
    );
    await user.click(save);

    expect(
      await screen.findByText(/apply to every closed day without a deposit/),
    ).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(api.listMissingDays).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole('button', { name: 'Suggestion settings' }));
    expect(
      screen.getByRole('radio', { name: /^Suggest from online sales/ }),
    ).toBeChecked();
    fetchMock.mockRestore();
  });

  it('prefills and saves a real ₱0 suggestion from the deposit editor', async () => {
    renderPage({ missingDays: [zeroSuggestionDay] });
    await screen.findByRole('heading', { name: 'Rent' });
    api.createDeposit.mockResolvedValue({ ...zeroDeposit, id: 'deposit-new' });

    const user = userEvent.setup();
    await user.click(
      screen.getByRole('button', { name: 'Record deposit for October 2, 2026' }),
    );
    const dialog = screen.getByRole('dialog', { name: 'Record deposit' });
    expect(within(dialog).getByLabelText(/Business day/)).toHaveValue('2026-10-02');
    expect(within(dialog).getByLabelText('Amount *')).toHaveValue('0.00');
    expect(
      within(dialog).getByText('₱0.00 suggested, not saved'),
    ).toBeInTheDocument();
    expect(
      within(dialog).getByRole('radio', { name: 'Use suggested amount' }),
    ).toBeChecked();

    await user.click(within(dialog).getByRole('button', { name: 'Save deposit' }));

    await waitFor(() =>
      expect(api.createDeposit).toHaveBeenCalledWith('ledger-rent', {
        businessDate: '2026-10-02',
        amountCents: cents(0),
        note: null,
      }),
    );
  });

  it('stops reading as the suggestion once the administrator overwrites it', async () => {
    renderPage({ missingDays: [positiveSuggestionDay] });
    await screen.findByRole('heading', { name: 'Rent' });

    const user = userEvent.setup();
    await user.click(
      screen.getByRole('button', { name: 'Record deposit for October 3, 2026' }),
    );
    const dialog = screen.getByRole('dialog', { name: 'Record deposit' });
    expect(
      within(dialog).getByText('₱800.00 suggested, not saved'),
    ).toBeInTheDocument();

    const amount = within(dialog).getByLabelText('Amount *');
    await user.clear(amount);
    await user.type(amount, '750');

    expect(within(dialog).queryByText('₱800.00 suggested, not saved')).toBeNull();
    expect(
      within(dialog).getByRole('radio', { name: 'Enter another amount' }),
    ).toBeChecked();

    // Going back to the suggestion restores it rather than leaving the override.
    await user.click(
      within(dialog).getByRole('radio', { name: 'Use suggested amount' }),
    );
    expect(within(dialog).getByLabelText('Amount *')).toHaveValue('800.00');
    expect(
      within(dialog).getByText('₱800.00 suggested, not saved'),
    ).toBeInTheDocument();
  });

  it('refetches missing days after a rate change and offers no effective date', async () => {
    renderPage({ missingDays: [positiveSuggestionDay] });
    await screen.findByRole('heading', { name: 'Rent' });
    api.getRate.mockResolvedValue({
      id: 'rate-1',
      ledgerId: rent.id,
      effectiveFrom: '2026-09-01',
      rentPercentBasisPoints: 1000,
      chairAmountCents: null,
      chairThresholdCents: null,
      locationId: null,
      createdByUserId: 'admin-1',
      createdAt: '2026-09-01T00:00:00.000Z',
    });
    api.updateRate.mockResolvedValue({});

    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Suggestion settings' }));
    const dialog = await screen.findByRole('dialog', {
      name: 'Suggestion settings',
    });
    const percent = await within(dialog).findByLabelText(/Rent percentage/);
    expect(percent).toHaveValue('10');
    // Backdating is deliberately unavailable (ADR 0018 §4).
    expect(dialog.querySelector('input[type="date"]')).toBeNull();
    expect(
      within(dialog).getByText(/Settings cannot be backdated/),
    ).toBeInTheDocument();
    // Chair fields belong to the Chair ledger only.
    expect(within(dialog).queryByLabelText(/Chair amount/)).toBeNull();

    await user.clear(percent);
    await user.type(percent, '12.5');
    await user.click(within(dialog).getByRole('button', { name: 'Save settings' }));

    await waitFor(() =>
      expect(api.updateRate).toHaveBeenCalledWith('ledger-rent', {
        rentPercentBasisPoints: 1250,
      }),
    );
    // Earlier days keep their old suggestion, so the list has to come back from
    // the server rather than being recomputed here.
    await waitFor(() => expect(api.listMissingDays).toHaveBeenCalledTimes(2));
  });

  it('sends only the ticked bulk rows, including a ₱0 one', async () => {
    renderPage({
      missingDays: [zeroSuggestionDay, positiveSuggestionDay],
    });
    await screen.findByRole('heading', { name: 'Rent' });
    api.saveBulk.mockResolvedValue([]);

    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Bulk add' }));

    expect(await screen.findByText('2 of 2 selected')).toBeInTheDocument();
    await user.click(
      screen.getByRole('checkbox', { name: /Include October 3, 2026/ }),
    );
    expect(screen.getByText('1 of 2 selected')).toBeInTheDocument();

    await user.click(
      screen.getByRole('button', { name: 'Save selected deposits' }),
    );

    await waitFor(() =>
      expect(api.saveBulk).toHaveBeenCalledWith('ledger-rent', {
        // The unticked day is absent: the server has no concept of a skipped day.
        deposits: [{ businessDate: '2026-10-02', amountCents: cents(0) }],
      }),
    );
  });

  it('reports that a bulk conflict saved nothing and refetches the list', async () => {
    renderPage({ missingDays: [positiveSuggestionDay] });
    await screen.findByRole('heading', { name: 'Rent' });
    api.saveBulk.mockRejectedValue(
      new JournalApiError(
        409,
        [
          'A deposit is already recorded for one of the selected business days; no deposits were saved',
        ],
        'deposits',
        'DUPLICATE_JOURNAL_DEPOSIT',
      ),
    );

    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Bulk add' }));
    await user.click(
      await screen.findByRole('button', { name: 'Save selected deposits' }),
    );

    expect(
      await screen.findByText(
        'Nothing was saved this time. One of these days already has a deposit.',
      ),
    ).toBeInTheDocument();
    // An earlier try can have saved it, so no title may say otherwise.
    expect(screen.queryByText('Nothing was saved')).toBeNull();
    await waitFor(() => expect(api.listMissingDays).toHaveBeenCalledTimes(2));
    // An earlier try may have saved the day: show its deposit and the balance.
    expect(api.getLedger).toHaveBeenCalledTimes(2);
    // No row-by-row retry: one failed transaction means one failed request.
    expect(api.saveBulk).toHaveBeenCalledTimes(1);
  });

  describe('a withdrawal whose answer is lost', () => {
    const UNCONFIRMED =
      'We could not confirm that this withdrawal was saved. You can save it again in this window: it will not be recorded twice. If you close the window, check the list before you record it again.';
    const user = userEvent.setup();
    const lost = new TypeError('Failed to fetch');
    const refusal = new JournalApiError(400, ['The note is too long.']);
    const savedDifferently = new JournalApiError(
      409,
      ['This entry was already saved, with different values.'],
      undefined,
      'ALREADY_SAVED_DIFFERENTLY',
    );
    const saveIds = () =>
      api.createWithdrawal.mock.calls.map(
        ([, input]) => input.clientGeneratedId as string,
      );
    const openWindow = async () => {
      await user.click(
        await screen.findByRole('button', { name: 'Record withdrawal' }),
      );
      const dialog = screen.getByRole('dialog', { name: 'Record withdrawal' });
      await user.type(within(dialog).getByLabelText(/^Amount/), '200');
      return dialog;
    };
    const save = async (dialog: HTMLElement) =>
      user.click(
        within(dialog).getByRole('button', { name: 'Save withdrawal' }),
      );

    it.each([
      ['no answer', lost],
      ['a gateway error', new JournalApiError(502, ['Bad gateway'])],
    ])('is saved once when the owner tries again after %s', async (_name, error) => {
      api.createWithdrawal.mockRejectedValueOnce(error).mockResolvedValue({});
      renderPage();
      let dialog = await openWindow();
      await save(dialog);
      expect(await within(dialog).findByText(UNCONFIRMED)).toBeVisible();
      expect(within(dialog).getByText('Withdrawal not confirmed')).toBeVisible();
      expect(within(dialog).queryByText('Withdrawal not saved')).toBeNull();
      // It can be in the list by now.
      await waitFor(() => expect(api.getLedger).toHaveBeenCalledTimes(2));

      await save(dialog);
      expect(
        await screen.findByText('Withdrawal ₱200.00 was recorded.'),
      ).toBeVisible();
      dialog = await openWindow();
      await save(dialog);
      await waitFor(() => expect(saveIds()).toHaveLength(3));
      const [first, second, next] = saveIds();
      expect(first).toMatch(/^[0-9a-f-]{36}$/);
      expect(second).toBe(first);
      expect(next).toMatch(/^[0-9a-f-]{36}$/);
      expect(next).not.toBe(first);
    });

    it('is not mixed up with the next one after its window is closed', async () => {
      api.createWithdrawal.mockRejectedValue(lost);
      renderPage();
      let dialog = await openWindow();
      await save(dialog);
      await within(dialog).findByText(UNCONFIRMED);
      await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
      dialog = await openWindow();
      expect(within(dialog).queryByText(UNCONFIRMED)).toBeNull();
      await save(dialog);
      await within(dialog).findByText(UNCONFIRMED);
      expect(new Set(saveIds()).size).toBe(2);
    });

    it('gets a new save after a clear refusal', async () => {
      api.createWithdrawal.mockRejectedValue(refusal);
      renderPage();
      const dialog = await openWindow();
      await save(dialog);
      expect(await within(dialog).findByText('The note is too long.')).toBeVisible();
      expect(within(dialog).getByText('Withdrawal not saved')).toBeVisible();
      await save(dialog);
      await waitFor(() => expect(saveIds()).toHaveLength(2));
      expect(new Set(saveIds()).size).toBe(2);
    });

    it('stays the same save when the second try is refused', async () => {
      api.createWithdrawal
        .mockRejectedValueOnce(lost)
        .mockRejectedValueOnce(refusal)
        .mockResolvedValue({});
      renderPage();
      const dialog = await openWindow();
      await save(dialog);
      await within(dialog).findByText(UNCONFIRMED);
      await save(dialog);
      // The refusal is about the second try. The first can still be saved.
      expect(
        await within(dialog).findByText(`The note is too long. ${UNCONFIRMED}`),
      ).toBeVisible();
      expect(within(dialog).getByText('Withdrawal not confirmed')).toBeVisible();
      await save(dialog);
      await screen.findByText('Withdrawal ₱200.00 was recorded.');
      expect(new Set(saveIds()).size).toBe(1);
    });

    it('says that the first try was saved when the values changed since', async () => {
      api.createWithdrawal
        .mockRejectedValueOnce(lost)
        .mockRejectedValue(savedDifferently);
      renderPage();
      const dialog = await openWindow();
      await save(dialog);
      await within(dialog).findByText(UNCONFIRMED);
      const amount = within(dialog).getByLabelText(/^Amount/);
      await user.clear(amount);
      await user.type(amount, '250');
      await save(dialog);
      expect(
        await within(dialog).findByText('Your first try was saved'),
      ).toBeVisible();
      expect(
        within(dialog).getByText(
          'It has the values you entered then. Your later changes were not saved. Close this window and edit it in the list.',
        ),
      ).toBeVisible();
      await waitFor(() => expect(api.getLedger).toHaveBeenCalledTimes(3));

      // Another tap on Save must not record the changed values as a second one.
      await save(dialog);
      await waitFor(() => expect(saveIds()).toHaveLength(3));
      expect(new Set(saveIds()).size).toBe(1);
    });

    describe('while the page is slow to load again', () => {
      const answerLater = () => {
        let answer: (value: JournalLedgerDetail) => void = () => undefined;
        api.getLedger.mockReturnValueOnce(
          new Promise<JournalLedgerDetail>((resolve) => (answer = resolve)),
        );
        return (value: JournalLedgerDetail) => act(async () => answer(value));
      };

      it('keeps the saved withdrawal in the list when the older answer comes last', async () => {
        api.createWithdrawal.mockRejectedValueOnce(lost).mockResolvedValue({});
        renderPage();
        const dialog = await openWindow();
        const answerFirstReload = answerLater();
        await save(dialog);
        await within(dialog).findByText(UNCONFIRMED);
        const saved = {
          ...detail.withdrawals[0]!,
          id: 'withdrawal-new',
          note: 'Saved by the second try',
        };
        api.getLedger.mockResolvedValue({
          ...detail,
          withdrawals: [saved, ...detail.withdrawals],
        });
        await save(dialog);
        expect(await screen.findByText(saved.note)).toBeVisible();

        await answerFirstReload(detail);
        expect(screen.getByText(saved.note)).toBeVisible();
      });

      it('shows the ledger that the owner chose in the meantime', async () => {
        api.createWithdrawal.mockRejectedValueOnce(lost);
        renderPage({ ledgers: [rent, manual] });
        const dialog = await openWindow();
        const answerReload = answerLater();
        await save(dialog);
        await within(dialog).findByText(UNCONFIRMED);
        await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
        api.getLedger.mockResolvedValue({
          ...manual,
          deposits: [],
          withdrawals: [],
        });
        await user.click(screen.getByRole('button', { name: /^Staff meals/ }));
        await screen.findByRole('heading', { name: 'Staff meals' });

        await answerReload(detail);
        expect(screen.getByRole('heading', { name: 'Staff meals' })).toBeVisible();
      });
    });

    it('does not say that a change of an entry failed', async () => {
      api.updateWithdrawal.mockRejectedValue(lost);
      renderPage();
      await user.click(
        await screen.findByRole('button', { name: /^Edit withdrawal from/ }),
      );
      const dialog = screen.getByRole('dialog', { name: 'Edit withdrawal' });
      await save(dialog);
      expect(
        await within(dialog).findByText(
          'We could not confirm that this change was saved. Close this window and check the list before you save again.',
        ),
      ).toBeVisible();
      expect(within(dialog).getByText('Withdrawal not confirmed')).toBeVisible();
    });
  });

  describe('a day on which more GCash went out than came in', () => {
    const SOURCES = 'Online ₱0.00 − GCash sent ₱200.00';
    const SHORTFALL =
      '₱200.00 more GCash was sent than came in from sales and customers.';
    const user = userEvent.setup();

    /** Its notice is at the top, and Save at the end of a long page. */
    const expectReminder = async (text: string) => {
      const reminder = await screen.findByText(text);
      expect(reminder).toBeVisible();
      await waitFor(() => expect(reminder).toHaveFocus());
    };
    const saveBulk = async () => {
      await user.click(screen.getByText('Bulk add', { exact: true }));
      await user.click(
        await screen.findByRole('button', { name: 'Save selected deposits' }),
      );
    };
    const recordDeposit = async () => {
      await user.click(
        await screen.findByRole('button', { name: /^Record deposit for/ }),
      );
      await user.click(screen.getByRole('button', { name: 'Save deposit' }));
    };
    const LATER = shortDay('2026-12-26', 20_000);
    const EARLIER = shortDay('2026-12-24', 5_000);
    const ONE = 'Record a withdrawal of ₱200.00 for 26 Dec.';
    const BOTH =
      'Record a withdrawal of ₱200.00 for 26 Dec and of ₱50.00 for 24 Dec.';

    async function open(days: JournalMissingDay[]) {
      renderPage({
        ledgers: [gcash],
        ledgerDetail: { ...gcash, deposits: [], withdrawals: [] },
        missingDays: days,
      });
      await screen.findByRole('heading', { name: 'Gcash' });
    }

    it('says so in the row and in the deposit window, and reminds after the save', async () => {
      api.createDeposit.mockResolvedValue(zeroDeposit);
      await open([shortDay('2026-12-26', 20_000)]);
      const row = (await screen.findByText('Outstanding day')).closest('tr')!;
      expect(row).toHaveTextContent('₱0.00 suggested, not saved');
      expect(row).toHaveTextContent(SOURCES);
      expect(row).toHaveTextContent(SHORTFALL);
      expect(row).not.toHaveTextContent('Gross');

      await user.click(within(row).getByRole('button', { name: /^Record deposit/ }));
      const dialog = screen.getByRole('dialog', { name: 'Record deposit' });
      expect(within(dialog).getByText(SOURCES)).toBeVisible();
      expect(within(dialog).getByText(SHORTFALL)).toBeVisible();
      await user.click(
        within(dialog).getByRole('button', { name: 'Save deposit' }),
      );
      expect(
        await screen.findByText('Deposit ₱0.00 was recorded.'),
      ).toBeVisible();
      await expectReminder(ONE);
    });

    it('reminds of each ticked day after Bulk add, until the owner is done', async () => {
      api.saveBulk.mockResolvedValue([]);
      api.createWithdrawal.mockResolvedValue({});
      await open([
        EARLIER,
        { ...positiveSuggestionDay, businessDate: '2026-12-25' },
        LATER,
      ]);
      await saveBulk();
      expect(
        await screen.findByText('3 deposits were recorded.'),
      ).toBeVisible();
      await expectReminder(BOTH);

      await user.click(screen.getByText('Activity', { exact: true }));
      await user.click(
        await screen.findByRole('button', { name: 'Record withdrawal' }),
      );
      const dialog = screen.getByRole('dialog', { name: 'Record withdrawal' });
      await user.type(within(dialog).getByLabelText(/^Amount/), '200');
      await user.click(
        within(dialog).getByRole('button', { name: 'Save withdrawal' }),
      );
      expect(
        await screen.findByText('Withdrawal ₱200.00 was recorded.'),
      ).toBeVisible();
      expect(screen.getByText(BOTH)).toBeVisible();

      const done = screen.getByRole('button', { name: 'Done' });
      await waitFor(() =>
        expect(done).not.toHaveAttribute('aria-disabled', 'true'),
      );
      await user.click(done);
      expect(screen.queryByText(BOTH)).toBeNull();
    });

    it('reminds after a lost answer only of the days that were saved', async () => {
      api.saveBulk.mockRejectedValue(new TypeError('Failed to fetch'));
      await open([EARLIER, LATER]);
      await screen.findAllByText('Outstanding day');
      let loaded: (days: JournalMissingDay[]) => void = () => undefined;
      api.listMissingDays.mockReturnValue(
        new Promise((resolve) => (loaded = resolve)),
      );
      await saveBulk();
      await screen.findByText(/could not confirm that these deposits/);
      expect(screen.queryByText(/Record a withdrawal of/)).toBeNull();
      loaded([EARLIER]);
      await expectReminder(ONE);
    });

    it('does not remind after a lost answer when nothing was saved', async () => {
      api.saveBulk.mockRejectedValue(new TypeError('Failed to fetch'));
      await open([EARLIER, LATER]);
      await saveBulk();
      await waitFor(() => expect(api.listMissingDays).toHaveBeenCalledTimes(2));
      expect(await screen.findByText('2 of 2 selected')).toBeVisible();
      expect(screen.queryByText(/Record a withdrawal of/)).toBeNull();
      expect(api.getLedger).toHaveBeenCalledTimes(2);
    });

    it('shows the reminder only on its own ledger, and takes the focus once', async () => {
      api.createDeposit.mockResolvedValue(zeroDeposit);
      await open([LATER]);
      api.listLedgers.mockResolvedValue([gcash, manual]);
      api.getLedger.mockImplementation(async (id: string) => ({
        ...(id === gcash.id ? gcash : manual),
        deposits: [],
        withdrawals: [],
      }));
      await recordDeposit();
      await expectReminder(ONE);
      await user.click(
        await screen.findByRole('button', { name: /^Staff meals/ }),
      );
      expect(screen.queryByText(ONE)).toBeNull();
      await user.click(screen.getByRole('button', { name: /^Gcash/ }));
      expect(await screen.findByText(ONE)).toBeVisible();
      expect(screen.getByText(ONE)).not.toHaveFocus();
    });

    it.each([
      ['no answer', new TypeError('Failed to fetch')],
      ['a gateway error', new JournalApiError(502, ['Bad gateway'])],
    ])('does not say that a deposit failed after %s, and reminds when its window is closed', async (_name, error) => {
      api.createDeposit.mockRejectedValue(error);
      await open([LATER]);
      await screen.findByText('Outstanding day');
      api.listMissingDays.mockResolvedValue([]);
      await recordDeposit();
      const dialog = screen.getByRole('dialog', { name: 'Record deposit' });
      expect(
        await within(dialog).findByText(
          'We could not confirm that this deposit was saved. Close this window and check the list before you save again.',
        ),
      ).toBeVisible();
      expect(dialog).not.toHaveTextContent(/not saved$|could not be saved/i);
      expect(within(dialog).getByText('Deposit not confirmed')).toBeVisible();

      const reminder = await screen.findByText(ONE);
      expect(dialog).toContainElement(document.activeElement as HTMLElement);
      await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
      await waitFor(() => expect(reminder).toHaveFocus());
      await new Promise((resolve) => requestAnimationFrame(resolve));
      expect(reminder).toHaveFocus();
    });

    it('reminds when a second try says that the day already has a deposit', async () => {
      api.createDeposit
        .mockRejectedValueOnce(new TypeError('Failed to fetch'))
        .mockRejectedValueOnce(new JournalApiError(409, ['Already recorded']));
      await open([LATER]);
      await screen.findByText('Outstanding day');
      await recordDeposit();
      const dialog = screen.getByRole('dialog', { name: 'Record deposit' });
      await within(dialog).findByText('Deposit not confirmed');
      await waitFor(() => expect(api.listMissingDays).toHaveBeenCalledTimes(2));
      expect(screen.queryByText(ONE)).toBeNull();

      // The first try only arrived after the list was loaded.
      api.listMissingDays.mockResolvedValue([]);
      await user.click(
        within(dialog).getByRole('button', { name: 'Save deposit' }),
      );
      expect(
        await within(dialog).findByText(/^Gcash already has a deposit for/),
      ).toBeVisible();
      // The first try did save it.
      expect(within(dialog).queryByText('Deposit not saved')).toBeNull();
      expect(await screen.findByText(ONE)).toBeVisible();
      expect(api.getLedger).toHaveBeenCalledTimes(3);
    });

    it('says that a deposit was saved when the page cannot be loaded again', async () => {
      api.createDeposit.mockResolvedValue(zeroDeposit);
      await open([LATER]);
      await screen.findByText('Outstanding day');
      api.getLedger.mockRejectedValueOnce(new TypeError('Failed to fetch'));
      await recordDeposit();
      expect(
        await screen.findByText('Deposit ₱0.00 was recorded.'),
      ).toBeVisible();
      expect(screen.getByText(ONE)).toBeVisible();
      expect(await screen.findByText(/may be out of date/)).toBeVisible();
      expect(
        screen.getByText('Saved, but this page could not be loaded again'),
      ).toBeVisible();
      await user.click(screen.getByRole('button', { name: 'Try again' }));
      await waitFor(() =>
        expect(screen.queryByText(/may be out of date/)).toBeNull(),
      );
      expect(api.getLedger).toHaveBeenCalledTimes(3);
    });
  });

  it('takes no amount from the last ledger while the days of the next one load', async () => {
    api.listLedgers.mockResolvedValue([rent, manual]);
    api.getLedger.mockImplementation(async (id: string) =>
      id === rent.id ? detail : { ...manual, deposits: [], withdrawals: [] },
    );
    api.listMissingDays.mockImplementation((id: string) =>
      id === rent.id
        ? Promise.resolve([positiveSuggestionDay])
        : new Promise(() => undefined),
    );
    render(<JournalPage />);
    const user = userEvent.setup();
    expect(await screen.findByText('Outstanding day')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /^Staff meals/ }));
    await screen.findByRole('heading', { name: 'Staff meals' });
    expect(screen.queryByText('Outstanding day')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Record deposit' }));
    const dialog = screen.getByRole('dialog', { name: 'Record deposit' });
    expect(within(dialog).getByLabelText(/^Amount/)).toHaveValue('');
    expect(within(dialog).queryByText(/suggested/)).toBeNull();
  });

  it('does not say that a ledger is empty before its days are known', async () => {
    renderPage({ ledgerDetail: { ...rent, deposits: [], withdrawals: [] } });
    let fail: (error: Error) => void = () => undefined;
    api.listMissingDays.mockReturnValueOnce(
      new Promise((_, reject) => (fail = reject)),
    );
    await screen.findByRole('heading', { name: 'Rent' });
    expect(screen.getByText(/Loading business days/)).toBeVisible();
    expect(screen.queryByText('No activity yet')).toBeNull();
    fail(new TypeError('Failed to fetch'));
    expect(
      await screen.findByText(/Closed business days could not be loaded/),
    ).toBeVisible();
    expect(screen.queryByText('No activity yet')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('No activity yet')).toBeVisible();
    expect(screen.queryByText(/could not be loaded/)).toBeNull();
  });

  it('does not say that a delete failed when its answer is lost', async () => {
    renderPage();
    api.deleteDeposit.mockRejectedValue(new TypeError('Failed to fetch'));
    const user = userEvent.setup();
    await user.click(
      await screen.findByRole('button', { name: /^Delete deposit/ }),
    );
    api.getLedger.mockResolvedValue({ ...detail, deposits: [] });
    await user.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: /^Delete/ }),
    );
    expect(
      await screen.findByText(
        'We could not confirm that this entry was deleted. Check the list before you try again.',
      ),
    ).toBeVisible();
    await waitFor(() =>
      expect(
        screen.queryByRole('button', { name: /^Delete deposit/ }),
      ).toBeNull(),
    );
  });

  it('says that a delete was done when the page cannot be loaded again', async () => {
    renderPage();
    await screen.findByRole('heading', { name: 'Rent' });
    api.deleteDeposit.mockResolvedValue(undefined);
    api.getLedger.mockRejectedValue(new TypeError('Failed to fetch'));
    await userEvent.click(
      screen.getByRole('button', { name: /^Delete deposit/ }),
    );
    await userEvent.click(
      screen.getByRole('button', { name: 'Delete deposit' }),
    );
    const title = 'Done, but this page could not be loaded again';
    expect(await screen.findByText(title)).toBeVisible();
    expect(screen.getByText('Deposit was deleted.')).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(api.getLedger).toHaveBeenCalledTimes(3));
    expect(await screen.findByText(title)).toBeVisible();
  });

  it('shows the empty bulk list when every eligible day is recorded', async () => {
    renderPage({ missingDays: [] });
    await screen.findByRole('heading', { name: 'Rent' });

    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Bulk add' }));

    expect(await screen.findByText('No deposits to add')).toBeInTheDocument();
    expect(
      screen.getByText('Every eligible closed business day has a recorded deposit.'),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Save selected deposits' }),
    ).toBeNull();
  });
});
