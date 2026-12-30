import type { SaveScheduleWeekInput, ScheduleWeekView } from '@coffee-shop/shared';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { BrowserRouter, Link, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { shopDate } from '../reporting/format';
import { AdminLogoutControl, useAdminSignOut } from '../auth/LogoutControls';
import { ScheduleApiError } from './api';
import { SAVING_WARNING } from '../ui/use-leave-warning';
import { SchedulePage } from './SchedulePage';

const api = vi.hoisted(() => ({ get: vi.fn(), save: vi.fn() }));
vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./api')>()),
  getScheduleWeek: api.get,
  saveScheduleWeek: api.save,
}));

const auth = vi.hoisted(() => ({ logout: vi.fn(), completeLogout: vi.fn() }));
vi.mock('../auth/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../auth/api')>()),
  logout: auth.logout,
}));
vi.mock('../auth/AuthContext', () => ({
  useAuth: () => ({ completeLogout: auth.completeLogout }),
}));

const ANNA = '9e55c455-879c-4ea8-8365-433e0e2cf4a3';
const BEN = '1b4f35af-a2c2-491d-88be-373c5efa4df4';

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
          staffMemberId: ANNA,
          displayName: 'Anna',
          startMinute: 420,
          endMinute: 900,
        },
      ],
      dayOff: [{ staffMemberId: BEN, displayName: 'Ben' }],
    },
  ],
};

const names: Record<string, string> = {
  [ANNA]: 'Anna',
  [BEN]: 'Ben',
  left: 'Cora',
};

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

/** Replies like the server: the week as it was sent, now saved. */
function replyWithSavedWeek() {
  api.save.mockImplementation(
    async (weekStartDate: string, input: SaveScheduleWeekInput) => ({
      ...fullWeek,
      weekStartDate,
      days: input.days.map(({ date, eventNote, shifts }) =>
        day(
          date,
          eventNote?.trim() || null,
          ...shifts.map(
            (shift): Shift => [
              shift.staffMemberId,
              shift.startMinute,
              shift.endMinute,
            ],
          ),
        ),
      ),
    }),
  );
}

function cell(name: string) {
  return screen.findByRole('button', { name });
}

async function openShift(name: string) {
  await userEvent.click(await cell(name));
  return screen.getByRole('dialog');
}

