import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  cents,
  CountMethod,
  DayType,
  MovementType,
  NO_ITEM_SIZES,
  StockBaseUnit,
  type CreateStockMovementInput,
  type StockMovementListItem,
} from '@coffee-shop/shared';
import { SignedInAs } from '../auth/session-test-utils';
import { chooseItem } from '../test/choose-item';
import { DeliveriesPage } from './DeliveriesPage';
import { StockMovementsPage } from './StaffInventoryPages';

const NOT_AN_ITEM = 'Choose an item from the list.';

const item = (id: string, name: string, categoryName: string, more: object = {}) => ({
  ...NO_ITEM_SIZES,
  id,
  name,
  size: null as string | null,
  unit: 'pcs',
  active: true,
  countMethod: CountMethod.QUANTITY,
  critical: false,
  reconciled: false,
  categoryId: categoryName,
  categoryName,
  category: { id: categoryName, name: categoryName },
  lastStorageQuarters: null,
  lastStorageDate: null,
  ...more,
});

const milk = item('milk', 'Milk', 'Dairy', {
  unit: 'carton',
  baseUnit: StockBaseUnit.ML,
  fullSize: 1000,
  packName: 'case',
  packSize: 12_000,
});
const lidsId = 'f82df0bd-a75b-4e8d-9f93-54dc8bc24446';
const lids = item(lidsId, 'Lids', 'Cups', {
  baseUnit: StockBaseUnit.PIECE,
  fullSize: 1,
  packName: 'pack',
  packSize: 50,
});
const straws = item('straws', 'Straws', 'Paper');
const strawberry = item('berry', 'Strawberry', 'Fruit');
const hotCup = item('hot', 'Cup', 'Hot drinks', { size: '16oz' });
const coldCup = item('cold', 'Cup', 'Cold drinks', { size: '16oz' });
const ITEMS = [milk, lids, straws, strawberry, hotCup, coldCup];

const staff = [{ id: 'maya', displayName: 'Maya' }];

type Answer = [status: number, body: unknown] | 'lost' | Promise<unknown>;

