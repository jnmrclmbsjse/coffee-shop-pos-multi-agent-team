import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import {
  CashMovementKind,
  CashMovementPurpose,
  DayType,
  cents,
  type CashMovement,
  type CreateCashMovementInput,
} from '@coffee-shop/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SignedInAs } from '../auth/session-test-utils';
import { tapChoice } from '../gcash/ready-test-utils';
import { StaffWorkspaceLayout } from '../staff/StaffWorkspace';
import { CashAndExpensesPage } from './CashAndExpensesPage';

const SUNDAY = '2026-12-27';
const MONDAY = '2026-12-28';
const maya = { id: '8ce77958-342f-4c1a-a8dd-bc3fcd71a96a', displayName: 'Maya' };

const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status });

type Save = CreateCashMovementInput;

/** The three forms on this page that record a new entry. */
const FORMS = [
  {
    form: 'entry',
    type: /^Add cash to drawer/,
    fill: async (user: User) => {
      await user.type(screen.getByLabelText(/^Amount/), '222');
      await user.type(screen.getByLabelText(/^Reason/), 'Coins');
    },
    button: 'Record entry',
    saved: 'Entry recorded in 27 Dec 2026. It is now the first row in the list.',
  },
  {
    form: 'expense',
    type: /^Expense/,
    fill: async (user: User) => {
      await tapChoice(user, 'Ice');
      await user.type(screen.getByLabelText(/^Amount/), '222');
    },
    button: 'Save Ice',
    saved: 'Saved in 27 Dec 2026. ₱222.00 for Ice.',
  },
  {
    form: 'swap',
    type: /^GCash swap/,
    fill: async (user: User) => {
      await tapChoice(user, /^Customer gave cash/);
      await user.type(screen.getByLabelText(/^Amount/), '222');
    },
    button: 'Save swap',
    saved:
      'Saved in 27 Dec 2026. ₱222.00 added to the drawer. ₱222.00 GCash sent to the customer.',
  },
];

type User = ReturnType<typeof userEvent.setup>;

