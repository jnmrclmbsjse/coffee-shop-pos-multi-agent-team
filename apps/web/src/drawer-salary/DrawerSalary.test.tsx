import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  cents,
  CompensationAdjustmentKind,
  type ChangedDrawerSalary,
  type DrawerSalaryEntry,
  type UnconfirmedDrawerSalary,
} from '@coffee-shop/shared';
import { DrawerSalary } from './DrawerSalary';

const unconfirmed = (
  values: Partial<UnconfirmedDrawerSalary> = {},
): UnconfirmedDrawerSalary => ({
  status: 'UNCONFIRMED',
  id: 'entry-1',
  businessDate: '2026-12-27',
  dayIsOpen: false,
  amountCents: cents(50_000),
  description: '',
  recordedByName: 'Bruno',
  staffMemberId: 'maya',
  staffMemberName: 'Maya',
  staffMemberIsActive: true,
  nearbyAdvances: [],
  ...values,
});

const changed = (
  values: Partial<ChangedDrawerSalary> = {},
): ChangedDrawerSalary => ({
  status: 'CHANGED',
  id: 'entry-2',
  businessDate: '2026-12-27',
  dayIsOpen: true,
  amountCents: cents(40_000),
  description: '',
  recordedByName: 'Bruno',
  staffMemberId: 'maya',
  staffMemberName: 'Maya',
  category: 'Salary',
  confirmed: { amountCents: cents(50_000), staffMemberName: 'Maya' },
  advance: {
    id: 'advance-1',
    amountCents: cents(50_000),
    staffMemberId: 'maya',
    effectiveDate: '2026-12-27',
  },
  ...values,
});

type Answer = () => Response | Promise<Response>;
const reply = (status: number, body?: unknown) =>
  new Response(body === undefined ? null : JSON.stringify(body), { status });