/** `userEvent.type` cannot drive a time field in jsdom. */
function setTime(label: 'Start' | 'End', value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

const press = (name: string) =>
  userEvent.click(screen.getByRole('button', { name }));

/** What the page would send, as `staff start-end` for one day. */
async function savedDay(index: number) {
  await press('Save week');
  const input = api.save.mock.calls.at(-1)![1] as SaveScheduleWeekInput;
  return input.days[index]!.shifts.map(
    (shift) =>
      `${names[shift.staffMemberId]} ${shift.startMinute}-${shift.endMinute}`,
  );
}

async function moveBenToMidnight() {
  await openShift('Ben, Sun 27 Dec, 2:00 PM to 10:00 PM');
  setTime('End', '00:00');
  await press('Update shift');
}

describe('SchedulePage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.get.mockResolvedValue(week);
  });

  it('SaveWeek_WithSevenDays_KeepsPayloadAndMessage', async () => {
    const writeText = mockClipboard();
    api.get.mockResolvedValue(fullWeek);
    replyWithSavedWeek();
    render(<SchedulePage />);
    await moveBenToMidnight();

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
      // Only the first copy finds unsaved changes.
      if (index === 0) await press('Save and copy');
      expect(writeText).toHaveBeenLastCalledWith(message);
    }
    await userEvent.click(screen.getByRole('button', { name: 'Copy week' }));
    expect(writeText).toHaveBeenLastCalledWith(
      ['🗓️ Weekly schedule: 27 Dec 2026 – 2 Jan 2027', ...days].join('\n\n'),
    );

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
      await cell('Copy message for Sun 25 Oct'),
    );
    expect(writeText).toHaveBeenCalledWith(
      '📅 Sunday, 25 Oct 2026\n🎉 Event: Birthday booking\nOn duty:\n• Anna: 7:00 AM – 3:00 PM\nDay off: Ben',
    );
    expect(
      await screen.findByText('Message for Sun 25 Oct copied'),
    ).toBeInTheDocument();
    expect(screen.getByText('Copied')).toBeInTheDocument();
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
            { staffMemberId: ANNA, displayName: 'Anna' },
            { staffMemberId: BEN, displayName: 'Ben' },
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

  describe('when the plan on screen is not saved', () => {
    it.each(['COPIED', 'EMPTY'] as const)(
      'Copy_WhenWeekWasNeverSaved_AsksAndSavesFirst (%s)',
      async (source) => {
        const writeText = mockClipboard();
        api.get.mockResolvedValue({
          ...fullWeek,
          source,
          copiedFromWeekStartDate: source === 'COPIED' ? '2026-12-20' : null,
        });
        replyWithSavedWeek();
        render(<SchedulePage />);
        await userEvent.click(await cell('Copy week'));
        expect(
          screen.getByRole('dialog', { name: 'Save and copy?' }),
        ).toHaveAccessibleDescription(/^This week is not saved yet\./);
        expect(api.save).not.toHaveBeenCalled();
        expect(writeText).not.toHaveBeenCalled();

        await press('Save and copy');
        expect(api.save).toHaveBeenCalledTimes(1);
        expect(writeText).toHaveBeenCalledTimes(1);
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        expect(screen.getByText('Schedule saved.')).toBeInTheDocument();
        expect(await cell('Copied')).toHaveFocus();
      },
    );

    it('Copy_WhenCancelled_ChangesNothing', async () => {
      const writeText = mockClipboard();
      api.get.mockResolvedValue(fullWeek);
      render(<SchedulePage />);
      await moveBenToMidnight();
      await press('Copy week');
      await press('Cancel');
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(api.save).not.toHaveBeenCalled();
      expect(writeText).not.toHaveBeenCalled();
      expect(screen.getByText('Unsaved changes')).toBeInTheDocument();
    });

    it('Copy_WhileTheWeekIsBeingSaved_Waits', async () => {
      const writeText = mockClipboard();
      let finish!: (week: ScheduleWeekView) => void;
      api.get.mockResolvedValue(fullWeek);
      api.save.mockReturnValue(
        new Promise<ScheduleWeekView>((resolve) => (finish = resolve)),
      );
      render(<SchedulePage />);
      await moveBenToMidnight();
      await press('Save week');
      await press('Copy week');
      await press('Copy message for Sun 27 Dec');
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(writeText).not.toHaveBeenCalled();
      await act(async () => finish(fullWeek));
      await press('Copy week');
      expect(writeText).toHaveBeenCalledTimes(1);
    });

    it('Copy_WhenTheSaveFails_CopiesNothingAndCanTryAgain', async () => {
      const writeText = mockClipboard();
      api.get.mockResolvedValue(fullWeek);
      api.save.mockRejectedValue(new TypeError('Failed to fetch'));
      render(<SchedulePage />);
      await moveBenToMidnight();
      await press('Copy week');
      await press('Save and copy');
      const dialog = screen.getByRole('dialog', { name: 'Save and copy?' });
      expect(dialog).toHaveAccessibleDescription(/^This week has changes/);
      expect(await within(dialog).findByRole('alert')).toHaveTextContent(
        'Save again: nothing is saved twice.',
      );
      // Said once: the page behind stays quiet while the window is open.
      expect(screen.queryByText('Schedule not saved')).not.toBeInTheDocument();
      expect(writeText).not.toHaveBeenCalled();
      expect(screen.queryByText('Copied')).not.toBeInTheDocument();
      expect(screen.getByText('Unsaved changes')).toBeInTheDocument();

      replyWithSavedWeek();
      await press('Save and copy');
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(writeText).toHaveBeenCalledTimes(1);
    });

    it('Copy_WhenSavedButClipboardIsBlocked_OpensTheText', async () => {
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: undefined,
      });
      api.get.mockResolvedValue(fullWeek);
      replyWithSavedWeek();
      render(<SchedulePage />);
      await moveBenToMidnight();
      await press('Copy week');
      await press('Save and copy');
      const text = await screen.findByRole('textbox', {
        name: 'Schedule message',
      });
      expect((text as HTMLTextAreaElement).value).toContain(
        'Ben: 2:00 PM – 12:00 AM',
      );
      await userEvent.keyboard('{Escape}');
      expect(await cell('Copy week')).toHaveFocus();
    });

    it('Copy_WhenTheBrowserNeedsTheTap_OpensTheClipboardBeforeTheSaveEnds', async () => {
      const write = vi.fn().mockResolvedValue(undefined);
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: { write, writeText: vi.fn() },
      });
      vi.stubGlobal(
        'ClipboardItem',
        class {
          constructor(readonly items: Record<string, Promise<Blob>>) {}
        },
      );
      let finish!: (week: ScheduleWeekView) => void;
      api.get.mockResolvedValue(fullWeek);
      api.save.mockReturnValue(
        new Promise<ScheduleWeekView>((resolve) => (finish = resolve)),
      );
      render(<SchedulePage />);
      await moveBenToMidnight();
      await press('Copy week');
      await press('Save and copy');
      expect(write).toHaveBeenCalledTimes(1);
      await act(async () => finish(fullWeek));
      const [[item]] = write.mock.lastCall as [
        [{ items: Record<string, Promise<Blob>> }],
      ];
      expect((await item.items['text/plain'])!.size).toBeGreaterThan(100);

      // Refused by the browser and by the server: no text, and no stray error.
      write.mockRejectedValue(new DOMException('', 'NotAllowedError'));
      api.save.mockRejectedValue(new TypeError('Failed to fetch'));
      await openShift('Anna, Sun 27 Dec, 7:00 AM to 3:00 PM');
      await press('Set day off');
      await press('Copy message for Mon 28 Dec');
      await press('Save and copy');
      expect(await screen.findByText(/^Nothing was copied\. We could not confirm/)).toBeVisible();
      expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
      vi.unstubAllGlobals();
    });
  });

  it('Grid_WhenLoaded_HasARowForEachPersonAndAColumnForEachDay', async () => {
    api.get.mockResolvedValue(fullWeek);
    render(<SchedulePage />);
    const table = await screen.findByRole('table');
    expect(
      within(table)
        .getAllByRole('columnheader')
        .map((heading) => heading.textContent),
    ).toEqual([
      'Staff',
      'Sun 27 Dec',
      'Mon 28 Dec',
      'Tue 29 Dec',
      'Wed 30 DecNobody is on duty',
      'Thu 31 Dec',
      'Fri 1 Jan',
      'Sat 2 Jan',
    ]);
    expect(
      within(table)
        .getAllByRole('rowheader')
        .map((heading) => heading.textContent),
    ).toEqual(['Event note', 'Anna', 'Ben', 'Day message']);
    expect(
      screen.getByRole('heading', { name: '27 Dec 2026 – 2 Jan 2027' }),
    ).toBeInTheDocument();
  });

  it.each([
    ['equal', '14:00', false],
    ['before', '13:59', false],
    ['midnight', '00:00', true],
  ])('EditShift_WithInvalidEnd_ShowsError (%s)', async (_, end, allowed) => {
    api.get.mockResolvedValue(fullWeek);
    render(<SchedulePage />);
    const dialog = await openShift('Ben, Sun 27 Dec, 2:00 PM to 10:00 PM');
    expect(
      within(dialog).getByRole('heading', { name: 'Ben · Sun 27 Dec' }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Start')).toHaveFocus();
    setTime('End', end);
    if (allowed) {
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    } else {
      // Shown before Update, and tied to the field.
      expect(screen.getByLabelText('End')).toHaveAccessibleDescription(
        'End time must be after start time.',
      );
    }
    await press('Update shift');
    if (allowed) {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(
        await cell('Ben, Sun 27 Dec, 2:00 PM to 12:00 AM'),
      ).toHaveFocus();
    } else {
      expect(screen.getByRole('dialog')).toBeInTheDocument();
      expect(screen.getByLabelText('End')).toHaveFocus();
    }
  });

  it('EditShift_WithEmptyTime_AsksForIt', async () => {
    api.get.mockResolvedValue(fullWeek);
    render(<SchedulePage />);
    await openShift('Ben, Sun 27 Dec, 2:00 PM to 10:00 PM');
    setTime('Start', '');
    await press('Update shift');
    expect(screen.getByLabelText('Start')).toHaveAccessibleDescription(
      'Enter a start time.',
    );
    expect(screen.getByLabelText('Start')).toHaveFocus();
  });

  it('EditShift_WhenCancelledOrUnchanged_LeavesTheWeekSaved', async () => {
    api.get.mockResolvedValue(fullWeek);
    render(<SchedulePage />);
    const name = 'Ben, Sun 27 Dec, 2:00 PM to 10:00 PM';
    await openShift(name);
    setTime('End', '23:00');
    await press('Cancel');
    expect(await cell(name)).toHaveFocus();
    await openShift(name);
    await press('Update shift');
    expect(screen.queryByText('Unsaved changes')).not.toBeInTheDocument();
  });

  it('AddShift_ForPersonOff_StartsAtSevenToThree', async () => {
    api.get.mockResolvedValue(fullWeek);
    render(<SchedulePage />);
    await openShift('Anna, Wed 30 Dec, Off');
    expect(screen.getByLabelText('Start')).toHaveValue('07:00');
    expect(screen.getByLabelText('End')).toHaveValue('15:00');
    expect(screen.queryByLabelText('Give this shift to')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Set day off' })).toBeNull();
    await press('Add shift');
    expect(screen.queryByText('Nobody is on duty')).not.toBeInTheDocument();
    expect(screen.getByText('Unsaved changes')).toBeInTheDocument();
    expect(await savedDay(3)).toEqual(['Anna 420-900']);
  });

  it('GiveShift_ToPersonOff_KeepsTimes', async () => {
    const writeText = mockClipboard();
    api.get.mockResolvedValue(fullWeek);
    render(<SchedulePage />);
    await openShift('Anna, Mon 28 Dec, 8:00 AM to 4:00 PM');
    const people = screen.getByLabelText('Give this shift to');
    expect(
      within(people)
        .getAllByRole('option')
        .map((option) => option.textContent),
    ).toEqual(['Anna', 'Ben (off this day)']);
    await userEvent.selectOptions(people, 'Ben (off this day)');
    await press('Update shift');
    expect(
      await cell('Ben, Mon 28 Dec, 8:00 AM to 4:00 PM'),
    ).toBeInTheDocument();
    expect(await cell('Anna, Mon 28 Dec, Off')).toHaveFocus();
    replyWithSavedWeek();
    await press('Copy message for Mon 28 Dec');
    await press('Save and copy');
    expect(writeText.mock.lastCall![0]).toContain(
      '• Ben: 8:00 AM – 4:00 PM\nDay off: Anna',
    );
    expect(await savedDay(1)).toEqual(['Ben 480-960']);
  });

  it('GiveShift_WhenNobodyIsOff_OffersOnlyTheSamePerson', async () => {
    api.get.mockResolvedValue(fullWeek);
    render(<SchedulePage />);
    await openShift('Anna, Sun 27 Dec, 7:00 AM to 3:00 PM');
    expect(
      within(screen.getByLabelText('Give this shift to')).getAllByRole(
        'option',
      ),
    ).toHaveLength(1);
  });

  it('SetDayOff_ForWorkingPerson_MovesThemToDayOff', async () => {
    const writeText = mockClipboard();
    api.get.mockResolvedValue(fullWeek);
    render(<SchedulePage />);
    await openShift('Anna, Sun 27 Dec, 7:00 AM to 3:00 PM');
    await press('Set day off');
    expect(await cell('Anna, Sun 27 Dec, Off')).toHaveFocus();
    replyWithSavedWeek();
    await press('Copy message for Sun 27 Dec');
    await press('Save and copy');
    expect(writeText).toHaveBeenLastCalledWith(
      '📅 Sunday, 27 Dec 2026\nOn duty:\n• Ben: 2:00 PM – 10:00 PM\nDay off: Anna',
    );
    expect(await savedDay(0)).toEqual(['Ben 840-1320']);
  });

  it('EventNote_WhenAddedAndRemoved_ChangesTheDay', async () => {
    api.get.mockResolvedValue(fullWeek);
    render(<SchedulePage />);
    await userEvent.click(await cell('Event note for Sun 27 Dec, Add'));
    const note = screen.getByLabelText('Note');
    expect(note).toHaveFocus();
    expect(note).toHaveAttribute('maxlength', '200');
    await userEvent.type(note, 'Latte class{Enter}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(
      await cell('Event note for Sun 27 Dec, Latte class'),
    ).toHaveFocus();

    await press('Event note for Thu 31 Dec, New Year event');
    await press('Remove note');
    await press('Save week');
    const input = api.save.mock.calls[0]![1] as SaveScheduleWeekInput;
    expect(input.days.map((item) => item.eventNote)).toEqual([
      'Latte class',
      '  Birthday booking ',
      null,
      null,
      null,
      null,
      null,
    ]);
  });

  it('LeaveWeek_WithUnsavedChanges_Warns', async () => {
    const confirm = vi.fn().mockReturnValue(false);
    vi.stubGlobal('confirm', confirm);
    api.get.mockResolvedValue(fullWeek);
    render(<SchedulePage />);
    await moveBenToMidnight();
    await press('Following week');
    expect(confirm).toHaveBeenCalledWith(
      'Leave this week without saving? Your changes will be lost.',
    );
    expect(api.get).toHaveBeenCalledTimes(1);
    confirm.mockReturnValue(true);
    await press('Following week');
    expect(api.get).toHaveBeenCalledTimes(2);
    vi.unstubAllGlobals();
  });

  it('LeaveWeek_WhileItIsSaved_DoesNotSayThatTheChangesAreLost', async () => {
    const confirm = vi.fn().mockReturnValue(false);
    vi.stubGlobal('confirm', confirm);
    api.get.mockResolvedValue(fullWeek);
    api.save.mockReturnValue(new Promise(() => undefined));
    render(<SchedulePage />);
    await moveBenToMidnight();
    await press('Save week');
    await press('Following week');
    expect(confirm).toHaveBeenCalledWith(SAVING_WARNING);
    vi.unstubAllGlobals();
  });

  it.each([
    [
      'no connection',
      new TypeError('Failed to fetch'),
      'Schedule not confirmed',
      'We could not confirm that this week was saved. Your changes are still here. Save again: nothing is saved twice.',
    ],
    [
      'a server fault',
      new ScheduleApiError(500, 'Internal server error'),
      'Schedule not confirmed',
      'We could not confirm that this week was saved. Your changes are still here. Save again: nothing is saved twice.',
    ],
    [
      'a refused week',
      new ScheduleApiError(400, 'Ben is no longer active.'),
      'Schedule not saved',
      'Your changes are still here. Ben is no longer active.',
    ],
  ])(
    'SaveWeek_WhenItFails_SaysWhyAndKeepsTheEdits (%s)',
    async (_, failure, title, text) => {
      api.get.mockResolvedValue(fullWeek);
      api.save.mockRejectedValue(failure);
      render(<SchedulePage />);
      await moveBenToMidnight();
      await press('Save week');
      expect(await screen.findByText(text)).toBeVisible();
      expect(screen.getByText(title)).toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: 'Load newest week' }),
      ).not.toBeInTheDocument();
      expect(screen.getByText('Unsaved changes')).toBeInTheDocument();
      expect(
        await cell('Ben, Sun 27 Dec, 2:00 PM to 12:00 AM'),
      ).toBeInTheDocument();

      await openShift('Anna, Sun 27 Dec, 7:00 AM to 3:00 PM');
      await press('Set day off');
      expect(screen.queryByText(title)).not.toBeInTheDocument();
    },
  );

  describe('when the week was saved again meanwhile', () => {
    const SAVED_AGAIN =
      'This week was saved again after you opened it, by someone else, on another device or by your own last try.';
    const newest: ScheduleWeekView = {
      ...fullWeek,
      version: 'newest',
      days: [
        day('2026-12-27', null, [ANNA, 540, 1020]),
        ...fullWeek.days.slice(1),
      ],
    };
    const newestShift = 'Anna, Sun 27 Dec, 9:00 AM to 5:00 PM';
    const benToMidnight = 'Ben, Sun 27 Dec: 2:00 PM to 12:00 AM';
    const confirm = vi.fn();

    beforeEach(() => {
      vi.stubGlobal('confirm', confirm);
      confirm.mockReturnValue(true);
      api.get
        .mockResolvedValueOnce({ ...fullWeek, version: 'opened' })
        .mockResolvedValue(newest);
      api.save.mockRejectedValue(
        new ScheduleApiError(409, 'Saved again.', 'SCHEDULE_WEEK_CHANGED'),
      );
    });
    afterEach(() => vi.unstubAllGlobals());

    const listed = () =>
      screen.queryAllByRole('listitem').map((item) => item.textContent);

    const weekHeading = () =>
      screen.getByRole('heading', { name: '27 Dec 2026 – 2 Jan 2027' });

    /** Makes the same change again on the saved week, where Ben is off. */
    async function addBenToMidnight() {
      await openShift('Ben, Sun 27 Dec, Off');
      setTime('Start', '14:00');
      setTime('End', '00:00');
      await press('Add shift');
    }

    async function saveAndGetRefused() {
      render(<SchedulePage />);
      await moveBenToMidnight();
      await press('Save week');
      await screen.findByText('Schedule not saved');
    }

    it('SaveWeek_WhenRefused_ListsTheChangesUntilTheyAreSaved', async () => {
      await saveAndGetRefused();
      expect(api.save.mock.lastCall![1]).toMatchObject({ version: 'opened' });
      expect(
        screen.getByText(
          `${SAVED_AGAIN} Your changes cannot be saved on top of it. Load the saved schedule, then make your changes again. They are listed here:`,
        ),
      ).toBeVisible();
      expect(listed()).toEqual([benToMidnight]);

      confirm.mockReturnValue(false);
      await press('Load saved schedule');
      expect(confirm).toHaveBeenCalledWith(
        'Load the saved schedule? Your changes stay listed on this page, so that you can make them again.',
      );
      expect(api.get).toHaveBeenCalledTimes(1);

      confirm.mockReturnValue(true);
      await press('Load saved schedule');
      expect(await cell(newestShift)).toBeInTheDocument();
      expect(screen.queryByText('Schedule not saved')).not.toBeInTheDocument();
      expect(screen.queryByText('Unsaved changes')).not.toBeInTheDocument();
      expect(listed()).toEqual([benToMidnight]);
      expect(
        screen.getByText('Make your changes again, then press Save week.'),
      ).toBeVisible();
      expect(document.activeElement).toHaveTextContent(
        /^This is the saved schedule\./,
      );

      await addBenToMidnight();
      expect(listed()).toEqual([]);
      replyWithSavedWeek();
      await press('Save week');
      expect(api.save.mock.lastCall![1]).toMatchObject({ version: 'newest' });
      expect(await screen.findByText('Schedule saved.')).toBeVisible();
      expect(listed()).toEqual([]);
    });

    it('SaveWeek_WithChangesNotMadeAgain_KeepsOnlyThose', async () => {
      render(<SchedulePage />);
      await openShift('Anna, Mon 28 Dec, 8:00 AM to 4:00 PM');
      await press('Set day off');
      await moveBenToMidnight();
      await press('Save week');
      await screen.findByText('Schedule not saved');
      await press('Load saved schedule');
      await screen.findByText('This is the saved schedule.');
      expect(listed()).toEqual([benToMidnight, 'Anna, Mon 28 Dec: Off']);

      await addBenToMidnight();
      expect(listed()).toEqual(['Anna, Mon 28 Dec: Off']);

      replyWithSavedWeek();
      await press('Save week');
      expect(
        await screen.findByText(
          'Schedule saved. These changes are not in it yet:',
        ),
      ).toBeVisible();
      expect(listed()).toEqual(['Anna, Mon 28 Dec: Off']);
      expect(screen.queryByText('Unsaved changes')).not.toBeInTheDocument();

      // Nothing is unsaved, but leaving would still lose the list.
      confirm.mockClear();
      confirm.mockReturnValue(false);
      await press('Following week');
      expect(confirm).toHaveBeenCalledWith(
        'Leave this week without saving? Your changes will be lost.',
      );
      expect(listed()).toEqual(['Anna, Mon 28 Dec: Off']);

      // A cell that was made again and then changed once more is not to do.
      await openShift('Ben, Sun 27 Dec, 2:00 PM to 12:00 AM');
      await press('Set day off');
      expect(listed()).toEqual(['Anna, Mon 28 Dec: Off']);
    });

    it('SaveWeek_WhenRefusedAfterAnEarlierSave_DropsTheOldMessage', async () => {
      const refused = new ScheduleApiError(
        409,
        'Saved again.',
        'SCHEDULE_WEEK_CHANGED',
      );
      replyWithSavedWeek();
      render(<SchedulePage />);
      await screen.findByRole('table');
      await press('Save week');
      expect(await screen.findByText('Schedule saved.')).toBeVisible();

      api.save.mockRejectedValue(refused);
      await press('Save week');
      expect(await screen.findByText('Schedule not saved')).toBeVisible();
      expect(screen.queryByText('Schedule saved.')).not.toBeInTheDocument();

      await press('Load saved schedule');
      expect(
        await screen.findByText('This is the saved schedule.'),
      ).toBeVisible();
      expect(screen.queryByText(/Schedule saved\./)).not.toBeInTheDocument();
    });

    it('Dismiss_WithChangesListed_AsksFirst', async () => {
      await saveAndGetRefused();
      await press('Load saved schedule');
      await screen.findByText('This is the saved schedule.');

      await press('Dismiss');
      const question = screen.getByRole('alertdialog', {
        name: 'Remove this list?',
      });
      expect(question).toHaveTextContent(
        'You will not see these changes again.',
      );
      await press('Keep it');
      expect(listed()).toEqual([benToMidnight]);

      await press('Dismiss');
      await press('Remove list');
      expect(listed()).toEqual([]);
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
      expect(weekHeading()).toHaveFocus();
    });

    it('EditWeek_AfterRefusal_KeepsTheMessageAndAddsToTheList', async () => {
      await saveAndGetRefused();
      await openShift('Anna, Mon 28 Dec, 8:00 AM to 4:00 PM');
      await press('Set day off');
      await press('Event note for Thu 31 Dec, New Year event');
      await press('Remove note');

      expect(screen.getByText('Schedule not saved')).toBeVisible();
      expect(listed()).toEqual([
        benToMidnight,
        'Anna, Mon 28 Dec: Off',
        'Event note, Thu 31 Dec: None',
      ]);
    });

    it('LoadSaved_WhenRefusedTwice_KeepsTheChangesNotMadeAgain', async () => {
      await saveAndGetRefused();
      await press('Load saved schedule');
      await openShift('Anna, Mon 28 Dec, 8:00 AM to 4:00 PM');
      await press('Set day off');
      await press('Save week');
      await screen.findByText('Schedule not saved');
      await press('Load saved schedule');

      await screen.findByText('This is the saved schedule.');
      expect(listed()).toEqual([benToMidnight, 'Anna, Mon 28 Dec: Off']);
    });

    it('LoadSaved_WhenItWasTheOwnSave_ListsNothingToDoAgain', async () => {
      api.get.mockReset();
      api.get
        .mockResolvedValueOnce({ ...fullWeek, version: 'opened' })
        .mockResolvedValue({
          ...fullWeek,
          version: 'newest',
          days: [
            day('2026-12-27', null, [ANNA, 420, 900], [BEN, 840, 1440]),
            ...fullWeek.days.slice(1),
          ],
        });
      await saveAndGetRefused();
      await press('Load saved schedule');
      expect(
        await screen.findByText('This is the saved schedule.'),
      ).toBeVisible();
      expect(listed()).toEqual([]);
      expect(screen.queryByText(/Make your changes again/)).toBeNull();
    });

    it('SaveWeek_WithNothingChanged_LoadsWithoutAsking', async () => {
      render(<SchedulePage />);
      await screen.findByRole('table');
      await press('Save week');
      expect(
        await screen.findByText(
          `${SAVED_AGAIN} Load the saved schedule to see it.`,
        ),
      ).toBeVisible();
      await press('Load saved schedule');
      expect(await cell(newestShift)).toBeInTheDocument();
      expect(confirm).not.toHaveBeenCalled();
      expect(document.activeElement).toHaveTextContent(
        'This is the saved schedule.',
      );
      expect(screen.queryByText(/Make your changes again/)).toBeNull();
      await press('Dismiss');
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
      expect(screen.queryByText('This is the saved schedule.')).toBeNull();
      expect(weekHeading()).toHaveFocus();
    });

    it('LoadSaved_WhenItFails_KeepsTheChangesOnThePage', async () => {
      await saveAndGetRefused();
      api.get.mockRejectedValueOnce(new TypeError('Failed to fetch'));
      await press('Load saved schedule');
      expect(
        await screen.findByText(/^The saved schedule could not be loaded\./),
      ).toBeVisible();
      expect(
        await cell('Ben, Sun 27 Dec, 2:00 PM to 12:00 AM'),
      ).toBeInTheDocument();
      expect(listed()).toEqual([benToMidnight]);

      await press('Load saved schedule');
      expect(await cell(newestShift)).toBeInTheDocument();
    });

    it('SaveAndCopy_WhenRefused_OnlyOffersTheSavedSchedule', async () => {
      const writeText = mockClipboard();
      render(<SchedulePage />);
      await moveBenToMidnight();
      await press('Copy week');
      await press('Save and copy');
      const window = await screen.findByRole('dialog', {
        name: 'Schedule not saved',
      });
      expect(within(window).getByRole('alert')).toHaveTextContent(SAVED_AGAIN);
      expect(within(window).getByRole('listitem')).toHaveTextContent(
        benToMidnight,
      );
      expect(
        within(window).queryByRole('button', { name: 'Save and copy' }),
      ).not.toBeInTheDocument();

      await press('Load saved schedule');
      expect(await cell(newestShift)).toBeInTheDocument();
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(document.activeElement).toHaveTextContent(
        /^This is the saved schedule\./,
      );
      expect(writeText).not.toHaveBeenCalled();
    });

    it('SaveWeek_AfterTakingAShiftOut_NamesTheRemovedShift', async () => {
      render(<SchedulePage />);
      await openShift('Anna, Sun 27 Dec, 7:00 AM to 3:00 PM');
      await press('Set day off');
      await press('Save week');
      expect(api.save.mock.lastCall![1]).toMatchObject({
        removedShifts: [{ date: '2026-12-27', staffMemberId: ANNA }],
      });
    });

    it('SaveWeek_WhenEditedMeanwhile_SavesTheEditOnTheNewVersion', async () => {
      let finish!: (week: ScheduleWeekView) => void;
      api.save.mockReturnValueOnce(
        new Promise<ScheduleWeekView>((resolve) => (finish = resolve)),
      );
      render(<SchedulePage />);
      await screen.findByRole('table');
      await press('Save week');
      await moveBenToMidnight();
      // The answer can hold a shift that this page never had.
      const cora = {
        staffMemberId: 'left',
        displayName: 'Cora',
        isActive: false,
        startMinute: 480,
        endMinute: 960,
      };
      await act(async () =>
        finish({
          ...fullWeek,
          version: 'first save',
          days: fullWeek.days.map((item) => ({
            ...item,
            shifts: [...item.shifts, cora],
          })),
        }),
      );
      await press('Save week');
      expect(api.save.mock.lastCall![1]).toMatchObject({
        version: 'first save',
      });
      expect(api.save.mock.lastCall![1]).not.toHaveProperty('removedShifts');
    });
  });

  it('SaveWeek_WhenEditedMeanwhile_KeepsTheNewerEdit', async () => {
    let finish!: (week: ScheduleWeekView) => void;
    api.get.mockResolvedValue(fullWeek);
    api.save.mockReturnValue(
      new Promise<ScheduleWeekView>((resolve) => (finish = resolve)),
    );
    render(<SchedulePage />);
    await screen.findByRole('table');
    await press('Save week');
    await moveBenToMidnight();
    await act(async () => finish(fullWeek));
    expect(
      await cell('Ben, Sun 27 Dec, 2:00 PM to 12:00 AM'),
    ).toBeInTheDocument();
    expect(screen.getByText('Unsaved changes')).toBeInTheDocument();
  });

  describe('when a reply comes after another week is on screen', () => {
    function deferred() {
      let resolve!: (week: ScheduleWeekView) => void;
      let reject!: (error: Error) => void;
      const promise = new Promise<ScheduleWeekView>((done, fail) => {
        resolve = done;
        reject = fail;
      });
      return { promise, resolve, reject };
    }
    // The page opens on the shop's own week, so only the shown week matters.
    const nextWeek: ScheduleWeekView = {
      ...week,
      weekStartDate: '2027-01-03',
      days: [day('2027-01-03', null, [BEN, 600, 1080])],
    };
    const nextWeekShift = 'Ben, Sun 3 Jan, 10:00 AM to 6:00 PM';

    it('SaveWeek_WhenAnotherWeekIsOpen_LeavesThatWeekOnScreen', async () => {
      const save = deferred();
      api.get.mockResolvedValueOnce(fullWeek).mockResolvedValue(nextWeek);
      api.save.mockReturnValue(save.promise);
      render(<SchedulePage />);
      await screen.findByRole('table');
      await press('Save week');
      await press('Following week');
      await cell(nextWeekShift);
      await act(async () => save.resolve(fullWeek));
      expect(await cell(nextWeekShift)).toBeInTheDocument();
      expect(screen.queryByText('Schedule saved.')).not.toBeInTheDocument();
    });

    it('SaveWeek_WithoutAnAnswerAfterAnotherWeekIsOpen_NamesTheWeek', async () => {
      const save = deferred();
      api.get.mockResolvedValueOnce(fullWeek).mockResolvedValue(nextWeek);
      api.save.mockReturnValue(save.promise);
      render(<SchedulePage />);
      await screen.findByRole('table');
      await press('Save week');
      await press('Following week');
      await cell(nextWeekShift);
      await act(async () => save.reject(new TypeError('Failed to fetch')));
      expect(
        screen.getByText(
          'We could not confirm that the week of 27 Dec 2026 was saved. Open that week and check your changes.',
        ),
      ).toBeVisible();
      expect(await cell(nextWeekShift)).toBeInTheDocument();
    });

    it('SaveWeek_WithoutAnAnswerAfterLeavingAndComingBack_DoesNotClaimTheEdits', async () => {
      const save = deferred();
      api.get
        .mockResolvedValueOnce(fullWeek)
        .mockResolvedValueOnce(nextWeek)
        .mockResolvedValue(fullWeek);
      api.save.mockReturnValue(save.promise);
      render(<SchedulePage />);
      await screen.findByRole('table');
      await press('Save week');
      await press('Following week');
      await cell(nextWeekShift);
      await press('Previous week');
      await cell('Anna, Sun 27 Dec, 7:00 AM to 3:00 PM');
      await act(async () => save.reject(new TypeError('Failed to fetch')));
      expect(screen.getByText(/could not confirm/)).toBeVisible();
      expect(screen.queryByText(/still here/)).not.toBeInTheDocument();
    });

    it('ChangeWeek_WhenRepliesArriveOutOfOrder_ShowsTheLastWeekAsked', async () => {
      const slow = deferred();
      api.get.mockReturnValueOnce(slow.promise).mockResolvedValue(nextWeek);
      render(<SchedulePage />);
      await press('Following week');
      await cell(nextWeekShift);
      await act(async () => slow.resolve(fullWeek));
      expect(await cell(nextWeekShift)).toBeInTheDocument();
    });
  });

  it.each([
    ['past', 'SAVED', null, 'Past weeks are read-only.'],
    [
      'past',
      'EMPTY',
      null,
      'Past weeks are read-only. No schedule was saved for this week.',
    ],
    [
      'copied',
      'COPIED',
      '2026-12-20',
      'Only this week and next week can be edited.',
    ],
  ] as const)(
    'ReadOnlyWeek_WithInactivePerson_ShowsPlainRow (%s, %s)',
    async (when, source, copiedFromWeekStartDate, reason) => {
      const [first, ...rest] = fullWeek.days;
      api.get.mockResolvedValue({
        ...fullWeek,
        source,
        copiedFromWeekStartDate,
        editable: false,
        days: [
          {
            ...first!,
            shifts: [
              ...first!.shifts,
              {
                staffMemberId: 'left',
                displayName: 'Cora',
                startMinute: 480,
                endMinute: 960,
              },
            ],
          },
          ...rest,
        ],
      });
      render(<SchedulePage />);
      if (when === 'past') await press('Previous week');
      const table = await screen.findByRole('table');
      const row = within(table).getByRole('row', { name: /^Cora/ });
      expect(
        within(row)
          .getAllByRole('cell')
          .map((item) => item.textContent),
      ).toEqual(['8:00 AM to 4:00 PM', ...Array(6).fill('Off')]);
      expect(
        within(table)
          .getAllByRole('button')
          .every((button) => /^Copy message/.test(button.ariaLabel ?? '')),
      ).toBe(true);
      expect(screen.queryByRole('button', { name: 'Save week' })).toBeNull();
      expect(screen.getByText(reason)).toBeInTheDocument();
      expect(
        screen.queryAllByText('Copied from the week of 20 Dec 2026.'),
      ).toHaveLength(source === 'COPIED' ? 1 : 0);
      expect(screen.queryByText(/Tap a shift/)).not.toBeInTheDocument();
    },
  );

  it('DayPicker_WhenDayIsPicked_MarksThatDay', async () => {
    api.get.mockResolvedValue(fullWeek);
    render(<SchedulePage />);
    const picker = await screen.findByRole('group', { name: 'Day' });
    expect(within(picker).getAllByRole('button')).toHaveLength(7);
    await userEvent.click(
      within(picker).getByRole('button', { name: 'Thu 31 Dec' }),
    );
    expect(
      within(picker).getAllByRole('button', { pressed: true }),
    ).toEqual([within(picker).getByRole('button', { name: 'Thu 31 Dec' })]);
    expect(
      screen.getByRole('columnheader', { name: 'Thu 31 Dec' }),
    ).toHaveClass('is-picked');
  });

  it('DayPicker_WhenNobodyWorksThatDay_SaysNone', async () => {
    api.get.mockResolvedValue(fullWeek);
    render(<SchedulePage />);
    const picker = await screen.findByRole('group', { name: 'Day' });
    expect(
      within(picker)
        .getAllByRole('button', { name: /nobody is on duty/ })
        .map((button) => [button.ariaLabel, button.textContent]),
    ).toEqual([['Wed 30 Dec, nobody is on duty', 'Wed30None']]);
  });

  it('EditWeek_WithPersonWhoLeft_ShowsTheirPastShiftsAndSendsThemBack', async () => {
    const [sunday, monday, ...rest] = fullWeek.days;
    const cora = {
      staffMemberId: 'left',
      displayName: 'Cora',
      isActive: false,
      startMinute: 480,
      endMinute: 960,
    };
    api.get.mockResolvedValue({
      ...fullWeek,
      days: [{ ...sunday!, shifts: [...sunday!.shifts, cora] }, monday!, ...rest],
    });
    replyWithSavedWeek();
    render(<SchedulePage />);

    const row = await screen.findByRole('row', { name: /^Cora Inactive/ });
    expect(
      within(row)
        .getAllByRole('cell')
        .map((item) => item.textContent),
    ).toEqual(['8:00 AM to 4:00 PM', ...Array(6).fill('Off')]);
    expect(within(row).queryByRole('button')).not.toBeInTheDocument();
    expect(
      screen.getByText(/ Rows marked Inactive cannot be changed\.$/),
    ).toBeInTheDocument();

    await openShift('Anna, Mon 28 Dec, 8:00 AM to 4:00 PM');
    await press('Set day off');
    await openShift('Ben, Tue 29 Dec, 11:00 AM to 6:00 PM');
    expect(
      within(screen.getByLabelText('Give this shift to')).getAllByRole(
        'option',
      ),
    ).toHaveLength(1);
    await press('Set day off');
    await openShift('Anna, Tue 29 Dec, 8:00 AM to 4:00 PM');
    expect(
      within(screen.getByLabelText('Give this shift to'))
        .getAllByRole('option')
        .map((option) => option.textContent),
    ).toEqual(['Anna', 'Ben (off this day)']);
    await press('Cancel');

    expect(await savedDay(0)).toEqual([
      'Anna 420-900',
      'Ben 840-1320',
      'Cora 480-960',
    ]);
  });

  it('EditToday_ForPersonWhoLeft_CanOnlyChangeThatShift', async () => {
    const today = shopDate();
    const cora = {
      staffMemberId: 'left',
      displayName: 'Cora',
      isActive: false,
      startMinute: 480,
      endMinute: 960,
    };
    const worked = day('2026-01-01', null, [ANNA, 420, 900]);
    api.get.mockResolvedValue({
      ...fullWeek,
      version: 'opened',
      days: [
        { ...worked, shifts: [...worked.shifts, cora] },
        { ...day(today, null, [ANNA, 420, 900]), shifts: [cora] },
      ],
    });
    replyWithSavedWeek();
    render(<SchedulePage />);

    const row = await screen.findByRole('row', { name: /^Cora Inactive/ });
    expect(
      screen.getByText(
        /Rows marked Inactive cannot be changed, except today’s shift\.$/,
      ),
    ).toBeInTheDocument();
    await userEvent.click(within(row).getByRole('button'));
    await press('Set day off');
    expect(within(row).queryByRole('button')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2 })).toHaveFocus();
    await press('Save week');
    expect(api.save.mock.lastCall![1]).toMatchObject({
      removedShifts: [{ date: today, staffMemberId: 'left' }],
    });
    expect(await screen.findByText('Schedule saved.')).toBeVisible();
  });

  it('OpenWeek_WithNoActiveStaff_PointsToTheStaffPage', async () => {
    api.get.mockResolvedValue({
      ...fullWeek,
      days: fullWeek.days.map((item) => ({ ...item, shifts: [], dayOff: [] })),
    });
    render(
      <BrowserRouter>
        <SchedulePage />
      </BrowserRouter>,
    );
    expect(await screen.findByRole('link', { name: 'Staff' })).toHaveAttribute(
      'href',
      '/staff',
    );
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

    function SignOut() {
      return <AdminLogoutControl state={useAdminSignOut()} />;
    }

    async function openSchedule() {
      render(
        <BrowserRouter>
          <SignOut />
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
        await moveBenToMidnight();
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

        await press('Sign out');
        expect(auth.completeLogout).toHaveBeenCalledTimes(1);
        expect(confirm).toHaveBeenCalledTimes(2);
      },
    );

    it('SignOut_WithUnsavedChanges_WarnsAndCanStay', async () => {
      auth.logout.mockResolvedValue(undefined);
      await openSchedule();
      await moveBenToMidnight();
      confirm.mockReturnValue(false);
      await press('Sign out');
      expect(confirm).toHaveBeenCalledTimes(1);
      expect(auth.logout).not.toHaveBeenCalled();
      expect(screen.getByText('Unsaved changes')).toBeInTheDocument();

      confirm.mockReturnValue(true);
      await press('Sign out');
      expect(auth.completeLogout).toHaveBeenCalledTimes(1);
    });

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