describe('Cash & Expenses while the open day changes', () => {
  let openDate: string | null;
  /** Set while Sunday is open again. */
  let sundayReopening: Record<string, string> | null;
  let entries: Record<string, CashMovement[]>;
  let sent: Save[];
  /** Runs instead of the next answer to a save. */
  let nextSave: ((input: Save) => Response | Promise<Response>) | null;
  let user: User;

  const dayOf = (date: string | null) =>
    date === null
      ? {
          isOpen: false,
          businessDate: null,
          dayType: null,
          openingFloatCents: null,
          openedByDisplayName: null,
          openedAt: null,
          reopening: null,
        }
      : {
          id: `day-${date}`,
          isOpen: true,
          businessDate: date,
          dayType: DayType.NORMAL,
          openingFloatCents: 0,
          openedByDisplayName: 'Maya',
          openedAt: `${date}T01:00:00.000Z`,
          reopening: date === SUNDAY ? sundayReopening : null,
        };

  const entryOf = (input: Save, date: string): CashMovement => ({
    id: input.clientGeneratedId,
    tradingDayId: `day-${date}`,
    amendsCashMovementId: null,
    supersededByCashMovementId: null,
    kind: input.kind,
    purpose: input.purpose ?? CashMovementPurpose.ORDINARY,
    amountCents: input.amountCents,
    description: input.description ?? '',
    category: input.expenseCategoryId ? 'Ice' : null,
    expenseCategoryId: input.expenseCategoryId ?? null,
    recordedByStaffMemberId: maya.id,
    recordedByNameSnapshot: 'Maya',
    recordedAt: `${date}T04:00:00.000Z`,
  });

  /** As the server does: an earlier try first, then the day. */
  function store(input: Save): Response {
    const stored = Object.values(entries)
      .flat()
      .find(({ id }) => id === input.clientGeneratedId);
    if (stored) return reply(201, stored);
    if (openDate === null) {
      return reply(409, { message: 'No business day is open' });
    }
    if (input.businessDate && input.businessDate !== openDate) {
      return reply(409, {
        code: 'OTHER_DAY_OPEN',
        message: 'The open day is another one.',
        openBusinessDate: openDate,
      });
    }
    const saved = entryOf(input, openDate);
    entries[openDate] = [saved, ...(entries[openDate] ?? [])];
    return reply(201, saved);
  }

  const refuseCorrection = () =>
    reply(409, { message: 'Cash movement belongs to a closed business day' });

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(`${MONDAY}T04:00:00Z`) });
    window.sessionStorage.clear();
    openDate = MONDAY;
    sundayReopening = null;
    sent = [];
    nextSave = null;
    entries = {
      [MONDAY]: [
        entryOf(
          {
            clientGeneratedId: 'monday-entry',
            kind: CashMovementKind.CASH_IN,
            amountCents: cents(1_000),
            description: 'From Monday',
          },
          MONDAY,
        ),
      ],
      [SUNDAY]: [
        entryOf(
          {
            clientGeneratedId: 'sunday-entry',
            kind: CashMovementKind.CASH_IN,
            amountCents: cents(2_000),
            description: 'From Sunday',
          },
          SUNDAY,
        ),
      ],
    };
    user = userEvent.setup();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        const { pathname } = new URL(url);
        if (init?.method === 'POST') {
          const input = JSON.parse(String(init.body)) as Save;
          sent.push(input);
          const isCorrection = pathname.endsWith('/amendments');
          const answer = nextSave ?? (isCorrection ? refuseCorrection : store);
          nextSave = null;
          return answer(input);
        }
        const businessDay = dayOf(openDate);
        const movements = entries[openDate ?? ''] ?? [];
        const total = movements.reduce((sum, entry) => sum + entry.amountCents, 0);
        const answers: Record<string, unknown> = {
          '/trading-day/current': businessDay,
          '/trading-day/current/cash-movements': { businessDay, movements },
          '/trading-day/current/closing-summary': {
            isOpen: openDate !== null,
            businessDate: openDate,
            cashInCents: total,
            cashOutCents: 0,
            cashExpensesCents: 0,
            expectedCashCents: total,
          },
          '/inventory/counts/staff': [maya],
          '/expense-categories': [
            {
              id: 'ice',
              name: 'Ice',
              needsStaffName: false,
              needsDescription: false,
              readyAmounts: [],
            },
          ],
        };
        return pathname in answers
          ? reply(200, answers[pathname])
          : reply(404, {});
      }),
    );
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  async function openPage() {
    render(
      <SignedInAs staffMemberId={maya.id}>
        <MemoryRouter initialEntries={['/pos/cash']}>
          <Routes>
            <Route element={<StaffWorkspaceLayout />}>
              <Route path="/pos/cash" element={<CashAndExpensesPage />} />
            </Route>
          </Routes>
        </MemoryRouter>
      </SignedInAs>,
    );
    await screen.findByText('From Monday');
  }

  /** Another till changes the day, and the header of this one asks again. */
  const headerRefreshes = () => act(async () => void fireEvent.focus(window));
  async function reopenSunday() {
    openDate = SUNDAY;
    sundayReopening = {
      id: 'again',
      reopenedByName: 'Ana',
      reason: 'Late expense',
      reopenedAt: `${MONDAY}T03:00:00.000Z`,
    };
    await headerRefreshes();
    await expectSunday();
  }
  const press = (name: string) =>
    user.click(screen.getByRole('button', { name }));
  /** A review that just opened does nothing for a moment. */
  async function pressWhenReady(name: string) {
    const button = screen.getByRole('button', { name });
    await waitFor(() =>
      expect(button).not.toHaveAttribute('aria-disabled', 'true'),
    );
    await user.click(button);
  }
  const lost = () => Promise.reject(new TypeError('Failed to fetch'));

  const DAY_NOTE =
    'The open day is now Sunday, 27 December 2026. This entry goes into that day. Check it before you record it.';

  async function expectSaved(text: string) {
    const title = await screen.findByText(/^(Saved|Entry recorded) in 27 Dec 2026\./);
    expect(title.closest('p')).toHaveTextContent(text);
  }

  async function expectSunday() {
    expect(await screen.findByText('From Sunday')).toBeInTheDocument();
    expect(screen.queryByText('From Monday')).toBeNull();
    expect(
      screen.getByRole('heading', { name: 'Entries of 27 Dec 2026' }),
    ).toBeInTheDocument();
    expect(
      screen.getByText('This entry will be written to').parentElement,
    ).toHaveTextContent('27 Dec 2026');
  }

  describe.each(FORMS)('$form', ({ type, fill, button, saved }) => {
    beforeEach(async () => {
      await openPage();
      expect(
        screen.getByRole('heading', { name: "Today's entries" }),
      ).toBeInTheDocument();
      await tapChoice(user, type);
      await fill(user);
    });

    it('follows the header, and keeps what is typed', async () => {
      openDate = SUNDAY;
      await headerRefreshes();
      await expectSunday();
      expect(screen.getByText(DAY_NOTE)).toBeInTheDocument();
      expect(screen.getByLabelText(/^Amount/)).toHaveValue('222');
      expect(sent).toEqual([]);

      await press(button);
      await expectSaved(saved);
      expect(sent).toMatchObject([{ businessDate: SUNDAY }]);
      expect(entries[SUNDAY]).toHaveLength(2);
      expect(screen.queryByText(DAY_NOTE)).toBeNull();
    });

    it('records nothing in a day that was not on the screen', async () => {
      openDate = SUNDAY;
      await press(button);

      expect(
        await screen.findByText(`This entry is not recorded yet. ${DAY_NOTE}`),
      ).toBeInTheDocument();
      await expectSunday();
      expect(screen.getByLabelText(/^Amount/)).toHaveValue('222');
      expect(sent).toMatchObject([{ businessDate: MONDAY }]);
      expect([entries[MONDAY], entries[SUNDAY]].map((day) => day!.length)).toEqual([1, 1]);

      await press(button);
      await expectSaved(saved);
      expect(sent).toMatchObject([{}, { businessDate: SUNDAY }]);
      expect(entries[SUNDAY]).toHaveLength(2);
    });

    it('finds the entry of a lost reply, also when another day is open', async () => {
      nextSave = (input) => {
        store(input);
        openDate = SUNDAY;
        return lost();
      };
      await press(button);
      await screen.findByText(/^We could not confirm that this was saved/);
      await headerRefreshes();
      // The answer is still to come, so the form and its day stay.
      expect(screen.queryByText('From Sunday')).toBeNull();

      await press(button);
      const note = await screen.findByText(
        '₱222.00 was saved in 28 Dec 2026, before that day closed. Do not record it again. Ask the owner to check 28 Dec 2026.',
      );
      expect(note.closest('.pos-note')).toHaveClass('is-warning');
      await expectSunday();
      expect(note).toBeInTheDocument();
      expect(sent).toHaveLength(2);
      expect(sent[1]).toEqual(sent[0]);
      expect([entries[MONDAY], entries[SUNDAY]].map((day) => day!.length)).toEqual([2, 1]);
    });

    it('names the reopened day of the entry, and not today', async () => {
      await reopenSunday();
      nextSave = (input) => {
        store(input);
        openDate = MONDAY;
        return lost();
      };
      await press(button);
      await screen.findByText(/^We could not confirm that this was saved/);

      await press(button);
      const note = await screen.findByText(/was saved in .* before that day closed/);
      expect(note).toHaveTextContent(
        '₱222.00 was saved in 27 Dec 2026, before that day closed. Do not record it again. Ask the owner to check 27 Dec 2026.',
      );
      expect(await screen.findByText('From Monday')).toBeInTheDocument();
      expect([entries[MONDAY], entries[SUNDAY]].map((day) => day!.length)).toEqual([1, 2]);
    });

    it('asks again when the lost save never arrived and another day is open', async () => {
      nextSave = () => {
        openDate = SUNDAY;
        return lost();
      };
      await press(button);
      await screen.findByText(/^We could not confirm that this was saved/);
      await press(button);

      expect(
        await screen.findByText(`This entry is not recorded yet. ${DAY_NOTE}`),
      ).toBeInTheDocument();
      expect(screen.queryByText(/could not confirm|may be saved/)).toBeNull();
      await expectSunday();
      expect(screen.getByLabelText(/^Amount/)).toHaveValue('222');
      expect(sent).toHaveLength(2);
      expect([entries[MONDAY], entries[SUNDAY]].map((day) => day!.length)).toEqual([1, 1]);
    });

    it('says which first try was saved when it was changed after a lost reply', async () => {
      nextSave = (input) => {
        store(input);
        openDate = SUNDAY;
        return lost();
      };
      await press(button);
      await screen.findByText(/^We could not confirm that this was saved/);
      nextSave = (input) =>
        reply(409, {
          reason: 'ALREADY_SAVED_DIFFERENTLY',
          message: 'Your first try was saved.',
          savedId: input.clientGeneratedId,
        });
      await press(button);
      const note = await screen.findByText(
        'Your first try was saved in 28 Dec 2026, before that day closed. Your later change was not saved. Do not record it again. Ask the owner to check 28 Dec 2026.',
      );
      expect(note.closest('.pos-note')).toHaveClass('is-warning');
    });

    it('keeps what is typed while no day is open', async () => {
      openDate = null;
      await headerRefreshes();
      expect(
        await screen.findByRole('heading', { name: 'No business day is open' }),
      ).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: button })).toBeNull();

      openDate = SUNDAY;
      await headerRefreshes();
      await expectSunday();
      expect(screen.getByLabelText(/^Amount/)).toHaveValue('222');
      expect(screen.getByText(DAY_NOTE)).toBeInTheDocument();
    });
  });

  it.each(FORMS)('names only the day while the $form form is empty', async ({ type }) => {
    await openPage();
    await tapChoice(user, type);
    await screen.findByLabelText(/^Amount/);
    openDate = SUNDAY;
    await headerRefreshes();
    await expectSunday();
    expect(
      screen.getByText('The open day is now Sunday, 27 December 2026.'),
    ).toBeInTheDocument();
    await user.type(screen.getByLabelText(/^Amount/), '2');
    expect(screen.getByText(DAY_NOTE)).toBeInTheDocument();
  });

  it('names the new amount and the day of an expense correction with a lost answer', async () => {
    const correction = (amountCents: number): Save => ({
      clientGeneratedId: 'ice-entry',
      kind: CashMovementKind.EXPENSE,
      amountCents: cents(amountCents),
      description: '',
      expenseCategoryId: 'ice',
    });
    entries[SUNDAY]!.push(entryOf(correction(24_500), SUNDAY));
    await openPage();
    await reopenSunday();
    await user.click(screen.getByRole('button', { name: /^Amend Expense ₱245\.00/ }));
    const amount = await screen.findByLabelText(/^Amount/);
    await user.clear(amount);
    await user.type(amount, '30');
    await press('Check correction');

    nextSave = () => {
      openDate = MONDAY;
      return lost();
    };
    await pressWhenReady('Save correction');
    await screen.findByText(/^We could not confirm that this was saved/);
    nextSave = (input) =>
      reply(201, { ...entryOf(input, SUNDAY), amendsCashMovementId: 'ice-entry' });
    await pressWhenReady('Save correction');

    expect(
      await screen.findByText(/was saved in .* before that day closed/),
    ).toHaveTextContent(
      '₱30.00 was saved in 27 Dec 2026, before that day closed. Do not record it again. Ask the owner to check 27 Dec 2026.',
    );
    expect(await screen.findByText('From Monday')).toBeInTheDocument();
    expect(sent).toHaveLength(2);
    expect(sent[1]).toEqual(sent[0]);
    expect(sent[0]).toMatchObject({ amountCents: 3_000 });
  });

  describe('a correction', () => {
    const LOST =
      '28 Dec 2026 was closed before you confirmed. No correction was recorded. Ask the owner to reopen 28 Dec 2026 if it still needs the correction.';
    beforeEach(async () => {
      await openPage();
      await user.click(
        screen.getByRole('button', { name: /^Amend .* ₱10\.00, From Monday$/ }),
      );
      await user.clear(await screen.findByLabelText(/^Correct amount/));
      await user.type(screen.getByLabelText(/^Correct amount/), '12');
    });

    it('stops with a message when another day opens', async () => {
      openDate = SUNDAY;
      await headerRefreshes();
      await expectSunday();
      expect(screen.getByText(LOST)).toBeInTheDocument();
      expect(screen.queryByRole('heading', { name: 'Amend entry' })).toBeNull();
    });

    it('stops with a message when the server refuses it', async () => {
      await press('Review correction');
      openDate = SUNDAY;
      const confirm = screen.getByRole('button', { name: 'Confirm correction' });
      await waitFor(() =>
        expect(confirm).not.toHaveAttribute('aria-disabled', 'true'),
      );
      await user.click(confirm);
      await expectSunday();
      expect(screen.getByText(LOST)).toBeInTheDocument();
      expect(sent).toHaveLength(1);
      expect(sent[0]).not.toHaveProperty('businessDate');
    });
  });
});
