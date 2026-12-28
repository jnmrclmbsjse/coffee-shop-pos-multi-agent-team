import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  cents,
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
  let stored: DrawerSalaryEntry[];
  let list: Answer;
  let pay: (query: URLSearchParams) => Response;
  let saves: Answer[];
  let sent: { method: string; path: string; body: Record<string, unknown> }[];

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-28T02:00:00Z') });
    onPayChanged.mockReset();
    stored = [unconfirmed()];
    list = () => reply(200, stored);
    pay = () => reply(200, { netPayableCents: 300_000 });
    saves = [];
    sent = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (address: string, init: RequestInit = {}) => {
        const url = new URL(address);
        const method = init.method ?? 'GET';
        if (method === 'GET') {
          return url.pathname === '/drawer-salaries'
            ? list()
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
    vi.useRealTimers();
  });

  async function open() {
    render(<DrawerSalary onPayChanged={onPayChanged} />);
    await screen.findByRole('region', { name: 'Taken from the drawer' });
  }
  const press = (name: string | RegExp) =>
    user.click(screen.getByRole('button', { name }));
  const pressInWindow = (name: string) =>
    user.click(
      within(screen.getByRole('dialog')).getByRole('button', { name }),
    );
  /** What the server does when it saves: the entry is no longer waiting. */
  const saved = (status: number, body?: unknown, left: DrawerSalaryEntry[] = []) =>
    () => {
      stored = left;
      return reply(status, body);
    };

  it('draws nothing when there is nothing to confirm', async () => {
    stored = [];
    const { container } = render(<DrawerSalary />);
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    await Promise.resolve();
    expect(container).toBeEmptyDOMElement();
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
    const maya = screen.getByRole('group', { name: 'Maya' });
    expect(
      await within(maya).findByText('Pay for 16 to 31 Dec 2026: ₱3,000.00'),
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
      await screen.findByText('Pay for 16 to 31 Dec 2026 could not be loaded.'),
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
    expect(question).not.toHaveTextContent('has ended');
    expect(sent).toEqual([]);

    await pressInWindow('Confirm');

    const message = await screen.findByText(
      '₱500.00 counts as already paid to Maya. It is in Adjustments as an Advance.',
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

  it('checks the list again when a window closes after a lost answer', async () => {
    saves = [
      () => {
        stored = [];
        return Promise.reject(new TypeError('Failed to fetch'));
      },
    ];
    await open();
    await press(/^Confirm/);
    await pressInWindow('Confirm');
    await within(screen.getByRole('dialog')).findByRole('alert');
    await pressInWindow('Cancel');

    await waitFor(() =>
      expect(screen.queryByRole('region')).not.toBeInTheDocument(),
    );
    expect(onPayChanged).toHaveBeenCalledTimes(1);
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
          },
        ],
      }),
    ];
    await open();
    const words =
      'Maya already has an Advance near this date: ₱500.00 on 26 Dec 2026, “Cash advance”. Check that it is not the same money.';
    expect(screen.getByText(words)).toBeVisible();
    await press(/^Confirm/);
    expect(within(screen.getByRole('dialog')).getByText(words)).toBeVisible();
  });

  it('says what happens when the pay period has ended', async () => {
    stored = [unconfirmed({ businessDate: '2026-12-15' })];
    await open();
    await press(/^Confirm/);
    expect(screen.getByRole('dialog')).toHaveTextContent(
      'This pay period has ended. If Maya was already paid for it, the payslip no longer matches what was paid. To take the money off a later pay, choose Not salary here and add an Advance with a later date in Adjustments.',
    );
  });

  it('asks before Not salary takes the entry off the list', async () => {
    saves = [saved(204)];
    await open();
    await press('Not salary: ₱500.00 for Maya, 27 Dec 2026');
    const question = screen.getByRole('dialog', {
      name: 'Take ₱500.00 off this list?',
    });
    expect(question).toHaveTextContent(
      'Maya, 27 Dec 2026. Pay does not change, and the drawer entry stays as it is. You cannot bring it back to this list.',
    );
    await pressInWindow('Not salary');

    await screen.findByText('₱500.00 is off the list. Pay did not change.');
    expect(sent).toEqual([
      {
        method: 'PUT',
        path: '/drawer-salaries/entry-1/answer',
        body: { answer: 'NOT_SALARY' },
      },
    ]);
    expect(onPayChanged).not.toHaveBeenCalled();
  });

  describe('a confirmed entry that changed', () => {
    beforeEach(() => {
      stored = [changed()];
    });

    it.each([
      [
        'the amount',
        {},
        'The drawer entry changed to ₱400.00 after you confirmed ₱500.00.',
      ],
      [
        'the person',
        { staffMemberId: 'bruno', staffMemberName: 'Bruno' },
        'The drawer entry changed to ₱400.00 for Bruno after you confirmed ₱500.00 for Maya.',
      ],
      [
        'the category',
        { staffMemberId: null, staffMemberName: null, category: 'Rent' },
        'The drawer entry changed to ₱400.00 for Rent after you confirmed ₱500.00 as salary for Maya.',
      ],
      [
        'the kind of entry',
        { staffMemberId: null, staffMemberName: null, category: null },
        'The drawer entry is now ₱400.00 and no longer an expense. You confirmed ₱500.00 as salary for Maya.',
      ],
    ])('shows both amounts when staff changed %s', async (_, values, words) => {
      stored = [changed(values)];
      await open();
      expect(screen.getByText(words)).toBeVisible();
      expect(screen.getByText('1 changed after you confirmed')).toBeVisible();
      expect(
        screen.getByText(/Maya still has an Advance of ₱500\.00/),
      ).toBeVisible();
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
      await press('Keep the Advance of ₱500.00 for Maya');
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

  it('loads again when pay changed on another part of the page', async () => {
    const { rerender } = render(<DrawerSalary payVersion={0} />);
    await screen.findByText('₱500.00');
    stored = [unconfirmed({ amountCents: cents(40_000) })];
    rerender(<DrawerSalary payVersion={1} />);
    expect(await screen.findByText('₱400.00')).toBeVisible();
  });
});
