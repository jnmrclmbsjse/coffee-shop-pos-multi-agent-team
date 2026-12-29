import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cents, type ManagedExpenseCategory } from '@coffee-shop/shared';
import { ExpenseButtonsDialog } from './ExpenseButtonsDialog';

const category = (
  name: string,
  values: Partial<ManagedExpenseCategory> = {},
): ManagedExpenseCategory => ({
  id: name.toLowerCase(),
  name,
  needsStaffName: false,
  needsDescription: false,
  isHidden: false,
  readyAmounts: [],
  ...values,
});

const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status });

describe('ExpenseButtonsDialog', () => {
  const user = userEvent.setup();
  const onClose = vi.fn();
  const scrollIntoView = vi.fn();
  let stored: ManagedExpenseCategory[];
  let list: () => Response;
  let saves: Array<(body: Record<string, unknown>) => Response | Promise<Response>>;
  let sent: Array<{ method: string; path: string; body: Record<string, unknown> }>;

  beforeEach(() => {
    vi.resetAllMocks();
    Element.prototype.scrollIntoView = scrollIntoView;
    stored = [
      category('Ice'),
      category('Helper', {
        readyAmounts: [{ label: 'Both', amountCents: cents(1_550) }],
      }),
      category('Salary', { needsStaffName: true, isHidden: true }),
    ];
    list = () => reply(200, stored);
    saves = [];
    sent = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: RequestInit) => {
        if (init.method === 'GET') return list();
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        sent.push({
          method: init.method!,
          path: new URL(url).pathname,
          body,
        });
        const next = saves.shift();
        if (!next) throw new Error('A save was not expected');
        return next(body);
      }),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  async function open() {
    render(<ExpenseButtonsDialog onClose={onClose} />);
    await screen.findByRole('list');
  }

  const press = (name: string) =>
    user.click(screen.getByRole('button', { name }));
  const names = () =>
    screen
      .getAllByRole('listitem')
      .map((item) => item.querySelector('strong')?.textContent);
  const editor = () => within(screen.getAllByRole('dialog').at(-1)!);

  it('lists the buttons with their amounts, rules and hidden mark', async () => {
    await open();
    const [ice, helper, salary] = screen.getAllByRole('listitem');
    expect(within(ice!).queryByText('Hidden')).toBeNull();
    expect(helper).toHaveTextContent('Both ₱15.50');
    expect(salary).toHaveTextContent('SalaryHidden');
    expect(salary).toHaveTextContent('Asks who took the money');
    expect(screen.getByRole('button', { name: 'Move Ice up' })).toBeDisabled();
    expect(
      screen.getByRole('button', { name: 'Move Salary down' }),
    ).toBeDisabled();
    expect(screen.queryByRole('button', { name: /delete/i })).toBeNull();
  });

  it('moves a button and keeps the focus on it', async () => {
    saves = [
      ({ ids }) =>
        reply(
          200,
          (ids as string[]).map((id) => stored.find((one) => one.id === id)),
        ),
    ];
    await open();
    await press('Move Helper up');
    await waitFor(() => expect(names()).toEqual(['Helper', 'Ice', 'Salary']));
    expect(sent[0]).toEqual({
      method: 'PUT',
      path: '/expense-categories/order',
      body: { ids: ['helper', 'ice', 'salary'] },
    });
    // It is first now, so only "down" is left.
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Move Helper down' }),
      ).toHaveFocus(),
    );
  });

  it('hides a button and shows it again', async () => {
    saves = [
      () => reply(200, { ...stored[0], isHidden: true }),
      () => reply(200, stored[0]),
    ];
    await open();
    await press('Hide Ice');
    expect(await screen.findByRole('button', { name: 'Show Ice' })).toHaveFocus();
    expect(screen.getByRole('status')).toHaveTextContent('Ice is hidden');
    await press('Show Ice');
    expect(await screen.findByRole('button', { name: 'Hide Ice' })).toBeVisible();
    expect(sent.map(({ body }) => body)).toEqual([
      { isHidden: true },
      { isHidden: false },
    ]);
  });

  it('loads the list again after a change that was refused', async () => {
    saves = [
      () => reply(409, { message: 'Not saved. The list of buttons changed.' }),
    ];
    await open();
    stored = [category('Water'), ...stored];
    await press('Move Ice down');
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The list of buttons changed',
    );
    expect(scrollIntoView.mock.contexts).toContain(screen.getByRole('alert'));
    expect(names()).toEqual(['Water', 'Ice', 'Helper', 'Salary']);
  });

  it('asks to sign in again when the session ended', async () => {
    saves = [() => reply(403, { message: 'Forbidden resource' })];
    await open();
    await press('Hide Ice');
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Not saved. Sign in again, then save.',
    );
  });

  it('adds a button with two ready amounts, and sends the same ID after a lost reply', async () => {
    saves = [
      () => Promise.reject(new TypeError('Failed to fetch')),
      (body) => reply(201, category('Gas', { readyAmounts: body.readyAmounts as never })),
    ];
    await open();
    await press('Add a button');
    await user.type(editor().getByRole('textbox', { name: /^Name/ }), ' Gas ');
    await press('Add a ready amount');
    expect(
      editor().getByRole('textbox', { name: 'Label (optional)' }),
    ).toHaveFocus();
    await user.keyboard('One tank');
    await user.type(editor().getByRole('textbox', { name: /^Amount/ }), '90');
    await press('Add a ready amount');
    await user.type(
      editor().getAllByRole('textbox', { name: /^Amount/ })[1]!,
      '45.5',
    );
    await press('Save');
    expect(await editor().findByRole('alert')).toHaveTextContent(
      'could not confirm',
    );
    expect(scrollIntoView.mock.contexts).toContain(editor().getByRole('alert'));
    await press('Save');
    await waitFor(() => expect(screen.getAllByRole('dialog')).toHaveLength(1));
    expect(names().at(-1)).toBe('Gas');
    expect(sent[0]!.body).toEqual({
      clientGeneratedId: expect.any(String),
      name: 'Gas',
      readyAmounts: [
        { label: 'One tank', amountCents: 9_000 },
        { label: null, amountCents: 4_550 },
      ],
    });
    expect(sent[1]).toEqual(sent[0]);
  });

  it('renames a button, removes its amount, and says what a rename does', async () => {
    saves = [() => reply(200, category('Assistant', { id: 'helper' }))];
    await open();
    await press('Edit Helper');
    const name = editor().getByRole('textbox', { name: /^Name/ });
    expect(name).toHaveAccessibleDescription(/keep the old name in reports/);
    expect(editor().getByRole('textbox', { name: /^Amount/ })).toHaveValue(
      '15.50',
    );
    await user.clear(name);
    await user.type(name, 'Assistant');
    await press('Remove ready amount 1');
    await press('Save');
    await waitFor(() => expect(names()).toEqual(['Ice', 'Assistant', 'Salary']));
    expect(sent[0]).toEqual({
      method: 'PATCH',
      path: '/expense-categories/helper',
      body: { name: 'Assistant', readyAmounts: [] },
    });
  });

  it('does not save an empty name or a wrong amount', async () => {
    await open();
    await press('Add a button');
    await press('Save');
    const name = editor().getByRole('textbox', { name: /^Name/ });
    expect(name).toHaveAccessibleDescription('Enter a name.');
    expect(name).toHaveFocus();
    await user.type(name, 'Gas');
    await press('Add a ready amount');
    await user.type(editor().getByRole('textbox', { name: /^Amount/ }), '0');
    await press('Save');
    expect(editor().getByRole('textbox', { name: /^Amount/ })).toBeInvalid();
    expect(editor().getByRole('textbox', { name: /^Amount/ })).toHaveFocus();
    await user.type(
      editor().getByRole('textbox', { name: /^Amount/ }),
      '{Backspace}1000000.01',
    );
    await press('Save');
    expect(
      editor().getByRole('textbox', { name: /^Amount/ }),
    ).toHaveAccessibleDescription(
      'A ready amount can be at most ₱1,000,000.00.',
    );
    expect(sent).toHaveLength(0);
  });

  it('puts a used name beside the name, and takes a new ID for the next try', async () => {
    saves = [
      () =>
        reply(409, {
          message: 'Not saved. Another button has this name.',
          reason: 'EXPENSE_CATEGORY_NAME_TAKEN',
        }),
      () => reply(201, category('Gas')),
    ];
    await open();
    await press('Add a button');
    const name = editor().getByRole('textbox', { name: /^Name/ });
    await user.type(name, 'Ice');
    await press('Save');
    await waitFor(() =>
      expect(name).toHaveAccessibleDescription(/Another button has this name/),
    );
    await user.clear(name);
    await user.type(name, 'Gas');
    await press('Save');
    await waitFor(() => expect(names()).toContain('Gas'));
    expect(sent[1]!.body.clientGeneratedId).not.toBe(
      sent[0]!.body.clientGeneratedId,
    );
  });

  it('keeps the typed values and takes a new ID when a used ID saved nothing', async () => {
    saves = [
      () =>
        reply(409, {
          message: 'This entry was not saved. Record it again.',
          reason: 'ALREADY_SAVED_DIFFERENTLY',
        }),
      () => reply(201, category('Gas')),
    ];
    await open();
    await press('Add a button');
    await user.type(editor().getByRole('textbox', { name: /^Name/ }), 'Gas');
    await press('Save');
    expect(await editor().findByRole('alert')).toHaveTextContent(
      'This entry was not saved',
    );
    await press('Save');
    await waitFor(() => expect(names()).toContain('Gas'));
    expect(sent[1]!.body.clientGeneratedId).not.toBe(
      sent[0]!.body.clientGeneratedId,
    );
  });

  it('shows the saved button when an earlier try arrived with other values', async () => {
    saves = [
      () => Promise.reject(new TypeError('Failed to fetch')),
      () =>
        reply(409, {
          message: 'Saved already',
          reason: 'ALREADY_SAVED_DIFFERENTLY',
          savedId: 'gas',
        }),
    ];
    await open();
    await press('Add a button');
    const name = editor().getByRole('textbox', { name: /^Name/ });
    await user.type(name, 'Gas');
    await press('Save');
    await editor().findByRole('alert');
    await user.type(name, 'oline');
    stored = [...stored, category('Gas')];
    await press('Save');
    expect(await screen.findByText(/Your first try was saved/)).toBeVisible();
    await waitFor(() => expect(names()).toContain('Gas'));
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
  });

  it('offers another try when the list does not load', async () => {
    list = () => reply(500, {});
    render(<ExpenseButtonsDialog onClose={onClose} />);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'could not be loaded',
    );
    list = () => reply(200, stored);
    await press('Try again');
    expect(await screen.findByRole('list')).toBeVisible();
    await press('Done');
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
