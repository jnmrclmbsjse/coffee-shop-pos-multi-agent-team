import type {
  SaveScheduleWeekInput,
  ScheduleWeekView,
  StaffMember,
} from '@coffee-shop/shared';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { BrowserRouter, Link, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SchedulePage } from './SchedulePage';

const api = vi.hoisted(() => ({
  get: vi.fn(),
  save: vi.fn(),
  listStaff: vi.fn(),
}));
vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./api')>()),
  getScheduleWeek: api.get,
  saveScheduleWeek: api.save,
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

const ANNA = staff[0]!.id;
const BEN = staff[1]!.id;
const names: Record<string, string> = { [ANNA]: 'Anna', [BEN]: 'Ben' };

type Shift = [id: string, startMinute: number, endMinute: number];

function day(date: string, eventNote: string | null, ...shifts: Shift[]) {
  return {
    date,
    eventNote,
    shifts: shifts.map(([staffMemberId, startMinute, endMinute]) => ({
      staffMemberId,
      displayName: names[staffMemberId]!,
      startMinute,
      endMinute,
    })),
    dayOff: [ANNA, BEN]
      .filter((id) => !shifts.some(([worker]) => worker === id))
      .map((id) => ({ staffMemberId: id, displayName: names[id]! })),
  };
}

const fullWeek: ScheduleWeekView = {
  weekStartDate: '2026-12-27',
  source: 'SAVED',
  copiedFromWeekStartDate: null,
  editable: true,
  days: [
    day('2026-12-27', null, [ANNA, 420, 900], [BEN, 840, 1320]),
    day('2026-12-28', '  Birthday booking ', [ANNA, 480, 960]),
    // Not in time order, so the message has to sort and the payload must not.
    day('2026-12-29', null, [BEN, 660, 1080], [ANNA, 480, 960]),
    day('2026-12-30', null),
    day('2026-12-31', 'New Year event', [ANNA, 960, 1440], [BEN, 0, 480]),
    day('2027-01-01', null, [BEN, 725, 1439]),
    day('2027-01-02', null, [ANNA, 420, 900]),
  ],
};

function mockClipboard() {
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText },
  });
  return writeText;
}

async function changeEndTime(name: string, date: string, value: string) {
  const position = fullWeek.days
    .filter((item) => item.shifts.some((shift) => shift.displayName === name))
    .findIndex((item) => item.date === date);
  fireEvent.change(
    (await screen.findAllByLabelText(`End time for ${name}`))[position]!,
    { target: { value } },
  );
}

