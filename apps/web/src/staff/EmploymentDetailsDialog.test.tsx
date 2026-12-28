import {
  EmploymentType,
  type StaffEmploymentDetails,
  type StaffMember,
} from '@coffee-shop/shared';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CompensationApiError } from '../compensation/api';
import { EmploymentDetailsDialog } from './EmploymentDetailsDialog';

const api = vi.hoisted(() => ({
  get: vi.fn(),
  reveal: vi.fn(),
  save: vi.fn(),
  saveFields: vi.fn(),
  rates: vi.fn(),
  deleteRate: vi.fn(),
  saveRate: vi.fn(),
}));

vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./api')>()),
  getStaffEmployment: api.get,
  revealStaffGovernmentIds: api.reveal,
  updateStaffEmployment: api.save,
  saveStaffCustomFieldValues: api.saveFields,
}));
vi.mock('../compensation/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../compensation/api')>()),
  listStaffCommissionRates: api.rates,
  deleteStaffCommissionRate: api.deleteRate,
  saveStaffCommissionRate: api.saveRate,
}));

const member: StaffMember = {
  id: '9e55c455-879c-4ea8-8365-433e0e2cf4a3',
  displayName: 'Anna Cruz',
  isActive: true,
  baseSalaryCents: null,
  locationId: null,
  hasAccount: false,
  accountUsername: null,
  createdAt: '2026-10-01T00:00:00.000Z',
  updatedAt: '2026-10-01T00:00:00.000Z',
  employmentType: EmploymentType.REGULAR,
  nextMilestone: null,
};

const details: StaffEmploymentDetails = {
  staffMemberId: member.id,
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
    sssNumber: { isSet: true, last4: '7890' },
    philhealthNumber: { isSet: false, last4: null },
    pagibigNumber: { isSet: false, last4: null },
    tinNumber: { isSet: false, last4: null },
  },
  typeHistory: [],
  customFields: [],
};

