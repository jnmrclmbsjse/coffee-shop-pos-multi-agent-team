import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NoAnswerError } from '../connection/fetch-answer';
import {
  CashMovementKind,
  cents,
  type CashMovement,
  type ExpenseCategory,
} from '@coffee-shop/shared';
import { SignedInAs } from '../auth/session-test-utils';
import { tapChoice } from '../gcash/ready-test-utils';
import { ExpenseEntryForm } from './ExpenseEntryForm';

const staff = [
  { id: 'maya', displayName: 'Maya' },
  { id: 'bruno', displayName: 'Bruno' },
];

function button(values: Partial<ExpenseCategory>): ExpenseCategory {
  return {
    id: String(values.name).toLowerCase(),
    name: 'Ice',
    needsStaffName: false,
    needsDescription: false,
    readyAmounts: [],
    ...values,
  };
}

const buttons = [
  button({ name: 'Ice' }),
  button({
    name: 'Helper',
    readyAmounts: [
      { label: 'Opening or closing', amountCents: cents(1_000) },
      { label: 'Both', amountCents: cents(1_550) },
    ],
  }),
  button({ name: 'Salary', needsStaffName: true }),
  button({ name: 'Other', needsDescription: true }),
];

const saved = (values: Partial<CashMovement> = {}): CashMovement => ({
  id: 'entry-1',
  tradingDayId: 'day-1',
  amendsCashMovementId: null,
  supersededByCashMovementId: null,
  kind: CashMovementKind.EXPENSE,
  amountCents: cents(5_000),
  description: '',
  category: 'Ice',
  expenseCategoryId: 'ice',
  salaryStaffMemberId: null,
  salaryStaffName: null,
  recordedByStaffMemberId: 'maya',
  recordedByNameSnapshot: 'Maya',
  recordedAt: '2026-12-28T01:00:00.000Z',
  ...values,
});

const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status });

