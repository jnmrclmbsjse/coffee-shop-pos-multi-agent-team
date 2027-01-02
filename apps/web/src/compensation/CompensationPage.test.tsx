import {
  cents,
  CompensationAdjustmentKind,
  type DailyGrossSalesSuggestion,
  type PayslipSummary,
  type StaffCompensationAdjustment,
  type StaffCompensationEntry,
  type StaffMember,
  type UnconfirmedDrawerSalary,
} from '@coffee-shop/shared';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { BrowserRouter, Link, MemoryRouter, useLocation, useNavigate } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CompensationPage,
  compensationDefaultRange,
  currencyToCents,
} from './CompensationPage';
import { payslipFilename } from './PayslipView';
import { CompensationApiError } from './api';

const api = vi.hoisted(() => ({
  adjustCreate: vi.fn(),
  adjustList: vi.fn(),
  adjustRemove: vi.fn(),
  adjustUpdate: vi.fn(),
  create: vi.fn(),
  drawerConfirm: vi.fn(),
  drawerList: vi.fn(),
  gross: vi.fn(),
  remove: vi.fn(),
  list: vi.fn(),
  payslip: vi.fn(),
  update: vi.fn(),
  listStaff: vi.fn(),
}));

const image = vi.hoisted(() => ({ toPng: vi.fn() }));

vi.mock('html-to-image', () => ({ toPng: image.toPng }));

vi.mock('./api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./api')>();
  return {
    ...actual,
    createCompensationAdjustment: api.adjustCreate,
    createCompensationEntry: api.create,
    deleteCompensationAdjustment: api.adjustRemove,
    deleteCompensationEntry: api.remove,
    listCompensationAdjustments: api.adjustList,
    listCompensationEntries: api.list,
    getPayslip: api.payslip,
    getDailyGrossSuggestion: api.gross,
    updateCompensationEntry: api.update,
    updateCompensationAdjustment: api.adjustUpdate,
  };
});

vi.mock('../drawer-salary/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../drawer-salary/api')>()),
  confirmDrawerSalary: api.drawerConfirm,
  listDrawerSalaries: api.drawerList,
}));

vi.mock('../staff/api', () => ({ listStaffMembers: api.listStaff }));

const staff: StaffMember[] = [
  {
    id: 'staff-1',
    displayName: 'Mara Santos',
    isActive: true,
    baseSalaryCents: null,
    locationId: null,
    hasAccount: false,
    accountUsername: null,
    createdAt: '2026-08-01T00:00:00.000Z',
    updatedAt: '2026-08-01T00:00:00.000Z',
    employmentType: null,
    nextMilestone: null,
  },
  {
    id: 'staff-2',
    displayName: 'Omar Diaz',
    isActive: false,
    baseSalaryCents: null,
    locationId: null,
    hasAccount: false,
    accountUsername: null,
    createdAt: '2026-08-01T00:00:00.000Z',
    updatedAt: '2026-08-01T00:00:00.000Z',
    employmentType: null,
    nextMilestone: null,
  },
];

const entry: StaffCompensationEntry = {
  id: 'entry-1',
  staffMemberId: 'staff-1',
  staffMemberDisplayName: 'Mara Santos',
  workDate: '2026-08-14',
  salaryCents: cents(120_000),
  commissionCents: cents(45_000),
  personalCommissionCents: cents(0),
  dailyTotalCents: cents(165_000),
  locationId: null,
  createdAt: '2026-08-14T00:00:00.000Z',
  updatedAt: '2026-08-14T00:00:00.000Z',
};

const adjustment: StaffCompensationAdjustment = {
  id: 'adjustment-1',
  staffMemberId: 'staff-1',
  staffMemberDisplayName: 'Mara Santos',
  kind: CompensationAdjustmentKind.ALLOWANCE,
  effectiveDate: '2026-08-14',
  amountCents: cents(45_000),
  description: 'Transportation allowance',
  locationId: null,
  createdAt: '2026-08-14T00:00:00.000Z',
  updatedAt: '2026-08-14T00:00:00.000Z',
};

const bonus: StaffCompensationAdjustment = {
  ...adjustment,
  id: 'adjustment-bonus',
  kind: CompensationAdjustmentKind.BONUS,
  effectiveDate: '2026-08-20',
  amountCents: cents(2_000),
  description: 'Launch weekend bonus',
};

const advance: StaffCompensationAdjustment = {
  ...adjustment,
  id: 'adjustment-advance',
  kind: CompensationAdjustmentKind.ADVANCE,
  effectiveDate: '2026-08-22',
  amountCents: cents(20_000),
  description: 'Emergency cash advance',
};

const payslip: PayslipSummary = {
  staffMember: { id: 'staff-1', displayName: 'Mara Santos' },
  from: '2026-08-01',
  to: '2026-08-31',
  entries: [
    {
      id: 'payslip-entry-1',
      workDate: '2026-08-14',
      salaryCents: cents(100),
      commissionCents: cents(200),
      personalCommissionCents: cents(0),
      dailyTotalCents: cents(999),
    },
  ],
  adjustments: [],
  adjustmentGroups: [],
  salaryTotalCents: cents(501),
  commissionTotalCents: cents(602),
  personalCommissionTotalCents: cents(0),
  personalCommissionRates: [],
  grandTotalCents: cents(9_999),
  allowanceTotalCents: cents(0),
  bonusTotalCents: cents(0),
  advanceTotalCents: cents(0),
  earningsTotalCents: cents(9_999),
  netPayableCents: cents(9_999),
};

const adjustedPayslip: PayslipSummary = {
  ...payslip,
  adjustments: [adjustment, bonus, advance],
  adjustmentGroups: [
    {
      kind: CompensationAdjustmentKind.ALLOWANCE,
      description: 'Transportation Allowance',
      totalCents: cents(45_000),
      effectiveDates: ['2026-08-14', '2026-08-14', '2026-08-18'],
      itemCount: 3,
      adjustmentIds: [
        'adjustment-allowance-1',
        'adjustment-allowance-2',
        'adjustment-allowance-3',
      ],
    },
    {
      kind: CompensationAdjustmentKind.BONUS,
      description: 'Transportation Allowance',
      totalCents: cents(1_000),
      effectiveDates: ['2026-08-19'],
      itemCount: 1,
      adjustmentIds: ['adjustment-bonus-transportation'],
    },
    {
      kind: CompensationAdjustmentKind.BONUS,
      description: 'Launch weekend bonus',
      totalCents: cents(1_000),
      effectiveDates: ['2026-08-20'],
      itemCount: 1,
      adjustmentIds: ['adjustment-bonus-launch'],
    },
    {
      kind: CompensationAdjustmentKind.ADVANCE,
      description: 'Emergency cash advance',
      totalCents: cents(20_000),
      effectiveDates: ['2026-08-22', '2026-08-22'],
      itemCount: 2,
      adjustmentIds: ['adjustment-advance-1', 'adjustment-advance-2'],
    },
  ],
  salaryTotalCents: cents(500),
  commissionTotalCents: cents(600),
  grandTotalCents: cents(1_100),
  allowanceTotalCents: cents(45_000),
  bonusTotalCents: cents(2_000),
  advanceTotalCents: cents(20_000),
  earningsTotalCents: cents(12_345),
  netPayableCents: cents(-7_655),
};

function renderPage(
  records: StaffCompensationEntry[] = [entry],
  adjustmentRecords: StaffCompensationAdjustment[] | null = [],
  staffRecords: StaffMember[] = staff,
  grossSuggestion: DailyGrossSalesSuggestion = {
    workDate: '2026-08-15',
    hasBusinessDay: true,
    grossSalesCents: cents(0),
    suggestedCommissionCents: cents(0),
    personalCommissionRateCents: null,
    suggestedPersonalCommissionCents: cents(0),
  },
  address = '/compensation',
) {
  api.list.mockResolvedValue(records);
  if (adjustmentRecords !== null) api.adjustList.mockResolvedValue(adjustmentRecords);
  api.listStaff.mockResolvedValue(staffRecords);
  api.gross.mockResolvedValue(grossSuggestion);
  return render(
    <MemoryRouter initialEntries={[address]}>
      <CompensationPage />
    </MemoryRouter>,
  );
}

/** Opens on the last address. The answer moves through them like the browser. */
function renderHistory(...addresses: string[]) {
  api.list.mockResolvedValue([entry]);
  api.adjustList.mockResolvedValue([adjustment]);
  api.listStaff.mockResolvedValue(staff);
  api.gross.mockResolvedValue({
    workDate: '2026-08-15',
    hasBusinessDay: true,
    grossSalesCents: cents(0),
    suggestedCommissionCents: cents(0),
    personalCommissionRateCents: null,
    suggestedPersonalCommissionCents: cents(0),
  });
  let navigate!: ReturnType<typeof useNavigate>;
  function History() {
    navigate = useNavigate();
    return null;
  }
  render(
    <MemoryRouter initialEntries={addresses}>
      <CompensationPage />
      <History />
    </MemoryRouter>,
  );
  return (steps: number) => act(() => navigate(steps));
}

async function openAddForm() {
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: 'Add daily record' }));
  const dialog = screen.getByRole('dialog', { name: 'Add daily record' });
  return { user, dialog };
}

async function openAdjustmentForm() {
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: 'Adjustments' }));
  await screen.findByRole('heading', { name: 'Adjustments' });
  await user.click(screen.getAllByRole('button', { name: /Add adjustment/ })[0]!);
  const dialog = screen.getByRole('dialog', { name: 'Add adjustment' });
  return { user, dialog };
}

describe('currencyToCents', () => {
  it('converts entered currency exactly without floating-point arithmetic', () => {
    expect(currencyToCents('0.07', 'Salary')).toEqual({ cents: cents(7) });
    expect(currencyToCents('1200.5', 'Salary')).toEqual({ cents: cents(120_050) });
    expect(currencyToCents('1.005', 'Salary')).toEqual({
      error: 'Salary cannot have more than 2 decimal places.',
    });
  });
});

describe('payslipFilename', () => {
  it('creates a deterministic filename-safe staff slug', () => {
    expect(payslipFilename('  Mara D. Santos  ', '2026-08-01', '2026-08-31'))
      .toBe('payslip-mara-d-santos-2026-08-01-2026-08-31.png');
  });
});

describe('compensationDefaultRange', () => {
  it.each([
    ['2026-10-03T04:00:00.000Z', { from: '2026-10-01', to: '2026-10-15' }],
    ['2026-10-20T04:00:00.000Z', { from: '2026-10-16', to: '2026-10-31' }],
    ['2027-02-20T04:00:00.000Z', { from: '2027-02-16', to: '2027-02-28' }],
    ['2028-02-20T04:00:00.000Z', { from: '2028-02-16', to: '2028-02-29' }],
  ])('uses the cutoff containing the shop date for %s', (now, expected) => {
    expect(compensationDefaultRange(new Date(now))).toEqual(expected);
  });
});

const drawerSalary: UnconfirmedDrawerSalary = {
  status: 'UNCONFIRMED',
  id: 'drawer-1',
  businessDate: '2026-08-14',
  dayIsOpen: false,
  amountCents: cents(50_000),
  description: '',
  recordedByName: null,
  staffMemberId: 'staff-1',
  staffMemberName: 'Mara Santos',
  staffMemberIsActive: true,
  nearbyAdvances: [],
};

/** The window ignores its main button for the first half second. */
async function confirmInWindow(user: ReturnType<typeof userEvent.setup>) {
  vi.advanceTimersByTime(500);
  await user.click(
    within(screen.getByRole('dialog')).getByRole('button', { name: 'Confirm' }),
  );
}