describe('DrawerSalary', () => {
  const user = userEvent.setup();
  const onPayChanged = vi.fn();
  const onAddRecord = vi.fn();
  let stored: DrawerSalaryEntry[];
  let list: Answer;
  let pay: (query: URLSearchParams) => Response;
  let saves: Answer[];
  /** The IDs of Maya's Advances in Adjustments. */
  let advances: string[];
  let advanceValues: Record<string, unknown>;
  let advancesAsked: string[];
  /** The daily records of the person and day that were asked for. */
  let records: Answer;
  let recordsAsked: string[];
  let waited: number;
  let sent: { method: string; path: string; body: Record<string, unknown> }[];

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-28T02:00:00Z') });
    waited = 0;
    const now = performance.now.bind(performance);
    vi.spyOn(performance, 'now').mockImplementation(() => now() + waited);
    onPayChanged.mockReset();
    onAddRecord.mockReset();
    records = () => reply(200, [{ id: 'record-1' }]);
    recordsAsked = [];
    stored = [unconfirmed()];
    list = () => reply(200, stored);
    pay = () => reply(200, { netPayableCents: 300_000 });
    saves = [];
    advances = [];
    advanceValues = {};
    advancesAsked = [];
    sent = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (address: string, init: RequestInit = {}) => {
        const url = new URL(address);
        const method = init.method ?? 'GET';
        if (method === 'GET') {
          if (url.pathname === '/drawer-salaries') return list();
          if (url.pathname === '/compensation/entries') {
            recordsAsked.push(url.search);
            return records();
          }
          if (url.pathname === '/compensation/adjustments') {
            advancesAsked.push(url.search);
          }
          return url.pathname === '/compensation/adjustments'
            ? reply(
                200,
                advances.map((id) => ({
                  id,
                  kind: CompensationAdjustmentKind.ADVANCE,
                  amountCents: 50_000,
                  description: 'From the drawer, 27 Dec',
                  ...advanceValues,
                })),
              )
            : pay(url.searchParams);
        }
        sent.push({
          method,
          path: url.pathname,
          body: init.body ? JSON.parse(String(init.body)) : {},
        });
        const next = saves.shift();
        if (!next) throw new Error('A save was not expected');
        return next();
      }),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  async function open() {
    render(<DrawerSalary onPayChanged={onPayChanged} />);
    await screen.findByRole('region', { name: 'Salary taken from the drawer' });
  }
  const press = (name: string | RegExp) =>
    user.click(screen.getByRole('button', { name }));
  const tapInWindow = (name: string) =>
    user.click(
      within(screen.getByRole('dialog')).getByRole('button', { name }),
    );
  /** A person needs a moment to read the question. */
  const pressInWindow = (name: string) => {
    waited += 500;
    return tapInWindow(name);
  };
  const lost = () => Promise.reject(new TypeError('Failed to fetch'));
  /** What the server does when it saves: the entry is no longer waiting. */
  const saved = (status: number, body?: unknown, left: DrawerSalaryEntry[] = []) =>
    () => {
      stored = left;
      return reply(status, body);
    };

  it('draws nothing when there is nothing to confirm', async () => {
    stored = [];
    const { container } = render(<DrawerSalary />);
    // One line holds the place, so the page does not jump.
    expect(container).toHaveTextContent(/^Checking the drawer…$/);
    await waitFor(() => expect(container).toBeEmptyDOMElement());
  });

  it('says so when the list cannot be loaded, and tries again', async () => {
    list = () => reply(500, {});
    render(<DrawerSalary />);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not check the money taken from the drawer.',
    );

    list = () => reply(200, stored);
    await press('Try again');
    expect(await screen.findByText('₱500.00')).toBeVisible();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it.each([
    ['its own heading', [unconfirmed()], 'Salary taken from the drawer'],
    ['the page heading when nothing waits', [], 'Compensation'],
  ])('moves the focus to %s after Try again', async (_, left, heading) => {
    list = lost;
    function Page() {
      const headingRef = useRef<HTMLHeadingElement>(null);
      return (
        <>
          <h1 ref={headingRef} tabIndex={-1}>
            Compensation
          </h1>
          <DrawerSalary pageHeadingRef={headingRef} />
        </>
      );
    }
    render(<Page />);
    await screen.findByRole('alert');
    expect(screen.queryByText(/not confirmed yet/)).toBeNull();

    list = () => reply(200, left);
    await press('Try again');
    await waitFor(() =>
      expect(screen.getByRole('heading', { name: heading })).toHaveFocus(),
    );
  });

  it('shows the entry beside the pay of that person for the period', async () => {
    const asked: string[] = [];
    pay = (query) => {
      asked.push(query.toString());
      return reply(200, { netPayableCents: 300_000 });
    };
    stored = [
      unconfirmed({ dayIsOpen: true, description: 'Half day' }),
      unconfirmed({
        id: 'entry-3',
        businessDate: '2026-12-14',
        staffMemberId: 'bruno',
        staffMemberName: 'Bruno',
        staffMemberIsActive: false,
        recordedByName: null,
      }),
    ];
    await open();

    expect(screen.getByText('2 not confirmed yet')).toBeVisible();
    expect(
      screen.getByText(
        "Confirm takes the amount off that person's pay. Until then, pay does not change.",
      ),
    ).toBeVisible();
    const maya = screen.getByRole('group', { name: 'Maya' });
    expect(
      await within(maya).findByText('Pay so far for 16 to 31 Dec 2026: ₱3,000.00'),
    ).toBeVisible();
    expect(maya).toHaveTextContent('27 Dec 2026');
    expect(maya).toHaveTextContent('recorded by Bruno');
    expect(maya).toHaveTextContent('Half day');
    expect(maya).toHaveTextContent('Day still open');
    const bruno = screen.getByRole('group', { name: 'Bruno (No longer active)' });
    expect(bruno).toHaveTextContent('Pay for 1 to 15 Dec 2026');
    expect(bruno).not.toHaveTextContent('recorded by');
    expect(asked.sort()).toEqual([
      'staffMemberId=bruno&from=2026-12-01&to=2026-12-15',
      'staffMemberId=maya&from=2026-12-16&to=2026-12-31',
    ]);
  });

  it('still lists the entry when the pay cannot be loaded', async () => {
    pay = () => reply(500, {});
    await open();
    expect(
      await screen.findByText('Pay so far for 16 to 31 Dec 2026 could not be loaded.'),
    ).toBeVisible();
    expect(screen.getByRole('button', { name: /^Confirm/ })).toBeEnabled();
  });

  it('asks once, then counts the money as an Advance', async () => {
    saves = [saved(201, { id: 'advance-1' })];
    await open();
    await screen.findByText(/₱3,000\.00/);
    await press('Confirm ₱500.00 for Maya, 27 Dec 2026');

    const question = screen.getByRole('dialog', {
      name: 'Count ₱500.00 as already paid to Maya?',
    });
    expect(question).toHaveTextContent(
      'The pay for 16 to 31 Dec 2026 goes down by ₱500.00, from ₱3,000.00 to ₱2,500.00.',
    );
    expect(question).toHaveTextContent(
      'Taken on 27 Dec 2026, recorded by Bruno.',
    );
    expect(question).toHaveTextContent(
      'If Maya has no daily record for 27 Dec 2026, the form to add it opens next.',
    );
    expect(question).not.toHaveTextContent('has ended');
    expect(question).not.toHaveTextContent('still open');
    expect(question).not.toHaveTextContent('more than the pay');
    expect(sent).toEqual([]);

    await pressInWindow('Confirm');

    const message = await screen.findByText(
      '₱500.00 counts as already paid to Maya. It is in Adjustments as an Advance, dated 27 Dec 2026.',
    );
    expect(message).toHaveFocus();
    expect(sent).toEqual([
      {
        method: 'POST',
        path: '/drawer-salaries/entry-1/confirm',
        body: { clientGeneratedId: expect.stringMatching(/^[0-9a-f-]{36}$/) },
      },
    ]);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByRole('button', { name: /^Confirm/ })).toBeNull();
    expect(onPayChanged).toHaveBeenCalledTimes(1);
  });

  it('sends the same ID again after a lost answer', async () => {
    saves = [
      () => Promise.reject(new TypeError('Failed to fetch')),
      () => reply(502),
      saved(201, { id: 'advance-1' }),
    ];
    await open();
    await press(/^Confirm/);
    await pressInWindow('Confirm');
    expect(
      await within(screen.getByRole('dialog')).findByRole('alert'),
    ).toHaveTextContent(
      'No answer from the server. Try again. The money is never counted twice.',
    );
    await pressInWindow('Confirm');
    await waitFor(() => expect(sent).toHaveLength(2));
    // Closing the window does not forget the ID.
    await pressInWindow('Cancel');
    await press(/^Confirm/);
    await pressInWindow('Confirm');

    await screen.findByText(/counts as already paid/);
    expect(new Set(sent.map(({ body }) => body.clientGeneratedId)).size).toBe(1);
  });

  it('ignores the second tap of a double tap on the row', async () => {
    saves = [saved(201, { id: 'advance-1' })];
    await open();
    await press(/^Confirm/);
    await tapInWindow('Confirm');
    expect(sent).toEqual([]);

    await pressInWindow('Confirm');
    await screen.findByText(/counts as already paid/);
    expect(sent).toHaveLength(1);
  });

  describe('when the window closes after a lost answer', () => {
    async function loseAnswer(button = 'Confirm') {
      await press(new RegExp(`^${button}`));
      await pressInWindow(button);
      await within(screen.getByRole('dialog')).findByRole('alert');
      await pressInWindow('Cancel');
    }
    const savedButLost = (left: DrawerSalaryEntry[] = []) => () => {
      stored = left;
      return lost();
    };

    it('says that the entry is gone when it was saved', async () => {
      saves = [savedButLost()];
      await open();
      await loseAnswer();
      expect(
        await screen.findByText(
          '₱500.00 for Maya is no longer waiting. Check Adjustments to see if it was saved.',
        ),
      ).toHaveFocus();
      expect(onPayChanged).toHaveBeenCalledTimes(1);
    });

    it('says only that the entry still waits, because the save can land later', async () => {
      saves = [lost];
      await open();
      await loseAnswer();
      expect(
        await screen.findByText('₱500.00 for Maya is still waiting. Try again.'),
      ).toHaveFocus();
      expect(screen.getByRole('button', { name: /^Confirm/ })).toBeVisible();
    });

    it('says that it could not check, and answers after Try again', async () => {
      saves = [lost];
      await open();
      list = lost;
      await loseAnswer();
      const alert = await screen.findByRole('alert');
      expect(alert).toHaveTextContent(
        'Could not check if ₱500.00 for Maya was saved. Try again.',
      );
      expect(alert).toHaveFocus();

      list = () => reply(200, []);
      await press('Try again');
      expect(
        await screen.findByText(/^₱500\.00 for Maya is no longer waiting\./),
      ).toHaveFocus();
    });

    it('does not promise a saved Advance after Not salary', async () => {
      saves = [savedButLost()];
      await open();
      await loseAnswer('Not salary');
      expect(
        await screen.findByText(
          '₱500.00 for Maya is no longer waiting. Check Adjustments for an Advance dated 27 Dec 2026. If there is none, it was not taken off the pay.',
        ),
      ).toHaveFocus();
      expect(onPayChanged).not.toHaveBeenCalled();
    });

    it.each([
      [
        'and the new amount waits',
        [unconfirmed({ id: 'entry-2', amountCents: cents(40_000) })],
        [],
        'The Advance of ₱500.00 for Maya is cancelled. ₱400.00 is waiting below.',
      ],
      [
        'and nothing waits',
        [],
        ['another'],
        'The Advance of ₱500.00 for Maya is cancelled.',
      ],
      // Another owner chose Keep at the same time.
      [
        'only when it is gone',
        [],
        ['advance-1'],
        'The changed entry for Maya is no longer waiting. Check Adjustments to see if the Advance is still there.',
      ],
    ])('says that the Advance is cancelled, %s', async (_, left, there, words) => {
      stored = [changed()];
      saves = [savedButLost(left)];
      await open();
      await press(/^Cancel the Advance/);
      await pressInWindow('Cancel the Advance');
      await within(screen.getByRole('dialog')).findByRole('alert');
      advances = there;
      await pressInWindow('Go back');
      expect(await screen.findByText(words)).toHaveFocus();
    });

    it('uses a new ID when the entry comes back later', async () => {
      saves = [savedButLost(), saved(201, { id: 'advance-2' })];
      const { rerender } = render(<DrawerSalary payVersion={0} />);
      await screen.findByText('₱500.00');
      await loseAnswer();
      await screen.findByText(/no longer waiting/);

      // The owner cancelled the Advance in Adjustments.
      stored = [unconfirmed()];
      rerender(<DrawerSalary payVersion={1} />);
      await screen.findByText('₱500.00');
      await press(/^Confirm/);
      await pressInWindow('Confirm');
      await screen.findByText(/counts as already paid/);
      expect(sent[0]!.body.clientGeneratedId).not.toBe(
        sent[1]!.body.clientGeneratedId,
      );
    });
  });

  describe('while the list loads after another answer', () => {
    let finishLoad: (left: DrawerSalaryEntry[]) => void;

    /** Confirms the first entry, then opens the second before the list is back. */
    async function openSecondWhileLoading() {
      stored = [
        unconfirmed(),
        unconfirmed({ id: 'entry-3', amountCents: cents(20_000) }),
      ];
      await open();
      saves.unshift(() => {
        list = () =>
          new Promise((resolve) => {
            finishLoad = (left) => resolve(reply(200, left));
          });
        return reply(201, { id: 'advance-1' });
      });
      await press(/^Confirm ₱500/);
      await pressInWindow('Confirm');
      await screen.findByText(/counts as already paid/);
      await press(/^Confirm ₱200/);
    }

    it('keeps the window open when its entry is gone', async () => {
      await openSecondWhileLoading();
      await act(async () => finishLoad([]));
      expect(
        screen.getByRole('dialog', {
          name: 'Count ₱200.00 as already paid to Maya?',
        }),
      ).toBeVisible();
      await pressInWindow('Cancel');
      expect(screen.queryByRole('region')).toBeNull();
    });

    it('keeps the ID of a save that has no answer yet', async () => {
      let loseSecond = () => {};
      saves = [
        () =>
          new Promise((_, reject) => {
            loseSecond = () => reject(new TypeError('Failed to fetch'));
          }),
        saved(201, { id: 'advance-2' }),
      ];
      await openSecondWhileLoading();
      await pressInWindow('Confirm');
      await act(async () => finishLoad([]));
      await act(async () => loseSecond());
      await within(screen.getByRole('dialog')).findByRole('alert');
      list = () => reply(200, []);
      await pressInWindow('Confirm');
      await screen.findByText(/₱200\.00 counts as already paid/);
      const ids = sent
        .filter(({ path }) => path.includes('entry-3'))
        .map(({ body }) => body.clientGeneratedId);
      expect(ids).toHaveLength(2);
      expect(ids[0]).toBe(ids[1]);
    });
  });

  it('never shows an old sum when the list cannot be loaded after a save', async () => {
    stored = [
      unconfirmed(),
      unconfirmed({ id: 'entry-3', amountCents: cents(20_000) }),
    ];
    saves = [
      () => {
        list = lost;
        return reply(201, { id: 'advance-1' });
      },
    ];
    await open();
    await screen.findByText(/₱3,000\.00/);
    await press(/^Confirm ₱500/);
    await pressInWindow('Confirm');

    await screen.findByText(/counts as already paid/);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not check the money taken from the drawer.',
    );
    expect(screen.queryByRole('button', { name: /^Confirm ₱500/ })).toBeNull();
    expect(
      screen.getByText('Pay so far for 16 to 31 Dec 2026 could not be loaded.'),
    ).toBeVisible();
    await press(/^Confirm ₱200/);
    expect(screen.getByRole('dialog')).toHaveTextContent(
      'The pay for 16 to 31 Dec 2026 goes down by ₱200.00.',
    );
    await pressInWindow('Cancel');

    list = () => reply(200, [stored[1]]);
    pay = () => reply(200, { netPayableCents: 250_000 });
    await press('Try again');
    expect(await screen.findByText(/₱2,500\.00/)).toBeVisible();
  });

  it('shows the new entry when staff corrected it in the meantime', async () => {
    saves = [
      saved(
        409,
        { reason: 'DRAWER_ENTRY_CHANGED', message: 'Not saved. Staff corrected this entry. Check the new one.' },
        [unconfirmed({ id: 'entry-9', amountCents: cents(40_000) })],
      ),
      saved(201, { id: 'advance-1' }),
    ];
    await open();
    await press(/^Confirm/);
    await pressInWindow('Confirm');

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Not saved. Staff corrected this entry. Check the new one.',
    );
    await press('Confirm ₱400.00 for Maya, 27 Dec 2026');
    await pressInWindow('Confirm');
    await screen.findByText(/₱400\.00 counts as already paid/);
    expect(sent[1]!.path).toBe('/drawer-salaries/entry-9/confirm');
  });

  it('uses a new ID after an Advance was cancelled elsewhere', async () => {
    saves = [
      () =>
        reply(409, {
          reason: 'SAVED_ENTRY_REMOVED',
          message: 'This entry was already saved, and it was removed.',
        }),
      saved(201, { id: 'advance-2' }),
    ];
    await open();
    await press(/^Confirm/);
    await pressInWindow('Confirm');
    await screen.findByRole('alert');
    await press(/^Confirm/);
    await pressInWindow('Confirm');
    await screen.findByText(/counts as already paid/);
    expect(sent[0]!.body.clientGeneratedId).not.toBe(
      sent[1]!.body.clientGeneratedId,
    );
  });

  it('warns about an Advance near that date', async () => {
    stored = [
      unconfirmed({
        nearbyAdvances: [
          {
            id: 'advance-0',
            effectiveDate: '2026-12-26',
            amountCents: cents(50_000),
            description: 'Cash advance',
            fromDrawer: false,
          },
        ],
      }),
    ];
    await open();
    const words =
      'Maya already has an Advance near this date: ₱500.00 on 26 Dec 2026, “Cash advance”. If it is the same money, choose Not salary.';
    expect(screen.getByText(words)).toBeVisible();
    await press(/^Confirm/);
    expect(within(screen.getByRole('dialog')).getByText(words)).toBeVisible();
  });

  it('warns about an Advance from the drawer only when the amount is the same', async () => {
    const fromDrawer = (id: string, amount: number) => ({
      id,
      effectiveDate: '2026-12-26',
      amountCents: cents(amount),
      description: `From the drawer, ${id}`,
      fromDrawer: true,
    });
    stored = [
      unconfirmed({ nearbyAdvances: [fromDrawer('other', 30_000)] }),
      unconfirmed({
        id: 'entry-3',
        nearbyAdvances: [fromDrawer('other', 30_000), fromDrawer('same', 50_000)],
      }),
    ];
    await open();
    expect(screen.getByText(/near this date/)).toHaveTextContent(
      'Maya already has an Advance near this date: ₱500.00 on 26 Dec 2026, “From the drawer, same”.',
    );
  });

  it.each([
    [0, 'the ₱500.00 is'],
    [30_000, '₱200.00 of it is'],
    [-10_000, 'the ₱500.00 is'],
  ])('says what is lost when pay of %i goes below zero', async (net, lostPart) => {
    pay = () => reply(200, { netPayableCents: net });
    await open();
    await screen.findByText(/^Pay so far .*₱\d/);
    await press(/^Confirm/);
    expect(screen.getByRole('dialog')).toHaveTextContent(
      `This is more than the pay left for this period. If no more pay is added, ${lostPart} not taken from a later period.`,
    );
  });

  it('says that staff can still change an entry of the open day', async () => {
    stored = [unconfirmed({ dayIsOpen: true, recordedByName: null })];
    await open();
    await press(/^Confirm/);
    expect(screen.getByRole('dialog')).toHaveTextContent(
      'Taken on 27 Dec 2026. The day is still open, so staff can still change this entry.',
    );
  });

  it('says what to do when the pay period has ended', async () => {
    stored = [unconfirmed({ businessDate: '2026-12-15' })];
    await open();
    expect(
      await screen.findByText('Pay for 1 to 15 Dec 2026: ₱3,000.00'),
    ).toBeVisible();
    await press(/^Confirm/);
    expect(screen.getByRole('dialog')).toHaveTextContent(
      'This pay period has ended. If you have not paid Maya for it yet, choose Confirm. If you have, do not confirm. First add an Advance with a later date in Adjustments, then choose Not salary here.',
    );
  });

  it('asks before Not salary takes the entry off the list', async () => {
    saves = [saved(204)];
    await open();
    await press('Not salary: ₱500.00 for Maya, 27 Dec 2026');
    const question = screen.getByRole('dialog', {
      name: 'Not salary: ₱500.00 for Maya?',
    });
    expect(question).toHaveTextContent(
      "27 Dec 2026. The ₱500.00 will not be taken off Maya's pay. You cannot bring it back to this list. If it was salary after all, add an Advance in Adjustments.",
    );
    expect(
      within(question).getByRole('button', { name: 'Not salary' }),
    ).not.toHaveClass('is-primary');
    await pressInWindow('Not salary');

    expect(
      await screen.findByText(
        '₱500.00 for Maya is off the list. It was not taken off the pay.',
      ),
    ).toHaveFocus();
    expect(sent).toEqual([
      {
        method: 'PUT',
        path: '/drawer-salaries/entry-1/answer',
        body: { answer: 'NOT_SALARY' },
      },
    ]);
    expect(onPayChanged).not.toHaveBeenCalled();
  });

  it('shows five entries, and all of them when asked', async () => {
    stored = [
      ...Array.from({ length: 11 }, (_, index) =>
        unconfirmed({ id: `entry-${index}`, amountCents: cents(1_000 + index) }),
      ),
      changed({ id: 'changed-1' }),
    ];
    await open();
    expect(screen.getByText('11 not confirmed yet')).toBeVisible();
    expect(screen.getAllByRole('listitem')).toHaveLength(5);
    // A changed entry is never the hidden one.
    expect(screen.getByRole('button', { name: /^Keep/ })).toBeVisible();

    // The words change, so an open or closed state would say it twice.
    expect(
      screen.getByRole('button', { name: 'Show all 12' }),
    ).not.toHaveAttribute('aria-expanded');
    await press('Show all 12');
    expect(screen.getAllByRole('listitem')).toHaveLength(12);
    await press('Show fewer');
    expect(screen.getAllByRole('listitem')).toHaveLength(5);
  });

  describe('a confirmed entry that changed', () => {
    beforeEach(() => {
      stored = [changed()];
    });

    it.each([
      [
        'the amount',
        {},
        'Maya: the drawer entry changed to ₱400.00 after you confirmed ₱500.00.',
        'Pay still counts ₱500.00. To count ₱400.00, cancel the Advance, then confirm the new amount.',
      ],
      [
        'the person',
        { staffMemberId: 'bruno', staffMemberName: 'Bruno' },
        'Maya: the drawer entry changed to ₱400.00 for Bruno after you confirmed ₱500.00.',
        'Pay still counts ₱500.00 for Maya. To count ₱400.00 for Bruno, cancel the Advance, then confirm the new amount.',
      ],
      [
        'the category',
        { staffMemberId: null, staffMemberName: null, category: 'Rent' },
        'Maya: the drawer entry changed to ₱400.00 for Rent after you confirmed ₱500.00.',
        'Pay still counts ₱500.00. If it was not salary, cancel the Advance.',
      ],
      [
        'the kind of entry',
        { staffMemberId: null, staffMemberName: null, category: null },
        'Maya: the drawer entry changed to ₱400.00 and is no longer an expense after you confirmed ₱500.00.',
        'Pay still counts ₱500.00. If it was not salary, cancel the Advance.',
      ],
      [
        'the amount back, after the owner edited the Advance',
        {
          amountCents: cents(50_000),
          advance: { ...changed().advance, amountCents: cents(45_000) },
        },
        'Maya: the drawer entry changed to ₱500.00, but the Advance is ₱450.00.',
        'Pay still counts ₱450.00. To count ₱500.00, cancel the Advance, then confirm the new amount.',
      ],
      [
        'only the person',
        {
          amountCents: cents(50_000),
          staffMemberId: 'bruno',
          staffMemberName: 'Bruno',
        },
        'Maya: the drawer entry changed to ₱500.00 for Bruno, but the Advance is ₱500.00 for Maya.',
        'Pay still counts ₱500.00 for Maya. To count ₱500.00 for Bruno, cancel the Advance, then confirm the new amount.',
      ],
    ])('shows both amounts when staff changed %s', async (_, values, words, advice) => {
      stored = [changed(values)];
      await open();
      expect(screen.getByText(words)).toBeVisible();
      expect(screen.getByText('1 changed after you confirmed')).toBeVisible();
      expect(screen.getByText(advice)).toBeVisible();
      expect(screen.queryByRole('button', { name: /^Confirm/ })).toBeNull();
    });

    it('cancels the Advance and offers the new amount', async () => {
      saves = [
        saved(200, undefined, [
          unconfirmed({ id: 'entry-2', amountCents: cents(40_000) }),
        ]),
      ];
      await open();
      await press('Cancel the Advance of ₱500.00 for Maya');
      expect(
        screen.getByRole('dialog', { name: 'Cancel the Advance of ₱500.00?' }),
      ).toHaveTextContent(
        'The pay of Maya for 16 to 31 Dec 2026 goes up by ₱500.00. The drawer entry comes back to this list with ₱400.00 for Maya, so you can confirm it.',
      );
      await pressInWindow('Cancel the Advance');

      expect(
        await screen.findByRole('button', {
          name: 'Confirm ₱400.00 for Maya, 27 Dec 2026',
        }),
      ).toBeVisible();
      expect(sent).toEqual([
        {
          method: 'DELETE',
          path: '/compensation/adjustments/advance-1',
          body: {},
        },
      ]);
      expect(onPayChanged).toHaveBeenCalledTimes(1);
    });

    it('takes an Advance that is already gone as cancelled', async () => {
      saves = [saved(404, { message: 'Compensation adjustment not found' })];
      await open();
      await press(/^Cancel the Advance/);
      await pressInWindow('Cancel the Advance');
      expect(
        await screen.findByText('The Advance of ₱500.00 for Maya is cancelled.'),
      ).toHaveFocus();
    });

    it('keeps the Advance when the owner says so', async () => {
      saves = [saved(204)];
      await open();
      await press('Keep ₱500.00, the Advance for Maya');
      await pressInWindow('Keep ₱500.00');
      await screen.findByText(
        'The Advance of ₱500.00 for Maya stays. Pay did not change.',
      );
      expect(sent[0]).toEqual({
        method: 'PUT',
        path: '/drawer-salaries/entry-2/answer',
        body: { answer: 'KEEP_ADVANCE' },
      });
      expect(onPayChanged).not.toHaveBeenCalled();
    });
  });

  describe('the daily record of that day', () => {
    const MISSING =
      'Maya has no daily record for 27 Dec 2026. If Maya worked that day, add it so the pay counts.';
    const EXISTS = 'Maya already has a daily record for 27 Dec 2026.';
    const page = (values: Parameters<typeof DrawerSalary>[0] = {}) => (
      <DrawerSalary onAddRecord={onAddRecord} tab="records" {...values} />
    );
    async function confirm(button: string | RegExp = /^Confirm/) {
      await screen.findByRole('region');
      await press(button);
      await pressInWindow('Confirm');
    }
    /** Holds the answer about the daily record until it is given. */
    function holdRecords() {
      let give!: (found: unknown[]) => void;
      records = () =>
        new Promise((resolve) => {
          give = (found) => resolve(reply(200, found));
        });
      return (found: unknown[]) => act(async () => give(found));
    }

    it('opens the form when there is none, and offers it again', async () => {
      const entry = unconfirmed();
      saves = [saved(201, { id: 'advance-1' })];
      records = () => reply(200, []);
      render(page());
      await confirm();

      await waitFor(() => expect(onAddRecord).toHaveBeenCalledWith(entry));
      expect(onAddRecord).toHaveBeenCalledTimes(1);
      expect(recordsAsked).toEqual([
        '?staffMemberId=maya&from=2026-12-27&to=2026-12-27',
      ]);
      expect(screen.getByText(/^₱500\.00 counts as already paid/)).toBeVisible();
      expect(screen.getByText(MISSING)).toBeVisible();

      await press('Add daily record for Maya, 27 Dec 2026');
      expect(onAddRecord).toHaveBeenCalledTimes(2);
      expect(onAddRecord).toHaveBeenLastCalledWith(entry);
    });

    it('opens nothing when the day has one', async () => {
      saves = [saved(201, { id: 'advance-1' })];
      render(page());
      await confirm();
      expect(await screen.findByText(EXISTS)).toBeVisible();
      expect(screen.queryByText(MISSING)).toBeNull();
      expect(screen.queryByRole('button')).toBeNull();
      expect(onAddRecord).not.toHaveBeenCalled();
    });

    it('claims nothing when it could not check', async () => {
      saves = [saved(201, { id: 'advance-1' })];
      records = lost;
      render(page());
      await confirm();
      expect(
        await screen.findByText(
          'Could not check if Maya has a daily record for 27 Dec 2026. Look in Daily records for that date. If there is none and Maya worked that day, add it.',
        ),
      ).toBeVisible();
      expect(screen.queryByText(MISSING)).toBeNull();
      expect(screen.queryByText(EXISTS)).toBeNull();
      expect(onAddRecord).not.toHaveBeenCalled();
      await press('Add daily record for Maya, 27 Dec 2026');
      expect(onAddRecord).toHaveBeenCalledTimes(1);
    });

    it.each(['a refusal', 'a lost answer'])(
      'does not look for a record after %s',
      async (what) => {
        saves = [
          what === 'a refusal' ? () => reply(409, { message: 'No.' }) : lost,
        ];
        records = () => reply(200, []);
        render(page());
        await confirm();
        await screen.findByRole('alert');
        expect(recordsAsked).toEqual([]);
        expect(onAddRecord).not.toHaveBeenCalled();
      },
    );

    it('opens the form when a lost answer turns out to be saved', async () => {
      saves = [
        () => {
          stored = [];
          advances = ['advance-1'];
          return lost();
        },
      ];
      records = () => reply(200, []);
      render(page());
      await confirm();
      await within(screen.getByRole('dialog')).findByRole('alert');
      await pressInWindow('Cancel');

      await waitFor(() => expect(onAddRecord).toHaveBeenCalledTimes(1));
      expect(screen.getByText(/^₱500\.00 counts as already paid/)).toBeVisible();
      expect(screen.getByText(MISSING)).toBeVisible();
      expect(advancesAsked).toEqual([
        '?staffMemberId=maya&from=2026-12-27&to=2026-12-27',
      ]);
    });

    /** The save arrives, its answer is lost, and the owner closes the window. */
    async function loseConfirm(
      button: string | RegExp = /^Confirm/,
      left: DrawerSalaryEntry[] = [],
    ) {
      saves.push(() => {
        stored = left;
        return lost();
      });
      await confirm(button);
      await within(screen.getByRole('dialog')).findByRole('alert');
      await pressInWindow('Cancel');
    }

    it.each([
      ['amount', { amountCents: 40_000 }],
      ['kind', { kind: CompensationAdjustmentKind.BONUS }],
      ['description', { description: 'Cash advance' }],
    ])('does not take one with another %s for the Advance', async (_, values) => {
      advances = ['advance-1'];
      advanceValues = values;
      render(page());
      await loseConfirm();
      expect(await screen.findByText(/is no longer waiting/)).toBeVisible();
      expect(screen.queryByText(/counts as already paid/)).toBeNull();
      expect(recordsAsked).toEqual([]);
    });

    it.each(['answered', 'lost too'])(
      'does not take the Advance of a twin entry for its own (%s)',
      async (first) => {
        // Both were loaded before there was an Advance.
        const twin = unconfirmed({ id: 'entry-3', recordedByName: 'Ana' });
        stored = [unconfirmed(), twin];
        advances = ['advance-1'];
        render(page());
        await screen.findByRole('region');
        const [one] = screen.getAllByRole('button', { name: /^Confirm/ });
        const press = () => user.click(one!);
        await press();
        saves = [
          first === 'answered'
            ? saved(201, { id: 'advance-1' }, [twin])
            : () => {
                stored = [twin];
                return lost();
              },
        ];
        await pressInWindow('Confirm');
        if (first === 'lost too') {
          await within(screen.getByRole('dialog')).findByRole('alert');
          await pressInWindow('Cancel');
        }
        await screen.findByText(/counts as already paid/);
        await screen.findByText(EXISTS);
        // Somebody said Not salary to the twin at the same time.
        await loseConfirm();
        expect(await screen.findByText(/is no longer waiting/)).toBeVisible();
      },
    );

    it('reminds when a save that was waiting arrives later', async () => {
      saves = [lost];
      records = () => reply(200, []);
      const { rerender } = render(page({ payVersion: 0 }));
      await confirm();
      await within(screen.getByRole('dialog')).findByRole('alert');
      await pressInWindow('Cancel');
      const waits = await screen.findByText(/is still waiting/);
      expect(waits).toHaveFocus();

      // Another look with the same answer does not take the focus again.
      act(() => waits.blur());
      rerender(page({ payVersion: 1 }));
      await act(async () => {});
      expect(waits).toBeVisible();
      expect(waits).not.toHaveFocus();

      stored = [];
      advances = ['advance-1'];
      rerender(page({ payVersion: 2 }));
      expect(await screen.findByText(MISSING)).toBeVisible();
      expect(screen.getByText(/^₱500\.00 counts as already paid/)).toBeVisible();
      // The question was long ago.
      expect(onAddRecord).not.toHaveBeenCalled();
    });

    it('only reminds when the list could be read again much later', async () => {
      list = () => (saves.length > 0 ? reply(200, stored) : lost());
      saves = [
        () => {
          stored = [];
          return lost();
        },
      ];
      advances = ['advance-1'];
      records = () => reply(200, []);
      const { rerender } = render(page({ payVersion: 0 }));
      await confirm();
      await within(screen.getByRole('dialog')).findByRole('alert');
      await pressInWindow('Cancel');
      await screen.findByText(/^Could not check if ₱500/);

      list = () => reply(200, stored);
      rerender(page({ payVersion: 1 }));
      expect(await screen.findByText(MISSING)).toBeVisible();
      expect(onAddRecord).not.toHaveBeenCalled();
    });

    it('opens the form when only the list cannot be read after Confirm', async () => {
      saves = [
        () => {
          list = lost;
          return reply(201, { id: 'advance-1' });
        },
      ];
      const give = holdRecords();
      render(page());
      await confirm();
      await screen.findByText('Could not check the money taken from the drawer.');
      await give([]);
      await waitFor(() => expect(onAddRecord).toHaveBeenCalledTimes(1));
    });

    it('finds the Advance again when a newer load replaced the first look', async () => {
      advances = ['advance-1'];
      const { rerender } = render(page({ payVersion: 0 }));
      await screen.findByRole('region');
      const answer = globalThis.fetch;
      const answers: (() => void)[] = [];
      vi.stubGlobal(
        'fetch',
        vi.fn(async (address: string, init?: RequestInit) => {
          if (address.includes('/compensation/adjustments')) {
            await new Promise<void>((resolve) => answers.push(resolve));
          }
          return answer(address, init);
        }),
      );
      await loseConfirm();
      await waitFor(() => expect(answers).toHaveLength(1));
      let giveList!: () => void;
      list = () =>
        new Promise((resolve) => {
          giveList = () => resolve(reply(200, stored));
        });
      rerender(page({ payVersion: 1 }));
      await act(async () => answers[0]!());
      await act(async () => giveList());
      await waitFor(() => expect(answers).toHaveLength(2));
      await act(async () => answers[1]!());
      expect(await screen.findByText(/counts as already paid/)).toBeVisible();
    });

    it('forgets a waiting save when another question is asked', async () => {
      saves = [lost];
      const { rerender } = render(page({ payVersion: 0 }));
      await confirm();
      await within(screen.getByRole('dialog')).findByRole('alert');
      await pressInWindow('Cancel');
      await screen.findByText(/is still waiting/);
      await press(/^Not salary/);
      stored = [];
      advances = ['advance-1'];
      rerender(page({ payVersion: 1 }));
      await act(async () => {});
      await pressInWindow('Cancel');
      expect(screen.queryByText(/counts as already paid/)).toBeNull();
      expect(recordsAsked).toEqual([]);
    });

    it.each([
      ['was added', [{ id: 'record-1' }], 0],
      ['is missing', [], 1],
    ])('lets the newest check decide: the record %s', async (_, newest, forms) => {
      saves = [saved(201, { id: 'advance-1' })];
      const giveFirst = holdRecords();
      const { rerender } = render(page({ payVersion: 0 }));
      await confirm();
      await screen.findByText(/Checking the daily record of Maya/);
      records = () => reply(200, newest);
      rerender(page({ payVersion: 1 }));
      await screen.findByText(newest.length ? EXISTS : MISSING);
      await giveFirst(newest.length ? [] : [{ id: 'record-1' }]);
      expect(screen.getByText(newest.length ? EXISTS : MISSING)).toBeVisible();
      expect(onAddRecord).toHaveBeenCalledTimes(forms);
    });

    it('keeps the reminder of one person when another has a record that day', async () => {
      const second = unconfirmed({
        id: 'entry-3',
        staffMemberId: 'bruno',
        staffMemberName: 'Bruno',
      });
      stored = [unconfirmed(), second];
      saves = [
        saved(201, { id: 'advance-1' }, [second]),
        saved(201, { id: 'advance-2' }),
      ];
      records = () => reply(200, []);
      render(page());
      await confirm('Confirm ₱500.00 for Maya, 27 Dec 2026');
      await screen.findByText(MISSING);
      records = () => reply(200, [{ id: 'record-1' }]);
      await confirm('Confirm ₱500.00 for Bruno, 27 Dec 2026');
      await screen.findByText('Bruno already has a daily record for 27 Dec 2026.');
      expect(screen.getByText(MISSING)).toBeVisible();
    });

    it('takes a reminder away with Not needed, and saves nothing', async () => {
      saves = [saved(201, { id: 'advance-1' })];
      records = () => reply(200, []);
      const { rerender } = render(page({ payVersion: 0 }));
      await confirm();
      await screen.findByText(MISSING);
      await press('Not needed: daily record for Maya, 27 Dec 2026');
      expect(screen.queryByText(MISSING)).toBeNull();
      expect(
        screen.getByRole('heading', { name: 'Salary taken from the drawer' }),
      ).toHaveFocus();
      expect(sent).toHaveLength(1);
      rerender(page({ payVersion: 1 }));
      await act(async () => {});
      expect(screen.queryByText(MISSING)).toBeNull();
    });

    it('claims nothing when the Advance is deleted, and asks again after Confirm', async () => {
      saves = [
        lost,
        saved(201, { id: 'advance-1' }),
        saved(201, { id: 'advance-2' }),
      ];
      records = () => reply(200, []);
      const { rerender } = render(page({ payVersion: 0 }));
      await confirm();
      await within(screen.getByRole('dialog')).findByRole('alert');
      await pressInWindow('Confirm');
      await waitFor(() => expect(onAddRecord).toHaveBeenCalledTimes(1));

      stored = [unconfirmed()];
      rerender(page({ payVersion: 1 }));
      await screen.findByRole('button', { name: /^Confirm/ });
      expect(screen.queryByText(/counts as already paid/)).toBeNull();
      expect(screen.queryByText(MISSING)).toBeNull();

      await confirm();
      await waitFor(() => expect(onAddRecord).toHaveBeenCalledTimes(2));
    });

    it('does not take an Advance from before for a saved one', async () => {
      const earlier = {
        id: 'advance-1',
        effectiveDate: '2026-12-27',
        amountCents: cents(50_000),
        description: 'From the drawer, 27 Dec',
        fromDrawer: true,
      };
      stored = [unconfirmed({ nearbyAdvances: [earlier] })];
      advances = ['advance-1'];
      saves = [
        () => {
          stored = [];
          return lost();
        },
      ];
      render(page());
      await confirm();
      await within(screen.getByRole('dialog')).findByRole('alert');
      await pressInWindow('Cancel');
      expect(await screen.findByText(/is no longer waiting/)).toBeVisible();
      expect(recordsAsked).toEqual([]);
    });

    it('does not open the form after a change of tab, but reminds', async () => {
      saves = [saved(201, { id: 'advance-1' })];
      const give = holdRecords();
      const { rerender } = render(page());
      await confirm();
      await screen.findByText(/Checking the daily record of Maya/);
      rerender(page({ tab: 'payslips' }));
      await give([]);
      expect(screen.getByText(MISSING)).toBeVisible();
      expect(onAddRecord).not.toHaveBeenCalled();
    });

    it('does not open the form after the page was left', async () => {
      saves = [saved(201, { id: 'advance-1' })];
      const give = holdRecords();
      const { unmount } = render(page());
      await confirm();
      await screen.findByText(/Checking the daily record of Maya/);
      unmount();
      await give([]);
      expect(onAddRecord).not.toHaveBeenCalled();
    });

    it('does not open the form over the next question, and keeps the reminder', async () => {
      const second = unconfirmed({
        id: 'entry-3',
        staffMemberId: 'bruno',
        staffMemberName: 'Bruno',
      });
      stored = [unconfirmed(), second];
      saves = [saved(201, { id: 'advance-1' }, [second])];
      const give = holdRecords();
      render(page());
      await confirm('Confirm ₱500.00 for Maya, 27 Dec 2026');
      await screen.findByText(/Checking the daily record of Maya/);
      await press('Confirm ₱500.00 for Bruno, 27 Dec 2026');
      await give([]);
      expect(onAddRecord).not.toHaveBeenCalled();
      await pressInWindow('Cancel');
      expect(screen.getByText(MISSING)).toBeVisible();
    });

    it('finds the record for the second entry of one day', async () => {
      const second = unconfirmed({ id: 'entry-3', amountCents: cents(20_000) });
      stored = [unconfirmed(), second];
      saves = [
        saved(201, { id: 'advance-1' }, [second]),
        saved(201, { id: 'advance-2' }),
      ];
      records = () => reply(200, []);
      render(page());
      await confirm(/^Confirm ₱500/);
      await screen.findByText(MISSING);
      records = () => reply(200, [{ id: 'record-1' }]);
      await confirm(/^Confirm ₱200/);
      expect(await screen.findByText(EXISTS)).toBeVisible();
      expect(screen.queryByText(MISSING)).toBeNull();
      expect(onAddRecord).toHaveBeenCalledTimes(1);
    });

    it.each([
      ['goes away when it was added', () => reply(200, [{ id: 'record-1' }]), null],
      ['stays while it is missing', () => reply(200, []), MISSING],
      ['stays when that is not known', () => reply(500, {}), MISSING],
    ])('looks again when pay changed: the reminder %s', async (_, now, words) => {
      saves = [saved(201, { id: 'advance-1' })];
      records = () => reply(200, []);
      const { rerender } = render(page({ payVersion: 0 }));
      await confirm();
      await screen.findByText(MISSING);
      records = now;
      rerender(page({ payVersion: 1 }));
      await waitFor(() => expect(recordsAsked).toHaveLength(2));
      if (words) {
        await act(async () => {});
        expect(screen.getByText(words)).toBeVisible();
        expect(
          screen.getByRole('button', { name: /^Add daily record/ }),
        ).toBeVisible();
      } else {
        await waitFor(() => expect(screen.queryByText(MISSING)).toBeNull());
        expect(screen.getByText(/counts as already paid/)).toBeVisible();
      }
      expect(onAddRecord).toHaveBeenCalledTimes(1);
    });

    it('reminds when the record of that day is deleted later', async () => {
      saves = [saved(201, { id: 'advance-1' })];
      const { rerender } = render(page({ payVersion: 0 }));
      await confirm();
      await screen.findByText(EXISTS);
      rerender(page({ payVersion: 1 }));
      await waitFor(() => expect(recordsAsked).toHaveLength(2));
      expect(screen.getByText(EXISTS)).toBeVisible();

      records = () => reply(200, []);
      rerender(page({ payVersion: 2 }));
      expect(await screen.findByText(MISSING)).toBeVisible();
      expect(onAddRecord).not.toHaveBeenCalled();
    });
  });

  it('loads again when pay changed on another part of the page', async () => {
    const { rerender } = render(<DrawerSalary payVersion={0} />);
    await screen.findByText('₱500.00');
    stored = [unconfirmed({ amountCents: cents(40_000) })];
    rerender(<DrawerSalary payVersion={1} />);
    expect(await screen.findByText('₱400.00')).toBeVisible();
  });
});
