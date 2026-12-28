import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import {
  cents,
  EmploymentType,
  JournalSuggestionKind,
  type ScheduleWeekView,
  type StaffEmploymentDetails,
  type StaffMember,
} from '@coffee-shop/shared';
import { CategoriesPage } from '../catalog/CategoriesPage';
import { CompensationPage } from '../compensation/CompensationPage';
import { InventoryPage } from '../inventory/InventoryPage';
import { JournalPage } from '../journal/JournalPage';
import { CustomFieldsDialog } from '../staff/CustomFieldsDialog';
import { SchedulePage } from '../scheduling/SchedulePage';
import { EmploymentDetailsDialog } from '../staff/EmploymentDetailsDialog';
import { StaffAccountDialog } from '../staff/StaffAccountDialog';
import { StaffCredentialDialog } from '../staff/StaffCredentialDialog';
import { StaffMemberDialog } from '../staff/StaffMemberDialog';
import { StaffPage } from '../staff/StaffPage';
import { confirmLeave, SAVING_WARNING } from '../ui/use-leave-warning';

const mara: StaffMember = {
  id: 'staff-1',
  displayName: 'Mara Santos',
  isActive: true,
  baseSalaryCents: null,
  locationId: null,
  hasAccount: true,
  accountUsername: 'mara.login',
  createdAt: '2026-07-25T00:00:00.000Z',
  updatedAt: '2026-07-25T00:00:00.000Z',
  employmentType: null,
  nextMilestone: null,
};
const rent = {
  id: 'rent',
  name: 'Rent',
  startDate: '2026-09-01',
  startingBalanceCents: cents(0),
  balanceCents: cents(0),
  suggestionKind: JournalSuggestionKind.RENT_PERCENT_OF_ROUNDED_GROSS,
  isBuiltIn: true,
  locationId: null,
  createdAt: '2026-09-01T00:00:00.000Z',
};
const withdrawal = {
  id: 'withdrawal-1',
  ledgerId: 'rent',
  withdrawnOn: '2026-09-30',
  amountCents: cents(15_000),
  note: null,
  locationId: null,
  recordedByUserId: 'admin-1',
  recordedAt: '2026-09-30T10:00:00.000Z',
  updatedByUserId: 'admin-1',
  updatedAt: '2026-09-30T10:00:00.000Z',
};
const READS: Record<string, unknown> = {
  '/journal/ledgers': [rent],
  '/journal/ledgers/rent': { ...rent, deposits: [], withdrawals: [withdrawal] },
  '/journal/ledgers/rent/missing-days': [
    {
      businessDate: '2026-10-03',
      grossSalesCents: cents(780_000),
      suggestedAmountCents: cents(80_000),
    },
  ],
  '/journal/ledgers/rent/rate': { rentPercentBasisPoints: 1_000 },
  '/staff': [mara],
  '/staff/staff-1/employment': {
    staffMemberId: 'staff-1',
    startDate: null,
    trainingEndDate: null,
    probationEndDate: null,
    thirdMonthReviewDate: null,
    regularizationDate: null,
    employmentType: EmploymentType.REGULAR,
    endDate: null,
    separationReason: null,
    birthDate: null,
    contactNumber: null,
    emergencyContactName: null,
    emergencyContactNumber: null,
    governmentIds: {
      sssNumber: { isSet: false, last4: null },
      philhealthNumber: { isSet: false, last4: null },
      pagibigNumber: { isSet: false, last4: null },
      tinNumber: { isSet: false, last4: null },
    },
    typeHistory: [],
    customFields: [],
  } satisfies StaffEmploymentDetails,
};
const week: ScheduleWeekView = {
  weekStartDate: '2026-10-25',
  source: 'SAVED',
  copiedFromWeekStartDate: null,
  editable: true,
  days: [{ date: '2026-10-25', eventNote: null, shifts: [], dayOff: [] }],
};

const readOf = (path: string) =>
  path.startsWith('/scheduling/weeks/') ? week : (READS[path] ?? []);

type Answer = () => Promise<Response>;
const json = (body: unknown, status = 200) => Response.json(body, { status });

/** The server saves, and then its reply breaks off. */
const breaksOff: Answer = async () =>
  new Response(
    new ReadableStream({
      start(body) {
        body.enqueue(new TextEncoder().encode('{"id":'));
        body.error(new TypeError('connection lost'));
      },
    }),
    { status: 201 },
  );
/** The server saves, and a proxy stops waiting for its reply. */
const timesOut: Answer = () =>
  new Promise((resolve) =>
    setTimeout(() => resolve(new Response('Gateway Timeout', { status: 504 })), 30_000),
  );

