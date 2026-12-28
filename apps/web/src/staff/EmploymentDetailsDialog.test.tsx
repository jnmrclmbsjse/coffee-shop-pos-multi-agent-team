import {
  EmploymentType,
  type StaffEmploymentDetails,
  type StaffMember,
} from '@coffee-shop/shared';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { EmploymentDetailsDialog } from './EmploymentDetailsDialog';

const api = vi.hoisted(() => ({
  get: vi.fn(),
  reveal: vi.fn(),
  save: vi.fn(),
  saveFields: vi.fn(),
  rates: vi.fn(),
  deleteRate: vi.fn(),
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
      expect(await save()).not.toHaveProperty('sssNumber');
      expect(
        screen.getByText('Leave empty to keep the number ending in 7890.'),
      ).toBeInTheDocument();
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
        () => new Promise((resolve) => requestAnimationFrame(() => resolve())),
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