describe.each([
  ['the owner', <DeliveriesPage key="owner" />, true],
  ['staff', <StockMovementsPage key="staff" />, false],
])('finding the item of a delivery, for %s', (_who, page, isOwner) => {
  let items: typeof ITEMS;
  let today: StockMovementListItem[];
  let saves: CreateStockMovementInput[];
  let answers: Answer[];
  let historyQueries: string[];
  let sheetIsOpen: boolean;

  beforeEach(() => {
    sheetIsOpen = true;
    items = ITEMS;
    today = [];
    saves = [];
    answers = [];
    historyQueries = [];
    const json = (status: number, body: unknown) =>
      new Response(JSON.stringify(body), { status });
    const businessDay = {
      isOpen: true,
      businessDate: '2026-07-30',
      dayType: DayType.NORMAL,
      openingFloatCents: cents(0),
      openedByDisplayName: 'Maya',
      openedAt: '2026-07-30T00:00:00.000Z',
    };
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      const { pathname, search } = new URL(url);
      if (init?.method === 'POST') {
        const input = JSON.parse(String(init.body)) as CreateStockMovementInput;
        saves.push(input);
        const answer = await answers.shift();
        if (answer === 'lost') throw new TypeError('Failed to fetch');
        if (Array.isArray(answer)) return json(answer[0], answer[1]);
        const saved = entry(input);
        today = [saved, ...today];
        return json(201, saved);
      }
      if (pathname.endsWith('/history')) {
        historyQueries.push(search);
        return json(200, {
          entries: [],
          page: 1,
          pageSize: 25,
          totalEntries: 0,
          totalPages: 1,
        });
      }
      if (pathname.endsWith('/movements')) {
        return json(200, { businessDay, movements: today });
      }
      if (pathname.endsWith('/closing-sheet')) {
        return json(200, {
          phase: 'close',
          businessDay: { ...businessDay, isOpen: sheetIsOpen },
          items: sheetIsOpen ? items : [],
          submittedCount: null,
          lastClosingCount: null,
        });
      }
      return json(200, pathname.endsWith('/items') ? items : staff);
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  const entry = (input: CreateStockMovementInput): StockMovementListItem => ({
    id: `saved-${saves.length}`,
    locationId: null,
    businessDate: '2026-07-30',
    inventoryItemId: input.inventoryItemId,
    itemName: items.find(({ id }) => id === input.inventoryItemId)!.name,
    type: input.type,
    quantity: input.quantity,
    baseUnit: input.baseUnit ?? null,
    recordedByStaffMemberId: null,
    recordedByNameSnapshot: 'Maya',
    reason: input.reason ?? null,
    recordedAt: '2026-07-30T02:00:00.000Z',
    correctsStockMovementId: null,
    correctedByStockMovementId: null,
  });

  type User = ReturnType<typeof userEvent.setup>;
  async function open(): Promise<User> {
    render(
      <SignedInAs staffMemberId={null}>
        <MemoryRouter>{page}</MemoryRouter>
      </SignedInAs>,
    );
    await screen.findAllByRole('combobox', { name: 'Item' });
    await waitFor(() => expect(field()).toBeEnabled());
    return userEvent.setup();
  }

  const saveButton = () =>
    screen.getByRole('button', {
      name: isOwner ? /^(Save (delivery|wastage)|Saving…)$/ : /^Record/,
    });
  const form = () => within(saveButton().closest('form')!);
  const field = () => form().getByRole('combobox', { name: 'Item' });
  const choose = (user: User, text: string, row?: string) =>
    chooseItem(user, field(), text, row);
  const plainAmount = () =>
    form().getByLabelText(isOwner ? /^Amount/ : /^Total amount/);
  const saved = () =>
    screen.findByText(isOwner ? /(Delivery|Wastage) saved/ : /^Movement recorded/);
  const entries = () =>
    within(
      screen.getByRole('list', {
        name: isOwner ? 'Entries of the open day' : 'Entries of 30 Jul 2026',
      }),
    );

  /** Two single units: nothing is missing. */
  async function fillSingle(user: User, text: string, row?: string) {
    await choose(user, text, row);
    if (isOwner) {
      await user.click(form().getByRole('radio', { name: 'Total amount' }));
    }
    await user.type(plainAmount(), '2');
  }

  it('keeps the sent item while a save runs', async () => {
    const user = await open();
    let reply = () => {};
    answers = [new Promise<void>((resolve) => (reply = resolve))];
    await fillSingle(user, 'Straws');
    await user.click(saveButton());
    expect(saves).toHaveLength(1);

    await user.click(field());
    await user.keyboard('Milk{Enter}');
    expect(field()).toHaveValue('Straws');
    expect(form().queryByRole('button', { name: 'Clear item' })).toBeNull();
    expect(form().queryByRole('listbox')).toBeNull();

    await act(async () => reply());
    await saved();
    if (isOwner) {
      expect(form().getByText(/^2 pieces of Straws\./)).toBeVisible();
    }
    expect(entries().getByText('Straws')).toBeVisible();
    expect(saves).toHaveLength(1);
    expect(saves[0]!.inventoryItemId).toBe('straws');
  });

  it('is empty, closed and ready for the next item after a save', async () => {
    const user = await open();
    await fillSingle(user, 'Straws');
    await user.click(saveButton());
    await saved();

    await waitFor(() => expect(field()).toHaveFocus());
    expect(field()).toHaveValue('');
    expect(field()).toHaveAttribute('aria-expanded', 'false');
    await user.click(saveButton());
    expect(form().getByText(isOwner ? 'Choose an item.' : /^Select an item/)).toBeVisible();
    expect(saves).toHaveLength(1);
  });

  it('keeps the amounts when the same item is chosen again', async () => {
    const user = await open();
    await choose(user, 'Milk');
    await user.type(form().getByLabelText(/^How many/), '3');
    if (isOwner) {
      await user.clear(form().getByLabelText(/^In one /));
      await user.type(form().getByLabelText(/^In one /), '10');
    }
    const total = isOwner
      ? '3 cases of 10 cartons = 30 cartons'
      : '3 cases of 12 cartons = 36 cartons';
    const before = form().getByText(total, { exact: false }).textContent;

    await choose(user, 'milk', 'Milk');
    await user.click(field());
    await user.keyboard('{Enter}');
    expect(form().getByLabelText(/^How many/)).toHaveValue(3);
    if (isOwner) expect(form().getByLabelText(/^In one /)).toHaveValue(10);
    expect(form().getByText(total, { exact: false }).textContent).toBe(before);
  });

  it('follows the rule of each screen when another packed item is chosen', async () => {
    const user = await open();
    await choose(user, 'Milk');
    await user.type(form().getByLabelText(/^How many cases/), '3');
    await choose(user, 'Lids');

    const packs = form().getByLabelText(/^How many packs/);
    expect(packs).toHaveValue(isOwner ? 3 : null);
    if (isOwner) expect(form().getByLabelText(/^In one /)).toHaveValue(50);
    else await user.type(packs, '3');
    await user.click(saveButton());
    await saved();
    expect(saves).toEqual([
      {
        clientGeneratedId: expect.any(String),
        inventoryItemId: lidsId,
        type: MovementType.DELIVERY,
        quantity: 150,
        baseUnit: StockBaseUnit.PIECE,
        reason: '3 packs of 50',
        ...(isOwner ? {} : { recordedByStaffMemberId: null }),
        seenDeliveryIds: [],
        businessDate: '2026-07-30',
      },
    ]);
  });

  it.each([
    ['one match', 'strawb', false],
    ['many matches', 'straw', false],
    ['no match', 'sugar', false],
    ['a chosen item that was then edited', 'x', true],
  ])('sends nothing with %s in the field', async (_label, text, isAfterChoice) => {
    const user = await open();
    await fillSingle(user, 'Straws');
    if (!isAfterChoice) await user.clear(field());
    await user.type(field(), text);
    expect(form().queryByText(NOT_AN_ITEM)).toBeNull();
    await user.click(saveButton());

    expect(form().getByText(NOT_AN_ITEM)).toBeVisible();
    expect(field()).toHaveAccessibleDescription(NOT_AN_ITEM);
    expect(field()).toHaveFocus();
    expect(saves).toEqual([]);

    await user.click(field());
    await chooseItem(user, field(), 'Strawberry');
    expect(form().queryByText(NOT_AN_ITEM)).toBeNull();
    await user.click(saveButton());
    await saved();
    expect(saves).toHaveLength(1);
    expect(saves[0]).toMatchObject({ inventoryItemId: 'berry', quantity: 2 });
  });

  it('does not send the form with Enter in the closed field', async () => {
    const user = await open();
    await fillSingle(user, 'Straws');
    field().focus();
    expect(field()).toHaveAttribute('aria-expanded', 'false');
    await user.keyboard('{Enter}');

    expect(saves).toEqual([]);
  });

  it('chooses pasted text only after a yes', async () => {
    const user = await open();
    await user.click(field());
    await user.paste('  STRAWS ');
    expect(form().getByRole('option', { name: /^Straws/ })).toHaveClass('is-marked');
    await user.keyboard('{Enter}');
    expect(field()).toHaveValue('Straws');
  });

  it('names the category when two items have the same name and size', async () => {
    const user = await open();
    await fillSingle(user, '16oz cold', 'Cup');
    expect(field()).toHaveValue('Cup · 16oz (Cold drinks)');
    answers = [
      [
        409,
        {
          message: 'repeat',
          reason: 'LIKELY_REPEAT',
          repeats: [entry({ ...saves[0]!, inventoryItemId: 'cold', type: 'DELIVERY', quantity: 2 } as CreateStockMovementInput)],
        },
      ],
    ];
    await user.click(saveButton());
    const question = await screen.findByRole('dialog');
    expect(question).toHaveTextContent('Cup · 16oz (Cold drinks)');
    await user.click(
      within(question).getByRole('button', { name: 'Save as another delivery' }),
    );

    await saved();
    if (isOwner) {
      expect(form().getByText(/^2 pieces of Cup · 16oz \(Cold drinks\)\./)).toBeVisible();
    }
    expect(entries().getByText('Cup · 16oz (Cold drinks)')).toBeVisible();
    expect(saves[1]!.inventoryItemId).toBe('cold');
  });

  it('adds the unit when the category is the same too', async () => {
    items = [
      item('beans-bag', 'Beans', 'Coffee', { unit: 'bag' }),
      item('beans-box', 'Beans', 'Coffee', { unit: 'box' }),
    ];
    const user = await open();
    await user.click(field());
    expect(
      screen
        .getAllByRole('option')
        .filter((row) => row.closest('[role="listbox"]'))
        .map((row) => row.textContent),
    ).toEqual(['BeansCoffee · bag', 'BeansCoffee · box']);
    await user.click(screen.getByRole('option', { name: /box$/ }));
    expect(field()).toHaveValue('Beans (Coffee, box)');
  });

  it('does not offer an item that is switched off, and recovers when it was just switched off', async () => {
    if (isOwner) {
      items = ITEMS.map((one) => (one === milk ? { ...one, active: false } : one));
    } else items = ITEMS.filter((one) => one !== milk);
    const user = await open();
    await user.type(field(), 'milk');
    expect(
      within(form().getByRole('listbox')).queryByRole('option'),
    ).toBeNull();
    expect(form().getByText('No item matches.', { selector: 'p' })).toBeVisible();

    answers = [
      [400, { message: 'inventoryItemId must reference an active inventory item' }],
    ];
    await fillSingle(user, 'Straws');
    await user.click(saveButton());
    expect(await form().findByRole('alert')).toBeVisible();
    await choose(user, 'Strawberry');
    await user.click(saveButton());
    await saved();
    expect(saves[1]).toMatchObject({ inventoryItemId: 'berry', quantity: 2 });
  });

  it('sends one entry for a double tap on the button', async () => {
    const user = await open();
    let reply = () => {};
    answers = [new Promise<void>((resolve) => (reply = resolve))];
    await fillSingle(user, 'Straws');
    await user.dblClick(saveButton());
    await act(async () => reply());
    await saved();

    expect(saves).toHaveLength(1);
    expect(entries().getAllByRole('listitem')).toHaveLength(1);
  });

  it('shows the first save when its reply was lost and another item was chosen', async () => {
    const user = await open();
    answers = ['lost'];
    await fillSingle(user, 'Straws');
    await user.click(saveButton());
    await form().findByText(/We could not confirm/);
    answers = [
      [409, { message: 'saved', reason: 'ALREADY_SAVED_DIFFERENTLY', savedId: 'saved-1' }],
    ];
    today = [entry(saves[0]!)];
    await choose(user, 'Strawberry');
    await user.click(saveButton());

    expect(await screen.findByText(/^An earlier try was saved\./)).toBeVisible();
    expect(screen.queryByText(/^Movement recorded|^Delivery saved/)).toBeNull();
    expect(entries().getByText('Straws')).toBeVisible();
  });

  if (isOwner) {
    it('keeps the type after a save, refuses 0 and stops the reason at 80', async () => {
      const user = await open();
      expect(form().getByText(/They would count twice\./)).toBeVisible();
      await user.click(form().getByRole('radio', { name: 'Wastage' }));
      await fillSingle(user, 'Straws');
      await user.clear(plainAmount());
      await user.type(plainAmount(), '0');
      await user.click(saveButton());
      expect(form().getByText('Enter a whole number, 1 or more.')).toBeVisible();
      expect(saves).toEqual([]);

      expect(form().getByLabelText(/^Reason/)).toHaveAttribute('maxlength', '80');
      await user.type(plainAmount(), '3');
      await user.click(saveButton());
      await saved();
      expect(saves[0]).toMatchObject({ type: 'WASTAGE', quantity: 3 });
      expect(form().getByRole('radio', { name: 'Wastage' })).toBeChecked();
    });

    it('goes back to the filter in use when unknown text is left in the history', async () => {
      const user = await open();
      const filter = within(
        screen.getByRole('region', { name: 'History' }),
      ).getByRole('combobox', { name: 'Item' });
      await chooseItem(user, filter, 'Lids');
      await waitFor(() => expect(historyQueries.at(-1)).toContain(lidsId));
      const asked = historyQueries.length;
      await user.type(filter, 'zz');
      expect(filter).toHaveValue('zz');
      await user.click(document.body);

      expect(filter).toHaveValue('Lids');
      expect(historyQueries).toHaveLength(asked);
    });
  } else {
    it('asks to try again when the day opened between two answers', async () => {
      sheetIsOpen = false;
      render(
        <SignedInAs staffMemberId={null}>
          <MemoryRouter>{page}</MemoryRouter>
        </SignedInAs>,
      );
      const retry = await screen.findByRole('button', { name: /try again/i });
      expect(screen.queryByRole('combobox', { name: 'Item' })).toBeNull();
      sheetIsOpen = true;
      await userEvent.click(retry);
      expect(await screen.findByRole('combobox', { name: 'Item' })).toBeEnabled();
    });

    it('brings the same error into view again', async () => {
      let times = 0;
      Element.prototype.scrollIntoView = function (this: Element) {
        if (this.textContent?.includes('Enter the total amount')) times += 1;
      };
      try {
        const user = await open();
        await choose(user, 'Straws');
        await user.click(saveButton());
        expect(times).toBe(1);
        await user.click(saveButton());
        expect(times).toBe(2);
      } finally {
        delete (Element.prototype as Partial<Element>).scrollIntoView;
      }
    });

    it('keeps its own rules: 0, Delivery after a save, 120 characters and who', async () => {
      const user = await open();
      expect(
        form().getByText(/You can fix an entry until the business day closes\./),
      ).toBeVisible();
      await user.click(form().getByRole('radio', { name: 'Wastage' }));
      await choose(user, 'Straws');
      await user.type(plainAmount(), '0');
      expect(form().getByLabelText(/^Reason/)).toHaveAttribute('maxlength', '120');
      await user.type(form().getByLabelText(/^Reason/), 'Counted twice');
      await user.selectOptions(form().getByLabelText(/^Recorded by/), 'maya');
      await user.click(saveButton());
      await saved();

      expect(saves).toEqual([
        {
          clientGeneratedId: expect.any(String),
          inventoryItemId: 'straws',
          type: MovementType.WASTAGE,
          quantity: 0,
          recordedByStaffMemberId: 'maya',
          reason: 'Counted twice',
          seenDeliveryIds: [],
          businessDate: '2026-07-30',
        },
      ]);
      expect(form().getByRole('radio', { name: 'Delivery' })).toBeChecked();
    });
  }

  it('keeps the type when the row is tapped twice', async () => {
    const user = await open();
    await user.type(field(), 'Straws');
    const row = form().getByRole('option', { name: /^Straws/ });
    fireEvent.click(row);
    // It takes the second tap, so the type under it does not.
    expect(row).toBeInTheDocument();
    fireEvent.click(row);
    expect(field()).toHaveValue('Straws');
    expect(form().getByRole('radio', { name: 'Delivery' })).toBeChecked();
  });

  it('takes the error away when the same item is tapped again', async () => {
    const user = await open();
    await choose(user, 'Milk');
    await user.type(field(), 'mil');
    await user.click(saveButton());
    expect(form().getByText(NOT_AN_ITEM)).toBeInTheDocument();
    await user.click(field());
    await user.click(form().getByRole('option', { name: /^Milk/ }));
    expect(form().queryByText(NOT_AN_ITEM)).toBeNull();
  });

  it('takes the error away when text that is no item is cleared', async () => {
    const user = await open();
    await user.type(field(), 'zz');
    await user.click(saveButton());
    expect(form().getByText(NOT_AN_ITEM)).toBeInTheDocument();
    await user.click(form().getByRole('button', { name: 'Clear item' }));
    expect(form().queryByText(NOT_AN_ITEM)).toBeNull();
  });

  it('hides the total while the item is not chosen, and keeps the number', async () => {
    const user = await open();
    await choose(user, 'Milk');
    const packs = form().getByLabelText(/^How many cases/);
    await user.type(packs, '2');
    const total = /2 cases of 12 cartons = 24 cartons/;
    expect(form().getByText(total)).toBeInTheDocument();

    await user.type(field(), 'x');
    expect(form().queryByText(total)).toBeNull();
    expect(packs).toHaveValue(2);
    await choose(user, 'Milk');
    expect(form().getByText(total)).toBeInTheDocument();
  });

  it('says that there are no items yet', async () => {
    items = [];
    const user = await open();
    await user.click(field());
    expect(form().getAllByText('There are no items yet.')).not.toHaveLength(0);
    expect(form().queryByText('No item matches.')).toBeNull();
  });

  it('says when the unit of an entry is not known', async () => {
    today = [
      {
        ...entry({ inventoryItemId: 'straws', quantity: 200 } as CreateStockMovementInput),
        inventoryItemId: 'gone',
        type: MovementType.DELIVERY,
      },
    ];
    await open();
    expect(entries().getByText('Added 200 (unit not known)')).toBeInTheDocument();
  });

  it('brings the answer to a save into view', async () => {
    const seen: string[] = [];
    Element.prototype.scrollIntoView = function (this: Element) {
      seen.push(this.textContent ?? '');
    };
    try {
      const user = await open();
      await fillSingle(user, 'Straws');
      answers = ['lost'];
      await user.click(saveButton());
      await waitFor(() =>
        expect(seen.at(-1)).toContain('We could not confirm'),
      );
      await user.click(saveButton());
      await saved();
      await waitFor(() => expect(seen.at(-1)).toMatch(/recorded\.|saved/));
    } finally {
      delete (Element.prototype as Partial<Element>).scrollIntoView;
    }
  });

  it('lists the sizes of one item in order', async () => {
    items = [
      item('large', 'Cup', 'Cups', { size: '22oz' }),
      item('small', 'Cup', 'Cups', { size: '16oz' }),
    ];
    const user = await open();
    await user.click(field());
    const list = within(form().getByRole('listbox', { name: 'Item' }));
    expect(
      list.getAllByRole('option').map((row) => row.textContent),
    ).toEqual(['Cup16oz · Cups', 'Cup22oz · Cups']);
  });
});