describe('EmploymentDetailsDialog', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.get.mockResolvedValue(details);
    api.rates.mockResolvedValue([]);
    api.save.mockReset().mockResolvedValue(details);
    api.saveFields.mockReset().mockResolvedValue(undefined);
    api.saveRate.mockReset();
    api.reveal.mockResolvedValue({
      sssNumber: '1234567890',
      philhealthNumber: null,
      pagibigNumber: null,
      tinNumber: null,
    });
  });

  it('keeps government IDs masked until Show explicitly reveals them', async () => {
    render(
      <EmploymentDetailsDialog
        member={member}
        onClose={vi.fn()}
        onSaved={vi.fn()}
      />,
    );
    expect(await screen.findByDisplayValue('•••• 7890')).toBeInTheDocument();
    expect(screen.queryByDisplayValue('1234567890')).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Show SSS number' }));
    await waitFor(() =>
      expect(screen.getByDisplayValue('1234567890')).toBeInTheDocument(),
    );
    expect(api.reveal).toHaveBeenCalledWith(member.id);
  });

  describe('saving a government ID that is on record', () => {
    async function openWindow() {
      const onSaved = vi.fn();
      render(
        <EmploymentDetailsDialog
          member={member}
          onClose={vi.fn()}
          onSaved={onSaved}
        />,
      );
      await screen.findByDisplayValue('•••• 7890');
      return async () => {
        await userEvent.click(
          screen.getByRole('button', { name: 'Save employment details' }),
        );
        await waitFor(() => expect(onSaved).toHaveBeenCalled());
        return api.save.mock.calls[0]![1] as Record<string, unknown>;
      };
    }
    const press = (name: string) =>
      userEvent.click(screen.getByRole('button', { name }));

    it.each([
      ['nothing', ''],
      ['only spaces', '   '],
    ])('GovernmentId_ChangedWithNoNumber_IsKept (%s)', async (_, typed) => {
      const save = await openWindow();
      await press('Change SSS number');
      if (typed) await userEvent.type(screen.getByLabelText('SSS number'), typed);
      expect(
        screen.getByText('Leave empty to keep the number ending in 7890.'),
      ).toBeInTheDocument();
      expect(await save()).not.toHaveProperty('sssNumber');
    });

    it('GovernmentId_ShownThenEmptied_IsKept', async () => {
      const save = await openWindow();
      await press('Show SSS number');
      await userEvent.clear(await screen.findByDisplayValue('1234567890'));
      expect(await save()).not.toHaveProperty('sssNumber');
    });

    it('GovernmentId_WhenShownLate_KeepsWhatWasDoneSince', async () => {
      let answer!: (value: unknown) => void;
      api.reveal.mockReturnValue(new Promise((resolve) => (answer = resolve)));
      const save = await openWindow();
      await press('Show SSS number');
      await press('Change SSS number');
      const field = screen.getByLabelText('SSS number');
      await userEvent.type(field, '0987654321');
      const phone = screen.getByLabelText('Contact number');
      await userEvent.click(phone);

      await act(async () =>
        answer({
          sssNumber: '1234567890',
          philhealthNumber: null,
          pagibigNumber: null,
          tinNumber: null,
        }),
      );
      await act(
        () => new Promise((resolve) => requestAnimationFrame(resolve)),
      );
      expect(field).toHaveValue('0987654321');
      expect(phone).toHaveFocus();
      expect(await save()).toHaveProperty('sssNumber', '0987654321');
    });

    it('GovernmentId_WhenTyped_IsSent', async () => {
      const save = await openWindow();
      await press('Change SSS number');
      await userEvent.type(screen.getByLabelText('SSS number'), '0987654321');
      expect(await save()).toHaveProperty('sssNumber', '0987654321');
    });

    it('GovernmentId_WhenRemoved_IsClearedOnSave', async () => {
      const save = await openWindow();
      await press('Change SSS number');
      await press('Remove SSS number');
      expect(
        screen.getByText('This number is removed when you save.'),
      ).toBeInTheDocument();
      const undo = screen.getByRole('button', {
        name: 'Undo removing SSS number',
      });
      await waitFor(() => expect(undo).toHaveFocus());
      expect(await save()).toHaveProperty('sssNumber', null);
    });

    it('GovernmentId_WhenRemovalIsUndone_IsKept', async () => {
      const save = await openWindow();
      await press('Change SSS number');
      await press('Remove SSS number');
      await press('Undo removing SSS number');
      await waitFor(() =>
        expect(screen.getByLabelText('SSS number')).toHaveFocus(),
      );
      expect(await save()).not.toHaveProperty('sssNumber');
    });
  });

  it('EmploymentWindow_WhenOpen_HoldsFocusAndClosesOnEsc', async () => {
    const onClose = vi.fn();
    render(
      <EmploymentDetailsDialog
        member={member}
        onClose={onClose}
        onSaved={vi.fn()}
      />,
    );
    const type = await screen.findByLabelText('Employment type');
    await waitFor(() => expect(type).toHaveFocus());
    const dialog = screen.getByRole('dialog');

    await userEvent.tab({ shift: true });
    await userEvent.tab({ shift: true });
    expect(dialog).toContainElement(document.activeElement as HTMLElement);

    await userEvent.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  const lost = new TypeError('Failed to fetch');
  const press = (name: string) =>
    userEvent.click(screen.getByRole('button', { name }));

  describe('an employment type that is changed twice', () => {
    it.each([
      ['a field', () => fireEvent.change(screen.getByLabelText('Contact number'), { target: { value: '0917' } })],
      ['a number that is removed', async () => {
        await press('Change SSS number');
        await press('Remove SSS number');
      }],
      ['a number that is typed', async () => {
        await press('Change SSS number');
        fireEvent.change(screen.getByLabelText('SSS number'), { target: { value: '12' } });
      }],
    ])('EditAfterTheStoredDateIsNamed_Of_%s_IsNotCalledSaved', async (_what, edit) => {
      const stored = {
        ...details,
        employmentType: EmploymentType.TRAINEE,
        typeHistory: [
          {
            id: 'change-1',
            employmentType: EmploymentType.TRAINEE,
            effectiveDate: '2026-06-01',
            createdAt: '2026-10-05T00:00:00.000Z',
            changedBy: { id: 'admin', username: 'admin', displayName: 'Ana' },
          },
        ],
      };
      api.save.mockResolvedValueOnce(stored);
      const onSaved = await openAndChooseTrainee();
      await press('Save employment details');
      await screen.findByText(/^The employment details are saved\./);
      await edit();
      expect(screen.queryByText(/employment details are saved/)).toBeNull();
      expect(screen.getByText(/That date stays\./)).toBeInTheDocument();
      await press('Cancel');
      expect(onSaved).not.toHaveBeenCalled();
    });

    async function openAndChooseTrainee() {
      const onSaved = vi.fn();
      render(
        <EmploymentDetailsDialog member={member} onClose={vi.fn()} onSaved={onSaved} />,
      );
      await screen.findByDisplayValue('•••• 7890');
      choose(EmploymentType.TRAINEE);
      return onSaved;
    }
    const choose = (type: EmploymentType) =>
      fireEvent.change(screen.getByLabelText('Employment type'), {
        target: { value: type },
      });
    const sentTypes = () =>
      api.save.mock.calls.map(([, input]) => [
        input.employmentType,
        Boolean(input.employmentTypeEffectiveDate),
      ]);

    it('EmploymentType_SetBackAfterItWasStored_IsAChangeWithItsOwnDate', async () => {
      const history = {
        id: 'change-1',
        employmentType: EmploymentType.TRAINEE,
        effectiveDate: '2026-10-05',
        createdAt: '2026-10-05T00:00:00.000Z',
        changedBy: { id: 'admin', username: 'admin', displayName: 'Ana' },
      };
      api.save.mockResolvedValueOnce({
        ...details,
        employmentType: EmploymentType.TRAINEE,
        typeHistory: [history],
      });
      api.saveFields.mockRejectedValueOnce(lost);
      const onSaved = await openAndChooseTrainee();
      await press('Save employment details');
      expect(await screen.findByRole('alert')).toHaveTextContent(
        'Save again: nothing is saved twice.',
      );
      expect(screen.getByText(/Trainee · by Ana/)).toBeInTheDocument();
      expect(screen.queryByLabelText('Type change date')).toBeNull();

      choose(EmploymentType.REGULAR);
      expect(screen.getByLabelText('Type change date')).toBeInTheDocument();
      await press('Save employment details');
      await waitFor(() => expect(onSaved).toHaveBeenCalled());
      expect(sentTypes()).toEqual([
        [EmploymentType.TRAINEE, true],
        [EmploymentType.REGULAR, true],
      ]);
    });

    it.each([
      ['AnEarlierDate', '2026-10-05', 'The employment details are saved. The change to Trainee was already saved with the date 5 Oct 2026. That date stays.'],
      ['TheDateThatWasSent', '2026-10-12', null],
    ])('EmploymentType_StoredWithoutAnAnswerWith%s_ShowsTheStoredDate', async (_name, storedDate, text) => {
      api.save.mockRejectedValueOnce(lost).mockResolvedValueOnce({
        ...details,
        employmentType: EmploymentType.TRAINEE,
        typeHistory: [
          {
            id: 'change-1',
            employmentType: EmploymentType.TRAINEE,
            effectiveDate: storedDate,
            createdAt: '2026-10-05T00:00:00.000Z',
            changedBy: { username: 'admin', displayName: 'Ana' },
          },
        ],
      });
      const onSaved = await openAndChooseTrainee();
      await press('Save employment details');
      await screen.findByRole('alert');
      fireEvent.change(screen.getByLabelText('Type change date'), {
        target: { value: '2026-10-12' },
      });
      await press('Save employment details');
      if (text) {
        expect(await screen.findByText(text)).toBeInTheDocument();
        expect(screen.getByText(/5 Oct 2026 · Trainee/)).toBeInTheDocument();
        expect(onSaved).not.toHaveBeenCalled();
        await userEvent.click(screen.getAllByRole('button', { name: 'Close' }).at(-1)!);
      }
      await waitFor(() => expect(onSaved).toHaveBeenCalledExactlyOnceWith([]));
    });

    it('EmploymentType_SetBackAfterNoAnswer_IsSentAsAChange', async () => {
      api.save.mockRejectedValue(lost);
      await openAndChooseTrainee();
      await press('Save employment details');
      await screen.findByRole('alert');
      expect(screen.getByText('No type changes recorded.')).toBeInTheDocument();
      choose(EmploymentType.REGULAR);
      expect(screen.getByLabelText('Type change date')).toBeInTheDocument();
      await press('Save employment details');
      await waitFor(() => expect(api.save).toHaveBeenCalledTimes(2));
      expect(sentTypes()[1]).toEqual([EmploymentType.REGULAR, true]);
      expect(await screen.findByRole('alert')).not.toHaveTextContent('saved twice');
    });

    it('GovernmentId_StoredBeforeTheFieldsFailed_ShowsTheStoredNumber', async () => {
      api.save.mockResolvedValueOnce({
        ...details,
        governmentIds: { ...details.governmentIds, sssNumber: { isSet: false, last4: null } },
      });
      api.saveFields.mockRejectedValueOnce(lost);
      render(
        <EmploymentDetailsDialog member={member} onClose={vi.fn()} onSaved={vi.fn()} />,
      );
      await screen.findByDisplayValue('•••• 7890');
      await press('Change SSS number');
      await press('Remove SSS number');
      await press('Save employment details');
      await screen.findByRole('alert');
      expect(screen.getByLabelText('SSS number')).toHaveValue('');
      expect(screen.queryByText('This number is removed when you save.')).toBeNull();
    });
  });

  describe('a commission rate whose answer is lost', () => {
    const rate = (effectiveFrom: string, ratePerBandCents: number) => ({
      id: `rate-${effectiveFrom}`,
      staffMemberId: member.id,
      effectiveFrom,
      ratePerBandCents,
    });
    const march = rate('2026-03-01', 2_000);
    const april = rate('2026-04-01', 2_500);
    const NOT_CONFIRMED =
      'We could not confirm that the rate from 1 Mar 2026 was saved. Tap Add rate again with the same start date: nothing is saved twice.';
    const form = () =>
      within(document.querySelector<HTMLElement>('.employment-rate-form')!);
    const setDate = (value: string) =>
      fireEvent.change(form().getByLabelText('Start date'), { target: { value } });
    const add = async (date: string, amount: string) => {
      setDate(date);
      fireEvent.change(form().getByLabelText(/^Rate/), { target: { value: amount } });
      await press('Add rate');
    };
    const table = () => screen.queryByRole('table', { name: 'Personal commission rates' });

    const onClose = vi.fn();
    const onSaved = vi.fn();
    async function loseMarch() {
      render(
        <EmploymentDetailsDialog member={member} onClose={onClose} onSaved={onSaved} />,
      );
      await screen.findByDisplayValue('•••• 7890');
      api.saveRate.mockRejectedValueOnce(lost);
      await add('2026-03-01', '20');
      expect(await screen.findByRole('alert')).toHaveTextContent(NOT_CONFIRMED);
      expect(api.rates).toHaveBeenCalledTimes(1);
    }

    it('CurrentRate_WhileARateIsInDoubt_IsTheLastConfirmedOne', async () => {
      api.rates.mockResolvedValueOnce([march]);
      const { unmount } = render(
        <EmploymentDetailsDialog member={member} onClose={onClose} onSaved={onSaved} />,
      );
      await screen.findByText(/^Current rate: ₱20 per ₱1,000\./);
      api.saveRate.mockRejectedValueOnce(lost);
      await add('2026-04-01', '25');
      expect(await screen.findByText(/^Last confirmed rate: ₱20 per ₱1,000\./)).toBeVisible();
      expect(screen.queryByText(/Current rate/)).toBeNull();
      unmount();
      api.rates.mockClear();

      await loseMarch();
      expect(screen.getByText(/^Last confirmed rate: No personal rate\./)).toBeVisible();
      api.saveRate.mockResolvedValueOnce(march);
      await press('Add rate');
      expect(await screen.findByText(/^Current rate: ₱20 per ₱1,000\./)).toBeVisible();
    });

    it('Message_AndItsButton_ComeIntoViewTogether', async () => {
      const scrolled = vi.fn();
      Element.prototype.scrollIntoView = function (this: Element) {
        scrolled(this.textContent);
      };
      try {
        await loseMarch();
        expect(scrolled).toHaveBeenLastCalledWith(
          expect.stringMatching(/We could not confirm that the rate.*Add rate$/),
        );
        api.saveRate.mockResolvedValueOnce(april);
        api.rates.mockRejectedValueOnce(lost);
        await add('2026-04-01', '25');
        await screen.findByRole('button', { name: 'Try again' });
        expect(scrolled).toHaveBeenLastCalledWith(
          expect.stringMatching(/The rates could not be loaded\.Try again.*Add rate$/),
        );
      } finally {
        delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
      }
    });

    it.each([
      ['Cancel', onClose],
      ['Save employment details', onSaved],
    ])('Rate_InDoubtWhenTheWindowClosesWith%s_IsPassedOn', async (button, handler) => {
      await loseMarch();
      await press(button);
      await waitFor(() => expect(handler).toHaveBeenCalledExactlyOnceWith(['2026-03-01']));
    });

    it('Rate_StillOnItsWayWhenTheWindowCloses_IsPassedOn', async () => {
      render(
        <EmploymentDetailsDialog member={member} onClose={onClose} onSaved={onSaved} />,
      );
      await screen.findByDisplayValue('•••• 7890');
      api.saveRate.mockReturnValueOnce(new Promise(() => undefined));
      await add('2026-03-01', '20');
      await press('Cancel');
      expect(onClose).toHaveBeenCalledExactlyOnceWith(['2026-03-01']);
    });

    it('Rate_OnAnotherDateAfterwards_ReadsTheListOfTheServer', async () => {
      await loseMarch();
      setDate('2026-04-01');
      expect(screen.getByRole('alert')).toHaveTextContent(NOT_CONFIRMED);

      api.saveRate.mockResolvedValueOnce(april);
      let answer!: (rates: unknown[]) => void;
      api.rates.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
      await add('2026-04-01', '25');
      await waitFor(() => expect(api.rates).toHaveBeenCalledTimes(2));
      expect(screen.getByRole('alert')).toHaveTextContent(NOT_CONFIRMED);

      await act(async () => answer([march, april]));
      expect(screen.queryByRole('alert')).toBeNull();
      expect(table()).toHaveTextContent('1 Mar 2026');
      expect(table()).toHaveTextContent('1 Apr 2026');
    });

    it('Rates_ThatCannotBeRead_AreAFailureAndNotAnEmptyList', async () => {
      await loseMarch();
      api.saveRate.mockResolvedValueOnce(april);
      api.rates.mockRejectedValueOnce(lost);
      await add('2026-04-01', '25');
      expect(
        await screen.findByText(
          'The rate from 1 Apr 2026 is saved. The rates could not be loaded.',
        ),
      ).toBeVisible();
      expect(screen.getByText(new RegExp(NOT_CONFIRMED))).toBeVisible();
      expect(table()).toBeNull();
      expect(screen.queryByText(/No personal rate/)).toBeNull();

      api.rates.mockResolvedValueOnce([april]);
      await press('Try again');
      expect(await screen.findByText('1 Apr 2026')).toBeVisible();
      expect(screen.queryByRole('alert')).toBeNull();
      expect(table()).not.toHaveTextContent('1 Mar 2026');
    });

    it('Rate_SavedAgainOnItsDate_IsClear', async () => {
      await loseMarch();
      api.saveRate.mockResolvedValueOnce(march);
      await press('Add rate');
      await waitFor(() => expect(table()).toHaveTextContent('1 Mar 2026'));
      expect(screen.queryByRole('alert')).toBeNull();
    });

    it('Rate_RefusedAfterwards_KeepsTheDoubtUntilTheListIsRead', async () => {
      await loseMarch();
      api.saveRate.mockRejectedValueOnce(new CompensationApiError(400, ['No.']));
      api.rates.mockRejectedValueOnce(lost);
      await add('2026-04-01', '25');
      expect(await screen.findByText('The rates could not be loaded.')).toBeVisible();
      expect(screen.getByText(new RegExp(NOT_CONFIRMED))).toBeVisible();
      expect(screen.queryByText(/is saved\./)).toBeNull();
    });
  });

  it('CommissionRate_WhenRemoved_AsksInAWindow', async () => {
    api.rates.mockResolvedValue([
      {
        id: 'rate-1',
        staffMemberId: member.id,
        effectiveFrom: '2026-10-01',
        ratePerBandCents: 2_000,
      },
    ]);
    render(
      <EmploymentDetailsDialog
        member={member}
        onClose={vi.fn()}
        onSaved={vi.fn()}
      />,
    );
    await userEvent.click(await screen.findByRole('button', { name: /Remove/ }));
    expect(
      screen.getByRole('alertdialog', { name: 'Remove this rate?' }),
    ).toHaveTextContent('1 Oct 2026');
    expect(api.deleteRate).not.toHaveBeenCalled();
  });
});
