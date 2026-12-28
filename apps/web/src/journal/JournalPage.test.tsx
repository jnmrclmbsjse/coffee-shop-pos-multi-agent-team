import {
  cents,
  JournalSuggestionKind,
  type JournalDeposit,
  type JournalLedgerBalance,
  type JournalMissingDay,
} from '@coffee-shop/shared';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  BrowserRouter,
  Link,
  MemoryRouter,
  Route,
  Routes,
  useLocation,
} from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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

function renderPage(
  options: {
    ledgers?: JournalLedgerBalance[];
    ledgerDetail?: JournalLedgerDetail;
    missingDays?: JournalMissingDay[];
    address?: string;
  } = {},
) {
  api.listLedgers.mockResolvedValue(options.ledgers ?? [rent]);
  api.getLedger.mockResolvedValue(options.ledgerDetail ?? detail);
  api.listMissingDays.mockResolvedValue(options.missingDays ?? []);
  return renderJournal(options.address);
}

function renderJournal(address = '/journal') {
  return render(
    <MemoryRouter initialEntries={[address]}>
      <JournalPage />
    </MemoryRouter>,
  );
}

describe('JournalPage', () => {
  afterEach(() => vi.unstubAllGlobals());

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
        'Rent already has a deposit for 1 Oct 2026. The existing deposit was not changed.',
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
        'Rent now starts 6 Oct 2026. Closed days before it are no longer outstanding.',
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
        'A deposit is already recorded for 1 Oct 2026. Choose that date or earlier, or delete that deposit first.',
      ),
    ).toBeInTheDocument();
  });

  it('retries a selected ledger after its detail request fails', async () => {
    api.listLedgers.mockResolvedValue([rent]);
    api.getLedger
      .mockRejectedValueOnce(new Error('network unavailable'))
      .mockResolvedValueOnce(detail);
    api.listMissingDays.mockResolvedValue([]);
    renderJournal();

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
      screen.getByRole('button', { name: 'Delete deposit from 1 Oct 2026' }),
    );
    const dialog = screen.getByRole('alertdialog', { name: 'Delete deposit?' });
    expect(
      within(dialog).getByText(
        'Deleting this deposit makes 1 Oct 2026 un-recorded again.',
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
      .getByRole('cell', { name: '4 Oct 2026' })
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
    renderJournal();

    const zeroRow = (await screen.findAllByRole('cell', { name: '2 Oct 2026' }))[0]!
      .closest('tr')!;
    expect(
      within(zeroRow).getByText('₱0.00 suggested, not saved'),
    ).toBeInTheDocument();
  });

  it('hides the suggestion settings affordance for a fully manual ledger', async () => {
    renderPage({
      ledgers: [manual],
      ledgerDetail: { ...manual, deposits: [], withdrawals: [] },
    });
    await screen.findByRole('heading', { name: 'Staff meals' });

    expect(
      screen.queryByRole('button', { name: 'Suggestion settings' }),
    ).toBeNull();
  });

  it('prefills and saves a real ₱0 suggestion from the deposit editor', async () => {
    renderPage({ missingDays: [zeroSuggestionDay] });
    await screen.findByRole('heading', { name: 'Rent' });
    api.createDeposit.mockResolvedValue({ ...zeroDeposit, id: 'deposit-new' });

    const user = userEvent.setup();
    await user.click(
      screen.getByRole('button', { name: 'Record deposit for 2 Oct 2026' }),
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
      screen.getByRole('button', { name: 'Record deposit for 3 Oct 2026' }),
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
      screen.getByRole('checkbox', { name: /Include 3 Oct 2026/ }),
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

    expect(await screen.findByText('Nothing was saved')).toBeInTheDocument();
    expect(
      screen.getByText(/nothing at all was saved/),
    ).toBeInTheDocument();
    await waitFor(() => expect(api.listMissingDays).toHaveBeenCalledTimes(2));
    // No row-by-row retry: one failed transaction means one failed request.
    expect(api.saveBulk).toHaveBeenCalledTimes(1);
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

  it.each([
    ['known', 'ledger-chair', 'Chair'],
    ['unknown', 'ledger-gone', 'Rent'],
    ['empty', '', 'Rent'],
  ])(
    'JournalLedger_FromTheAddress_OpensOrFallsBack (%s)',
    async (_case, asked, opened) => {
      const chair = { ...rent, id: 'ledger-chair', name: 'Chair' };
      renderPage({
        ledgers: [rent, chair],
        address: `/journal?ledger=${asked}`,
      });
      const row = (name: string) =>
        screen.findByRole('button', { name: new RegExp(`^${name}`) });
      expect(await row(opened)).toHaveAttribute('aria-current', 'true');
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();

      const other = opened === 'Chair' ? 'Rent' : 'Chair';
      await userEvent.click(await row(other));
      expect(await row(other)).toHaveAttribute('aria-current', 'true');
    },
  );

  it('BulkAdd_WithTypedAmounts_AsksBeforeLeaving', async () => {
    const confirm = vi.fn().mockReturnValue(false);
    vi.stubGlobal('confirm', confirm);
    const chair = { ...rent, id: 'ledger-chair', name: 'Chair' };
    renderPage({
      ledgers: [rent, chair],
      missingDays: [positiveSuggestionDay],
    });
    const user = userEvent.setup();
    await screen.findByRole('heading', { name: 'Rent' });
    const press = (name: string | RegExp) =>
      user.click(screen.getByRole('button', { name }));
    await press('Bulk add');
    const amount = await waitFor(() => {
      const input = document.getElementById(
        `journal-bulk-amount-${positiveSuggestionDay.businessDate}`,
      );
      expect(input).toHaveValue('800.00');
      return input as HTMLInputElement;
    });

    await press('Activity');
    expect(confirm).not.toHaveBeenCalled();
    await press('Bulk add');
    const typed = await waitFor(() => {
      const input = document.getElementById(amount.id) as HTMLInputElement;
      expect(input).toHaveValue('800.00');
      return input;
    });
    await user.type(typed, '{Backspace}5');

    for (const name of ['Activity', /^Chair/, 'Add ledger']) {
      confirm.mockClear();
      await press(name);
      expect(confirm).toHaveBeenCalledWith(
        'Leave Bulk add without saving? The amounts you typed will be lost.',
      );
      expect(typed).toHaveValue('800.05');
    }
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    // The row's own ledger and tab lose nothing.
    confirm.mockClear();
    await press(/^Rent/);
    await press('Bulk add');
    expect(confirm).not.toHaveBeenCalled();

    confirm.mockReturnValue(true);
    await press('Activity');
    expect(typed).not.toBeInTheDocument();
  });

  it('LedgerSwitch_WhenNextLedgerLoads_CarriesNoAmounts', async () => {
    const day = positiveSuggestionDay.businessDate;
    const chair = { ...rent, id: 'ledger-chair', name: 'Chair' };
    vi.stubGlobal('confirm', vi.fn().mockReturnValue(true));
    renderPage({ ledgers: [rent, chair] });
    api.getLedger.mockImplementation(async (id: string) =>
      id === chair.id ? { ...detail, ...chair } : detail,
    );
    let sendChairDays: (days: JournalMissingDay[]) => void = () => undefined;
    api.listMissingDays.mockImplementation((id: string) =>
      id === chair.id
        ? new Promise((resolve) => (sendChairDays = resolve))
        : Promise.resolve([positiveSuggestionDay]),
    );
    const user = userEvent.setup();
    await screen.findByRole('heading', { name: 'Rent' });
    await user.click(screen.getByRole('button', { name: 'Bulk add' }));
    const amount = () =>
      document.getElementById(
        `journal-bulk-amount-${day}`,
      ) as HTMLInputElement | null;
    await waitFor(() => expect(amount()).toHaveValue('800.00'));
    await user.clear(amount()!);
    await user.type(amount()!, '750');

    await user.click(screen.getByRole('button', { name: /^Chair/ }));
    await screen.findByRole('heading', { name: 'Chair' });
    // Chair's own days are still on their way: Rent's must not stand in.
    expect(amount()).toBeNull();

    sendChairDays([
      { ...positiveSuggestionDay, suggestedAmountCents: cents(10_000) },
    ]);
    await waitFor(() => expect(amount()).toHaveValue('100.00'));
  });

  it.each(['deposit', 'delete', 'start date', 'bulk'] as const)(
    'EntrySave_WhenRefreshFails_StillReportsSaved (%s)',
    async (kind) => {
      renderPage({ missingDays: [positiveSuggestionDay] });
      await screen.findByRole('heading', { name: 'Rent' });
      const user = userEvent.setup();
      const press = async (name: string | RegExp) =>
        user.click(screen.getAllByRole('button', { name }).at(-1)!);
      api.createDeposit.mockResolvedValue(zeroDeposit);
      api.deleteDeposit.mockResolvedValue(undefined);
      api.updateLedger.mockResolvedValue(rent);
      api.saveBulk.mockResolvedValue([]);
      // The save works, then the connection drops.
      api.getLedger.mockRejectedValue(new Error('offline'));

      let saved: string | RegExp;
      if (kind === 'deposit') {
        await press('Record deposit');
        await press('Save deposit');
        saved = 'Deposit ₱800.00 was recorded.';
      } else if (kind === 'delete') {
        await press(/^Delete deposit from/);
        await press('Delete deposit');
        saved = 'Deposit was deleted.';
      } else if (kind === 'start date') {
        await press('Change start date');
        await press('Save changes');
        saved = /^Rent now starts/;
      } else {
        await press('Bulk add');
        await press('Save selected deposits');
        saved = '1 deposit was recorded.';
      }

      expect(await screen.findByText(saved)).toBeInTheDocument();
      expect(
        await screen.findByText('Saved, but this page could not be refreshed'),
      ).toBeInTheDocument();
      expect(screen.queryByText(/could not be (saved|deleted|updated)/)).toBeNull();

      api.getLedger.mockResolvedValue(detail);
      await press('Try again');
      await waitFor(() =>
        expect(screen.queryByRole('alert')).not.toBeInTheDocument(),
      );
    },
  );

  it.each(['answer', 'failure'] as const)(
    'LedgerRefresh_WhenAnOlderOneEndsLast_KeepsTheNewest (%s)',
    async (late) => {
      renderPage({ missingDays: [positiveSuggestionDay] });
      await screen.findByRole('heading', { name: 'Rent' });
      const waiting: {
        resolve: (value: JournalLedgerDetail) => void;
        reject: (reason: Error) => void;
      }[] = [];
      api.getLedger.mockImplementation(
        () =>
          new Promise((resolve, reject) => waiting.push({ resolve, reject })),
      );
      api.createDeposit.mockResolvedValue(zeroDeposit);
      const user = userEvent.setup();
      for (const count of [1, 2]) {
        await user.click(screen.getByRole('button', { name: 'Record deposit' }));
        await user.click(screen.getByRole('button', { name: 'Save deposit' }));
        await waitFor(() => expect(waiting).toHaveLength(count));
      }

      await act(async () =>
        waiting[1]!.resolve({ ...detail, balanceCents: cents(260_000) }),
      );
      expect(screen.getByText('₱2,600.00')).toBeInTheDocument();
      await act(async () => {
        if (late === 'answer') {
          waiting[0]!.resolve({ ...detail, balanceCents: cents(180_000) });
        } else waiting[0]!.reject(new Error('offline'));
      });

      expect(screen.getByText('₱2,600.00')).toBeInTheDocument();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    },
  );

  it('BulkAdd_WhenTheMenuLinkToThisPageIsPressed_AsksFirst', async () => {
    const confirm = vi.fn().mockReturnValue(false);
    vi.stubGlobal('confirm', confirm);
    window.history.pushState({}, '', '/journal?tab=bulk');
    api.listLedgers.mockResolvedValue([rent]);
    api.getLedger.mockResolvedValue(detail);
    api.listMissingDays.mockResolvedValue([noSuggestionDay]);
    render(
      <BrowserRouter>
        <Link to="/journal">Journal in the menu</Link>
        <Link to="/journal?tab=bulk">This address</Link>
        <JournalPage />
      </BrowserRouter>,
    );
    const user = userEvent.setup();
    const amount = await screen.findByLabelText(/^Deposit amount for/);
    await user.type(amount, '5');

    await user.click(screen.getByRole('link', { name: 'This address' }));
    expect(confirm).not.toHaveBeenCalled();
    await user.click(screen.getByRole('link', { name: 'Journal in the menu' }));
    expect(confirm).toHaveBeenCalledOnce();
    expect(amount).toHaveValue('5');
    window.history.pushState({}, '', '/');
  });

  it('BulkAdd_AfterAGoodSave_LeavesWithoutAsking', async () => {
    const confirm = vi.fn().mockReturnValue(false);
    vi.stubGlobal('confirm', confirm);
    renderPage({
      missingDays: [positiveSuggestionDay, noSuggestionDay],
      address: '/journal?tab=bulk',
    });
    const user = userEvent.setup();
    const amount = (day: JournalMissingDay) =>
      document.getElementById(`journal-bulk-amount-${day.businessDate}`)!;
    await waitFor(() => expect(amount(positiveSuggestionDay)).toHaveValue('800.00'));
    await user.type(amount(positiveSuggestionDay), '{Backspace}5');
    api.saveBulk.mockResolvedValue([]);
    // The new list never arrives, so the page still holds the old days.
    api.getLedger.mockReturnValue(new Promise(() => undefined));
    await user.click(
      screen.getByRole('button', { name: 'Save selected deposits' }),
    );
    await screen.findByText('1 deposit was recorded.');

    expect(amount(positiveSuggestionDay)).toBeNull();
    expect(amount(noSuggestionDay)).toHaveValue('');
    await user.click(screen.getByRole('button', { name: 'Activity' }));
    expect(confirm).not.toHaveBeenCalled();
  });

  it('BulkAdd_WhenTheRefreshFails_KeepsTheTypedAmounts', async () => {
    renderPage({
      missingDays: [positiveSuggestionDay],
      address: '/journal?tab=bulk',
    });
    const user = userEvent.setup();
    const amount = await screen.findByLabelText(/^Deposit amount for/);
    await user.clear(amount);
    await user.type(amount, '123.45');
    api.saveBulk.mockRejectedValueOnce(new JournalApiError(409, ['Taken']));
    api.listMissingDays.mockRejectedValue(new Error('offline'));
    await user.click(
      screen.getByRole('button', { name: 'Save selected deposits' }),
    );
    expect(
      await screen.findByText('Missing days could not be loaded'),
    ).toBeInTheDocument();
    expect(screen.queryByText(/has been refreshed/)).toBeNull();
    expect(screen.getByLabelText(/^Deposit amount for/)).toHaveValue('123.45');

    api.listMissingDays.mockResolvedValue([{ ...positiveSuggestionDay }]);
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() =>
      expect(screen.queryByText('Missing days could not be loaded')).toBeNull(),
    );
    expect(screen.getByLabelText(/^Deposit amount for/)).toHaveValue('123.45');
    api.saveBulk.mockResolvedValue([]);
    await user.click(
      screen.getByRole('button', { name: 'Save selected deposits' }),
    );
    expect(api.saveBulk).toHaveBeenLastCalledWith(rent.id, {
      deposits: [
        {
          businessDate: positiveSuggestionDay.businessDate,
          amountCents: cents(12_345),
        },
      ],
    });
  });

  it('BulkAdd_SavedThenNotRefreshed_OffersTheDayNoMore', async () => {
    renderPage({
      missingDays: [positiveSuggestionDay],
      address: '/journal?tab=bulk',
    });
    const user = userEvent.setup();
    await screen.findByLabelText(/^Deposit amount for/);
    api.saveBulk.mockResolvedValue([]);
    api.getLedger.mockResolvedValue({
      ...detail,
      deposits: [
        { ...zeroDeposit, businessDate: positiveSuggestionDay.businessDate },
      ],
    });
    api.listMissingDays.mockRejectedValue(new Error('offline'));
    await user.click(
      screen.getByRole('button', { name: 'Save selected deposits' }),
    );
    await screen.findByText('Missing days could not be loaded');
    await user.click(screen.getByRole('button', { name: 'Activity' }));
    expect(screen.getAllByText('3 Oct 2026')).toHaveLength(1);
    await user.click(screen.getByRole('button', { name: 'Bulk add' }));
    expect(screen.queryByLabelText(/^Deposit amount for/)).toBeNull();
  });

  it('BulkAdd_WhenASuggestionChanges_UntouchedRowsFollowIt', async () => {
    const other = { ...positiveSuggestionDay, businessDate: '2026-10-05' };
    renderPage({
      missingDays: [positiveSuggestionDay, other],
      address: '/journal?tab=bulk',
    });
    const user = userEvent.setup();
    await user.click(await screen.findByLabelText('Include 5 Oct 2026'));
    const changed = (day: JournalMissingDay) => ({
      ...day,
      suggestedAmountCents: cents(90_000),
    });
    api.listMissingDays.mockResolvedValue([
      changed(positiveSuggestionDay),
      changed(other),
    ]);
    await user.click(screen.getByRole('button', { name: 'Refresh list' }));
    await waitFor(() =>
      expect(screen.getAllByText('₱900.00 suggested, not saved')).toHaveLength(2),
    );
    expect(screen.getByLabelText('Include 5 Oct 2026')).not.toBeChecked();
    api.saveBulk.mockResolvedValue([]);
    await user.click(
      screen.getByRole('button', { name: 'Save selected deposits' }),
    );
    expect(api.saveBulk).toHaveBeenCalledWith(rent.id, {
      deposits: [
        {
          businessDate: positiveSuggestionDay.businessDate,
          amountCents: cents(90_000),
        },
      ],
    });
  });

  it('BulkAdd_WhenADepositWasDeletedElsewhere_RefreshBringsTheDayBack', async () => {
    renderPage({
      ledgerDetail: {
        ...detail,
        deposits: [
          { ...zeroDeposit, businessDate: positiveSuggestionDay.businessDate },
        ],
      },
      missingDays: [noSuggestionDay],
      address: '/journal?tab=bulk',
    });
    const user = userEvent.setup();
    const amount = await screen.findByLabelText('Deposit amount for 4 Oct 2026');
    await user.type(amount, '55');
    api.getLedger.mockResolvedValue({ ...detail, deposits: [] });
    api.listMissingDays.mockResolvedValue([
      positiveSuggestionDay,
      noSuggestionDay,
    ]);
    await user.click(screen.getByRole('button', { name: 'Refresh list' }));

    expect(
      await screen.findByLabelText('Deposit amount for 3 Oct 2026'),
    ).toBeInTheDocument();
    expect(amount).toBeInTheDocument();
    expect(amount).toHaveValue('55');
  });

  it('BulkAdd_WhenTheLedgerCannotBeRefreshed_SaysSoInTheList', async () => {
    renderPage({
      missingDays: [positiveSuggestionDay],
      address: '/journal?tab=bulk',
    });
    const user = userEvent.setup();
    const refresh = await screen.findByRole('button', { name: 'Refresh list' });
    await waitFor(() => expect(refresh).toBeEnabled());
    api.getLedger.mockRejectedValue(new Error('offline'));
    await user.click(refresh);

    expect(
      await screen.findByText('Missing days could not be loaded'),
    ).toBeInTheDocument();
    expect(screen.queryByText(/^Saved, but/)).toBeNull();
    expect(screen.getByLabelText(/^Deposit amount for/)).toBeInTheDocument();
    expect(refresh).toBeEnabled();
  });

  it('BulkAdd_RefreshPressedAfterASaveThenOffline_StillSaysSaved', async () => {
    renderPage({
      missingDays: [positiveSuggestionDay, noSuggestionDay],
      address: '/journal?tab=bulk',
    });
    const user = userEvent.setup();
    const refresh = await screen.findByRole('button', { name: 'Refresh list' });
    await screen.findByLabelText('Deposit amount for 3 Oct 2026');
    api.saveBulk.mockResolvedValue([]);
    api.getLedger.mockReturnValueOnce(new Promise(() => undefined));
    await user.click(
      screen.getByRole('button', { name: 'Save selected deposits' }),
    );
    await screen.findByText('1 deposit was recorded.');
    api.getLedger.mockRejectedValueOnce(new Error('offline'));
    await user.click(refresh);

    expect(
      await screen.findByText('Saved, but this page could not be refreshed'),
    ).toBeInTheDocument();
    expect(
      screen.getByText('Missing days could not be loaded'),
    ).toBeInTheDocument();

    // Nothing is owed any more once one refresh has worked.
    await user.click(refresh);
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    await waitFor(() => expect(refresh).not.toHaveAttribute('aria-busy'));
    api.getLedger.mockRejectedValueOnce(new Error('offline'));
    await user.click(refresh);
    await screen.findByText('Missing days could not be loaded');
    expect(screen.queryByText(/^Saved, but/)).toBeNull();
  });

  it('BulkAdd_WhileTheListIsRefreshed_KeepsFocusAndIgnoresAnotherPress', async () => {
    renderPage({
      missingDays: [positiveSuggestionDay],
      address: '/journal?tab=bulk',
    });
    const user = userEvent.setup();
    const refresh = await screen.findByRole('button', { name: 'Refresh list' });
    await screen.findByLabelText(/^Deposit amount for/);
    let answer!: (value: JournalLedgerDetail) => void;
    api.getLedger.mockReturnValue(
      new Promise((resolve) => (answer = resolve)),
    );
    api.getLedger.mockClear();
    await user.click(refresh);
    expect(refresh).toHaveAttribute('aria-busy', 'true');
    // A browser takes focus away from a disabled button.
    expect(refresh).toBeEnabled();
    await user.click(refresh);
    expect(api.getLedger).toHaveBeenCalledTimes(1);

    await act(async () => answer(detail));
    await waitFor(() => expect(refresh).not.toHaveAttribute('aria-busy'));
    expect(refresh).toHaveFocus();
  });

  it('Activity_WhenTryAgainIsPressed_ReadsTheLedgerToo', async () => {
    api.listLedgers.mockResolvedValue([rent]);
    api.getLedger.mockResolvedValue({
      ...detail,
      deposits: [
        { ...zeroDeposit, businessDate: positiveSuggestionDay.businessDate },
      ],
    });
    api.listMissingDays.mockRejectedValue(new Error('offline'));
    renderJournal();
    const user = userEvent.setup();
    await screen.findByText('Missing days could not be loaded');
    api.getLedger.mockResolvedValue({ ...detail, deposits: [] });
    api.listMissingDays.mockResolvedValue([positiveSuggestionDay]);
    await user.click(screen.getByRole('button', { name: 'Try again' }));

    expect(
      await screen.findByText('₱800.00 suggested, not saved'),
    ).toBeInTheDocument();
    expect(screen.getAllByText('3 Oct 2026')).toHaveLength(1);
  });

  it('BulkAdd_LeftDuringASave_AsksFirst', async () => {
    const confirm = vi.fn().mockReturnValue(false);
    vi.stubGlobal('confirm', confirm);
    renderPage({
      missingDays: [positiveSuggestionDay],
      address: '/journal?tab=bulk',
    });
    const user = userEvent.setup();
    let refuse!: (error: Error) => void;
    api.saveBulk.mockReturnValue(
      new Promise((_, reject) => (refuse = reject)),
    );
    await user.click(
      await screen.findByRole('button', { name: 'Save selected deposits' }),
    );
    await user.click(screen.getByRole('button', { name: 'Activity' }));
    expect(confirm).toHaveBeenCalledWith(
      expect.stringContaining('This is still being saved.'),
    );
    await act(async () => refuse(new Error('offline')));
    expect(await screen.findByText('Deposits not saved')).toBeInTheDocument();
  });

  it('BulkAdd_WhenBackOpensAnotherJournalAddress_AsksFirst', async () => {
    const confirm = vi.fn().mockReturnValue(false);
    vi.stubGlobal('confirm', confirm);
    window.history.pushState({ idx: 0 }, '', '/journal');
    window.history.pushState({ idx: 1 }, '', '/journal?tab=bulk');
    api.listLedgers.mockResolvedValue([rent]);
    api.getLedger.mockResolvedValue(detail);
    api.listMissingDays.mockResolvedValue([noSuggestionDay]);
    render(
      <BrowserRouter>
        <JournalPage />
      </BrowserRouter>,
    );
    const amount = await screen.findByLabelText(/^Deposit amount for/);
    await userEvent.type(amount, '5');
    act(() => window.history.back());
    await waitFor(() => expect(confirm).toHaveBeenCalledOnce());
    await waitFor(() => expect(window.location.search).toBe('?tab=bulk'));
    expect(amount).toBeInTheDocument();
    expect(amount).toHaveValue('5');
    window.history.pushState({}, '', '/');
  });

  async function addChair(user: ReturnType<typeof userEvent.setup>) {
    const chair = { ...rent, id: 'ledger-chair', name: 'Chair' };
    api.createLedger.mockResolvedValue(chair);
    await user.click(screen.getByRole('button', { name: 'Add ledger' }));
    const dialog = screen.getByRole('dialog');
    await user.type(within(dialog).getByLabelText(/name/i), 'Chair');
    return {
      chair,
      save: () =>
        user.click(within(dialog).getByRole('button', { name: /^Add ledger$/ })),
    };
  }

  it('LedgerAdded_AfterThePageWasLeft_DoesNotPullBack', async () => {
    window.history.pushState({}, '', '/journal');
    api.listLedgers.mockResolvedValue([rent]);
    api.getLedger.mockResolvedValue(detail);
    api.listMissingDays.mockResolvedValue([]);
    render(
      <BrowserRouter>
        <Link to="/staff">Staff</Link>
        <Routes>
          <Route path="/journal" element={<JournalPage />} />
          <Route path="/staff" element={<p>Staff page</p>} />
        </Routes>
      </BrowserRouter>,
    );
    const user = userEvent.setup();
    await screen.findByRole('heading', { name: 'Rent' });
    const { chair, save } = await addChair(user);
    let answer!: (ledgers: JournalLedgerBalance[]) => void;
    api.listLedgers.mockReturnValue(
      new Promise((resolve) => (answer = resolve)),
    );
    await save();
    await user.click(screen.getByRole('link', { name: 'Staff' }));
    await screen.findByText('Staff page');
    await act(async () => answer([rent, chair]));
    expect(window.location.pathname).toBe('/staff');
    window.history.pushState({}, '', '/');
  });

  it('LedgerAdded_WhenAnOlderListArrivesLate_Stays', async () => {
    renderPage({ missingDays: [positiveSuggestionDay] });
    await screen.findByRole('heading', { name: 'Rent' });
    const user = userEvent.setup();
    api.createDeposit.mockResolvedValue(zeroDeposit);
    let answerOld!: (ledgers: JournalLedgerBalance[]) => void;
    api.listLedgers.mockReturnValueOnce(
      new Promise((resolve) => (answerOld = resolve)),
    );
    await user.click(screen.getByRole('button', { name: 'Record deposit' }));
    await user.click(screen.getByRole('button', { name: 'Save deposit' }));

    const { chair, save } = await addChair(user);
    api.listLedgers.mockResolvedValue([rent, chair]);
    await save();
    await screen.findByRole('button', { name: /^Chair/ });
    await act(async () => answerOld([rent]));
    expect(screen.getByRole('button', { name: /^Chair/ })).toBeInTheDocument();
  });

  it('Activity_WhenMissingDaysFail_SaysSoAndTriesAgain', async () => {
    renderPage();
    api.listMissingDays.mockRejectedValue(new Error('offline'));
    expect(
      await screen.findByText('Missing days could not be loaded'),
    ).toBeInTheDocument();
    expect(screen.getByRole('table', { name: /activity/i })).toBeVisible();

    api.listMissingDays.mockResolvedValue([positiveSuggestionDay]);
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('3 Oct 2026')).toBeInTheDocument();
    expect(
      screen.queryByText('Missing days could not be loaded'),
    ).not.toBeInTheDocument();
  });

  it('LedgerSwitch_WhenChosen_KeepsTheAddressCurrent', async () => {
    const chair = { ...rent, id: 'ledger-chair', name: 'Chair' };
    api.listLedgers.mockResolvedValue([rent, chair]);
    api.getLedger.mockImplementation(async (id: string) =>
      id === chair.id ? { ...detail, ...chair } : detail,
    );
    api.listMissingDays.mockResolvedValue([]);
    function Address() {
      return <output>{useLocation().search}</output>;
    }
    render(
      <MemoryRouter initialEntries={['/journal?ledger=ledger-rent&tab=bulk']}>
        <JournalPage />
        <Address />
      </MemoryRouter>,
    );
    await screen.findByRole('heading', { name: 'Rent' });
    await userEvent.click(screen.getByRole('button', { name: /^Chair/ }));
    await screen.findByRole('heading', { name: 'Chair' });
    expect(document.querySelector('output')).toHaveTextContent(
      '?ledger=ledger-chair&tab=bulk',
    );
  });

  it('EntryDialog_WhenAnotherAmountIsChosen_EmptiesAndFocusesTheField', async () => {
    renderPage({ missingDays: [positiveSuggestionDay] });
    await screen.findByRole('heading', { name: 'Rent' });
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Record deposit' }));
    const amount = screen.getByLabelText(/^Amount/);
    expect(amount).toHaveValue('800.00');

    await user.click(screen.getByLabelText('Enter another amount'));
    expect(amount).toHaveValue('');
    expect(amount).toHaveFocus();

    await user.click(screen.getByLabelText('Use suggested amount'));
    await user.type(amount, '{Backspace}5');
    expect(amount).toHaveValue('800.05');
  });

  it('JournalHelp_WhenPageOpens_IsClosed', async () => {
    renderPage();
    await screen.findByRole('heading', { name: 'Rent' });
    expect(screen.queryByText(/A saved ₱0.00 deposit/)).toBeNull();

    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Help' }));
    expect(
      within(screen.getByRole('dialog', { name: 'Recording status' })).getByText(
        /A saved ₱0.00 deposit/,
      ),
    ).toBeInTheDocument();
  });
});