describe('ExpenseEntryForm', () => {
  const user = userEvent.setup();
  const onChanged = vi.fn();
  const findEntry = vi.fn();
  const onSavedBeforeClose = vi.fn();
  const onDayClosed = vi.fn();
  const onClose = vi.fn();
  const onBusyChange = vi.fn();
  const scrollIntoView = vi.fn();
  const isBusy = () => onBusyChange.mock.lastCall?.[0] ?? false;
  let list: () => Response | Promise<Response>;
  let saves: Array<() => Response | Promise<Response>>;
  let sent: Array<{ path: string; body: Record<string, unknown> }>;

  beforeEach(() => {
    vi.resetAllMocks();
    findEntry.mockResolvedValue({ isLoaded: false, entry: undefined });
    Element.prototype.scrollIntoView = scrollIntoView;
    list = () => reply(200, buttons);
    saves = [];
    sent = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: RequestInit) => {
        const { pathname } = new URL(url);
        if (init.method === 'GET') return list();
        sent.push({ path: pathname, body: JSON.parse(String(init.body)) });
        const next = saves.shift();
        if (!next) throw new Error('A save was not expected');
        return next();
      }),
    );
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  async function open(correcting?: CashMovement) {
    const view = render(
      <SignedInAs staffMemberId="maya">
        <ExpenseEntryForm
          staff={staff}
          correcting={correcting}
          onChanged={onChanged}
          findEntry={findEntry}
          onSavedBeforeClose={onSavedBeforeClose}
          onDayClosed={onDayClosed}
          onClose={onClose}
          onBusyChange={onBusyChange}
        />
      </SignedInAs>,
    );
    await screen.findByRole('radiogroup');
    return view;
  }

  const choose = (name: string) => tapChoice(user, name);
  async function press(name: string) {
    const button = screen.getByRole('button', { name });
    await waitFor(() =>
      expect(button).not.toHaveAttribute('aria-disabled', 'true'),
    );
    await user.click(button);
  }
  const amount = () => screen.getByRole('textbox', { name: /^Amount/ });
  const description = () =>
    screen.getByRole('textbox', { name: /^Description/ });
  const save = () => user.click(screen.getByRole('button', { name: /^Save / }));
  const refuse = (reason: string | null, status = 400, extra = {}) => () =>
    reply(status, { message: `Not saved. ${reason}`, reason, ...extra });

  it('starts with nothing chosen, in the order of the owner', async () => {
    await open();
    const choices = within(
      screen.getByRole('radiogroup', { name: /What was it for/ }),
    ).getAllByRole('radio');
    expect(choices.map((choice) => choice.closest('label')?.textContent)).toEqual(
      ['Ice', 'Helper', 'Salary', 'Other'],
    );
    expect(choices.some((choice) => (choice as HTMLInputElement).checked)).toBe(
      false,
    );
    expect(amount()).toHaveValue('');
    expect(screen.queryByRole('combobox', { name: /Who took it/ })).toBeNull();
    expect(screen.getByRole('combobox', { name: /Recorded by/ })).toHaveValue(
      'maya',
    );
  });

  it('saves nothing without a button and an amount, and says what is missing', async () => {
    await open();
    await save();
    expect(screen.getByRole('radiogroup')).toHaveAccessibleDescription(
      'Choose what the money was for.',
    );
    expect(amount()).toHaveAccessibleDescription(/above zero/);
    expect(screen.getByRole('radio', { name: 'Ice' })).toHaveFocus();
    await choose('Ice');
    for (const wrong of ['0', '1.234', 'abc', '99999999']) {
      await user.clear(amount());
      await user.type(amount(), wrong);
      await save();
      expect(amount()).toBeInvalid();
      expect(amount()).toHaveFocus();
    }
    expect(sent).toHaveLength(0);
  });

  it('keeps the focus in the field while a wrong value is typed again', async () => {
    saves = [() => reply(201, saved({ amountCents: cents(50_000) }))];
    await open();
    await save();
    await user.click(amount());
    await user.keyboard('500');
    expect(amount()).toHaveValue('500');
    expect(amount()).toHaveFocus();
    expect(screen.getByRole('radiogroup')).toBeInvalid();
    await choose('Ice');
    await save();
    await screen.findByText('Saved.');
    expect(sent[0]!.body.amountCents).toBe(50_000);
  });

  it('keeps the focus on Amount after Salary and Other were refused', async () => {
    await open();
    for (const name of ['Salary', 'Other']) {
      await choose(name);
      await user.clear(amount());
      await save();
      await user.click(amount());
      await user.keyboard('500');
      expect(amount()).toHaveValue('500');
      expect(amount()).toHaveFocus();
    }
    await save();
    await user.click(description());
    await user.keyboard('Key copy');
    expect(description()).toHaveValue('Key copy');
  });

  it('explains that an amount has no commas', async () => {
    await open();
    await choose('Ice');
    await user.type(amount(), '1,500');
    await save();
    expect(amount()).toHaveAccessibleDescription(
      'Enter an amount above zero, without commas, such as 50 or 1500.25.',
    );
    expect(scrollIntoView.mock.contexts.at(-1)).toBe(amount());
  });

  it('says the limit of an amount beside it, also when the server says it', async () => {
    const limit = 'The amount can be at most ₱1,000,000.00.';
    saves = [
      () => reply(400, { message: limit, reason: 'AMOUNT_TOO_LARGE' }),
    ];
    await open();
    await choose('Ice');
    await user.type(amount(), '1000000.01');
    await save();
    expect(amount()).toHaveAccessibleDescription(limit);
    expect(sent).toHaveLength(0);

    await user.clear(amount());
    await user.type(amount(), '1000000');
    await save();
    await waitFor(() => expect(amount()).toHaveAccessibleDescription(limit));
    expect(sent).toHaveLength(1);
  });

  it('says only that the day is full when that is the answer to the second try', async () => {
    const message =
      'Not saved. The money out of the drawer on one day can be at most ₱10,000,000.00.';
    saves = [
      () => {
        throw new TypeError('Failed to fetch');
      },
      () => reply(409, { message, reason: 'DAY_TOTAL_TOO_LARGE' }),
    ];
    await open();
    await choose('Ice');
    await user.type(amount(), '500');
    await save();
    expect(await screen.findByText(/could not confirm/)).toBeVisible();
    await save();
    expect(await screen.findByText(message)).toBeVisible();
    expect(screen.queryByText(/could not confirm/)).not.toBeInTheDocument();
    expect(amount()).toHaveValue('500');
  });

  it('names the category on the save button', async () => {
    await open();
    expect(screen.getByRole('button', { name: 'Save expense' })).toBeVisible();
    await choose('Ice');
    expect(screen.getByRole('button', { name: 'Save Ice' })).toBeVisible();
  });

  it('records with one tap and an amount, then offers another', async () => {
    saves = [() => reply(201, saved()), () => reply(201, saved({ category: 'Other', description: 'Bus' }))];
    await open();
    await choose('Ice');
    await user.type(amount(), '50');
    await save();

    expect(await screen.findByText('Saved.')).toBeVisible();
    expect(scrollIntoView).toHaveBeenLastCalledWith({ block: 'center' });
    expect(scrollIntoView.mock.contexts.at(-1)).toHaveFocus();
    expect(screen.getByRole('status')).toHaveTextContent('Saved. ₱50.00 for Ice.');
    expect(onChanged).toHaveBeenCalledTimes(1);
    expect(sent[0]).toEqual({
      path: '/trading-day/cash-movements',
      body: {
        clientGeneratedId: expect.any(String),
        kind: 'EXPENSE',
        amountCents: 5_000,
        description: null,
        expenseCategoryId: 'ice',
        salaryStaffMemberId: null,
        recordedByStaffMemberId: 'maya',
      },
    });

    await press('Add another');
    expect(screen.getByRole('radio', { name: 'Ice' })).not.toBeChecked();
    expect(amount()).toHaveValue('');
    await choose('Other');
    await user.type(amount(), '20');
    await user.type(description(), 'Bus');
    await save();
    expect(await screen.findByText(/for Other: Bus/)).toBeVisible();
    expect(sent[1]!.body.clientGeneratedId).not.toBe(
      sent[0]!.body.clientGeneratedId,
    );
  });

  it('chooses nothing with a double tap on Add another, and does not look locked', async () => {
    saves = [() => reply(201, saved())];
    await open();
    await choose('Ice');
    await user.type(amount(), '50');
    await save();
    await screen.findByText('Saved.');
    // The second half of a double tap on Save.
    await user.click(screen.getByRole('button', { name: 'Add another' }));
    expect(screen.getByText('Saved.')).toBeVisible();
    await press('Add another');
    const ice = screen.getByRole('radio', { name: 'Ice' });
    expect(ice).toBeEnabled();
    await user.click(ice);
    expect(ice).not.toBeChecked();
    await choose('Ice');
  });

  it('brings the start of the form into view before the buttons arrive', async () => {
    await open();
    expect(scrollIntoView).toHaveBeenCalledExactlyOnceWith({ block: 'nearest' });
    expect(scrollIntoView.mock.contexts[0]).toHaveTextContent(
      'Loading the expense buttons',
    );
  });

  it('fills a ready amount, which can still be changed and is not kept for another button', async () => {
    await open();
    await choose('Helper');
    const ready = screen.getByRole('group', { name: 'Usual amounts for Helper' });
    await user.click(within(ready).getByRole('button', { name: 'Both ₱15.50' }));
    expect(amount()).toHaveValue('15.50');
    expect(
      within(ready).getByRole('button', { name: 'Both ₱15.50' }),
    ).toHaveAttribute('aria-pressed', 'true');
    await choose('Ice');
    expect(amount()).toHaveValue('');

    await choose('Helper');
    await user.click(screen.getByRole('button', { name: /Opening or closing/ }));
    await user.clear(amount());
    await user.type(amount(), '12');
    await choose('Ice');
    expect(amount()).toHaveValue('12');
  });

  it('asks for the person only for Salary, and does not save without one', async () => {
    saves = [
      () =>
        reply(201, saved({ category: 'Salary', salaryStaffName: 'Bruno' })),
    ];
    await open();
    await choose('Salary');
    await user.type(amount(), '50');
    const person = screen.getByRole('combobox', { name: /Who took it/ });
    expect(person).toHaveValue('');
    await save();
    expect(person).toHaveAccessibleDescription('Choose who took the money.');
    expect(sent).toHaveLength(0);

    await user.selectOptions(person, 'Bruno');
    await save();
    expect(await screen.findByText(/for Salary, taken by Bruno/)).toBeVisible();
    expect(sent[0]!.body).toMatchObject({
      expenseCategoryId: 'salary',
      salaryStaffMemberId: 'bruno',
    });
  });

  it('sends no person when the button changes after a person was chosen', async () => {
    saves = [() => reply(201, saved())];
    await open();
    await choose('Salary');
    await user.selectOptions(
      screen.getByRole('combobox', { name: /Who took it/ }),
      'Bruno',
    );
    await choose('Ice');
    await user.type(amount(), '50');
    await save();
    await screen.findByText('Saved.');
    expect(sent[0]!.body.salaryStaffMemberId).toBeNull();
  });

  it('asks for words for Other', async () => {
    await open();
    await choose('Other');
    await user.type(amount(), '50');
    await user.type(description(), '   ');
    await save();
    expect(description()).toHaveAccessibleDescription(
      /Write a few words about what you bought or paid for\.$/,
    );
    expect(description()).toHaveFocus();
    expect(sent).toHaveLength(0);
  });

  it.each([
    ['no answer', () => Promise.reject(new TypeError('Failed to fetch'))],
    ['a gateway error', () => new Response('Bad gateway', { status: 502 })],
  ])('keeps everything after %s, and sends the same ID again', async (_name, fail) => {
    saves = [fail, () => reply(201, saved())];
    await open();
    await choose('Ice');
    await user.type(amount(), '50');
    await user.type(description(), 'Two bags');
    await save();
    expect(await screen.findByRole('alert')).toHaveTextContent(
      /could not confirm.*will not be saved twice/,
    );
    expect(screen.getByRole('radio', { name: 'Ice' })).toBeChecked();
    expect(amount()).toHaveValue('50');
    expect(description()).toHaveValue('Two bags');
    expect(isBusy()).toBe(true);
    // The list can show whether the entry is there.
    expect(findEntry).toHaveBeenCalledExactlyOnceWith(
      sent[0]!.body.clientGeneratedId,
    );

    await save();
    await screen.findByText('Saved.');
    expect(isBusy()).toBe(false);
    expect(sent[1]).toEqual(sent[0]);
  });

  it('Save_ThatWaitedTheWholeLimit_IsReportedWithoutALookUp', async () => {
    saves = [() => Promise.reject(new NoAnswerError(false, true))];
    await open();
    await choose('Ice');
    await user.type(amount(), '50');
    await save();
    expect(await screen.findByRole('alert')).toHaveTextContent(/could not confirm/);
    expect(findEntry).not.toHaveBeenCalled();
  });

  it('keeps the reason for the locked page while the save is not known', async () => {
    saves = [() => Promise.reject(new TypeError('Failed to fetch'))];
    await open();
    await choose('Ice');
    await user.type(amount(), '50');
    await save();
    await screen.findByText(/could not confirm/);
    expect(scrollIntoView.mock.contexts.at(-1)).toContainElement(
      screen.getByRole('button', { name: 'Save Ice' }),
    );

    await user.type(amount(), '5');
    await choose('Helper');
    expect(isBusy()).toBe(true);
    expect(screen.getByRole('alert')).toHaveTextContent(/could not confirm/);
  });

  it('sends one save for a double tap', async () => {
    let finish: (value: Response) => void = () => undefined;
    saves = [() => new Promise<Response>((resolve) => (finish = resolve))];
    await open();
    await choose('Ice');
    await user.type(amount(), '50');
    await save();
    await user.click(screen.getByRole('button', { name: 'Saving…' }));
    expect(sent).toHaveLength(1);
    expect(isBusy()).toBe(true);
    finish(reply(201, saved()));
    await screen.findByText('Saved.');
  });

  it('says so when the first try was saved and the values changed since', async () => {
    saves = [
      () => Promise.reject(new TypeError('Failed to fetch')),
      refuse('ALREADY_SAVED_DIFFERENTLY', 409, { savedId: 'entry-1' }),
    ];
    await open();
    await choose('Ice');
    await user.type(amount(), '50');
    await save();
    await screen.findByRole('alert');
    await user.type(amount(), '0');
    await save();
    expect(await screen.findByText('Your first try was saved.')).toBeVisible();
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Your later changes were not saved.',
    );
    expect(isBusy()).toBe(false);
    expect(sent[1]!.body.clientGeneratedId).toBe(sent[0]!.body.clientGeneratedId);
    expect(findEntry).toHaveBeenLastCalledWith('entry-1');
  });

  it('says so when the list has other values for the first try', async () => {
    saves = [() => Promise.reject(new TypeError('Failed to fetch'))];
    findEntry.mockResolvedValue({ isLoaded: true, entry: saved() });
    await open();
    await choose('Ice');
    await user.type(amount(), '40');
    await save();
    expect(await screen.findByText('Your first try was saved.')).toBeVisible();
  });

  it('does not say "Not saved" when a repeat is refused without a reason', async () => {
    saves = [
      () => Promise.reject(new TypeError('Failed to fetch')),
      () => reply(400, { message: 'recordedByStaffMemberId must reference' }),
      () => reply(201, saved()),
    ];
    await open();
    await choose('Ice');
    await user.type(amount(), '50');
    await save();
    await screen.findByRole('alert');
    await save();
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'We could not confirm that this was saved. Check the values and the name of who recorded it, then save again: it will not be saved twice.',
    );
    expect(isBusy()).toBe(true);
    await save();
    await screen.findByText('Saved.');
    expect(sent[2]!.body.clientGeneratedId).toBe(sent[0]!.body.clientGeneratedId);
  });

  it('brings the message of a failed save into view with its button', async () => {
    saves = [() => Promise.reject(new TypeError('Failed to fetch'))];
    await open();
    await choose('Ice');
    await user.type(amount(), '50');
    scrollIntoView.mockClear();
    await save();
    await screen.findByRole('alert');
    expect(scrollIntoView.mock.contexts.at(-1)).toContainElement(
      screen.getByRole('button', { name: 'Save Ice' }),
    );
  });

  it('keeps the entry and takes a new ID when a used ID saved nothing', async () => {
    saves = [
      () => Promise.reject(new TypeError('Failed to fetch')),
      refuse('ALREADY_SAVED_DIFFERENTLY', 409),
      () => reply(201, saved()),
    ];
    await open();
    await choose('Ice');
    await user.type(amount(), '50');
    await save();
    await screen.findByRole('alert');
    await save();
    expect(
      await screen.findByText('Not saved. ALREADY_SAVED_DIFFERENTLY'),
    ).toBeVisible();
    expect(amount()).toHaveValue('50');
    expect(isBusy()).toBe(false);
    await save();
    await screen.findByText('Saved.');
    expect(sent[1]!.body.clientGeneratedId).toBe(sent[0]!.body.clientGeneratedId);
    expect(sent[2]!.body.clientGeneratedId).not.toBe(
      sent[1]!.body.clientGeneratedId,
    );
  });

  it('loads the buttons again when the chosen one was hidden meanwhile', async () => {
    saves = [refuse('EXPENSE_CATEGORY_NOT_AVAILABLE')];
    await open();
    await choose('Ice');
    await user.type(amount(), '50');
    list = () => reply(200, buttons.slice(1));
    await save();
    await waitFor(() =>
      expect(screen.queryByRole('radio', { name: 'Ice' })).toBeNull(),
    );
    expect(screen.getByRole('radiogroup')).toHaveAccessibleDescription(
      'Not saved. EXPENSE_CATEGORY_NOT_AVAILABLE',
    );
    expect(amount()).toHaveValue('50');
  });

  it.each([401, 403])('asks to sign in again after a %s', async (status) => {
    saves = [
      () => reply(status, { message: 'Forbidden resource' }),
      () => Promise.reject(new TypeError('Failed to fetch')),
      () => reply(status, { message: 'Forbidden resource' }),
      () => reply(201, saved()),
    ];
    await open();
    await choose('Ice');
    await user.type(amount(), '50');
    await save();
    expect(
      await screen.findByText('Not saved. Sign in again, then save.'),
    ).toBeVisible();
    expect(isBusy()).toBe(false);

    // This refusal comes before the server looks for the lost save.
    await save();
    await screen.findByText(/could not confirm/);
    await save();
    // The first try may be saved, so "Not saved" could make staff enter it twice.
    await screen.findByText(
      'We could not confirm that this was saved. Sign in again, then check the list before you save.',
    );
    expect(isBusy()).toBe(true);
    await save();
    await screen.findByText('Saved.');
    expect(sent[3]!.body.clientGeneratedId).toBe(sent[1]!.body.clientGeneratedId);
  });

  it('tells the page when the day was closed', async () => {
    saves = [refuse(null, 409)];
    await open();
    await choose('Ice');
    await user.type(amount(), '50');
    await save();
    await waitFor(() => expect(onDayClosed).toHaveBeenCalledTimes(1));
  });

  it('offers another try when the buttons do not load, and says when there are none', async () => {
    list = () => reply(500, {});
    render(
      <ExpenseEntryForm
        staff={staff}
        onChanged={onChanged}
        findEntry={findEntry}
        onSavedBeforeClose={onSavedBeforeClose}
        onDayClosed={onDayClosed}
      />,
    );
    expect(screen.getByRole('status')).toHaveTextContent('Loading');
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'could not be loaded',
    );
    list = () => reply(200, []);
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText(/Ask the owner to show one/)).toBeVisible();
    list = () => reply(200, buttons);
    await user.click(screen.getByRole('button', { name: 'Check again' }));
    expect(await screen.findByRole('radiogroup')).toBeVisible();
  });

  describe('correcting an entry', () => {
    const salary = saved({
      category: 'Salary',
      expenseCategoryId: 'salary',
      salaryStaffMemberId: 'zara',
      salaryStaffName: 'Zara',
      description: 'Friday',
    });
    const check = () =>
      user.click(screen.getByRole('button', { name: 'Check correction' }));
    const confirm = () => press('Save correction');

    it('starts with every value, and keeps a person who left', async () => {
      saves = [() => reply(201, { ...salary, id: 'entry-2', amountCents: 4_000 })];
      await open(salary);
      expect(screen.getByRole('radio', { name: 'Salary' })).toBeChecked();
      expect(screen.getByRole('combobox', { name: /Who took it/ })).toHaveValue(
        'zara',
      );
      expect(description()).toHaveValue('Friday');
      await check();
      expect(screen.getByRole('alert')).toHaveTextContent('Nothing is different');

      await user.clear(amount());
      await user.type(amount(), '40');
      await check();
      const row = screen.getByRole('row', { name: /^Amount/ });
      expect(row).toHaveTextContent('Amount₱50.00₱40.00Changed');
      expect(
        screen.getByRole('row', { name: /^Who took it/ }),
      ).toHaveTextContent('Who took itZaraZara');
      expect(sent).toHaveLength(0);
      await confirm();
      expect(await screen.findByText('Correction saved.')).toBeVisible();
      expect(sent[0]).toMatchObject({
        path: '/trading-day/cash-movements/entry-1/amendments',
        body: {
          amountCents: 4_000,
          expenseCategoryId: 'salary',
          salaryStaffMemberId: 'zara',
          description: 'Friday',
        },
      });
      await press('Done');
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('can keep an amount from before the limit, and not raise it', async () => {
      await open({ ...salary, amountCents: cents(200_000_000) });
      await user.clear(amount());
      await user.type(amount(), '2000000.01');
      await check();
      expect(amount()).toHaveAccessibleDescription(
        'Enter ₱1,000,000.00 or less, or keep the old amount.',
      );
      await user.clear(amount());
      await user.type(amount(), '2000000');
      await user.type(description(), ' night');
      await check();
      expect(
        screen.getByRole('button', { name: 'Save correction' }),
      ).toBeVisible();
    });

    it('keeps a hidden button of the entry', async () => {
      await open(saved({ category: 'Cups', expenseCategoryId: 'cups' }));
      expect(screen.getByRole('radio', { name: 'Cups' })).toBeChecked();
    });

    it('asks for a button when the entry has none', async () => {
      await open(saved({ category: 'typed ice', expenseCategoryId: null }));
      await check();
      expect(screen.getByRole('radiogroup')).toHaveAccessibleDescription(
        'Choose what the money was for.',
      );
      await choose('Ice');
      await check();
      expect(screen.getByRole('row', { name: /^Category/ })).toHaveTextContent(
        'Categorytyped iceIceChanged',
      );
    });

    it('Review_SecondHalfOfADoubleTap_SavesNothing', async () => {
      saves = [() => reply(201, saved({ id: 'entry-2' }))];
      await open(saved());
      vi.useFakeTimers();
      fireEvent.change(amount(), { target: { value: '40' } });
      fireEvent.click(screen.getByRole('button', { name: 'Check correction' }));
      const save = screen.getByRole('button', { name: 'Save correction' });
      fireEvent.click(save);
      act(() => void vi.advanceTimersByTime(400));
      fireEvent.click(save);
      expect(sent).toHaveLength(0);
      act(() => void vi.advanceTimersByTime(200));
      fireEvent.click(save);
      expect(sent).toHaveLength(1);
      await act(async () => void (await vi.runAllTimersAsync()));
    });

    it('goes back with the values, and saves nothing', async () => {
      await open(saved());
      await choose('Helper');
      await check();
      await user.click(screen.getByRole('button', { name: 'Back' }));
      expect(screen.getByRole('radio', { name: 'Helper' })).toBeChecked();
      expect(amount()).toHaveValue('50.00');
      expect(sent).toHaveLength(0);
      expect(
        screen.getByRole('form', { name: 'Correct the expense' }),
      ).toHaveFocus();
    });

    it('can be left after a lost reply, and tells the page so', async () => {
      saves = [() => Promise.reject(new TypeError('Failed to fetch'))];
      await open(saved());
      await choose('Helper');
      await check();
      expect(scrollIntoView.mock.contexts.at(-1)).toHaveTextContent(
        'Check the correction',
      );
      await confirm();
      await screen.findByText(/could not confirm/);
      expect(screen.queryByText('Nothing is saved yet.')).not.toBeInTheDocument();
      expect(isBusy()).toBe(true);
      expect(screen.getByRole('alert')).toHaveTextContent('Tap Save correction again');
      await user.click(screen.getByRole('button', { name: 'Back' }));
      expect(screen.getByRole('alert')).toHaveTextContent(
        'Tap Check correction and then Save correction again',
      );
      expect(
        screen.getByRole('alert').compareDocumentPosition(amount()),
      ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
      await user.click(screen.getByRole('button', { name: 'Cancel' }));
      expect(onClose).toHaveBeenCalledExactlyOnceWith(true);
    });

    it('is no longer busy when the page takes it away', async () => {
      saves = [() => Promise.reject(new TypeError('Failed to fetch'))];
      const { unmount } = await open(saved());
      await choose('Helper');
      await check();
      await confirm();
      await screen.findByText(/could not confirm/);
      unmount();
      expect(isBusy()).toBe(false);
    });

    it('returns to the field that the server refused', async () => {
      saves = [refuse('EXPENSE_DESCRIPTION_REQUIRED')];
      await open(saved({ category: 'Cups', expenseCategoryId: 'cups' }));
      await user.clear(amount());
      await user.type(amount(), '40');
      await check();
      await confirm();
      await waitFor(() =>
        expect(description()).toHaveAccessibleDescription(
          'Not saved. EXPENSE_DESCRIPTION_REQUIRED',
        ),
      );
      expect(description()).toHaveFocus();
    });

    it('stops when someone else corrected the entry first', async () => {
      saves = [refuse(null, 409, { supersededByCashMovementId: 'entry-9' })];
      await open(saved());
      await choose('Helper');
      await check();
      await confirm();
      expect(
        await screen.findByText(/Someone else corrected this entry first/),
      ).toBeVisible();
      expect(screen.getByRole('alert')).toHaveTextContent('Not saved.');
      expect(onChanged).toHaveBeenCalledTimes(1);
      expect(onDayClosed).not.toHaveBeenCalled();
    });
  });
});
