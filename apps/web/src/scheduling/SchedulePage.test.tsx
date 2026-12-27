import type { ScheduleWeekView, StaffMember } from '@coffee-shop/shared';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SchedulePage } from './SchedulePage';

const api = vi.hoisted(() => ({ get: vi.fn(), listStaff: vi.fn() }));
vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./api')>()),
  getScheduleWeek: api.get,
}));
vi.mock('../staff/api', () => ({ listStaffMembers: api.listStaff }));

const staff: StaffMember[] = [
  {
    id: '9e55c455-879c-4ea8-8365-433e0e2cf4a3',
    displayName: 'Anna',
    isActive: true,
    baseSalaryCents: null,
    locationId: null,
    hasAccount: false,
    accountUsername: null,
    createdAt: '2026-10-01T00:00:00.000Z',
    updatedAt: '2026-10-01T00:00:00.000Z',
    employmentType: null,
    nextMilestone: null,
  },
  {
    id: '1b4f35af-a2c2-491d-88be-373c5efa4df4',
    displayName: 'Ben',
    isActive: true,
    baseSalaryCents: null,
    locationId: null,
    hasAccount: false,
    accountUsername: null,
    createdAt: '2026-10-01T00:00:00.000Z',
    updatedAt: '2026-10-01T00:00:00.000Z',
    employmentType: null,
    nextMilestone: null,
  },
];

const week: ScheduleWeekView = {
  weekStartDate: '2026-10-25',
  source: 'SAVED',
  copiedFromWeekStartDate: null,
  editable: true,
  days: [
    {
      date: '2026-10-25',
      eventNote: 'Birthday booking',
      shifts: [
        {
          staffMemberId: staff[0]!.id,
          displayName: 'Anna',
          startMinute: 420,
          endMinute: 900,
        },
      ],
      dayOff: [{ staffMemberId: staff[1]!.id, displayName: 'Ben' }],
    },
  ],
};

describe('SchedulePage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.get.mockResolvedValue(week);
    api.listStaff.mockResolvedValue(staff);
  });

  it('copies the displayed Messenger text', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });
    render(<SchedulePage />);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Copy message' }),
    );
    expect(writeText).toHaveBeenCalledWith(
      '📅 Sunday, 25 Oct 2026\n🎉 Event: Birthday booking\nOn duty:\n• Anna: 7:00 AM – 3:00 PM\nDay off: Ben',
    );
    expect(await screen.findByText('Copied')).toBeInTheDocument();
  });

  it('copies the whole week as one message, including a read-only past week', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });
    api.get.mockResolvedValue({
      ...week,
      editable: false,
      days: [
        ...week.days,
        {
          date: '2026-10-26',
          eventNote: null,
          shifts: [],
          dayOff: [
            { staffMemberId: staff[0]!.id, displayName: 'Anna' },
            { staffMemberId: staff[1]!.id, displayName: 'Ben' },
          ],
        },
      ],
    });
    render(<SchedulePage />);
    const copyWeek = await screen.findByRole('button', { name: 'Copy week' });
    expect(
      screen.queryByRole('button', { name: 'Save week' }),
    ).not.toBeInTheDocument();
    await userEvent.click(copyWeek);

    expect(writeText).toHaveBeenCalledWith(
      '🗓️ Weekly schedule: 25 Oct – 31 Oct 2026\n\n' +
        '📅 Sunday, 25 Oct 2026\n🎉 Event: Birthday booking\nOn duty:\n• Anna: 7:00 AM – 3:00 PM\nDay off: Ben\n\n' +
        '📅 Monday, 26 Oct 2026\nOn duty: none\nDay off: Anna, Ben',
    );
    expect(
      await screen.findByRole('button', { name: 'Copied' }),
    ).toBeInTheDocument();
  });

  it('CopyWeek_WhenClipboardIsBlocked_OpensTheTextInAStandardWindow', async () => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: undefined,
    });
    render(<SchedulePage />);
    const opener = await screen.findByRole('button', { name: 'Copy week' });
    await userEvent.click(opener);

    const dialog = await screen.findByRole('dialog', {
      name: 'Copy schedule message',
    });
    expect(
      within(dialog).getByRole('heading', { name: 'Copy schedule message' }),
    ).toBeInTheDocument();
    const text = within(dialog).getByRole('textbox', {
      name: 'Schedule message',
    });
    await waitFor(() => expect(text).toHaveFocus());
    expect((text as HTMLTextAreaElement).value).toContain('Anna: 7:00 AM');

    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(opener).toHaveFocus();
  });

  it('ShiftFields_WhenWeekIsEditable_UseTheStandardFieldStyle', async () => {
    render(<SchedulePage />);
    const start = await screen.findByLabelText('Start time for Anna');
    for (const field of [
      start,
      screen.getByLabelText('End time for Anna'),
      screen.getByLabelText('Staff for 2026-10-25'),
    ]) {
      expect(field.closest('.catalog-field')).not.toBeNull();
    }
  });
});