const fetchMock = vi.fn<typeof fetch>();
let answerSave: Answer;

const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
async function press(name: string | RegExp, within_: HTMLElement = document.body) {
  fireEvent.click(within(within_).getAllByRole('button', { name })[0]!);
  await pass(0);
}
function type(label: string | RegExp, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

beforeEach(() => {
  vi.useFakeTimers();
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (url, init) =>
    (init?.method ?? 'GET') === 'GET'
      ? json(readOf(new URL(String(url)).pathname))
      : answerSave(),
  );
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function openJournal(search = '') {
  render(
    <MemoryRouter initialEntries={[`/journal${search}`]}>
      <JournalPage />
    </MemoryRouter>,
  );
  await pass(0);
}
async function openCompensation(search = '') {
  render(
    <MemoryRouter initialEntries={[`/compensation${search}`]}>
      <CompensationPage />
    </MemoryRouter>,
  );
  await pass(0);
}

const SAVES: [string, string, () => Promise<void>][] = [
  ['AWithdrawal', 'Withdrawal not confirmed', async () => {
    await openJournal();
    await press('Record withdrawal');
    type(/^Amount/, '100');
    await press('Save withdrawal');
  }],
  ['ALedger', 'reload the page and check the ledgers before', async () => {
    await openJournal();
    await press('Add ledger');
    type(/name/i, 'Repairs');
    type(/^Start date/, '2026-10-01');
    await press('Add ledger', screen.getByRole('dialog'));
  }],
  ['DepositsTogether', 'Check the list before you save again', async () => {
    await openJournal('?tab=bulk');
    await press('Save selected deposits');
  }],
  ['SuggestionSettings', 'reload the page and check Suggestion settings before', async () => {
    await openJournal();
    await press('Suggestion settings');
    await press('Save settings');
  }],
  ['AnAdjustment', 'Adjustment not confirmed', async () => {
    await openCompensation('?tab=adjustments');
    await press(/Add adjustment/);
    fireEvent.change(
      within(screen.getByRole('dialog')).getByLabelText(/Staff member/),
      { target: { value: 'staff-1' } },
    );
    type('Amount', '450');
    type(/^Description/, 'Transport');
    await press('Add adjustment', screen.getByRole('dialog'));
  }],
  ['ADailyRecordWithLoad', 'Daily record not confirmed', async () => {
    await openCompensation();
    await press('Add daily record');
    fireEvent.change(
      within(screen.getByRole('dialog')).getByLabelText(/Staff member/),
      { target: { value: 'staff-1' } },
    );
    await pass(0);
    type(/Salary amount/, '500');
    type(/^Commission amount/, '0');
    type(/Personal commission/, '0');
    fireEvent.click(screen.getByRole('checkbox', { name: /Include load allowance/ }));
    type('Load allowance amount', '50');
    await press('Add record');
  }],
  ['APassword', 'Changes not confirmed', async () => {
    render(
      <StaffCredentialDialog member={mara} onClose={vi.fn()} onUpdated={vi.fn()} />,
    );
    type('New password', 'typed');
    await press('Save password or PIN');
  }],
  ['AMenuCategory', 'that the category was saved', async () => {
    render(<CategoriesPage />);
    await pass(0);
    await press('Create category');
    type(/^Category name/, 'Cakes');
    await press('Save category');
  }],
  ['AStockCategory', 'that the category was saved', async () => {
    render(
      <MemoryRouter initialEntries={['/inventory?tab=categories']}>
        <InventoryPage />
      </MemoryRouter>,
    );
    await pass(0);
    await press('Create category');
    type(/^Category name/, 'Cakes');
    await press('Save category');
  }],
  ['AStaffMember', 'that the staff member was saved', async () => {
    render(<StaffMemberDialog member={null} onClose={vi.fn()} onSaved={vi.fn()} />);
    type(/^Name/, 'Ben Cruz');
    await press('Add staff');
  }],
  ['AStaffStatus', 'We could not confirm the new status of Mara Santos. Reload the page to see it.', async () => {
    render(
      <MemoryRouter>
        <StaffPage />
      </MemoryRouter>,
    );
    await pass(250);
    fireEvent.click(screen.getByRole('switch', { name: /Mara Santos/ }));
    await pass(0);
  }],
  ['ALoginAccount', 'Login account not confirmed', async () => {
    render(<StaffAccountDialog member={mara} onClose={vi.fn()} />);
    type(/^Username/, 'ben');
    type(/^Password/, 'typed');
    await press('Create account');
  }],
  ['AnEmploymentField', 'reload the page and check Employment fields before', async () => {
    render(<CustomFieldsDialog onClose={vi.fn()} />);
    await pass(0);
    type(/^Label/, 'Shirt size');
    await press('Add field');
  }],
];

const writes = () =>
  fetchMock.mock.calls.filter(([, init]) => (init?.method ?? 'GET') !== 'GET');

describe('a save that may be stored', () => {
  it.each(
    SAVES.flatMap(([name, title, save]) => [
      [`${name}WhoseReplyBreaksOff`, title, save, breaksOff] as const,
      [`${name}WithA504After30Seconds`, title, save, timesOut] as const,
    ]),
  )('Save_Of%s_IsNotConfirmed', async (_name, title, save, answer) => {
    answerSave = answer;
    await save();
    await pass(30_000);

    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent(title);
    expect(alert).toHaveTextContent('We could not confirm');
    expect(alert).not.toHaveTextContent(/not saved|try again|nothing|refused/i);
    expect(writes()).toHaveLength(1);
  });

  // Compensation says how the save ended after its window is gone, and the
  // switch on the Staff page has no window.
  const WINDOWS = SAVES.filter(
    ([name]) => !/^(AnAdjustment|ADailyRecord|AStaffStatus)/.test(name),
  );
  it.each(WINDOWS)('Leaving_WhileThePageSaves%s_AsksFirst', async (_name, _title, save) => {
    const confirm = vi.fn().mockReturnValue(false);
    vi.stubGlobal('confirm', confirm);
    let answer!: (response: Response) => void;
    answerSave = () => new Promise((resolve) => (answer = resolve));
    await save();
    expect(confirmLeave()).toBe(false);
    expect(confirm).toHaveBeenCalledExactlyOnceWith(SAVING_WARNING);

    // Nothing is on its way any more, and nothing typed here can be lost twice.
    await act(async () => answer(json({ message: 'Not allowed.' }, 422)));
    confirm.mockClear();
    confirmLeave();
    expect(confirm).not.toHaveBeenCalledWith(SAVING_WARNING);
  });

  async function openEmployment() {
    render(
      <EmploymentDetailsDialog member={mara} onClose={vi.fn()} onSaved={vi.fn()} />,
    );
    await pass(0);
  }
  const AGAIN = 'Your changes are still here. Save again: nothing is saved twice.';

  it.each([
    ['TheSchedule', 'that this week was saved.', async () => {
      render(
        <MemoryRouter>
          <SchedulePage />
        </MemoryRouter>,
      );
      await pass(0);
      await press('Save week');
    }],
    ['EmploymentDetails', 'that the employment details were saved.', async () => {
      await openEmployment();
      type(/^Contact number/, '0917');
      await press(/^Save/);
    }],
    ['ACommissionRate', 'that the commission rate was saved.', async () => {
      await openEmployment();
      type(/^Rate/, '20');
      await press('Add rate');
    }],
  ] as [string, string, () => Promise<void>][])(
    'RepeatSafeSave_Of%s_StopsAfter10SecondsAndCanBeRepeated',
    async (_name, text, save) => {
      answerSave = () => new Promise(() => undefined);
      await save();
      await pass(9_900);
      expect(screen.queryByText(/could not confirm/)).toBeNull();
      await pass(200);
      expect(screen.getByText(new RegExp(text))).toHaveTextContent(AGAIN);
      expect(writes()).toHaveLength(1);
    },
  );

  it('EmploymentDetails_WithANewType_KeepWaiting', async () => {
    // A second save at the same time could add the change to the history twice.
    answerSave = breaksOff;
    await openEmployment();
    type(/^Employment type/, EmploymentType.PART_TIME);
    await press(/^Save/);
    expect(screen.getByRole('alert')).toHaveTextContent(
      'reload the page and check the employment details of Mara Santos before you save them again',
    );

    answerSave = () => new Promise(() => undefined);
    await press(/^Save/);
    await pass(60_000);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(writes()).toHaveLength(2);
  });

  it('Save_ThatIsRefused_SaysNotSavedWithTheReason', async () => {
    answerSave = async () => json({ message: 'This ledger is closed.' }, 422);
    await SAVES[0]![2]();
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('Withdrawal not saved');
    expect(alert).toHaveTextContent('This ledger is closed.');
  });

  it.each([
    ['LosesItsReply', breaksOff, /^We could not confirm that this entry was deleted\. Check the list/],
    ['IsRefused', async () => json({ message: 'Not allowed.' }, 422), /^Not allowed\.$/],
  ])('Delete_That%s_SaysWhatIsKnown', async (_name, answer, text) => {
    answerSave = answer;
    await openJournal();
    await press(/^Delete/);
    await press('Delete withdrawal', screen.getByRole('alertdialog'));
    expect(screen.getByRole('alert')).toHaveTextContent(text);
  });
});