describe('CompensationPage', () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date('2026-08-15T04:00:00.000Z'));
    Object.values(api).forEach((mock) => mock.mockReset());
    api.drawerList.mockResolvedValue([]);
    image.toPng.mockReset();
    image.toPng.mockResolvedValue('data:image/png;base64,payslip');
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('opens daily records, adjustments, and payslips on the current cutoff', async () => {
    renderPage();
    expect(screen.getByLabelText('From')).toHaveValue('2026-08-01');
    expect(screen.getByLabelText('To')).toHaveValue('2026-08-15');
    expect(screen.getByText('1–15 Aug 2026')).toBeInTheDocument();

    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Adjustments' }));
    expect(screen.getByLabelText('From')).toHaveValue('2026-08-01');
    expect(screen.getByLabelText('To')).toHaveValue('2026-08-15');
    expect(screen.getByText('1–15 Aug 2026')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Payslips' }));
    expect(screen.getByLabelText('From')).toHaveValue('2026-08-01');
    expect(screen.getByLabelText('To')).toHaveValue('2026-08-15');
    expect(screen.getByText('1–15 Aug 2026')).toBeInTheDocument();
  });

  it('steps both directions in daily records without changing the staff filter', async () => {
    renderPage();
    const user = userEvent.setup();
    await screen.findByRole('option', { name: 'Mara Santos' });
    await user.selectOptions(screen.getByLabelText('Staff member'), 'staff-1');

    await user.click(screen.getByRole('button', { name: 'Next cutoff' }));
    expect(screen.getByLabelText('From')).toHaveValue('2026-08-16');
    expect(screen.getByLabelText('To')).toHaveValue('2026-08-31');
    expect(screen.getByLabelText('Staff member')).toHaveValue('staff-1');

    await user.click(screen.getByRole('button', { name: 'Previous cutoff' }));
    expect(screen.getByLabelText('From')).toHaveValue('2026-08-01');
    expect(screen.getByLabelText('To')).toHaveValue('2026-08-15');
    expect(screen.getByLabelText('Staff member')).toHaveValue('staff-1');
  });

  it('steps from a custom or cleared range without preventing manual entry', async () => {
    renderPage();
    const user = userEvent.setup();
    const from = screen.getByLabelText('From');
    const to = screen.getByLabelText('To');

    await user.clear(from);
    await user.type(from, '2026-08-12');
    await user.clear(to);
    await user.type(to, '2026-09-03');
    expect(screen.getByText('Custom range: 12 Aug 2026 to 3 Sep 2026')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Next cutoff' }));
    expect(from).toHaveValue('2026-08-16');
    expect(to).toHaveValue('2026-08-31');

    await user.click(
      within(
        screen.getByRole('region', { name: 'Filter compensation records' }),
      ).getByRole('button', { name: 'Clear filters' }),
    );
    expect(from).toHaveValue('');
    expect(to).toHaveValue('');
    expect(screen.getByText('No range selected')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Previous cutoff' }));
    expect(from).toHaveValue('2026-07-16');
    expect(to).toHaveValue('2026-07-31');
  });

  it('steps both directions in adjustments without changing the staff filter', async () => {
    renderPage();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Adjustments' }));
    await user.selectOptions(screen.getByLabelText('Staff member'), 'staff-1');

    await user.click(screen.getByRole('button', { name: 'Previous cutoff' }));
    expect(screen.getByLabelText('From')).toHaveValue('2026-07-16');
    expect(screen.getByLabelText('To')).toHaveValue('2026-07-31');
    expect(screen.getByLabelText('Staff member')).toHaveValue('staff-1');

    await user.click(screen.getByRole('button', { name: 'Next cutoff' }));
    expect(screen.getByLabelText('From')).toHaveValue('2026-08-01');
    expect(screen.getByLabelText('To')).toHaveValue('2026-08-15');
    expect(screen.getByLabelText('Staff member')).toHaveValue('staff-1');
  });

  it('steps both directions in payslips without changing staff or generating', async () => {
    renderPage();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Payslips' }));
    await waitFor(() => expect(screen.getByLabelText(/Staff member/)).toHaveValue('staff-1'));

    await user.click(screen.getByRole('button', { name: 'Next cutoff' }));
    expect(screen.getByLabelText('From')).toHaveValue('2026-08-16');
    expect(screen.getByLabelText('To')).toHaveValue('2026-08-31');
    expect(screen.getByLabelText(/Staff member/)).toHaveValue('staff-1');
    expect(api.payslip).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Previous cutoff' }));
    expect(screen.getByLabelText('From')).toHaveValue('2026-08-01');
    expect(screen.getByLabelText('To')).toHaveValue('2026-08-15');
    expect(screen.getByLabelText(/Staff member/)).toHaveValue('staff-1');
    expect(api.payslip).not.toHaveBeenCalled();
  });

  it('renders the staff member, date, salary, commission, and derived total', async () => {
    renderPage();
    expect(await screen.findByRole('button', { name: /Edit Mara Santos/ })).toBeInTheDocument();
    expect(screen.getByText('14 Aug 2026')).toBeInTheDocument();
    expect(screen.getByText('₱1,200.00')).toBeInTheDocument();
    expect(screen.getByText('₱450.00')).toBeInTheDocument();
    expect(screen.getByText('₱1,650.00')).toBeInTheDocument();
  });

  it('moves initial focus into both add and edit dialogs', async () => {
    renderPage();
    await screen.findByRole('button', { name: /Edit Mara Santos/ });

    const { user, dialog: addDialog } = await openAddForm();
    await waitFor(() => expect(within(addDialog).getByLabelText(/Staff member/)).toHaveFocus());
    await user.click(within(addDialog).getByRole('button', { name: 'Cancel' }));

    await user.click(screen.getByRole('button', { name: /Edit Mara Santos/ }));
    const editDialog = screen.getByRole('dialog', { name: 'Edit daily record' });
    await waitFor(() => expect(within(editDialog).getByLabelText(/Salary amount/)).toHaveFocus());
  });

  it('loads gross immediately and distinguishes no business day from a zero-sales day', async () => {
    renderPage([entry], [], staff, {
      workDate: '2026-08-15',
      hasBusinessDay: false,
      grossSalesCents: cents(0),
      suggestedCommissionCents: cents(0),
      personalCommissionRateCents: null,
      suggestedPersonalCommissionCents: cents(0),
    });
    await screen.findByRole('button', { name: /Edit Mara Santos/ });

    const { dialog } = await openAddForm();

    await waitFor(() => {
      expect(api.gross).toHaveBeenCalledWith('2026-08-15');
      expect(within(dialog).getByText('₱0.00')).toBeInTheDocument();
    });
    expect(
      within(dialog).getByText('No business day on this date'),
    ).toBeInTheDocument();
    expect(within(dialog).getByLabelText(/Commission amount/)).toHaveValue(
      '0.00',
    );
    expect(
      within(dialog).getByText('Suggested from gross sales'),
    ).toBeInTheDocument();

    api.gross.mockResolvedValue({
      workDate: '2026-08-14',
      hasBusinessDay: true,
      grossSalesCents: cents(0),
      suggestedCommissionCents: cents(0),
    });
    fireEvent.change(within(dialog).getByLabelText(/Work date/), {
      target: { value: '2026-08-14' },
    });
    await waitFor(() => {
      expect(api.gross).toHaveBeenLastCalledWith('2026-08-14');
      expect(
        within(dialog).queryByText('No business day on this date'),
      ).not.toBeInTheDocument();
    });
  });

  it('preserves null and zero base salaries as distinct add-form suggestions', async () => {
    const zeroSalary: StaffMember = {
      ...staff[0]!,
      id: 'staff-zero',
      displayName: 'Zero Rate',
      baseSalaryCents: cents(0),
    };
    const noSalary: StaffMember = {
      ...staff[0]!,
      id: 'staff-null',
      displayName: 'No Rate',
      baseSalaryCents: null,
    };
    renderPage([entry], [], [zeroSalary, noSalary]);
    const { user, dialog } = await openAddForm();

    await user.selectOptions(
      within(dialog).getByLabelText(/Staff member/),
      zeroSalary.id,
    );
    expect(within(dialog).getByLabelText(/Salary amount/)).toHaveValue('0.00');
    expect(within(dialog).getByText('From base salary')).toBeInTheDocument();

    await user.selectOptions(
      within(dialog).getByLabelText(/Staff member/),
      noSalary.id,
    );
    expect(within(dialog).getByLabelText(/Salary amount/)).toHaveValue('');
    expect(within(dialog).queryByText('From base salary')).not.toBeInTheDocument();
  });

  it('reapplies salary and commission suggestions when staff changes', async () => {
    const first: StaffMember = {
      ...staff[0]!,
      id: 'staff-first',
      displayName: 'First Rate',
      baseSalaryCents: cents(50_000),
    };
    const second: StaffMember = {
      ...staff[0]!,
      id: 'staff-second',
      displayName: 'Second Rate',
      baseSalaryCents: cents(60_000),
    };
    renderPage([entry], [], [first, second], {
      workDate: '2026-08-15',
      hasBusinessDay: true,
      grossSalesCents: cents(275_000),
      suggestedCommissionCents: cents(10_000),
      personalCommissionRateCents: null,
      suggestedPersonalCommissionCents: cents(0),
    });
    const { user, dialog } = await openAddForm();
    await waitFor(() =>
      expect(within(dialog).getByLabelText(/Commission amount/)).toHaveValue(
        '100.00',
      ),
    );
    await user.selectOptions(
      within(dialog).getByLabelText(/Staff member/),
      first.id,
    );
    const salary = within(dialog).getByLabelText(/Salary amount/);
    const commission = within(dialog).getByLabelText(/Commission amount/);
    await user.clear(salary);
    await user.type(salary, '777.00');
    await user.clear(commission);
    await user.type(commission, '88.00');

    await user.selectOptions(
      within(dialog).getByLabelText(/Staff member/),
      second.id,
    );
    expect(salary).toHaveValue('600.00');
    expect(commission).toHaveValue('100.00');
    expect(within(dialog).getByText('From base salary')).toBeInTheDocument();
    expect(
      within(dialog).getByText('Suggested from gross sales'),
    ).toBeInTheDocument();
  });

  it('does not overwrite a typed commission when an in-flight suggestion arrives', async () => {
    let resolveGross: ((value: {
      workDate: string;
      hasBusinessDay: boolean;
      grossSalesCents: ReturnType<typeof cents>;
      suggestedCommissionCents: ReturnType<typeof cents>;
    }) => void) | undefined;
    renderPage();
    api.gross.mockReset();
    api.gross.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveGross = resolve;
        }),
    );
    const { user, dialog } = await openAddForm();
    const commission = within(dialog).getByLabelText(/Commission amount/);
    await user.type(commission, '75.00');

    resolveGross?.({
      workDate: '2026-08-15',
      hasBusinessDay: true,
      grossSalesCents: cents(275_000),
      suggestedCommissionCents: cents(10_000),
    });

    await waitFor(() => expect(commission).toHaveValue('75.00'));
    expect(
      within(dialog).queryByText('Suggested from gross sales'),
    ).not.toBeInTheDocument();
  });

  it('ignores a stale gross response after the work date changes', async () => {
    let resolveFirst: ((value: {
      workDate: string;
      hasBusinessDay: boolean;
      grossSalesCents: ReturnType<typeof cents>;
      suggestedCommissionCents: ReturnType<typeof cents>;
    }) => void) | undefined;
    let resolveSecond: typeof resolveFirst;
    renderPage();
    api.gross.mockReset();
    api.gross
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveFirst = resolve;
          }),
      )
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveSecond = resolve;
          }),
      );
    const { user, dialog } = await openAddForm();
    await user.type(
      within(dialog).getByLabelText(/Commission amount/),
      '88.00',
    );
    fireEvent.change(within(dialog).getByLabelText(/Work date/), {
      target: { value: '2026-08-14' },
    });
    resolveSecond?.({
      workDate: '2026-08-14',
      hasBusinessDay: true,
      grossSalesCents: cents(300_000),
      suggestedCommissionCents: cents(15_000),
    });
    await waitFor(() =>
      expect(within(dialog).getByLabelText(/Commission amount/)).toHaveValue(
        '150.00',
      ),
    );

    resolveFirst?.({
      workDate: '2026-08-15',
      hasBusinessDay: true,
      grossSalesCents: cents(100_000),
      suggestedCommissionCents: cents(5_000),
    });
    await waitFor(() =>
      expect(within(dialog).getByLabelText(/Commission amount/)).toHaveValue(
        '150.00',
      ),
    );
    expect(within(dialog).getByText('₱3,000.00')).toBeInTheDocument();
  });

  it('validates and saves a duplicate load allowance without blocking submit', async () => {
    const existingLoadAllowance: StaffCompensationAdjustment = {
      ...adjustment,
      kind: CompensationAdjustmentKind.ALLOWANCE,
      effectiveDate: '2026-08-15',
      description: '  load ALLOWANCE ',
    };
    api.create.mockResolvedValue({
      ...entry,
      id: 'entry-load',
      workDate: '2026-08-15',
    });
    renderPage([entry], [existingLoadAllowance]);
    const { user, dialog } = await openAddForm();
    await user.selectOptions(
      within(dialog).getByLabelText(/Staff member/),
      'staff-1',
    );
    const checkbox = within(dialog).getByRole('checkbox', {
      name: /Include load allowance/,
    });
    await user.click(checkbox);

    const amount = within(dialog).getByLabelText('Load allowance amount');
    expect(amount).toHaveFocus();
    expect(
      await within(dialog).findByText(
        'Mara Santos already has a Load allowance for 15 Aug 2026. Saving adds a second one.',
      ),
    ).toBeInTheDocument();

    await user.click(checkbox);
    await waitFor(() => expect(checkbox).toHaveFocus());
    expect(
      within(dialog).queryByLabelText('Load allowance amount'),
    ).not.toBeInTheDocument();
    expect(
      within(dialog).queryByText(/already has a Load allowance/),
    ).not.toBeInTheDocument();
    await user.click(checkbox);

    const revealedAmount = within(dialog).getByLabelText(
      'Load allowance amount',
    );
    await user.click(within(dialog).getByRole('button', { name: 'Add record' }));
    expect(within(dialog).getAllByText('Enter an amount.')).toHaveLength(2);
    await user.type(revealedAmount, '0');
    await user.click(within(dialog).getByRole('button', { name: 'Add record' }));
    expect(
      within(dialog).getAllByText('Amount must be at least ₱0.01.'),
    ).toHaveLength(2);

    await user.clear(revealedAmount);
    await user.type(revealedAmount, '2.50');
    await user.type(within(dialog).getByLabelText(/Salary amount/), '500.00');
    await waitFor(() =>
      expect(within(dialog).getByLabelText(/Commission amount/)).toHaveValue(
        '0.00',
      ),
    );
    await user.click(within(dialog).getByRole('button', { name: 'Add record' }));

    await waitFor(() =>
      expect(api.create).toHaveBeenCalledWith({
        clientGeneratedId: expect.any(String),
        staffMemberId: 'staff-1',
        workDate: '2026-08-15',
        salaryCents: cents(50_000),
        commissionCents: cents(0),
        personalCommissionCents: cents(0),
        loadAllowance: { amountCents: cents(250) },
      }),
    );
  });

  it('does not render suggestions or load allowance controls in edit mode', async () => {
    renderPage();
    await screen.findByRole('button', { name: /Edit Mara Santos/ });
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: /Edit Mara Santos/ }));
    const dialog = screen.getByRole('dialog', { name: 'Edit daily record' });

    expect(
      within(dialog).queryByText('Gross sales for this date'),
    ).not.toBeInTheDocument();
    expect(
      within(dialog).queryByRole('checkbox', {
        name: /Include load allowance/,
      }),
    ).not.toBeInTheDocument();
    expect(api.gross).not.toHaveBeenCalled();
  });

  it('blocks required, negative, and non-numeric amounts with per-field messages', async () => {
    renderPage();
    await screen.findByRole('button', { name: /Edit Mara Santos/ });
    const { user, dialog } = await openAddForm();
    await user.selectOptions(within(dialog).getByLabelText(/Staff member/), 'staff-1');
    await waitFor(() =>
      expect(within(dialog).getByLabelText(/Commission amount/)).toHaveValue(
        '0.00',
      ),
    );
    await user.click(within(dialog).getByRole('button', { name: 'Add record' }));

    expect(within(dialog).getAllByText('Enter a salary amount. Zero is allowed.')).toHaveLength(2);

    await user.type(within(dialog).getByLabelText(/Salary amount/), '-1');
    await user.clear(within(dialog).getByLabelText(/Commission amount/));
    await user.type(
      within(dialog).getByLabelText(/Commission amount/),
      'not money',
    );
    await user.click(within(dialog).getByRole('button', { name: 'Add record' }));

    expect(within(dialog).getAllByText('Salary cannot be negative.')).toHaveLength(2);
    expect(within(dialog).getAllByText('Commission must be a number.')).toHaveLength(2);
    expect(api.create).not.toHaveBeenCalled();
  });

  it('creates once with normalized cents and shows the returned total', async () => {
    const created = {
      ...entry,
      id: 'entry-2',
      workDate: '2026-08-15',
      salaryCents: cents(7),
      commissionCents: cents(100),
      personalCommissionCents: cents(0),
      dailyTotalCents: cents(107),
    };
    api.create.mockResolvedValue(created);
    renderPage();
    await screen.findByRole('button', { name: /Edit Mara Santos/ });
    const { user, dialog } = await openAddForm();
    await user.selectOptions(within(dialog).getByLabelText(/Staff member/), 'staff-1');
    await user.type(within(dialog).getByLabelText(/Salary amount/), '0.07');
    await user.clear(within(dialog).getByLabelText(/Commission amount/));
    await user.type(within(dialog).getByLabelText(/Commission amount/), '1.00');
    expect(within(dialog).getByText('₱1.07')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Add record' }));

    await waitFor(() => expect(api.create).toHaveBeenCalledTimes(1));
    expect(api.create).toHaveBeenCalledWith({
      clientGeneratedId: expect.any(String),
      staffMemberId: 'staff-1',
      workDate: '2026-08-15',
      salaryCents: cents(7),
      commissionCents: cents(100),
      personalCommissionCents: cents(0),
    });
    expect(await screen.findByText('₱1.07')).toBeInTheDocument();
  });

  it('prefills personal commission from the staff rate and preserves an override', async () => {
    api.create.mockResolvedValue({ ...entry, personalCommissionCents: cents(1_234) });
    renderPage([entry], [], staff, {
      workDate: '2026-08-15',
      hasBusinessDay: true,
      grossSalesCents: cents(275_000),
      suggestedCommissionCents: cents(10_000),
      personalCommissionRateCents: cents(2_000),
      suggestedPersonalCommissionCents: cents(4_000),
    });
    const { user, dialog } = await openAddForm();
    await user.selectOptions(within(dialog).getByLabelText(/Staff member/), 'staff-1');
    const personal = within(dialog).getByLabelText(/Personal commission/);
    await waitFor(() => expect(personal).toHaveValue('40.00'));
    expect(within(dialog).getByText('₱20 per ₱1,000')).toBeInTheDocument();
    expect(within(dialog).getByText('Suggested from personal rate')).toBeInTheDocument();

    await user.clear(personal);
    await user.type(personal, '12.34');
    expect(within(dialog).queryByText('Suggested from personal rate')).not.toBeInTheDocument();
    await user.type(within(dialog).getByLabelText(/Salary amount/), '100');
    await user.click(within(dialog).getByRole('button', { name: 'Add record' }));

    await waitFor(() => expect(api.create).toHaveBeenCalledWith(expect.objectContaining({
      personalCommissionCents: cents(1_234),
    })));
  });

  it("never shows the previous staff member's personal commission after a staff change", async () => {
    const first: StaffMember = { ...staff[0]!, id: 'staff-first', displayName: 'Raised Rate' };
    const second: StaffMember = { ...staff[0]!, id: 'staff-second', displayName: 'No Rate' };
    const base = {
      workDate: '2026-08-15',
      hasBusinessDay: true,
      grossSalesCents: cents(275_000),
      suggestedCommissionCents: cents(10_000),
    };
    renderPage([entry], [], [first, second], {
      ...base,
      personalCommissionRateCents: null,
      suggestedPersonalCommissionCents: cents(0),
    });
    let releaseSecond: () => void = () => {};
    api.gross.mockImplementation((_workDate: string, staffMemberId?: string) => {
      if (staffMemberId === first.id) {
        return Promise.resolve({
          ...base,
          personalCommissionRateCents: cents(2_000),
          suggestedPersonalCommissionCents: cents(4_000),
        });
      }
      if (staffMemberId === second.id) {
        return new Promise((resolve) => {
          releaseSecond = () =>
            resolve({
              ...base,
              personalCommissionRateCents: null,
              suggestedPersonalCommissionCents: cents(0),
            });
        });
      }
      return Promise.resolve({
        ...base,
        personalCommissionRateCents: null,
        suggestedPersonalCommissionCents: cents(0),
      });
    });
    const { user, dialog } = await openAddForm();
    const personal = within(dialog).getByLabelText(/Personal commission/);
    await user.selectOptions(within(dialog).getByLabelText(/Staff member/), first.id);
    await waitFor(() => expect(personal).toHaveValue('40.00'));

    await user.selectOptions(within(dialog).getByLabelText(/Staff member/), second.id);
    // While the second rate loads, the first person's ₱40 must not linger.
    expect(personal).toHaveValue('');
    expect(within(dialog).getByText('Checking the personal rate…')).toBeInTheDocument();

    releaseSecond();
    await waitFor(() => expect(personal).toHaveValue('0.00'));
    expect(within(dialog).getByText('No personal rate')).toBeInTheDocument();
  });

  it('splits the commission in 2, rounding down to the centavo, and can undo it', async () => {
    renderPage([entry], [], staff, {
      workDate: '2026-08-15',
      hasBusinessDay: true,
      grossSalesCents: cents(450_000),
      suggestedCommissionCents: cents(20_000),
      personalCommissionRateCents: null,
      suggestedPersonalCommissionCents: cents(0),
    });
    const { user, dialog } = await openAddForm();
    const commission = within(dialog).getByLabelText(/Commission amount/);
    await waitFor(() => expect(commission).toHaveValue('200.00'));

    await user.click(within(dialog).getByRole('button', { name: 'Split in 2' }));
    expect(commission).toHaveValue('100.00');
    expect(within(dialog).getByText('Split from ₱200.00')).toBeInTheDocument();
    // A split value is the administrator's own; later suggestions keep it.
    expect(within(dialog).queryByText('Suggested from gross sales')).not.toBeInTheDocument();

    await user.click(within(dialog).getByRole('button', { name: 'Undo' }));
    expect(commission).toHaveValue('200.00');
    expect(within(dialog).queryByText(/Split from/)).not.toBeInTheDocument();

    await user.clear(commission);
    await user.type(commission, '100.01');
    await user.click(within(dialog).getByRole('button', { name: 'Split in 2' }));
    expect(commission).toHaveValue('50.00');

    await user.clear(commission);
    expect(within(dialog).getByRole('button', { name: 'Split in 2' })).toBeDisabled();
  });

  it('edits amounts once and renders the updated total without a refetch', async () => {
    api.update.mockResolvedValue({
      ...entry,
      salaryCents: cents(125_000),
      dailyTotalCents: cents(170_000),
    });
    renderPage();
    await screen.findByText('₱1,650.00');
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: /Edit Mara Santos/ }));
    const dialog = screen.getByRole('dialog', { name: 'Edit daily record' });
    const salary = within(dialog).getByLabelText(/Salary amount/);
    await user.clear(salary);
    await user.type(salary, '1250.00');
    await user.click(within(dialog).getByRole('button', { name: 'Save changes' }));

    await waitFor(() => expect(api.update).toHaveBeenCalledTimes(1));
    expect(api.update).toHaveBeenCalledWith('entry-1', {
      salaryCents: cents(125_000),
      commissionCents: cents(45_000),
      personalCommissionCents: cents(0),
    });
    expect(await screen.findByText('₱1,700.00')).toBeInTheDocument();
  });

  it('keeps a duplicate form populated and attributes the conflict to the staff/date pair', async () => {
    api.create.mockRejectedValue(new CompensationApiError(409, ['Duplicate entry']));
    renderPage();
    await screen.findByRole('button', { name: /Edit Mara Santos/ });
    const { user, dialog } = await openAddForm();
    await user.selectOptions(within(dialog).getByLabelText(/Staff member/), 'staff-1');
    await user.type(within(dialog).getByLabelText(/Salary amount/), '1200.00');
    await user.clear(within(dialog).getByLabelText(/Commission amount/));
    await user.type(within(dialog).getByLabelText(/Commission amount/), '450.00');
    await user.click(within(dialog).getByRole('button', { name: 'Add record' }));

    expect(await within(dialog).findByText('A record already exists')).toBeInTheDocument();
    expect(within(dialog).getByRole('alert')).toHaveTextContent('Nothing was changed. Mara Santos already has a record for 15 Aug 2026.');
    expect(within(dialog).getByLabelText(/Salary amount/)).toHaveValue('1200.00');
    expect(within(dialog).getByLabelText(/Commission amount/)).toHaveValue('450.00');
  });

  it('sends no request when delete is cancelled, then removes the row when confirmed', async () => {
    api.remove.mockResolvedValue(undefined);
    renderPage();
    await screen.findByText('₱1,650.00');
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: /Delete Mara Santos/ }));
    let dialog = screen.getByRole('alertdialog', { name: 'Delete daily record?' });
    expect(dialog).toHaveTextContent("Mara Santos's record for 14 Aug 2026");
    expect(dialog).toHaveTextContent('₱1,650.00');
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(api.remove).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: /Edit Mara Santos/ })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Delete Mara Santos/ }));
    dialog = screen.getByRole('alertdialog', { name: 'Delete daily record?' });
    await user.click(within(dialog).getByRole('button', { name: 'Delete record' }));
    await waitFor(() => expect(api.remove).toHaveBeenCalledWith('entry-1'));
    expect(screen.queryByText('₱1,650.00')).not.toBeInTheDocument();
  });

  it('renders server-grouped earnings and advances with every server total unchanged', async () => {
    api.payslip.mockResolvedValue(adjustedPayslip);
    renderPage();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Payslips' }));
    await waitFor(() =>
      expect(screen.getByLabelText(/Staff member/)).toHaveValue('staff-1'),
    );
    await user.click(screen.getByRole('button', { name: 'Generate payslip' }));

    const artifact = await screen.findByRole('article', { name: 'Mara Santos' });
    expect(within(artifact).getByText('Pay period: 1 Aug 2026 to 31 Aug 2026')).toBeInTheDocument();
    expect(within(artifact).getAllByText('Transportation Allowance')).toHaveLength(2);
    expect(within(artifact).getByText(
      'Allowance · 3 items · 14 Aug 2026, 14 Aug 2026, 18 Aug 2026',
    )).toBeInTheDocument();
    expect(within(artifact).getByText(
      'Bonus, 19 Aug 2026',
    )).toBeInTheDocument();
    expect(within(artifact).getByText('Launch weekend bonus')).toBeInTheDocument();
    expect(within(artifact).getByText(
      'Bonus, 20 Aug 2026',
    )).toBeInTheDocument();
    expect(within(artifact).getByText('Emergency cash advance')).toBeInTheDocument();
    expect(within(artifact).getByText(
      '2 items · 22 Aug 2026, 22 Aug 2026',
    )).toBeInTheDocument();

    const earningsTable = within(artifact).getByRole('table', {
      name: 'Payslip earnings',
    });
    expect(within(earningsTable).getAllByRole('row')).toHaveLength(6);
    const advanceTable = within(artifact).getByRole('table', {
      name: 'Salary advances',
    });
    expect(within(advanceTable).getAllByRole('row')).toHaveLength(2);
    expect(advanceTable).toHaveTextContent(
      'Emergency cash advance2 items · 22 Aug 2026, 22 Aug 2026−₱200.00',
    );

    const earnings = within(artifact).getByLabelText('Earnings totals');
    expect(earnings).toHaveTextContent('Salary total₱5.00');
    expect(earnings).toHaveTextContent('Commission total₱6.00');
    expect(earnings).toHaveTextContent('Allowance total₱450.00');
    expect(earnings).toHaveTextContent('Bonus total₱20.00');
    expect(earnings).toHaveTextContent('Earnings total₱123.45');
    expect(within(artifact).getByLabelText('Deduction totals')).toHaveTextContent('Advance total−₱200.00');
    expect(within(artifact).getByText('−₱76.55')).toBeInTheDocument();
    expect(within(artifact).getByText(/Advances in this range exceed earnings/)).toBeInTheDocument();
    expect(within(artifact).getByText(/^Generated 15 Aug 2026, \d+:\d\d [AP]M$/)).toBeInTheDocument();
  });

  it('keeps years visible for grouped dates when the range crosses a calendar year', async () => {
    api.payslip.mockResolvedValue({
      ...adjustedPayslip,
      from: '2026-12-28',
      to: '2027-01-03',
      adjustmentGroups: [
        {
          kind: CompensationAdjustmentKind.ALLOWANCE,
          description: 'Load allowance',
          totalCents: cents(400),
          effectiveDates: ['2026-12-28', '2027-01-03'],
          itemCount: 2,
          adjustmentIds: ['adjustment-year-end-1', 'adjustment-year-end-2'],
        },
      ],
    });
    renderPage();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Payslips' }));
    await waitFor(() =>
      expect(screen.getByLabelText(/Staff member/)).toHaveValue('staff-1'),
    );
    await user.click(screen.getByRole('button', { name: 'Generate payslip' }));

    expect(await screen.findByText(
      'Allowance · 2 items · 28 Dec 2026, 3 Jan 2027',
    )).toBeInTheDocument();
  });

  it('shows personal commission lines and the daily column only when non-zero', async () => {
    api.payslip.mockResolvedValue({
      ...payslip,
      entries: [{
        ...payslip.entries[0]!,
        personalCommissionCents: cents(4_000),
        dailyTotalCents: cents(4_300),
      }],
      personalCommissionTotalCents: cents(4_000),
      personalCommissionRates: [
        { effectiveFrom: '2026-07-01', ratePerBandCents: cents(2_000) },
        { effectiveFrom: '2026-08-10', ratePerBandCents: cents(2_500) },
      ],
      grandTotalCents: cents(5_103),
      earningsTotalCents: cents(5_103),
      netPayableCents: cents(5_103),
    });
    renderPage();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Payslips' }));
    await waitFor(() => expect(screen.getByLabelText(/Staff member/)).toHaveValue('staff-1'));
    await user.click(screen.getByRole('button', { name: 'Generate payslip' }));

    const artifact = await screen.findByRole('article');
    expect(within(artifact).getByRole('columnheader', { name: 'Personal commission' })).toBeInTheDocument();
    expect(within(artifact).getByText(
      '₱20 per ₱1,000 to 9 Aug · ₱25 per ₱1,000 from 10 Aug',
    )).toBeInTheDocument();
    expect(within(artifact).getByText('Personal commission total')).toBeInTheDocument();
  });

  it('itemizes every daily salary and commission entry with its server total', async () => {
    api.payslip.mockResolvedValue({
      ...adjustedPayslip,
      entries: [
        payslip.entries[0]!,
        {
          id: 'payslip-entry-2',
          workDate: '2026-08-18',
          salaryCents: cents(123_456),
          commissionCents: cents(7),
          dailyTotalCents: cents(123_463),
        },
        {
          id: 'payslip-entry-3',
          workDate: '2026-08-22',
          salaryCents: cents(0),
          commissionCents: cents(1),
          dailyTotalCents: cents(1),
        },
      ],
    });
    renderPage();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Payslips' }));
    await waitFor(() =>
      expect(screen.getByLabelText(/Staff member/)).toHaveValue('staff-1'),
    );
    await user.click(screen.getByRole('button', { name: 'Generate payslip' }));

    const dailyTable = await screen.findByRole('table', {
      name: 'Daily salary and commission entries included in this payslip',
    });
    const rows = within(dailyTable).getAllByRole('row').slice(1);
    expect(rows).toHaveLength(3);
    expect(rows[0]).toHaveTextContent('14 Aug 2026₱1.00₱2.00₱9.99');
    expect(rows[1]).toHaveTextContent(
      '18 Aug 2026₱1,234.56₱0.07₱1,234.63',
    );
    expect(rows[2]).toHaveTextContent('22 Aug 2026₱0.00₱0.01₱0.01');
  });

  it.each([
    ['the last day', '2026-12-31', '2026-12-16', '2026-12-31'],
    ['an earlier day', '2026-07-03', '2026-07-01', '2026-07-15'],
    ['not a date', '2026-02-31', '2026-08-01', '2026-08-15'],
    ['empty', '', '2026-08-01', '2026-08-15'],
  ])(
    'CompensationDay_FromTheAddress_OpensItsPayPeriod (%s)',
    async (_case, day, from, to) => {
      renderPage([entry], [], staff, undefined, `/compensation?day=${day}`);
      await waitFor(() =>
        expect(api.list).toHaveBeenCalledWith(
          expect.objectContaining({ from, to }),
        ),
      );
      expect(screen.getByLabelText('From')).toHaveValue(from);
      expect(screen.getByLabelText('To')).toHaveValue(to);
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();

      await userEvent.click(
        screen.getByRole('button', { name: 'Previous cutoff' }),
      );
      expect(screen.getByLabelText('From')).not.toHaveValue(from);
    },
  );

  it.each([
    ['daily record', openAddForm, 'Add record', () => api.create],
    ['adjustment', openAdjustmentForm, 'Add adjustment', () => api.adjustCreate],
  ] as const)(
    'PayForm_WithFormerStaff_ListsThemLast (%s)',
    async (_form, open, save, request) => {
      const [mara, omar] = staff as [StaffMember, StaffMember];
      request().mockRejectedValue(new Error('offline'));
      renderPage([entry], [], [omar, mara]);
      const { user, dialog } = await open();
      const select = within(dialog).getByLabelText(/Staff member/);
      await within(dialog).findByRole('option', { name: 'Mara Santos' });
      expect(
        within(select)
          .getAllByRole('option')
          .map((option) => option.textContent),
      ).toEqual([
        'Choose a staff member',
        'Mara Santos',
        'Omar Diaz (No longer active)',
      ]);
      expect(select).toHaveValue('');

      await user.selectOptions(select, omar.id);
      for (const amount of within(dialog).getAllByLabelText(
        /^(Salary amount|Amount)/,
      )) {
        await user.type(amount, '450');
      }
      const description = within(dialog).queryByLabelText(/^Description/);
      if (description) await user.type(description, 'Final pay');
      await user.click(within(dialog).getByRole('button', { name: save }));
      await waitFor(() =>
        expect(request()).toHaveBeenCalledWith(
          expect.objectContaining({ staffMemberId: omar.id }),
        ),
      );
    },
  );

  it('PayslipStaff_WithRecordsInThePeriod_AreListed', async () => {
    const [mara, omar] = staff as [StaffMember, StaffMember];
    const former = (id: string, displayName: string) => ({
      ...omar,
      id,
      displayName,
    });
    renderPage(
      [],
      [],
      [omar, former('staff-3', 'Ana Reyes'), former('staff-4', 'Leo Cruz'), mara],
    );
    const inPeriod = (query: { from?: string; to?: string }, date: string) =>
      (!query.from || query.from <= date) && (!query.to || date <= query.to);
    // Omar has only an adjustment, Ana only pay, both in early August. Leo has none.
    api.adjustList.mockImplementation(async (query) =>
      inPeriod(query, '2026-08-14')
        ? [{ ...advance, staffMemberId: omar.id, effectiveDate: '2026-08-14' }]
        : [],
    );
    api.list.mockImplementation(async (query) =>
      inPeriod(query, '2026-08-14') ? [{ ...entry, staffMemberId: 'staff-3' }] : [],
    );
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Payslips' }));
    const select = await screen.findByLabelText(/Staff member/);
    const names = () =>
      within(select)
        .getAllByRole('option')
        .slice(1)
        .map((option) => option.textContent);

    await waitFor(() =>
      expect(names()).toEqual([
        'Mara Santos',
        'Omar Diaz (No longer active)',
        'Ana Reyes (No longer active)',
      ]),
    );
    expect(select).toHaveValue('staff-1');

    await user.selectOptions(select, omar.id);
    await user.click(screen.getByRole('button', { name: 'Next cutoff' }));
    // The person already chosen stays; the others follow the period.
    await waitFor(() =>
      expect(names()).toEqual(['Mara Santos', 'Omar Diaz (No longer active)']),
    );
    expect(select).toHaveValue(omar.id);
  });

  it('PayslipStaff_WhenRecordsCannotLoad_SaysSo', async () => {
    renderPage();
    api.adjustList.mockRejectedValue(new Error('offline'));
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Payslips' }));
    expect(
      await screen.findByText(
        'People who are no longer active could not be listed.',
      ),
    ).toBeInTheDocument();
    expect(screen.getByLabelText(/Staff member/)).toHaveValue('staff-1');

    api.adjustList.mockResolvedValue([{ ...advance, staffMemberId: 'staff-2' }]);
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(
      await screen.findByRole('option', { name: 'Omar Diaz (No longer active)' }),
    ).toBeInTheDocument();
  });

  it('refuses an end date before the start date without issuing a request', async () => {
    renderPage();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Payslips' }));
    await waitFor(() =>
      expect(screen.getByLabelText(/Staff member/)).toHaveValue('staff-1'),
    );
    await user.clear(screen.getByLabelText('From'));
    await user.type(screen.getByLabelText('From'), '2026-08-14');
    await user.clear(screen.getByLabelText('To'));
    await user.type(screen.getByLabelText('To'), '2026-08-12');
    await user.click(screen.getByRole('button', { name: 'Generate payslip' }));

    expect(screen.getByRole('alert')).toHaveTextContent(
      'The To date must be on or after the From date.',
    );
    expect(screen.getByLabelText('From')).toHaveValue('2026-08-14');
    expect(screen.getByLabelText('To')).toHaveValue('2026-08-12');
    expect(api.payslip).not.toHaveBeenCalled();
  });

  it('renders an explicit no-records result without a table or zero totals', async () => {
    api.payslip.mockResolvedValue({
      ...payslip,
      entries: [],
      salaryTotalCents: cents(0),
      commissionTotalCents: cents(0),
      grandTotalCents: cents(0),
    });
    renderPage();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Payslips' }));
    await waitFor(() =>
      expect(screen.getByLabelText(/Staff member/)).toHaveValue('staff-1'),
    );
    await user.click(screen.getByRole('button', { name: 'Generate payslip' }));

    expect(await screen.findByRole('heading', { name: 'No records in this range' })).toBeInTheDocument();
    expect(screen.getByText(/No payslip or totals were generated/)).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    expect(screen.queryByText('₱0.00')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Download payslip' })).not.toBeInTheDocument();
  });

  it('fetches again and shows current server figures when a payslip is regenerated', async () => {
    api.payslip
      .mockResolvedValueOnce(payslip)
      .mockResolvedValueOnce({
        ...payslip,
        earningsTotalCents: cents(12_345),
        netPayableCents: cents(8_765),
      });
    renderPage();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Payslips' }));
    await waitFor(() =>
      expect(screen.getByLabelText(/Staff member/)).toHaveValue('staff-1'),
    );
    await user.click(screen.getByRole('button', { name: 'Generate payslip' }));
    expect((await screen.findAllByText('₱99.99')).length).toBeGreaterThan(0);

    await user.click(screen.getByRole('button', { name: 'Generate payslip' }));
    expect(await screen.findByText('₱123.45')).toBeInTheDocument();
    expect(await screen.findByText('₱87.65')).toBeInTheDocument();
    expect(api.payslip).toHaveBeenCalledTimes(2);
  });

  it('treats an adjustment-only range as downloadable instead of empty', async () => {
    api.payslip.mockResolvedValue({
      ...adjustedPayslip,
      entries: [],
      adjustments: [advance],
      salaryTotalCents: cents(0),
      commissionTotalCents: cents(0),
      grandTotalCents: cents(0),
      allowanceTotalCents: cents(0),
      bonusTotalCents: cents(0),
      earningsTotalCents: cents(0),
      advanceTotalCents: cents(20_000),
      netPayableCents: cents(-20_000),
    });
    renderPage();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Payslips' }));
    await waitFor(() => expect(screen.getByLabelText(/Staff member/)).toHaveValue('staff-1'));
    await user.click(screen.getByRole('button', { name: 'Generate payslip' }));

    expect(await screen.findByText('Emergency cash advance')).toBeInTheDocument();
    expect(
      screen.getByText('−₱200.00', { selector: '.payslip-net-value' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Download payslip' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'No records in this range' })).not.toBeInTheDocument();
  });

  // Stub the decoder so the export's measured height is ours to choose. jsdom
  // never loads a data: URL image on its own, which is also why the production
  // check treats an unmeasurable image as unknown rather than broken.
  // Width defaults to far wider than any payslip, so a test about height is
  // never tripped by the width check.
  function stubImageHeight(
    naturalHeight: number | 'error',
    naturalWidth = 100_000,
  ) {
    class StubImage {
      naturalHeight = naturalHeight === 'error' ? 0 : naturalHeight;
      naturalWidth = naturalHeight === 'error' ? 0 : naturalWidth;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_value: string) {
        setTimeout(() => {
          if (naturalHeight === 'error') this.onerror?.();
          else this.onload?.();
        }, 0);
      }
    }
    vi.stubGlobal('Image', StubImage as unknown as typeof Image);
  }

  it('refuses to download a PNG that came out short, and says so', async () => {
    api.payslip.mockResolvedValue(adjustedPayslip);
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    // jsdom reports offsetHeight as 0 for everything, so the element's expected
    // export height has to be stubbed as well — otherwise the check compares
    // against zero and can never find a shortfall.
    const offsetHeight = vi
      .spyOn(HTMLElement.prototype, 'offsetHeight', 'get')
      .mockReturnValue(1000);
    // Half the payslip: the exact symptom reported from the field.
    stubImageHeight(1000);
    expect(offsetHeight).toBeDefined();
    renderPage();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Payslips' }));
    await waitFor(() => expect(screen.getByLabelText(/Staff member/)).toHaveValue('staff-1'));
    await user.click(screen.getByRole('button', { name: 'Generate payslip' }));
    await user.click(await screen.findByRole('button', { name: 'Download payslip' }));

    const alert = await screen.findByRole('alert', {}, { timeout: 4000 });
    expect(alert).toHaveTextContent(
      'The payslip image was incomplete, so it was not saved. Try again.',
    );
    // 1000 delivered against 2000 expected (1000 CSS px at pixelRatio 2).
    // A broken payslip must never reach the file system.
    expect(click).not.toHaveBeenCalled();
  });

  it('still downloads when the export cannot be measured at all', async () => {
    api.payslip.mockResolvedValue(adjustedPayslip);
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    stubImageHeight('error');
    renderPage();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Payslips' }));
    await waitFor(() => expect(screen.getByLabelText(/Staff member/)).toHaveValue('staff-1'));
    await user.click(screen.getByRole('button', { name: 'Generate payslip' }));
    await user.click(await screen.findByRole('button', { name: 'Download payslip' }));

    // Unmeasurable is not the same as broken. Withholding the file here would
    // turn a working download into a failure.
    await waitFor(() => expect(click).toHaveBeenCalledTimes(1), { timeout: 4000 });
    expect(await screen.findByText(/^Downloaded:/)).toBeInTheDocument();
  });

  it('refuses to download a PNG that came out too narrow, and says so', async () => {
    api.payslip.mockResolvedValue(adjustedPayslip);
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    // jsdom reports offsetWidth as 0, so the expected export width is stubbed.
    const offsetWidth = vi
      .spyOn(HTMLElement.prototype, 'offsetWidth', 'get')
      .mockReturnValue(760);
    // Full height but cropped horizontally: the defect actually reported from
    // the field, which the height check alone could not catch.
    stubImageHeight(100_000, 1000);
    expect(offsetWidth).toBeDefined();
    renderPage();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Payslips' }));
    await waitFor(() => expect(screen.getByLabelText(/Staff member/)).toHaveValue('staff-1'));
    await user.click(screen.getByRole('button', { name: 'Generate payslip' }));
    await user.click(await screen.findByRole('button', { name: 'Download payslip' }));

    const alert = await screen.findByRole('alert', {}, { timeout: 4000 });
    // 1000 delivered against 1520 expected (760 CSS px at pixelRatio 2).
    expect(alert).toHaveTextContent(
      'The payslip image was incomplete, so it was not saved. Try again.',
    );
    expect(click).not.toHaveBeenCalled();
  });

  it('captures the rendered artifact and downloads it with the deterministic filename', async () => {
    api.payslip.mockResolvedValue(adjustedPayslip);
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    renderPage();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Payslips' }));
    await waitFor(() => expect(screen.getByLabelText(/Staff member/)).toHaveValue('staff-1'));
    await user.click(screen.getByRole('button', { name: 'Generate payslip' }));
    await user.click(await screen.findByRole('button', { name: 'Download payslip' }));

    // TWO passes: the first primes html-to-image's font and image caches, the
    // second is the one downloaded. See the comment in downloadPayslip.
    await waitFor(() => expect(image.toPng).toHaveBeenCalledTimes(2));
    const capturedNode = image.toPng.mock.calls[0]![0] as HTMLElement;
    expect(image.toPng.mock.calls[1]![0]).toBe(capturedNode);
    expect(capturedNode).toHaveAttribute('id', 'payslip-capture-node');
    expect(capturedNode).toHaveTextContent('Mara Santos');
    expect(capturedNode).toHaveTextContent('Pay period: 1 Aug 2026 to 31 Aug 2026');
    expect(capturedNode).toHaveTextContent('Daily salary and commission');
    expect(capturedNode).toHaveTextContent('14 Aug 2026');
    expect(capturedNode).toHaveTextContent('₱9.99');
    expect(capturedNode).toHaveTextContent('Transportation Allowance');
    expect(capturedNode).toHaveTextContent(
      'Allowance · 3 items · 14 Aug 2026, 14 Aug 2026, 18 Aug 2026',
    );
    expect(capturedNode).toHaveTextContent('Launch weekend bonus');
    expect(capturedNode).toHaveTextContent('Emergency cash advance');
    expect(capturedNode).toHaveTextContent('Net payable');
    expect(capturedNode).toHaveTextContent('Generated');
    const options = image.toPng.mock.calls[0]![1] as {
      filter?: (node: Node) => boolean;
      width?: number;
      height?: number;
      pixelRatio?: number;
      style?: Partial<CSSStyleDeclaration>;
    };
    // The output box is pinned to the element's own measured size rather than
    // inferred, so a stale or partial height cannot truncate the export.
    expect(options.width).toBe(capturedNode.offsetWidth);
    expect(options.height).toBe(capturedNode.offsetHeight);
    expect(options.pixelRatio).toBe(2);
    // The centred artifact's resolved `auto` margin must not travel into the
    // clone, or the export is shifted right and its right-hand side is cut.
    expect(options.style?.margin).toBe('0');
    const filter = options.filter;
    const textNode = document
      .createTreeWalker(capturedNode, NodeFilter.SHOW_TEXT)
      .nextNode();
    // The export now awaits two render passes and a size check, so the button
    // still reads "Preparing image…" at this point. Wait for it to settle back
    // before querying it by name.
    // jsdom never fires load/error for a data: URL image, so the size check
    // falls back to its own timeout before the button settles. A real browser
    // decodes a data: URL immediately and never waits.
    const excludedButton = await within(capturedNode).findByRole(
      'button',
      { name: 'Download payslip' },
      { timeout: 4000 },
    );
    expect(filter).toBeDefined();
    expect(textNode).not.toBeNull();
    expect(filter!(textNode!)).toBe(true);
    expect(filter!(excludedButton)).toBe(false);
    expect(click).toHaveBeenCalledTimes(1);
    const link = click.mock.contexts[0] as HTMLAnchorElement;
    expect(link.download).toBe('payslip-mara-santos-2026-08-01-2026-08-31.png');
    expect(link.href).toBe('data:image/png;base64,payslip');
    expect(await screen.findByText('Downloaded: payslip-mara-santos-2026-08-01-2026-08-31.png')).toBeInTheDocument();
  });

  describe('on a touch screen', () => {
    const share = vi.fn();

    beforeEach(() => {
      share.mockReset().mockResolvedValue(undefined);
      vi.stubGlobal('matchMedia', (query: string) => ({
        matches: query === '(pointer: coarse)',
      }));
      Object.defineProperty(navigator, 'canShare', {
        configurable: true,
        value: (data: { files?: File[] }) => Boolean(data.files?.length),
      });
      Object.defineProperty(navigator, 'share', {
        configurable: true,
        value: share,
      });
    });

    afterEach(() => {
      vi.unstubAllGlobals();
      delete (navigator as { canShare?: unknown }).canShare;
      delete (navigator as { share?: unknown }).share;
    });

    async function preparePayslipImage() {
      api.payslip.mockResolvedValue(adjustedPayslip);
      renderPage();
      const user = userEvent.setup();
      await user.click(screen.getByRole('button', { name: 'Payslips' }));
      await waitFor(() => expect(screen.getByLabelText(/Staff member/)).toHaveValue('staff-1'));
      await user.click(screen.getByRole('button', { name: 'Generate payslip' }));
      await user.click(await screen.findByRole('button', { name: 'Download payslip' }));
      // jsdom never decodes the data: URL, so the size check runs to its timeout.
      await screen.findByText('The payslip image is ready.', {}, { timeout: 4000 });
      return user;
    }

    it('prepares the PNG and saves it on a second tap instead of a script click', async () => {
      // A phone drops a download started long after the tap, so none is started.
      const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
      await preparePayslipImage();

      expect(click).not.toHaveBeenCalled();
      expect(screen.queryByText(/^Downloaded:/)).not.toBeInTheDocument();
      const save = screen.getByRole('link', { name: 'Save PNG' });
      expect(save).toHaveAttribute('href', 'data:image/png;base64,payslip');
      expect(save).toHaveAttribute(
        'download',
        'payslip-mara-santos-2026-08-01-2026-08-31.png',
      );
      expect(
        screen.getByRole('img', {
          name: 'Payslip image: payslip-mara-santos-2026-08-01-2026-08-31.png',
        }),
      ).toHaveAttribute('src', 'data:image/png;base64,payslip');
    });

    it('shares the PNG as a file so it can be saved to Photos', async () => {
      const user = await preparePayslipImage();
      await user.click(screen.getByRole('button', { name: 'Share' }));

      expect(share).toHaveBeenCalledTimes(1);
      const data = share.mock.calls[0]![0] as { files: File[]; title: string };
      expect(data.title).toBe('payslip-mara-santos-2026-08-01-2026-08-31.png');
      expect(data.files).toHaveLength(1);
      expect(data.files[0]!.name).toBe('payslip-mara-santos-2026-08-01-2026-08-31.png');
      expect(data.files[0]!.type).toBe('image/png');
    });

    it('treats a closed share sheet as no error', async () => {
      share.mockRejectedValue(new DOMException('Share canceled', 'AbortError'));
      const user = await preparePayslipImage();
      await user.click(screen.getByRole('button', { name: 'Share' }));

      await waitFor(() => expect(share).toHaveBeenCalledTimes(1));
      expect(screen.queryByText(/share sheet could not open/)).not.toBeInTheDocument();
    });

    it('hides Share where the browser cannot share files', async () => {
      delete (navigator as { canShare?: unknown }).canShare;
      await preparePayslipImage();

      expect(screen.getByRole('link', { name: 'Save PNG' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Share' })).not.toBeInTheDocument();
    });
  });

  it('surfaces rasterization failure and offers a retry without removing the payslip', async () => {
    image.toPng.mockRejectedValue(new Error('canvas failed'));
    api.payslip.mockResolvedValue(adjustedPayslip);
    renderPage();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Payslips' }));
    await waitFor(() => expect(screen.getByLabelText(/Staff member/)).toHaveValue('staff-1'));
    await user.click(screen.getByRole('button', { name: 'Generate payslip' }));
    await user.click(await screen.findByRole('button', { name: 'Download payslip' }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Image could not be prepared.');
    expect(alert).toHaveTextContent('The on-screen payslip is unchanged.');
    expect(within(alert).getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    expect(screen.getByRole('article', { name: 'Mara Santos' })).toBeInTheDocument();
  });

  it.each([
    [CompensationAdjustmentKind.ADVANCE, 'Emergency cash advance'],
    [CompensationAdjustmentKind.ALLOWANCE, 'Meal allowance'],
    [CompensationAdjustmentKind.BONUS, 'Holiday bonus'],
  ])('creates a %s adjustment and updates the list without reloading', async (kind, description) => {
    const created: StaffCompensationAdjustment = {
      ...adjustment,
      id: `created-${kind}`,
      kind,
      effectiveDate: '2026-08-15',
      amountCents: cents(123_45),
      description,
    };
    api.adjustCreate.mockResolvedValue(created);
    renderPage();
    const { user, dialog } = await openAdjustmentForm();
    await within(dialog).findByRole('option', { name: 'Mara Santos' });
    await user.selectOptions(within(dialog).getByLabelText(/Staff member/), 'staff-1');
    await user.click(within(dialog).getByRole('button', {
      name: kind === CompensationAdjustmentKind.ADVANCE
        ? 'Advance'
        : kind === CompensationAdjustmentKind.ALLOWANCE ? 'Allowance' : 'Bonus',
    }));
    await user.type(within(dialog).getByLabelText(/^Description/), description);
    await user.type(within(dialog).getByLabelText('Amount'), '123.45');
    await user.click(within(dialog).getByRole('button', { name: 'Add adjustment' }));

    await waitFor(() => expect(api.adjustCreate).toHaveBeenCalledWith({
      clientGeneratedId: expect.any(String),
      staffMemberId: 'staff-1',
      kind,
      effectiveDate: '2026-08-15',
      amountCents: cents(123_45),
      description,
    }));
    expect(await screen.findByText(description)).toBeInTheDocument();
    expect(api.adjustList).toHaveBeenCalledTimes(2);
  });

  it('sends identical payloads for a preset and the same hand-typed description and permits both rows', async () => {
    api.adjustCreate
      .mockResolvedValueOnce({ ...adjustment, id: 'preset-row' })
      .mockResolvedValueOnce({ ...adjustment, id: 'typed-row' });
    renderPage();
    const { user, dialog } = await openAdjustmentForm();
    await within(dialog).findByRole('option', { name: 'Mara Santos' });
    await user.selectOptions(within(dialog).getByLabelText(/Staff member/), 'staff-1');
    await user.click(within(dialog).getByRole('button', { name: 'Transportation allowance' }));
    await user.type(within(dialog).getByLabelText('Amount'), '450.00');
    await user.click(within(dialog).getByRole('button', { name: 'Add adjustment' }));
    await waitFor(() => expect(api.adjustCreate).toHaveBeenCalledTimes(1));

    await user.click(screen.getByRole('button', { name: /Add adjustment/ }));
    const secondDialog = screen.getByRole('dialog', { name: 'Add adjustment' });
    await user.selectOptions(within(secondDialog).getByLabelText(/Staff member/), 'staff-1');
    await user.type(within(secondDialog).getByLabelText(/^Description/), 'Transportation allowance');
    await user.type(within(secondDialog).getByLabelText('Amount'), '450.00');
    await user.click(within(secondDialog).getByRole('button', { name: 'Add adjustment' }));
    await waitFor(() => expect(api.adjustCreate).toHaveBeenCalledTimes(2));

    const [first, second] = api.adjustCreate.mock.calls.map(([input]) => input);
    // Two entries with the same values are two saves.
    expect(first.clientGeneratedId).not.toBe(second.clientGeneratedId);
    expect({ ...first, clientGeneratedId: '' }).toEqual({
      ...second,
      clientGeneratedId: '',
    });
    const table = screen.getByRole('table', { name: 'Compensation adjustments table' });
    expect(within(table).getAllByText('Transportation allowance')).toHaveLength(2);
    expect(screen.queryByText(/duplicate|already exists/i)).not.toBeInTheDocument();
  });

  it('preserves a custom description byte-exactly through create, list, and edit', async () => {
    const description = 'MiXeD  café allowance';
    const created = { ...adjustment, id: 'custom-row', description };
    api.adjustCreate.mockResolvedValue(created);
    api.adjustUpdate.mockResolvedValue({ ...created, amountCents: cents(50_000) });
    renderPage();
    const { user, dialog } = await openAdjustmentForm();
    await within(dialog).findByRole('option', { name: 'Mara Santos' });
    await user.selectOptions(within(dialog).getByLabelText(/Staff member/), 'staff-1');
    await user.type(within(dialog).getByLabelText(/^Description/), description);
    await user.type(within(dialog).getByLabelText('Amount'), '450.00');
    await user.click(within(dialog).getByRole('button', { name: 'Add adjustment' }));

    const editButton = await screen.findByRole('button', { name: /Edit MiXeD café allowance/ });
    await user.click(editButton);
    const editDialog = screen.getByRole('dialog', { name: 'Edit adjustment' });
    expect(within(editDialog).getByLabelText(/^Description/)).toHaveValue(description);
    const amount = within(editDialog).getByLabelText('Amount');
    await user.clear(amount);
    await user.type(amount, '500.00');
    await user.click(within(editDialog).getByRole('button', { name: 'Save changes' }));

    await waitFor(() => expect(api.adjustUpdate).toHaveBeenCalledWith('custom-row', {
      effectiveDate: '2026-08-14',
      amountCents: cents(50_000),
      description,
    }));
  });

  it('shows per-field errors for missing, negative, sub-centavo, non-numeric, and empty values', async () => {
    renderPage();
    const { user, dialog } = await openAdjustmentForm();
    await within(dialog).findByRole('option', { name: 'Mara Santos' });
    await user.selectOptions(within(dialog).getByLabelText(/Staff member/), 'staff-1');
    await user.click(within(dialog).getByRole('button', { name: 'Add adjustment' }));
    expect(within(dialog).getAllByText('Enter a description. Spaces alone are not accepted.')).toHaveLength(2);
    expect(within(dialog).getAllByText('Enter an amount.')).toHaveLength(2);

    const description = within(dialog).getByLabelText(/^Description/);
    const amount = within(dialog).getByLabelText('Amount');
    await user.type(description, 'Test allowance');
    await user.type(amount, '-1');
    await user.click(within(dialog).getByRole('button', { name: 'Add adjustment' }));
    expect(within(dialog).getAllByText('Amount cannot be negative.')).toHaveLength(2);

    await user.clear(amount);
    await user.type(amount, '12.345');
    await user.click(within(dialog).getByRole('button', { name: 'Add adjustment' }));
    expect(within(dialog).getAllByText('Amount cannot have more than 2 decimal places.')).toHaveLength(2);

    await user.clear(amount);
    await user.type(amount, 'not money');
    await user.click(within(dialog).getByRole('button', { name: 'Add adjustment' }));
    expect(within(dialog).getAllByText('Amount must be a number.')).toHaveLength(2);

    await user.clear(amount);
    await user.type(amount, '0');
    await user.click(within(dialog).getByRole('button', { name: 'Add adjustment' }));
    expect(within(dialog).getAllByText('Amount must be at least ₱0.01.')).toHaveLength(2);

    await user.clear(amount);
    await user.type(amount, '1.00');
    fireEvent.change(description, { target: { value: 'x'.repeat(121) } });
    expect(within(dialog).getByText('121 / 120')).toHaveClass('over');
    await user.click(within(dialog).getByRole('button', { name: 'Add adjustment' }));
    expect(within(dialog).getAllByText('Description must be 120 characters or fewer.')).toHaveLength(2);
    expect(api.adjustCreate).not.toHaveBeenCalled();
  });

  it('renders authoritative API field validation in the adjustment dialog', async () => {
    api.adjustCreate.mockRejectedValue(new CompensationApiError(
      400,
      ['amountCents must be at least 1'],
      'amountCents',
    ));
    renderPage();
    const { user, dialog } = await openAdjustmentForm();
    await within(dialog).findByRole('option', { name: 'Mara Santos' });
    await user.selectOptions(within(dialog).getByLabelText(/Staff member/), 'staff-1');
    await user.type(within(dialog).getByLabelText(/^Description/), 'Load allowance');
    await user.type(within(dialog).getByLabelText('Amount'), '1.00');
    await user.click(within(dialog).getByRole('button', { name: 'Add adjustment' }));

    expect(await within(dialog).findAllByText('Enter a valid positive amount with no more than two decimal places.')).toHaveLength(2);
    expect(within(dialog).getByLabelText('Amount')).toHaveAttribute('aria-invalid', 'true');
  });

  it('edits an adjustment and confirms permanent deletion while cancel leaves it unchanged', async () => {
    const updated = { ...adjustment, description: 'Edited allowance', amountCents: cents(50_000) };
    api.adjustUpdate.mockResolvedValue(updated);
    api.adjustRemove.mockResolvedValue(undefined);
    renderPage([entry], [adjustment]);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Adjustments' }));
    await user.click(await screen.findByRole('button', { name: /Edit Transportation allowance/ }));
    const editDialog = screen.getByRole('dialog', { name: 'Edit adjustment' });
    const description = within(editDialog).getByLabelText(/^Description/);
    const amount = within(editDialog).getByLabelText('Amount');
    await user.clear(description);
    await user.type(description, 'Edited allowance');
    await user.clear(amount);
    await user.type(amount, '500.00');
    await user.click(within(editDialog).getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText('Edited allowance')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Delete Edited allowance/ }));
    let deleteDialog = screen.getByRole('alertdialog', { name: 'Delete adjustment?' });
    expect(deleteDialog).toHaveTextContent('Mara Santos');
    expect(deleteDialog).toHaveTextContent('14 Aug 2026');
    expect(deleteDialog).toHaveTextContent('Allowance');
    expect(deleteDialog).toHaveTextContent('Edited allowance');
    expect(deleteDialog).toHaveTextContent('₱500.00');
    expect(deleteDialog).toHaveTextContent('There is no undo');
    await user.click(within(deleteDialog).getByRole('button', { name: 'Cancel' }));
    expect(api.adjustRemove).not.toHaveBeenCalled();
    expect(screen.getByText('Edited allowance')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Delete Edited allowance/ }));
    deleteDialog = screen.getByRole('alertdialog', { name: 'Delete adjustment?' });
    await user.click(within(deleteDialog).getByRole('button', { name: 'Delete permanently' }));
    await waitFor(() => expect(api.adjustRemove).toHaveBeenCalledWith('adjustment-1'));
    expect(screen.queryByRole('button', { name: /Edit Edited allowance/ })).not.toBeInTheDocument();
  });

  it('renders access denied when the adjustments API returns 403', async () => {
    api.adjustList.mockRejectedValue(new CompensationApiError(403, ['Forbidden']));
    renderPage([entry], null);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Adjustments' }));

    expect(await screen.findByText('Access denied')).toBeInTheDocument();
    expect(screen.getByText('You do not have permission to view staff compensation adjustments.')).toBeInTheDocument();
    expect(screen.queryByRole('table', { name: /Compensation adjustments/ })).not.toBeInTheDocument();
  });

  it.each([
    ['adjustments', 'Adjustments'],
    ['payslips', 'Payslips'],
  ])('CompensationTab_WhenInTheAddress_Opens (%s)', async (tab, name) => {
    renderPage([entry], [], staff, undefined, `/compensation?tab=${tab}`);
    expect(await screen.findByRole('button', { name })).toHaveAttribute(
      'aria-current',
      'page',
    );
  });

  it('RecordDelete_WhenRefused_ExplainsInTheWindow', async () => {
    renderPage();
    api.remove.mockRejectedValue(
      new CompensationApiError(422, ['This record is locked.']),
    );
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: /Delete Mara Santos/ }));
    await user.click(screen.getByRole('button', { name: 'Delete record' }));

    const dialog = screen.getByRole('alertdialog', { name: 'Delete daily record?' });
    expect(
      await within(dialog).findByText('This record is locked.'),
    ).toBeInTheDocument();
  });

  it('CompensationDates_WhenOutOfOrder_AreExplainedAndNotSent', async () => {
    renderPage();
    await screen.findByRole('button', { name: /Edit Mara Santos/ });
    const calls = api.list.mock.calls.length;
    fireEvent.change(screen.getByLabelText('To'), { target: { value: '2026-07-01' } });

    expect(
      screen.getByText('The To date must be on or after the From date.'),
    ).toBeInTheDocument();
    expect(api.list.mock.calls).toHaveLength(calls);
    expect(screen.queryByRole('button', { name: /Edit Mara Santos/ })).not.toBeInTheDocument();
  });

  /** The sales check answers only when the test says so. */
  function holdGross() {
    let answer: (commission: number) => void = () => undefined;
    api.gross.mockReset();
    api.gross.mockImplementation(
      () =>
        new Promise((resolve) => {
          answer = (commission) =>
            resolve({
              workDate: '2026-08-15',
              hasBusinessDay: true,
              grossSalesCents: cents(275_000),
              suggestedCommissionCents: cents(commission),
              personalCommissionRateCents: null,
              suggestedPersonalCommissionCents: cents(0),
            });
        }),
    );
    return (commission: number) => act(async () => answer(commission));
  }
  const CHECKING =
    'Still checking sales for this date. Try again in a moment.';

  it('EntryDialog_WhileSalesAreChecked_AsksToWait', async () => {
    renderPage();
    const answer = holdGross();
    const { user, dialog } = await openAddForm();
    await user.selectOptions(
      within(dialog).getByLabelText(/Staff member/),
      'staff-1',
    );
    await user.type(within(dialog).getByLabelText(/Salary amount/), '450');
    const add = within(dialog).getByRole('button', { name: 'Add record' });
    await user.click(add);
    expect(within(dialog).getByText(CHECKING)).toBeInTheDocument();
    for (const name of [/Commission amount/, /Personal commission/]) {
      expect(within(dialog).getByLabelText(name)).toBeValid();
    }
    expect(api.create).not.toHaveBeenCalled();

    await answer(10_000);
    expect(within(dialog).queryByText(CHECKING)).not.toBeInTheDocument();
    api.create.mockResolvedValue(entry);
    await user.click(add);
    expect(api.create).toHaveBeenCalledWith(
      expect.objectContaining({ commissionCents: 10_000 }),
    );
  });

  it('EntryDialog_WhenTheSuggestionArrives_ClearsTheErrorsItFixes', async () => {
    renderPage();
    const answer = holdGross();
    const { user, dialog } = await openAddForm();
    const commission = within(dialog).getByLabelText(/Commission amount/);
    const personal = within(dialog).getByLabelText(/Personal commission/);
    // An amount typed by hand is wrong on its own, so its error stays.
    await user.type(commission, 'abc');
    await user.type(personal, '5');
    await user.clear(personal);
    await user.click(within(dialog).getByRole('button', { name: 'Add record' }));
    expect(commission).toBeInvalid();
    await answer(10_000);
    expect(commission).toBeInvalid();
    expect(commission).toHaveValue('abc');

    // A new person starts both amounts again, with the suggestion to come.
    const answerAgain = holdGross();
    await user.clear(commission);
    fireEvent.change(within(dialog).getByLabelText(/Work date/), {
      target: { value: '2026-08-14' },
    });
    await user.type(commission, 'x');
    await user.click(within(dialog).getByRole('button', { name: 'Add record' }));
    expect(commission).toBeInvalid();
    await user.selectOptions(
      within(dialog).getByLabelText(/Staff member/),
      'staff-1',
    );
    expect(commission).toBeInvalid();
    await answerAgain(10_000);
    expect(commission).toHaveValue('100.00');
    expect(commission).toBeValid();
  });

  it.each([
    ['records', 'Mara Santos', 'Compensation records', 'list'],
    ['adjustments', 'Transportation allowance', 'Compensation adjustments', 'adjustList'],
  ] as const)(
    'CompensationFilter_WhenTheNextPersonFails_ShowsNoOtherRows (%s)',
    async (tab, row, what, list) => {
      renderPage(
        [entry],
        [adjustment],
        staff,
        undefined,
        `/compensation?tab=${tab}`,
      );
      const table = await screen.findByRole('table');
      expect(await within(table).findAllByText(row)).not.toHaveLength(0);
      let fail: (reason: Error) => void = () => undefined;
      api[list].mockReturnValue(
        new Promise((_resolve, reject) => {
          fail = reject;
        }),
      );
      await userEvent.selectOptions(
        screen.getByLabelText('Staff member'),
        'staff-2',
      );
      expect(screen.queryByRole('cell', { name: row })).not.toBeInTheDocument();
      await act(async () => fail(new Error('offline')));
      expect(
        screen.getByText(`${what} could not be loaded. Try again.`),
      ).toBeInTheDocument();
      expect(screen.queryByText(/match these filters/)).not.toBeInTheDocument();
      expect(screen.queryByText(/^Showing/)).not.toBeInTheDocument();
      expect(screen.queryByRole('cell', { name: row })).not.toBeInTheDocument();
    },
  );

  it('CompensationDates_WhenChanged_StayInTheAddressAcrossTabs', async () => {
    api.list.mockResolvedValue([entry]);
    api.adjustList.mockResolvedValue([adjustment]);
    api.listStaff.mockResolvedValue(staff);
    function Address() {
      return <output data-testid="address">{useLocation().search}</output>;
    }
    render(
      <MemoryRouter initialEntries={['/compensation?day=2026-08-14']}>
        <CompensationPage />
        <Address />
      </MemoryRouter>,
    );
    const address = screen.getByTestId('address');
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Previous cutoff' }));
    expect(address).toHaveTextContent('?from=2026-07-16&to=2026-07-31');

    await user.click(screen.getByRole('button', { name: 'Adjustments' }));
    expect(screen.getByLabelText('From')).toHaveValue('2026-07-16');
    await user.click(screen.getByRole('button', { name: 'Next cutoff' }));
    expect(address).toHaveTextContent('from=2026-08-01&to=2026-08-15');
    await user.click(screen.getByRole('button', { name: 'Clear filters' }));

    // A payslip needs both dates, so it opens on today's pay period.
    await user.click(screen.getByRole('button', { name: 'Payslips' }));
    expect(screen.getByLabelText('From')).toHaveValue('2026-08-01');
    await user.click(screen.getByRole('button', { name: 'Next cutoff' }));
    expect(address).toHaveTextContent('from=2026-08-16&to=2026-08-31');
  });

  it('CompensationDates_WhenCleared_StayClearedAfterAReload', async () => {
    api.list.mockResolvedValue([entry]);
    api.adjustList.mockResolvedValue([adjustment]);
    api.listStaff.mockResolvedValue(staff);
    let search = '';
    function Address() {
      search = useLocation().search;
      return null;
    }
    const open = () =>
      render(
        <MemoryRouter initialEntries={[`/compensation${search}`]}>
          <Link to="/compensation">Menu</Link>
          <CompensationPage />
          <Address />
        </MemoryRouter>,
      );
    const user = userEvent.setup();
    const first = open();
    await user.click(screen.getByRole('button', { name: 'Clear filters' }));
    first.unmount();
    open();
    expect(screen.getByLabelText('From')).toHaveValue('');
    expect(screen.getByLabelText('To')).toHaveValue('');

    // The menu link has no dates, so the page opens as it does the first time.
    await user.click(screen.getByRole('link', { name: 'Menu' }));
    expect(screen.getByLabelText('From')).toHaveValue('2026-08-01');
  });

  it.each(['adjustments', 'payslips'])(
    'CompensationTab_WhenALinkOpensOtherDates_FollowsThem (%s)',
    async (tab) => {
      api.list.mockResolvedValue([entry]);
      api.adjustList.mockResolvedValue([adjustment]);
      api.listStaff.mockResolvedValue(staff);
      render(
        <MemoryRouter initialEntries={[`/compensation?tab=${tab}`]}>
          <Link to={`/compensation?tab=${tab}&day=2026-07-20`}>July</Link>
          <CompensationPage />
        </MemoryRouter>,
      );
      expect(screen.getByLabelText('From')).toHaveValue('2026-08-01');
      await userEvent.click(screen.getByRole('link', { name: 'July' }));
      expect(screen.getByLabelText('From')).toHaveValue('2026-07-16');
    },
  );

  it('AdjustmentWindow_WhenBackIsPressed_KeepsTheTypedAmount', async () => {
    const go = renderHistory(
      '/compensation?tab=adjustments&day=2026-07-20',
      '/compensation?tab=adjustments',
    );
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Add adjustment' }));
    const amount = within(screen.getByRole('dialog')).getByLabelText(/Amount/);
    await user.type(amount, '123.45');
    go(-1);

    expect(amount).toBeInTheDocument();
    expect(amount).toHaveValue('123.45');
    expect(screen.getByLabelText('From')).toHaveValue('2026-07-16');
  });

  it.each(['records', 'adjustments'])(
    'CompensationPerson_WhenTheMenuLinkIsPressed_IsCleared (%s)',
    async (tab) => {
      api.list.mockResolvedValue([entry]);
      api.adjustList.mockResolvedValue([adjustment]);
      api.listStaff.mockResolvedValue(staff);
      const address = `/compensation?tab=${tab}`;
      render(
        <MemoryRouter initialEntries={[address]}>
          <Link to={address}>Menu</Link>
          <CompensationPage />
        </MemoryRouter>,
      );
      const user = userEvent.setup();
      const person = await screen.findByLabelText('Staff member');
      await within(person).findByRole('option', {
        name: staff[0]!.displayName,
      });
      await user.selectOptions(person, staff[0]!.id);
      await user.click(screen.getByRole('link', { name: 'Menu' }));
      expect(screen.getByLabelText('Staff member')).toHaveValue('');
    },
  );

  it('CompensationPerson_WhenBackIsPressed_IsClearedOnRecords', async () => {
    const go = renderHistory('/compensation?day=2026-07-20', '/compensation');
    const person = screen.getByLabelText('Staff member');
    await within(person).findByRole('option', { name: staff[0]!.displayName });
    await userEvent.selectOptions(person, staff[0]!.id);
    go(-1);
    expect(screen.getByLabelText('From')).toHaveValue('2026-07-16');
    expect(screen.getByLabelText('Staff member')).toHaveValue('');
  });

  const RECORDS = '/compensation';
  const ADJUSTMENTS = '/compensation?tab=adjustments';

  it.each([
    ['Add daily record', ADJUSTMENTS, RECORDS],
    ["Edit Mara Santos's 14 Aug 2026 record", ADJUSTMENTS, RECORDS],
    ["Delete Mara Santos's 14 Aug 2026 record", ADJUSTMENTS, RECORDS],
    ['Add adjustment', RECORDS, ADJUSTMENTS],
  ])(
    'CompensationWindow_WhenBackChangesTheTab_ClosesForGood (%s)',
    async (name, other, own) => {
      const go = renderHistory(other, own);
      await userEvent.click(await screen.findByRole('button', { name }));
      expect(document.querySelector('.ui-dialog')).toBeInTheDocument();
      go(-1);
      expect(document.querySelector('.ui-dialog')).toBeNull();
      go(1);
      await screen.findByRole('button', { name });
      expect(document.querySelector('.ui-dialog')).toBeNull();
    },
  );

  it.each([
    ['Daily records', RECORDS, ADJUSTMENTS, /^Delete Mara/, 'Delete record', api.remove],
    ['Adjustments', ADJUSTMENTS, RECORDS, /^Delete Transport/, 'Delete permanently', api.adjustRemove],
  ])(
    'DeletedMessage_AfterAnotherTab_DoesNotTakeTheFocusAgain (%s)',
    async (tab, own, other, start, send, call) => {
      call.mockResolvedValue(undefined);
      const go = renderHistory(own, other, own);
      const user = userEvent.setup();
      await user.click(await screen.findByRole('button', { name: start }));
      await user.click(screen.getByRole('button', { name: send }));
      const message = () => screen.queryByText(/deleted\.$/)?.closest('.ui-notice');
      await waitFor(() => expect(message()).toHaveFocus());

      go(-1);
      await screen.findByRole('button', { name: /^Delete/ });
      go(-1);
      expect(screen.getByRole('button', { name: tab })).toHaveAttribute(
        'aria-current',
        'page',
      );
      expect(document.body).toHaveFocus();
    },
  );

  describe('a save that is still running when Back changes the tab', () => {
    async function leaveDuring(
      call: { mockReturnValue: (value: Promise<unknown>) => unknown },
      own: string,
      other: string,
      start: string,
      send: string,
    ) {
      let settle!: { ok: (value?: unknown) => void; no: (e: Error) => void };
      call.mockReturnValue(
        new Promise((ok, no) => {
          settle = { ok, no };
        }),
      );
      const go = renderHistory(other, own);
      const user = userEvent.setup();
      await user.click(await screen.findByRole('button', { name: start }));
      await user.click(screen.getByRole('button', { name: send }));
      expect(call).toHaveBeenCalledTimes(1);
      go(-1);
      return { settle, go, user };
    }
    const editRecord = () =>
      leaveDuring(
        api.update,
        RECORDS,
        ADJUSTMENTS,
        "Edit Mara Santos's 14 Aug 2026 record",
        'Save changes',
      );
    const editAdjustment = () =>
      leaveDuring(
        api.adjustUpdate,
        ADJUSTMENTS,
        RECORDS,
        'Edit Transportation allowance for Mara Santos',
        'Save changes',
      );

    it('DailyRecord_WhenSaved_SaysSoOnTheOtherTab', async () => {
      const { settle } = await editRecord();
      await act(async () => settle.ok(entry));
      expect(
        screen.getByText(/Mara Santos's 14 Aug 2026 record was updated/),
      ).toBeVisible();
    });

    it('DailyRecord_WhenRefused_SaysSoOnTheOtherTab', async () => {
      const { settle } = await editRecord();
      await act(async () =>
        settle.no(new CompensationApiError(422, ['Not allowed.'])),
      );
      const alert = screen.getByRole('alert');
      expect(alert).toHaveTextContent('Daily record not saved');
      expect(alert).toHaveTextContent('Mara Santos, 14 Aug 2026: Not allowed.');
    });

    it.each([
      ['DailyRecord', editRecord, 'Daily record not confirmed'],
      ['Adjustment', editAdjustment, 'Adjustment not confirmed'],
    ])('%s_WithoutAnAnswer_IsNotConfirmedOnTheOtherTab', async (_name, edit, title) => {
      const { settle } = await edit();
      await act(async () => settle.no(new TypeError('Failed to fetch')));
      const alert = screen.getByRole('alert');
      expect(alert).toHaveTextContent(title);
      expect(alert).not.toHaveTextContent(/not saved|try again/i);
      expect(alert).toHaveTextContent('for 14 Aug 2026 before you save it again');
    });

    it('NewAdjustment_WithoutAnAnswer_DoesNotNameTheClosedWindow', async () => {
      const go = renderHistory(RECORDS, ADJUSTMENTS);
      let settle!: (error: Error) => void;
      api.adjustCreate.mockReturnValue(
        new Promise((_ok, no) => {
          settle = no;
        }),
      );
      const { user, dialog } = await openAdjustmentForm();
      await within(dialog).findByRole('option', { name: 'Mara Santos' });
      await user.selectOptions(
        within(dialog).getByLabelText(/Staff member/),
        'staff-1',
      );
      await user.type(within(dialog).getByLabelText(/^Description/), 'Meals');
      await user.type(within(dialog).getByLabelText('Amount'), '450');
      await user.click(
        within(dialog).getByRole('button', { name: 'Add adjustment' }),
      );
      go(-1);
      await act(async () => settle(new TypeError('Failed to fetch')));
      expect(screen.getByRole('alert')).toHaveTextContent(
        'We could not confirm that this adjustment was saved. Check the adjustments for 15 Aug 2026 before you record it again.',
      );
    });

    it('Adjustment_WhenSaved_SaysSoAndLoadsTheListAgain', async () => {
      const { settle, go, user } = await editAdjustment();
      go(1);
      await screen.findByText('Transportation allowance');
      await user.click(screen.getByRole('button', { name: 'Add adjustment' }));
      const changed = { ...adjustment, description: 'Taxi allowance' };
      api.adjustList.mockResolvedValue([changed]);
      await act(async () => settle.ok(changed));

      expect(
        screen.getByText(/“Taxi allowance” was updated for Mara Santos/),
      ).toBeInTheDocument();
      expect(await screen.findByRole('cell', { name: 'Taxi allowance' }))
        .toBeInTheDocument();
      // The answer belongs to the window that closed, not to this one.
      expect(
        screen.getByRole('dialog', { name: 'Add adjustment' }),
      ).toBeInTheDocument();
    });

    it('Adjustment_WhenRefused_SaysSoOnTheOtherTab', async () => {
      const { settle } = await editAdjustment();
      await act(async () =>
        settle.no(new CompensationApiError(422, ['Not allowed.'])),
      );
      const alert = screen.getByRole('alert');
      expect(alert).toHaveTextContent('Adjustment not saved');
      expect(alert).toHaveTextContent('Transportation allowance');
      expect(alert).toHaveTextContent('Not allowed.');
    });

    it.each([
      ['record', 'deleted'],
      ['record', 'refused'],
      ['adjustment', 'deleted'],
      ['adjustment', 'refused'],
    ])('Delete_OnTheOtherTab_IsReported (%s, %s)', async (kind, outcome) => {
      const { settle } =
        kind === 'record'
          ? await leaveDuring(
              api.remove,
              RECORDS,
              ADJUSTMENTS,
              "Delete Mara Santos's 14 Aug 2026 record",
              'Delete record',
            )
          : await leaveDuring(
              api.adjustRemove,
              ADJUSTMENTS,
              RECORDS,
              'Delete Transportation allowance for Mara Santos',
              'Delete permanently',
            );
      await act(async () => {
        if (outcome === 'deleted') settle.ok();
        else settle.no(new CompensationApiError(422, ['Not allowed.']));
      });
      if (outcome === 'deleted') {
        expect(
          screen.getByText(/(record was|was permanently) deleted\./),
        ).toBeVisible();
      } else {
        expect(screen.getByRole('alert')).toHaveTextContent(/not deleted/);
        expect(screen.getByRole('alert')).toHaveTextContent('Not allowed.');
      }
    });
  });

  describe('Back to another page while a save runs', () => {
    afterEach(() => {
      vi.unstubAllGlobals();
      window.history.pushState({}, '', '/');
    });

    it.each([
      ['a daily record', '', "Edit Mara Santos's 14 Aug 2026 record", 'Save changes', () => api.update, 'saved'],
      ['an adjustment', '?tab=adjustments', 'Edit Transportation allowance for Mara Santos', 'Save changes', () => api.adjustUpdate, 'saved'],
      ['a deleted record', '', "Delete Mara Santos's 14 Aug 2026 record", 'Delete record', () => api.remove, 'deleted'],
      ['a deleted adjustment', '?tab=adjustments', 'Delete Transportation allowance for Mara Santos', 'Delete permanently', () => api.adjustRemove, 'deleted'],
    ])('Leaving_During_%s_AsksAndStays', async (_what, tab, start, send, call, done) => {
      const confirm = vi.fn().mockReturnValue(false);
      vi.stubGlobal('confirm', confirm);
      call().mockReturnValue(new Promise(() => undefined));
      window.history.pushState({ idx: 0 }, '', '/dashboard');
      window.history.pushState({ idx: 1 }, '', `/compensation${tab}`);
      api.list.mockResolvedValue([entry]);
      api.adjustList.mockResolvedValue([adjustment]);
      api.listStaff.mockResolvedValue(staff);
      render(
        <BrowserRouter>
          <CompensationPage />
        </BrowserRouter>,
      );
      const user = userEvent.setup();
      await user.click(await screen.findByRole('button', { name: start }));
      await user.click(screen.getByRole('button', { name: send }));
      expect(call()).toHaveBeenCalledTimes(1);

      act(() => window.history.back());
      await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
      expect(confirm.mock.calls[0]![0]).toContain(`still being ${done}`);
      await waitFor(() => expect(window.location.pathname).toBe('/compensation'));
      expect(document.querySelector('.ui-dialog')).toBeInTheDocument();
    });
  });

  describe('a new entry whose answer is lost', () => {
    const lost = new TypeError('Failed to fetch');
    const refused = (reason: string, words: string) =>
      new CompensationApiError(409, [words], undefined, reason);
    const FORMS = [
      {
        what: 'adjustment',
        create: () => api.adjustCreate,
        list: () => api.adjustList,
        saved: adjustment,
        button: 'Add adjustment',
        day: 'Effective date',
        amount: 'Amount',
        place: 'the adjustments for',
        open: async () => {
          const form = await openAdjustmentForm();
          await form.user.type(
            within(form.dialog).getByLabelText(/^Description/),
            'Meals',
          );
          return form;
        },
      },
      {
        what: 'daily record',
        create: () => api.create,
        list: () => api.list,
        saved: entry,
        button: 'Add record',
        day: /Work date/,
        amount: /Salary amount/,
        place: 'the daily records for',
        open: openAddForm,
      },
    ];
    const startOf = (what: string) =>
      `We could not confirm that this ${what} was saved.`;
    const AGAIN =
      'You can save it again in this window: it will not be recorded twice. If you close the window, check';

    async function fillAndSave(form: (typeof FORMS)[number]) {
      renderPage();
      const { user, dialog } = await form.open();
      await within(dialog).findByRole('option', { name: 'Mara Santos' });
      await user.selectOptions(
        within(dialog).getByLabelText(/Staff member/),
        'staff-1',
      );
      await setDay(dialog, form, '2026-08-05');
      await user.type(within(dialog).getByLabelText(form.amount), '450');
      const save = () =>
        user.click(within(dialog).getByRole('button', { name: form.button }));
      await save();
      return { user, dialog, save };
    }
    async function setDay(
      dialog: HTMLElement,
      form: (typeof FORMS)[number],
      day: string,
    ) {
      fireEvent.change(within(dialog).getByLabelText(form.day), {
        target: { value: day },
      });
      if (form.what === 'daily record') {
        await waitFor(() =>
          expect(within(dialog).getByLabelText(/^Commission amount/)).toHaveValue(
            '0.00',
          ),
        );
      }
    }
    const idsOf = (form: (typeof FORMS)[number]) =>
      form
        .create()
        .mock.calls.map(([input]) => input.clientGeneratedId as string);

    it.each(FORMS)('Repeat_Of_IsTheSameSave ($what)', async (form) => {
      form.create().mockRejectedValueOnce(lost).mockResolvedValue(form.saved);
      const { dialog, save } = await fillAndSave(form);
      expect(await within(dialog).findByRole('alert')).toHaveTextContent(
        `${startOf(form.what)} ${AGAIN} ${form.place} 5 Aug 2026 before you record it again.`,
      );
      expect(within(dialog).getByRole('alert')).not.toHaveTextContent(
        /not saved|try again/i,
      );

      await save();
      await waitFor(() => expect(dialog).not.toBeInTheDocument());
      const [first, second] = idsOf(form);
      expect(first).toMatch(/^[0-9a-f-]{36}$/);
      expect(second).toBe(first);
      expect(form.create().mock.calls[1]).toEqual(form.create().mock.calls[0]);
    });

    it.each(FORMS)('Repeat_Of_OnAnotherDay_NamesBothDays ($what)', async (form) => {
      form.create().mockRejectedValue(lost);
      const { dialog, save } = await fillAndSave(form);
      await within(dialog).findByRole('alert');
      await setDay(dialog, form, '2026-08-06');
      // The first try can still be saved, so that stays said.
      expect(within(dialog).getByRole('alert')).toHaveTextContent('5 Aug 2026');
      await save();
      expect(await within(dialog).findByRole('alert')).toHaveTextContent(
        `${form.place} 5 Aug 2026 or 6 Aug 2026 before`,
      );
      expect(new Set(idsOf(form)).size).toBe(1);
    });

    it.each(FORMS)('Repeat_Of_WithOtherValues_SaysTheFirstWasSaved ($what)', async (form) => {
      form
        .create()
        .mockRejectedValueOnce(lost)
        .mockRejectedValue(
          refused('ALREADY_SAVED_DIFFERENTLY', 'Saved with different values.'),
        );
      const { user, dialog, save } = await fillAndSave(form);
      await within(dialog).findByRole('alert');
      await user.type(within(dialog).getByLabelText(form.amount), '0');
      const listed = form.list().mock.calls.length;
      await save();
      const alert = await within(dialog).findByRole('alert');
      expect(alert).toHaveTextContent('Your first try was saved');
      expect(alert).toHaveTextContent(
        `Close this window and edit it in ${form.place} 5 Aug 2026.`,
      );
      expect(alert).not.toHaveTextContent('already has a record');
      expect(form.list().mock.calls.length).toBeGreaterThan(listed);
    });

    it.each(FORMS)('Repeat_Of_RemovedSince_SaysTheWordsOfTheServer ($what)', async (form) => {
      const words = 'This entry was already saved, and it was removed since.';
      form
        .create()
        .mockRejectedValueOnce(lost)
        .mockRejectedValue(refused('SAVED_ENTRY_REMOVED', words));
      const { dialog, save } = await fillAndSave(form);
      await within(dialog).findByRole('alert');
      await save();
      expect(await within(dialog).findByText(words)).toBeVisible();
      expect(within(dialog).getByRole('alert')).not.toHaveTextContent(
        'already has a record',
      );
    });

    const reminderOf = (what: string, days = '5 Aug 2026') =>
      `We could not confirm a${what === 'adjustment' ? 'n' : ''} ${what} for ${days}.`;

    it.each(FORMS)('Doubt_StaysAfterTheWindowAndAReload ($what)', async (form) => {
      form.create().mockRejectedValue(lost);
      const { user, dialog } = await fillAndSave(form);
      await within(dialog).findByRole('alert');
      // The window says it itself.
      expect(screen.queryByText(new RegExp(reminderOf(form.what)))).toBeNull();
      await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
      expect(await screen.findByRole('alert')).toHaveTextContent(
        `${reminderOf(form.what)} Check the ${form.what}s for 5 Aug 2026 before you add it again.`,
      );

      cleanup();
      renderPage();
      expect(await screen.findByRole('alert')).toHaveTextContent(reminderOf(form.what));
      await user.click(screen.getByRole('button', { name: 'Dismiss' }));
      expect(screen.queryByText(new RegExp(reminderOf(form.what)))).toBeNull();
      cleanup();
      renderPage();
      expect(screen.queryByText(new RegExp(reminderOf(form.what)))).toBeNull();
    });

    it.each([
      [['2026-08-05'], '?from=2026-08-05&to=2026-08-05', ''],
      [['2026-08-05'], '?dates=all', ''],
      [['2026-08-05'], '?from=2026-08-06&to=2026-08-20', ' Set From and To to 5 Aug 2026 to see it.'],
      [['2026-08-05'], '?to=2026-08-04', ' Set From and To to 5 Aug 2026 to see it.'],
      [
        ['2026-08-12', '2026-08-05'],
        '?from=2026-08-06&to=2026-08-20',
        ' Set From to 5 Aug 2026 and To to 12 Aug 2026 to see it.',
      ],
    ])('Doubt_On%j_Showing%s_NamesTheDatesToSet', async (days, address, words) => {
      window.sessionStorage.setItem(
        'ucm.unconfirmed-pay.v1',
        JSON.stringify([{ id: 'one', what: 'adjustment', days, isInDoubt: true }]),
      );
      renderPage([], [], staff, undefined, `/compensation${address}`);
      const text = (await screen.findByText(/before you add it again\./)).textContent;
      expect(text!.split('before you add it again.')[1]!.trimEnd()).toBe(words);
    });

    it.each(FORMS)('Doubt_EndsWhenItIsSaved ($what)', async (form) => {
      form.create().mockRejectedValueOnce(lost).mockResolvedValue(form.saved);
      const { dialog, save } = await fillAndSave(form);
      await within(dialog).findByRole('alert');
      await save();
      await waitFor(() => expect(dialog).not.toBeInTheDocument());
      expect(screen.queryByText(/We could not confirm/)).toBeNull();
    });

    it.each(FORMS)('Refusal_AfterADoubt_KeepsBothDays ($what)', async (form) => {
      form
        .create()
        .mockRejectedValueOnce(lost)
        .mockRejectedValue(new CompensationApiError(422, ['Not allowed.']));
      const { user, dialog, save } = await fillAndSave(form);
      await within(dialog).findByRole('alert');
      await setDay(dialog, form, '2026-08-06');
      await save();
      await within(dialog).findByText(/Not allowed/);
      await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
      expect(await screen.findByRole('alert')).toHaveTextContent(
        `${reminderOf(form.what, '5 Aug 2026 or 6 Aug 2026')} Check the ${form.what}s for 5 Aug 2026 and 6 Aug 2026 before you add it again.`,
      );
    });

    it.each(FORMS)('Refused_LeavesNoReminder ($what)', async (form) => {
      form.create().mockRejectedValue(new CompensationApiError(422, ['Not allowed.']));
      const { user, dialog } = await fillAndSave(form);
      await within(dialog).findByText(/Not allowed/);
      await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
      expect(screen.queryByText(/We could not confirm/)).toBeNull();
    });

    it.each(FORMS)('Refused_IsAnotherSaveNextTime ($what)', async (form) => {
      form
        .create()
        .mockRejectedValue(new CompensationApiError(422, ['Not allowed.']));
      const { dialog, save } = await fillAndSave(form);
      expect(await within(dialog).findByText('Not allowed.')).toBeVisible();
      await save();
      await waitFor(() => expect(idsOf(form)).toHaveLength(2));
      expect(new Set(idsOf(form)).size).toBe(2);
    });
  });

  it('Adjustments_AmountComesBeforeItsDescription', async () => {
    renderPage([entry], [adjustment], staff, undefined, '/compensation?tab=adjustments');
    await screen.findByText('Transportation allowance');
    const headings = screen
      .getAllByRole('columnheader')
      .map((heading) => heading.textContent);
    expect(headings.indexOf('Amount')).toBe(headings.indexOf('Description') - 1);
    // One way to add, in the page header.
    expect(
      screen.getByRole('button', { name: 'Add adjustment' }).closest('header'),
    ).toContainElement(screen.getByRole('heading', { level: 1 }));
  });

  it('keeps the pay lists and the drawer list in step', async () => {
    api.drawerList.mockResolvedValue([drawerSalary]);
    api.payslip.mockResolvedValue({ netPayableCents: cents(100_000) });
    renderPage([entry], []);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Adjustments' }));
    await screen.findByRole('option', { name: 'Mara Santos' });
    await user.selectOptions(screen.getByLabelText('Staff member'), 'staff-1');
    await user.click(screen.getByRole('button', { name: 'Next cutoff' }));
    await user.click(
      await screen.findByRole('button', { name: /^Confirm ₱500\.00/ }),
    );

    const advance = {
      ...adjustment,
      kind: CompensationAdjustmentKind.ADVANCE,
      effectiveDate: '2026-08-16',
      description: 'From the drawer, 14 Aug',
    };
    api.drawerConfirm.mockResolvedValue({ id: advance.id });
    api.drawerList.mockResolvedValue([]);
    api.adjustList.mockResolvedValue([advance]);
    await confirmInWindow(user);
    const remove = await screen.findByRole('button', {
      name: /Delete From the drawer, 14 Aug/,
    });
    expect(screen.getByLabelText('Staff member')).toHaveValue('staff-1');
    expect(screen.getByLabelText('From')).toHaveValue('2026-08-16');

    const loads = api.drawerList.mock.calls.length;
    api.adjustRemove.mockResolvedValue(undefined);
    await user.click(remove);
    await user.click(screen.getByRole('button', { name: 'Delete permanently' }));
    await waitFor(() =>
      expect(api.drawerList.mock.calls.length).toBeGreaterThan(loads),
    );
  });

  it('generates the open payslip again after Confirm, for the same person and dates', async () => {
    api.drawerList.mockResolvedValue([
      { ...drawerSalary, staffMemberId: 'staff-2', staffMemberName: 'Omar Diaz' },
    ]);
    const omarPayslip = {
      ...payslip,
      staffMember: { id: 'staff-2', displayName: 'Omar Diaz' },
    };
    api.payslip.mockResolvedValue(omarPayslip);
    renderPage([{ ...entry, staffMemberId: 'staff-2' }], []);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Payslips' }));
    await screen.findByRole('option', { name: /^Omar Diaz/ });
    await user.selectOptions(screen.getByLabelText(/^Staff member/), 'staff-2');
    await user.click(screen.getByRole('button', { name: 'Previous cutoff' }));
    await user.click(screen.getByRole('button', { name: 'Generate payslip' }));
    await screen.findByRole('button', { name: 'Download payslip' });

    api.drawerConfirm.mockResolvedValue({ id: 'advance-1' });
    api.drawerList.mockResolvedValue([]);
    api.payslip.mockClear();
    api.payslip.mockResolvedValue({
      ...omarPayslip,
      netPayableCents: cents(4_321),
    });
    await user.click(screen.getByRole('button', { name: /^Confirm ₱500\.00/ }));
    await confirmInWindow(user);

    expect(await screen.findByText('₱43.21')).toBeVisible();
    expect(api.payslip.mock.calls).toContainEqual([
      { staffMemberId: 'staff-2', from: '2026-07-16', to: '2026-07-31' },
    ]);
    expect(screen.getByLabelText(/^Staff member/)).toHaveValue('staff-2');
    expect(screen.getByLabelText('From')).toHaveValue('2026-07-16');
    expect(screen.getByLabelText('To')).toHaveValue('2026-07-31');
  });

  it('does not make a payslip after Confirm when none is open', async () => {
    api.drawerList.mockResolvedValue([drawerSalary]);
    api.payslip.mockResolvedValue(payslip);
    renderPage([entry], []);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Payslips' }));
    api.drawerConfirm.mockResolvedValue({ id: 'advance-1' });
    await user.click(
      await screen.findByRole('button', { name: /^Confirm ₱500\.00/ }),
    );
    api.drawerList.mockResolvedValue([]);
    await confirmInWindow(user);
    await screen.findByText(/counts as already paid/);
    expect(screen.queryByRole('button', { name: 'Download payslip' })).toBeNull();
  });

  it('says on the payslip, but not in its picture, what is not confirmed', async () => {
    api.drawerList.mockResolvedValue([
      drawerSalary,
      { ...drawerSalary, id: 'drawer-2', businessDate: '2026-09-01' },
      {
        ...drawerSalary,
        id: 'drawer-3',
        staffMemberId: 'staff-2',
        staffMemberName: 'Omar Diaz',
      },
    ]);
    api.payslip.mockResolvedValue(payslip);
    renderPage([entry], []);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Payslips' }));
    await screen.findByRole('option', { name: 'Mara Santos' });
    await user.click(screen.getByRole('button', { name: 'Generate payslip' }));

    const note = await screen.findByText(
      '₱500.00 taken from the drawer is not confirmed for Mara Santos.',
    );
    const download = screen.getByRole('button', { name: 'Download payslip' });
    const picture = document.getElementById('payslip-capture-node')!;
    expect(picture).toContainElement(download);
    expect(picture).not.toContainElement(note);
    expect(
      note.compareDocumentPosition(download) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('says on the payslip, but not in its picture, that the drawer was not checked', async () => {
    api.drawerList.mockRejectedValue(new TypeError('Failed to fetch'));
    api.payslip.mockResolvedValue(payslip);
    renderPage([entry], []);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Payslips' }));
    await screen.findByRole('option', { name: 'Mara Santos' });
    await user.click(screen.getByRole('button', { name: 'Generate payslip' }));

    const note = await screen.findByText(
      'Could not check the drawer for Mara Santos.',
    );
    expect(
      document.getElementById('payslip-capture-node'),
    ).not.toContainElement(note);

    api.drawerList.mockResolvedValue([]);
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(note).not.toBeInTheDocument());
    expect(screen.getByRole('heading', { name: 'Compensation' })).toHaveFocus();
  });

  describe('the daily record after Confirm', () => {
    const paidStaff = staff.map((member) => ({
      ...member,
      baseSalaryCents: cents(60_000),
    }));
    const sales: DailyGrossSalesSuggestion = {
      workDate: '2026-08-14',
      hasBusinessDay: true,
      grossSalesCents: cents(450_000),
      suggestedCommissionCents: cents(20_000),
      personalCommissionRateCents: cents(1_000),
      suggestedPersonalCommissionCents: cents(4_000),
    };
    const added = { ...entry, id: 'entry-new' };
    const TABS = [
      ['Daily records', ''],
      ['Adjustments', '?tab=adjustments'],
      ['Payslips', '?tab=payslips'],
    ] as const;

    async function confirmSalary({
      drawer = drawerSalary,
      people = paidStaff,
      address = '',
    }: {
      drawer?: UnconfirmedDrawerSalary;
      people?: StaffMember[];
      address?: string;
    } = {}) {
      api.drawerList.mockResolvedValue([drawer]);
      api.payslip.mockResolvedValue({ netPayableCents: cents(100_000) });
      renderPage([], [], people, sales, `/compensation${address}`);
      const user = userEvent.setup();
      await user.click(await screen.findByRole('button', { name: /^Confirm ₱500/ }));
      api.drawerConfirm.mockResolvedValue({ id: 'advance-1' });
      api.drawerList.mockResolvedValue([]);
      await confirmInWindow(user);
      return user;
    }
    const form = () => screen.findByRole('dialog', { name: 'Add daily record' });
    /** The form ignores its main button for the first half second. */
    async function save(user: ReturnType<typeof userEvent.setup>) {
      await act(async () => vi.advanceTimersByTime(500));
      await user.click(screen.getByRole('button', { name: 'Add record' }));
    }

    it.each(TABS)('opens filled in and is saved on %s', async (tab, address) => {
      const user = await confirmSalary({ address });
      const dialog = within(await form());
      expect(dialog.getByLabelText(/Staff member/)).toHaveValue('staff-1');
      expect(dialog.getByLabelText(/Work date/)).toHaveValue('2026-08-14');
      const salary = dialog.getByLabelText(/Salary amount/);
      await waitFor(() => expect(salary).toHaveValue('600.00'));
      // Not a field: a phone would put its keyboard over the form.
      expect(
        dialog.getByRole('heading', { name: 'Add daily record' }),
      ).toHaveFocus();
      await waitFor(() =>
        expect(dialog.getByLabelText(/^Commission amount/)).toHaveValue('200.00'),
      );
      expect(dialog.getByLabelText(/Personal commission/)).toHaveValue('40.00');
      for (const label of [
        'From base salary',
        'Suggested from gross sales',
        'Suggested from personal rate',
      ]) {
        expect(dialog.getByText(label)).toBeVisible();
      }
      expect(
        dialog.getByText(
          'No daily record for Mara Santos on 14 Aug 2026 yet. The ₱500.00 is money taken. This form is for what Mara Santos earned. If Mara Santos did not work that day, choose Cancel.',
        ),
      ).toBeVisible();
      expect(api.create).not.toHaveBeenCalled();

      api.create.mockResolvedValue(added);
      api.list.mockResolvedValue([added]);
      await save(user);
      const notice = (
        await screen.findByText(/^Mara Santos's 14 Aug 2026 record was added\./)
      ).closest('.ui-notice');
      expect(notice).toBeVisible();
      expect(notice).toHaveFocus();
      expect(api.create).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          staffMemberId: 'staff-1',
          workDate: '2026-08-14',
          salaryCents: 60_000,
          commissionCents: 20_000,
          personalCommissionCents: 4_000,
        }),
      );
      await waitFor(() =>
        expect(screen.queryByText(/has no daily record for/)).toBeNull(),
      );
      expect(screen.getByRole('button', { name: tab })).toHaveAttribute(
        'aria-current',
        'page',
      );
    });

    it('reminds after Cancel, and opens the same form again', async () => {
      const user = await confirmSalary();
      await user.click(
        within(await form()).getByRole('button', { name: 'Cancel' }),
      );
      expect(screen.getByText(/^₱500\.00 counts as already paid/)).toBeVisible();
      expect(screen.getByText(/has no daily record for/)).toBeVisible();
      await user.click(
        screen.getByRole('button', {
          name: 'Add daily record for Mara Santos, 14 Aug 2026',
        }),
      );
      const dialog = within(await form());
      expect(dialog.getByLabelText(/Staff member/)).toHaveValue('staff-1');
      await waitFor(() =>
        expect(dialog.getByLabelText(/Salary amount/)).toHaveValue('600.00'),
      );
      expect(api.create).not.toHaveBeenCalled();
    });

    it('does not save on the second tap of a double tap', async () => {
      const user = await confirmSalary();
      const dialog = within(await form());
      await waitFor(() =>
        expect(dialog.getByLabelText(/^Commission amount/)).toHaveValue('200.00'),
      );
      // Opened again, because the checks above took time.
      await user.click(dialog.getByRole('button', { name: 'Cancel' }));
      await user.click(
        screen.getByRole('button', { name: /^Add daily record for/ }),
      );
      const again = within(screen.getByRole('dialog'));
      fireEvent.click(again.getByRole('button', { name: 'Add record' }));
      expect(api.create).not.toHaveBeenCalled();
      expect(again.queryByRole('alert')).toBeNull();
    });

    it('leaves the salary empty without a base salary', async () => {
      await confirmSalary({ people: staff });
      const dialog = within(await form());
      await waitFor(() =>
        expect(dialog.getByLabelText(/^Commission amount/)).toHaveValue('200.00'),
      );
      expect(dialog.getByLabelText(/Salary amount/)).toHaveValue('');
      expect(dialog.queryByText('From base salary')).toBeNull();
    });

    it('says that the sales are not final while the day is open', async () => {
      await confirmSalary({ drawer: { ...drawerSalary, dayIsOpen: true } });
      expect(await form()).toHaveTextContent(
        'Commission is from the sales so far. Check it again after the day closes.',
      );
    });

    describe('when the staff list comes late', () => {
      const omar = {
        ...drawerSalary,
        staffMemberId: 'staff-2',
        staffMemberName: 'Omar Diaz',
        staffMemberIsActive: false,
      };
      async function openBeforeStaff() {
        let arrive!: (people: StaffMember[]) => void;
        const people = new Promise<StaffMember[]>((resolve) => {
          arrive = resolve;
        });
        api.listStaff.mockReturnValue(people);
        const user = await confirmSalary({
          drawer: omar,
          people: people as unknown as StaffMember[],
        });
        const dialog = within(await form());
        return { user, dialog, arrive: () => act(async () => arrive(paidStaff)) };
      }
      const shown = (dialog: { getByLabelText: typeof screen.getByLabelText }) =>
        (dialog.getByLabelText(/Staff member/) as HTMLSelectElement)
          .selectedOptions[0];

      it('shows the former staff member, and fills the salary', async () => {
        const { dialog, arrive } = await openBeforeStaff();
        expect(shown(dialog)).toHaveTextContent('Omar Diaz (No longer active)');
        expect(dialog.getByLabelText(/Salary amount/)).toHaveValue('');
        await arrive();
        expect(shown(dialog)).toHaveTextContent('Omar Diaz (No longer active)');
        expect(dialog.getAllByRole('option', { name: /Omar/ })).toHaveLength(1);
        expect(dialog.getByLabelText(/Salary amount/)).toHaveValue('600.00');
        expect(dialog.getByText('From base salary')).toBeVisible();
      });

      it('keeps a salary typed before that', async () => {
        const { user, dialog, arrive } = await openBeforeStaff();
        await user.type(dialog.getByLabelText(/Salary amount/), '450');
        await arrive();
        expect(dialog.getByLabelText(/Salary amount/)).toHaveValue('450');
        expect(dialog.queryByText('From base salary')).toBeNull();
      });
    });

    it('opens an existing record that the filters hide', async () => {
      const user = await confirmSalary({ address: '?from=2026-08-01&to=2026-08-02' });
      const dialog = await form();
      await waitFor(() =>
        expect(within(dialog).getByLabelText(/^Commission amount/)).toHaveValue(
          '200.00',
        ),
      );
      api.create.mockRejectedValue(new CompensationApiError(409, ['Exists.']));
      api.list.mockImplementation(async ({ from }: { from?: string }) =>
        from === '2026-08-01' ? [] : [entry],
      );
      await save(user);
      await user.click(
        await screen.findByRole('button', { name: 'Open the existing record' }),
      );
      const edit = screen.getByRole('dialog', { name: 'Edit daily record' });
      expect(within(edit).getByLabelText(/Salary amount/)).toHaveValue('1200.00');
      expect(edit).not.toHaveTextContent('is money taken');
      // It is there after all, so nothing is missing.
      await user.click(within(edit).getByRole('button', { name: 'Cancel' }));
      await waitFor(() =>
        expect(screen.queryByText(/has no daily record for/)).toBeNull(),
      );
    });

    it.each([
      ['person', () => setPerson('staff-2')],
      ['date', () => setWorkDate('2026-08-13')],
    ])('never offers the record of another %s', async (_, change) => {
      const user = await confirmSalary();
      await form();
      api.create.mockRejectedValue(new CompensationApiError(409, ['Exists.']));
      api.list.mockResolvedValue([entry]);
      await save(user);
      await screen.findByRole('button', { name: 'Open the existing record' });

      change();
      await waitFor(() =>
        expect(screen.getByLabelText(/^Commission amount/)).toHaveValue('200.00'),
      );
      api.list.mockRejectedValue(new TypeError('Failed to fetch'));
      await save(user);
      expect(await screen.findByText('A record already exists')).toBeVisible();
      expect(
        screen.queryByRole('button', { name: 'Open the existing record' }),
      ).toBeNull();
    });
    const inForm = () => within(screen.getByRole('dialog'));
    function setPerson(id: string) {
      fireEvent.change(inForm().getByLabelText(/Staff member/), {
        target: { value: id },
      });
    }
    function setWorkDate(day: string) {
      fireEvent.change(inForm().getByLabelText(/Work date/), {
        target: { value: day },
      });
    }

    it('refreshes the open payslip after a save', async () => {
      const user = await openPayslipAndConfirm();
      await form();
      api.create.mockResolvedValue(added);
      api.payslip.mockResolvedValue({ ...payslip, netPayableCents: cents(4_321) });
      await save(user);
      expect(await screen.findByText('₱43.21')).toBeVisible();
    });
    async function openPayslipAndConfirm() {
      api.drawerList.mockResolvedValue([drawerSalary]);
      api.payslip.mockResolvedValue(payslip);
      renderPage([], [], paidStaff, sales, '/compensation?tab=payslips');
      const user = userEvent.setup();
      await screen.findByRole('option', { name: 'Mara Santos' });
      await user.selectOptions(screen.getByLabelText(/^Staff member/), 'staff-1');
      await user.click(screen.getByRole('button', { name: 'Generate payslip' }));
      await screen.findByRole('button', { name: 'Download payslip' });
      await user.click(screen.getByRole('button', { name: /^Confirm ₱500/ }));
      api.drawerConfirm.mockResolvedValue({ id: 'advance-1' });
      api.drawerList.mockResolvedValue([]);
      await confirmInWindow(user);
      return user;
    }

    it('refreshes the adjustments after a save', async () => {
      const user = await confirmSalary({ address: '?tab=adjustments' });
      await form();
      api.create.mockResolvedValue(added);
      api.adjustList.mockResolvedValue([
        { ...adjustment, description: 'Load allowance' },
      ]);
      await save(user);
      expect(await screen.findByText('Load allowance')).toBeVisible();
    });

    it('clears the saved notice when the next question opens', async () => {
      const second = {
        ...drawerSalary,
        id: 'drawer-2',
        amountCents: cents(20_000),
      };
      const user = await confirmSalary();
      api.drawerList.mockResolvedValue([second]);
      await form();
      api.create.mockResolvedValue(added);
      await save(user);
      expect(await screen.findByText('Daily record saved')).toBeVisible();
      await user.click(await screen.findByRole('button', { name: /^Confirm ₱200/ }));
      expect(screen.queryByText('Daily record saved')).toBeNull();
    });

    it('opens the form again for the same entry after its Advance is gone', async () => {
      const user = await confirmSalary({ address: '?tab=adjustments' });
      await user.click(
        within(await form()).getByRole('button', { name: 'Cancel' }),
      );
      // The same object again, as a list that did not change would give.
      api.drawerList.mockResolvedValue([drawerSalary]);
      api.adjustCreate.mockResolvedValue(bonus);
      const { dialog } = await openAdjustmentForm();
      await user.selectOptions(
        within(dialog).getByLabelText(/Staff member/),
        'staff-1',
      );
      await user.type(within(dialog).getByLabelText(/^Description/), 'Meals');
      await user.type(within(dialog).getByLabelText('Amount'), '450');
      await user.click(
        within(dialog).getByRole('button', { name: 'Add adjustment' }),
      );
      await user.click(await screen.findByRole('button', { name: /^Confirm ₱500/ }));
      api.drawerList.mockResolvedValue([]);
      await confirmInWindow(user);
      expect(await form()).toBeVisible();
    });

    it('keeps the focus in an open form when a lost Confirm is looked at', async () => {
      api.drawerList.mockResolvedValue([drawerSalary]);
      api.payslip.mockResolvedValue({ netPayableCents: cents(100_000) });
      renderPage([], [], paidStaff, sales, '/compensation');
      const user = userEvent.setup();
      await user.click(await screen.findByRole('button', { name: /^Confirm ₱500/ }));
      api.drawerConfirm.mockRejectedValue(new TypeError('Failed to fetch'));
      await confirmInWindow(user);
      const question = within(screen.getByRole('dialog'));
      await question.findByRole('alert');
      await user.click(question.getByRole('button', { name: 'Cancel' }));
      await screen.findByText(/still waiting/);

      await user.click(
        screen.getAllByRole('button', { name: 'Add daily record' })[0]!,
      );
      const dialog = await form();
      setPerson('staff-1');
      await waitFor(() =>
        expect(within(dialog).getByLabelText(/^Commission amount/)).toHaveValue(
          '200.00',
        ),
      );
      api.create.mockRejectedValue(new TypeError('Failed to fetch'));
      api.drawerList.mockRejectedValue(new TypeError('Failed to fetch'));
      await user.click(within(dialog).getByRole('button', { name: 'Add record' }));
      await within(dialog).findByRole('alert');
      await screen.findByText(/Could not check if ₱500/);
      expect(dialog).toContainElement(document.activeElement as HTMLElement);
    });

    it('closes the form when Back changes the tab, and keeps the reminder', async () => {
      api.drawerList.mockResolvedValue([drawerSalary]);
      api.payslip.mockResolvedValue({ netPayableCents: cents(100_000) });
      const go = renderHistory('/compensation?tab=payslips', '/compensation');
      api.list.mockResolvedValue([]);
      const user = userEvent.setup();
      await user.click(await screen.findByRole('button', { name: /^Confirm ₱500/ }));
      api.drawerConfirm.mockResolvedValue({ id: 'advance-1' });
      api.drawerList.mockResolvedValue([]);
      await confirmInWindow(user);
      await form();
      go(-1);
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(screen.getByText(/has no daily record for/)).toBeVisible();
    });
  });
});