describe('SchedulePage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.get.mockResolvedValue(week);
    api.listStaff.mockResolvedValue(staff);
  });

  it('SaveWeek_WithSevenDays_KeepsPayloadAndMessage', async () => {
    const writeText = mockClipboard();
    api.get.mockResolvedValue(fullWeek);
    api.save.mockImplementation(() => new Promise(() => {}));
    render(<SchedulePage />);
    await changeEndTime('Ben', '2026-12-27', '00:00');

    const days = [
      '📅 Sunday, 27 Dec 2026\nOn duty:\n• Anna: 7:00 AM – 3:00 PM\n• Ben: 2:00 PM – 12:00 AM\nDay off: none',
      '📅 Monday, 28 Dec 2026\n🎉 Event: Birthday booking\nOn duty:\n• Anna: 8:00 AM – 4:00 PM\nDay off: Ben',
      '📅 Tuesday, 29 Dec 2026\nOn duty:\n• Anna: 8:00 AM – 4:00 PM\n• Ben: 11:00 AM – 6:00 PM\nDay off: none',
      '📅 Wednesday, 30 Dec 2026\nOn duty: none\nDay off: Anna, Ben',
      '📅 Thursday, 31 Dec 2026\n🎉 Event: New Year event\nOn duty:\n• Ben: 12:00 AM – 8:00 AM\n• Anna: 4:00 PM – 12:00 AM\nDay off: none',
      '📅 Friday, 1 Jan 2027\nOn duty:\n• Ben: 12:05 PM – 11:59 PM\nDay off: Anna',
      '📅 Saturday, 2 Jan 2027\nOn duty:\n• Anna: 7:00 AM – 3:00 PM\nDay off: Ben',
    ];
    const copyDay = screen.getAllByRole('button', { name: /^Copy message/ });
    expect(copyDay).toHaveLength(7);
    for (const [index, message] of days.entries()) {
      await userEvent.click(copyDay[index]!);
      expect(writeText).toHaveBeenLastCalledWith(message);
    }
    await userEvent.click(screen.getByRole('button', { name: 'Copy week' }));
    expect(writeText).toHaveBeenLastCalledWith(
      ['🗓️ Weekly schedule: 27 Dec 2026 – 2 Jan 2027', ...days].join('\n\n'),
    );

    await userEvent.click(screen.getByRole('button', { name: 'Save week' }));
    const shift = (
      staffMemberId: string,
      startMinute: number,
      endMinute: number,
    ) => ({ staffMemberId, startMinute, endMinute });
    const expected: SaveScheduleWeekInput = {
      days: [
        {
          date: '2026-12-27',
          eventNote: null,
          shifts: [shift(ANNA, 420, 900), shift(BEN, 840, 1440)],
        },
        {
          date: '2026-12-28',
          eventNote: '  Birthday booking ',
          shifts: [shift(ANNA, 480, 960)],
        },
        {
          date: '2026-12-29',
          eventNote: null,
          shifts: [shift(BEN, 660, 1080), shift(ANNA, 480, 960)],
        },
        { date: '2026-12-30', eventNote: null, shifts: [] },
        {
          date: '2026-12-31',
          eventNote: 'New Year event',
          shifts: [shift(ANNA, 960, 1440), shift(BEN, 0, 480)],
        },
        {
          date: '2027-01-01',
          eventNote: null,
          shifts: [shift(BEN, 725, 1439)],
        },
        {
          date: '2027-01-02',
          eventNote: null,
          shifts: [shift(ANNA, 420, 900)],
        },
      ],
    };
    expect(api.save).toHaveBeenCalledTimes(1);
    expect(api.save.mock.calls[0]![0]).toBe('2026-12-27');
    // Compared as text, because that is what is sent.
    expect(JSON.stringify(api.save.mock.calls[0]![1])).toBe(
      JSON.stringify(expected),
    );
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

  it('ChangeWeek_WhenLoadFails_ClearsTheOldWeekAndTriesAgain', async () => {
    render(<SchedulePage />);
    await screen.findByRole('button', { name: /^Copy message/ });
    api.get.mockRejectedValueOnce(new Error('offline'));
    await userEvent.click(screen.getByRole('button', { name: 'This week' }));
    expect(api.get).toHaveBeenCalledTimes(1);

    await userEvent.click(screen.getByRole('button', { name: 'Previous week' }));
    expect(
      await screen.findByText('The schedule could not be loaded.'),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /^Copy message/ }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Save week' }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Copy week' })).toBeDisabled();

    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(
      await screen.findByRole('button', { name: /^Copy message/ }),
    ).toBeInTheDocument();
    expect(api.get.mock.calls[2]).toEqual(api.get.mock.calls[1]);
    expect(
      screen.queryByText('The schedule could not be loaded.'),
    ).not.toBeInTheDocument();
  });

  describe('leaving with unsaved changes', () => {
    const confirm = vi.fn();

    beforeEach(() => {
      confirm.mockReset();
      vi.stubGlobal('confirm', confirm);
      api.get.mockResolvedValue(fullWeek);
      window.history.replaceState(null, '', '/dashboard');
    });
    afterEach(() => {
      vi.unstubAllGlobals();
      window.history.replaceState(null, '', '/');
    });

    async function openSchedule() {
      render(
        <BrowserRouter>
          <Link to="/schedule">Schedule</Link>
          <Link to="/staff">Staff</Link>
          <Routes>
            <Route path="/schedule" element={<SchedulePage />} />
            <Route path="*" element={<h1>Another page</h1>} />
          </Routes>
        </BrowserRouter>,
      );
      await userEvent.click(screen.getByRole('link', { name: 'Schedule' }));
      await screen.findByRole('button', { name: 'Save week' });
    }

    const leave: Record<string, () => Promise<void>> = {
      'a menu link': () =>
        userEvent.click(screen.getByRole('link', { name: 'Staff' })),
      Back: async () => window.history.back(),
    };

    it.each(Object.keys(leave))(
      'LeavePage_WithUnsavedChanges_WarnsAndCanStay (%s)',
      async (way) => {
        await openSchedule();
        await changeEndTime('Ben', '2026-12-27', '00:00');
        confirm.mockReturnValue(false);
        await leave[way]!();
        await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
        await waitFor(() => expect(window.location.pathname).toBe('/schedule'));
        expect(screen.getByText('Unsaved changes')).toBeInTheDocument();

        confirm.mockReturnValue(true);
        await leave[way]!();
        expect(
          await screen.findByRole('heading', { name: 'Another page' }),
        ).toBeInTheDocument();
        expect(confirm).toHaveBeenCalledTimes(2);
      },
    );

    it('LeavePage_WithNothingToSave_DoesNotWarn', async () => {
      await openSchedule();
      await leave['a menu link']!();
      expect(
        await screen.findByRole('heading', { name: 'Another page' }),
      ).toBeInTheDocument();
      expect(confirm).not.toHaveBeenCalled();
    });
  });
});
