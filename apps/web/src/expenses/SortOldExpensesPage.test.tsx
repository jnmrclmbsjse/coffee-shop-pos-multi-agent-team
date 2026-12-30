import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { BrowserRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  cents,
  type OldExpenseList,
  type OldExpenseWording,
} from '@coffee-shop/shared';
import { SortOldExpensesPage } from './SortOldExpensesPage';

const category = (name: string, values = {}) => ({
  id: name.toLowerCase(),
  name,
  isHidden: false,
  needsStaffName: false,
  ...values,
});

const wording = (
  description: string,
  values: Partial<OldExpenseWording> = {},
): OldExpenseWording => ({
  id: description,
  category: null,
  description,
  entryCount: 1,
  totalCents: cents(5_000),
  firstDate: '2095-11-03',
  lastDate: '2095-11-03',
  savedCategoryId: null,
  suggestedCategoryId: null,
  ...values,
});

const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status });

describe('SortOldExpensesPage', () => {
  const user = userEvent.setup();
  const confirm = vi.fn<() => boolean>();
  let stored: OldExpenseList;
  let loads: Array<() => Response>;
  let saves: Array<() => Response | Promise<Response>>;
  let sent: Array<Record<string, unknown>>;

  /** What the server does with a save. */
  function saveAll(): Response {
    const { choices } = sent.at(-1) as {
      choices: { wordingId: string; expenseCategoryId: string }[];
    };
    stored = {
      ...stored,
      wordings: stored.wordings.map((one) => {
        const choice = choices.find(({ wordingId }) => wordingId === one.id);
        return choice
          ? {
              ...one,
              savedCategoryId: choice.expenseCategoryId,
              suggestedCategoryId: null,
            }
          : one;
      }),
    };
    return reply(200, stored);
  }

  beforeEach(() => {
    window.history.replaceState(null, '', '/reports/expenses/sort');
    confirm.mockReset().mockReturnValue(false);
    vi.stubGlobal('confirm', confirm);
    stored = {
      categories: [
        category('Ice'),
        category('Water'),
        category('Gas', { isHidden: true }),
        category('Salary', { needsStaffName: true }),
      ],
      wordings: [
        wording('Tube ice', {
          entryCount: 12,
          totalCents: cents(123_450),
          lastDate: '2095-11-20',
          suggestedCategoryId: 'ice',
        }),
        wording('Mineral and grab', { category: 'Drinks' }),
        wording('Maya', { suggestedCategoryId: 'salary' }),
        wording('Old tank', { savedCategoryId: 'gas' }),
        wording('Tubig', { savedCategoryId: 'water' }),
      ],
    };
    loads = [];
    saves = [];
    sent = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: RequestInit) => {
        if (init.method === 'GET') {
          expect(new URL(url).pathname).toBe('/old-expenses');
          return (loads.shift() ?? (() => reply(200, stored)))();
        }
        expect([init.method, new URL(url).pathname]).toEqual([
          'PUT',
          '/old-expenses/categories',
        ]);
        sent.push(JSON.parse(String(init.body)) as Record<string, unknown>);
        const next = saves.shift();
        if (!next) throw new Error('A save was not expected');
        return next();
      }),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  async function open() {
    render(
      <BrowserRouter>
        <SortOldExpensesPage />
      </BrowserRouter>,
    );
    await screen.findByRole('button', { name: /^To sort/ });
  }
  const rowOf = (words: string) => screen.getByRole('row', { name: new RegExp(`^${words}`) });
  const choice = (words: string) =>
    within(rowOf(words)).getByRole<HTMLSelectElement>('combobox');
  const press = (name: string | RegExp) =>
    user.click(screen.getByRole('button', { name }));
  const words = () =>
    screen.getAllByRole('rowheader').map((cell) => cell.textContent);

  it('lists the wordings, those without a suggestion first', async () => {
    await open();
    expect(screen.getByRole('button', { name: 'To sort (3)' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(screen.getByRole('button', { name: 'Sorted (2)' })).toBeVisible();
    expect(words()).toEqual([
      'Mineral and grabTyped category: Drinks',
      'Tube ice',
      'Maya',
    ]);
    expect(rowOf('Tube ice')).toHaveTextContent('12 times');
    expect(rowOf('Tube ice')).toHaveTextContent('₱1,234.50');
    expect(rowOf('Tube ice')).toHaveTextContent('3–20 Nov 2095');
    expect(rowOf('Maya')).toHaveTextContent('1 time');
    expect(rowOf('Maya')).toHaveTextContent('3 Nov 2095');
    expect(
      screen.getByRole('combobox', {
        name: 'Category for Mineral and grab, typed category Drinks',
      }),
    ).toHaveDisplayValue('Choose a category');
  });

  it('fills in a suggestion and marks it until another one is chosen', async () => {
    await open();
    expect(choice('Tube ice')).toHaveDisplayValue('Ice');
    expect(within(rowOf('Tube ice')).getByText('Suggested')).toBeVisible();
    expect(within(rowOf('Mineral')).queryByText('Suggested')).toBeNull();
    // A hidden category cannot be chosen.
    expect(
      within(choice('Tube ice'))
        .getAllByRole('option')
        .map((option) => option.textContent),
    ).toEqual(['Choose a category', 'Ice', 'Water', 'Salary']);

    await user.selectOptions(choice('Tube ice'), 'Water');
    expect(within(rowOf('Tube ice')).queryByText('Suggested')).toBeNull();
    // The row stays where it is.
    expect(words()[1]).toBe('Tube ice');
  });

  it('says that a salary category does not change pay', async () => {
    await open();
    const note = 'This does not change anyone’s pay.';
    expect(within(rowOf('Maya')).getByText(note)).toBeVisible();
    expect(within(rowOf('Mineral')).queryByText(note)).toBeNull();
    await user.selectOptions(choice('Mineral'), 'Salary');
    expect(within(rowOf('Mineral')).getByText(note)).toBeVisible();
  });

  it('saves every row with a choice, and says what is left', async () => {
    saves = [saveAll];
    await open();
    await user.selectOptions(choice('Maya'), 'Choose a category');
    await press('Save 1 category');
    const message = await screen.findByText('1 wording sorted. 2 are left.');
    expect(sent).toEqual([
      { choices: [{ wordingId: 'Tube ice', expenseCategoryId: 'ice' }] },
    ]);
    expect(message.closest('.ui-notice')).toHaveFocus();
    expect(words()).toEqual(['Mineral and grabTyped category: Drinks', 'Maya']);
    // Without a choice there is nothing to save.
    expect(screen.queryByRole('button', { name: /^Save/ })).toBeNull();
    expect(screen.getByRole('button', { name: 'Sorted (3)' })).toBeVisible();
  });

  it('says so when nothing is left', async () => {
    saves = [saveAll];
    await open();
    await user.selectOptions(choice('Mineral'), 'Water');
    await press('Save 3 categories');
    expect(
      await screen.findByText('3 wordings sorted. None are left.'),
    ).toBeVisible();
    expect(
      screen.getByRole('heading', { name: 'Every old expense has a category' }),
    ).toBeVisible();
    expect(screen.getByText('To change one, open Sorted.')).toBeVisible();
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('does not send the owner to an empty tab', async () => {
    stored.wordings = [];
    await open();
    expect(
      screen.getByRole('heading', { name: 'Every old expense has a category' }),
    ).toBeVisible();
    expect(screen.queryByText('To change one, open Sorted.')).toBeNull();
  });

  it('changes a sorted wording, and saves only that one', async () => {
    saves = [saveAll, saveAll];
    await open();
    await press('Sorted (2)');
    expect(window.location.search).toBe('?tab=sorted');
    // What is saved shows, also when its category was hidden since.
    expect(choice('Old tank')).toHaveDisplayValue('Gas (hidden)');
    expect(choice('Tubig')).toHaveDisplayValue('Water');
    expect(
      within(choice('Tubig')).queryByRole('option', { name: 'Choose a category' }),
    ).toBeNull();
    // Not the suggestions of the other tab, which the owner may not have seen.
    expect(screen.queryByRole('button', { name: /^Save/ })).toBeNull();

    // A mistake can be put back to a category that was hidden since.
    await user.selectOptions(choice('Old tank'), 'Ice');
    await user.selectOptions(choice('Old tank'), 'Gas (hidden)');
    expect(screen.queryByRole('button', { name: /^Save/ })).toBeNull();

    await user.selectOptions(choice('Tubig'), 'Ice');
    await press('Save 1 category');
    expect(await screen.findByText('1 wording changed.')).toBeVisible();
    expect(sent).toEqual([
      { choices: [{ wordingId: 'Tubig', expenseCategoryId: 'ice' }] },
    ]);
    expect(screen.queryByRole('button', { name: /^Save/ })).toBeNull();

    // The same message again takes the focus again.
    await user.selectOptions(choice('Tubig'), 'Water');
    await press('Save 1 category');
    await waitFor(() =>
      expect(
        screen.getByText('1 wording changed.').closest('.ui-notice'),
      ).toHaveFocus(),
    );
  });

  it('keeps the choices of the other tab', async () => {
    saves = [saveAll];
    await open();
    await user.selectOptions(choice('Mineral'), 'Water');
    await press('Sorted (2)');
    await user.selectOptions(choice('Tubig'), 'Ice');
    await press('Save 1 category');
    await screen.findByText('1 wording changed.');
    await press('To sort (3)');
    expect(choice('Mineral')).toHaveDisplayValue('Water');
    expect(confirm).not.toHaveBeenCalled();
  });

  it('counts only what the save really sorted', async () => {
    saves = [
      () => {
        saveAll();
        stored = {
          ...stored,
          wordings: stored.wordings.filter(({ id }) => id !== 'Maya'),
        };
        return reply(200, stored);
      },
    ];
    await open();
    await press('Save 2 categories');
    expect(
      await screen.findByText('1 wording sorted. 1 is left.'),
    ).toBeVisible();
  });

  it('keeps the choices when a save fails, and saves them again', async () => {
    saves = [
      () => Promise.reject(new TypeError('Failed to fetch')),
      () => reply(500, {}),
      saveAll,
    ];
    await open();
    await user.selectOptions(choice('Mineral'), 'Water');
    await press('Save 3 categories');
    let alert = await screen.findByRole('alert', {}, { timeout: 5_000 });
    expect(alert).toHaveTextContent('Categories not confirmed');
    expect(alert).toHaveTextContent('Your changes are still here.');
    expect(alert).toHaveFocus();
    expect(choice('Mineral')).toHaveDisplayValue('Water');

    await press('Save 3 categories');
    alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Categories not confirmed');

    await press('Save 3 categories');
    await screen.findByText('3 wordings sorted. None are left.');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(new Set(sent.map((body) => JSON.stringify(body))).size).toBe(1);
  });

  it('shows why a save was refused, and the categories of now', async () => {
    saves = [
      () => {
        stored.categories[1]!.isHidden = true;
        return reply(400, {
          message:
            'The category "Water" is hidden. Choose another one.',
          reason: 'EXPENSE_CATEGORY_NOT_AVAILABLE',
        });
      },
    ];
    await open();
    await user.selectOptions(choice('Mineral'), 'Water');
    await press('Save 3 categories');
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The category "Water" is hidden.',
    );
    await waitFor(() =>
      expect(choice('Mineral')).toHaveDisplayValue('Water (hidden)'),
    );
    expect(
      within(choice('Maya')).queryByRole('option', { name: /Water/ }),
    ).toBeNull();

    // The others can be saved without it.
    expect(choice('Mineral')).toHaveAccessibleDescription(
      'This category is hidden now. Choose another one.',
    );
    saves = [saveAll];
    await press('Save 2 categories');
    await screen.findByText('2 wordings sorted. 1 is left.');
    expect(sent.at(-1)).toEqual({
      choices: [
        { wordingId: 'Tube ice', expenseCategoryId: 'ice' },
        { wordingId: 'Maya', expenseCategoryId: 'salary' },
      ],
    });
  });

  it.each([
    [
      401,
      'Sign in again. Then choose the categories that were not saved yet.',
    ],
    [400, 'Your choices are still here. Wait a moment, then save again.'],
  ])('uses its own words for another refusal (%i)', async (status, text) => {
    saves = [
      () => reply(status, { message: 'choices must be right', reason: 'X' }),
    ];
    await open();
    await press('Save 2 categories');
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(text);
    expect(alert).not.toHaveTextContent('choices must be right');
  });

  it('shows what a partner chose after the own save', async () => {
    saves = [
      saveAll,
      () => {
        saveAll();
        const mineral = stored.wordings.find(
          ({ id }) => id === 'Mineral and grab',
        )!;
        mineral.savedCategoryId = 'ice';
        return reply(200, stored);
      },
    ];
    await open();
    await user.selectOptions(choice('Mineral'), 'Water');
    await press('Save 3 categories');
    await screen.findByText('3 wordings sorted. None are left.');
    await press('Sorted (5)');
    await user.selectOptions(choice('Tubig'), 'Ice');
    await press('Save 1 category');
    await screen.findByText('1 wording changed.');
    expect(choice('Mineral')).toHaveDisplayValue('Ice');
    expect(screen.queryByRole('button', { name: /^Save/ })).toBeNull();
  });

  it('forgets an empty choice once a partner sorted the wording', async () => {
    saves = [
      () => {
        saveAll();
        stored.wordings.find(({ id }) => id === 'Maya')!.savedCategoryId =
          'salary';
        return reply(200, stored);
      },
    ];
    await open();
    await user.selectOptions(choice('Maya'), 'Choose a category');
    await press('Save 1 category');
    await screen.findByText('1 wording sorted. 1 is left.');
    await press('Sorted (4)');
    expect(choice('Maya')).toHaveDisplayValue('Salary');
    expect(screen.queryByRole('button', { name: /^Save/ })).toBeNull();
  });

  it('takes a message away when it is about something else', async () => {
    saves = [saveAll, () => reply(500, {})];
    await open();
    await press('Save 2 categories');
    await screen.findByText('2 wordings sorted. 1 is left.');
    await user.selectOptions(choice('Mineral'), 'Water');
    expect(screen.queryByText(/wordings sorted/)).toBeNull();

    await press('Save 1 category');
    await screen.findByRole('alert');
    await press('Sorted (4)');
    expect(screen.queryByRole('alert')).toBeNull();

    saves = [saveAll];
    await user.selectOptions(choice('Tubig'), 'Ice');
    await press('Save 1 category');
    await screen.findByText('1 wording changed.');
    await press('To sort (1)');
    expect(screen.queryByText('1 wording changed.')).toBeNull();
  });

  it('describes a choice with the notes that show', async () => {
    await open();
    expect(choice('Maya')).toHaveAccessibleDescription(
      'Suggested This does not change anyone’s pay.',
    );
    expect(choice('Mineral')).not.toHaveAttribute('aria-describedby');
  });

  it('keeps the choices still while they are saved', async () => {
    let finish = () => {};
    saves = [
      () =>
        new Promise((resolve) => {
          finish = () => resolve(saveAll());
        }),
    ];
    await open();
    await press('Save 2 categories');
    expect(choice('Mineral')).toBeDisabled();
    finish();
    await screen.findByText('2 wordings sorted. 1 is left.');
    expect(choice('Mineral')).toBeEnabled();
  });

  it('saves the most that fits in one request, and then the rest', async () => {
    stored.wordings = Array.from({ length: 902 }, (_, index) =>
      wording(`Bag ${index}`, { suggestedCategoryId: 'ice' }),
    );
    saves = [saveAll, saveAll];
    await open();
    // By text, because a search by role is slow with this many rows.
    await user.click(screen.getByText('Save 900 categories'));
    await screen.findByText('900 wordings sorted. 2 are left.');
    await press('Save 2 categories');
    await screen.findByText('2 wordings sorted. None are left.');
    expect(sent.map(({ choices }) => (choices as unknown[]).length)).toEqual([
      900, 2,
    ]);
  }, 30_000);

  it('says so when the list cannot be loaded, and tries again', async () => {
    loads = [() => reply(500, {})];
    render(
      <BrowserRouter>
        <SortOldExpensesPage />
      </BrowserRouter>,
    );
    expect(screen.getByText('Loading old expenses…')).toBeVisible();
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The old expenses could not be loaded.',
    );
    await press('Try again');
    expect(await screen.findByRole('button', { name: 'To sort (3)' })).toBeVisible();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('asks before choices are lost, and not for suggestions alone', async () => {
    saves = [saveAll];
    await open();
    const leave = () =>
      user.click(screen.getByRole('link', { name: 'Back to the expenses report' }));
    await user.selectOptions(choice('Mineral'), 'Water');
    await leave();
    expect(confirm).toHaveBeenCalledWith(
      'Some categories you chose are not saved. Leave without saving them?',
    );
    expect(window.location.pathname).toBe('/reports/expenses/sort');

    // From the other tab, the question says where they are.
    await press('Sorted (2)');
    await leave();
    expect(confirm).toHaveBeenLastCalledWith(
      'Some categories you chose under To sort are not saved. Leave without saving them?',
    );
    await user.selectOptions(choice('Tubig'), 'Ice');
    await press('To sort (3)');
    await user.selectOptions(choice('Mineral'), 'Choose a category');
    await leave();
    expect(confirm).toHaveBeenLastCalledWith(
      'Some categories you chose under Sorted are not saved. Leave without saving them?',
    );
    await press('Sorted (2)');
    await user.selectOptions(choice('Tubig'), 'Water');
    await press('To sort (3)');
    confirm.mockClear();
    await leave();
    expect(confirm).not.toHaveBeenCalled();
    expect(window.location.pathname).toBe('/reports/expenses');
  });

  it('does not ask after everything is saved', async () => {
    saves = [saveAll];
    await open();
    await user.selectOptions(choice('Mineral'), 'Water');
    await press('Save 3 categories');
    await screen.findByText('3 wordings sorted. None are left.');
    await user.click(
      screen.getByRole('link', { name: 'Back to the expenses report' }),
    );
    expect(confirm).not.toHaveBeenCalled();
    expect(window.location.pathname).toBe('/reports/expenses');
  });
});
