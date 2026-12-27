import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CashMovementKind,
  cents,
  type CashMovement,
  type ExpenseCategory,
} from '@coffee-shop/shared';
import { SignedInAs } from '../auth/session-test-utils';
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
  const onDayClosed = vi.fn();
  const onClose = vi.fn();
  let list: () => Response | Promise<Response>;
  let saves: Array<() => Response | Promise<Response>>;
  let sent: Array<{ path: string; body: Record<string, unknown> }>;

  beforeEach(() => {
    vi.resetAllMocks();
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
    vi.unstubAllGlobals();
  });

  async function open(correcting?: CashMovement) {
    render(
      <SignedInAs staffMemberId="maya">
        <ExpenseEntryForm
          staff={staff}
          correcting={correcting}
          onChanged={onChanged}
          onDayClosed={onDayClosed}
          onClose={onClose}
        />
      </SignedInAs>,
    );
    await screen.findByRole('radiogroup');
  }

  const choose = (name: string) =>
    user.click(screen.getByRole('radio', { name }));
  const amount = () => screen.getByRole('textbox', { name: /^Amount/ });
  const description = () =>
    screen.getByRole('textbox', { name: /^Description/ });
  const save = () => user.click(screen.getByRole('button', { name: 'Save expense' }));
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

  it('records with one tap and an amount, then offers another', async () => {
    saves = [() => reply(201, saved()), () => reply(201, saved({ category: 'Other', description: 'Bus' }))];
    await open();
    await choose('Ice');
    await user.type(amount(), '50');
    await save();

    expect(await screen.findByText('Saved.')).toBeVisible();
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

    await user.click(screen.getByRole('button', { name: 'Add another' }));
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
    expect(description()).toHaveAccessibleDescription(/Write a few words/);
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

    await save();
    await screen.findByText('Saved.');
    expect(sent[1]).toEqual(sent[0]);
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
    expect(sent[1]!.body.clientGeneratedId).toBe(sent[0]!.body.clientGeneratedId);
    expect(onChanged).toHaveBeenCalledTimes(1);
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
    expect(onChanged).not.toHaveBeenCalled();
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
      <ExpenseEntryForm staff={staff} onChanged={onChanged} onDayClosed={onDayClosed} />,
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
    const confirm = () =>
      user.click(screen.getByRole('button', { name: 'Save correction' }));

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
      await user.click(screen.getByRole('button', { name: 'Done' }));
      expect(onClose).toHaveBeenCalledTimes(1);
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

    it('goes back with the values, and saves nothing', async () => {
      await open(saved());
      await choose('Helper');
      await check();
      await user.click(screen.getByRole('button', { name: 'Back' }));
      expect(screen.getByRole('radio', { name: 'Helper' })).toBeChecked();
      expect(amount()).toHaveValue('50.00');
      expect(sent).toHaveLength(0);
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
      expect(onChanged).toHaveBeenCalledTimes(1);
      expect(onDayClosed).not.toHaveBeenCalled();
    });
  });
});
