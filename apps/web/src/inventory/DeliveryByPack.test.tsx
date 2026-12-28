import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { chooseItem } from '../test/choose-item';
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
import { DeliveriesPage } from './DeliveriesPage';
import { StockMovementsPage } from './StaffInventoryPages';

const milk = {
  ...NO_ITEM_SIZES,
  id: 'milk',
  name: 'Milk',
  size: null,
  unit: 'carton',
  active: true,
  countMethod: CountMethod.QUANTITY,
  critical: true,
  reconciled: false,
  categoryId: 'dairy',
  categoryName: 'Dairy',
  baseUnit: StockBaseUnit.ML,
  fullSize: 1000,
  packName: 'case',
  packSize: 12_000,
  storageByPack: true,
  lastStorageQuarters: null,
  lastStorageDate: null,
};
const straws = {
  ...milk,
  ...NO_ITEM_SIZES,
  id: 'straws',
  name: 'Straws',
  unit: 'pcs',
};
const syrup = {
  ...milk,
  id: 'syrup',
  name: 'Syrup',
  unit: 'bottle',
  fullSize: 750,
  packName: 'Bottle',
  packSize: 750,
};
const cups = {
  ...milk,
  id: 'cups',
  name: 'Cups',
  unit: 'pcs',
  baseUnit: StockBaseUnit.PIECE,
  fullSize: null,
  packName: 'sleeve',
  packSize: 50,
};
// The owner gave the pack the same name as the item.
const oatMilk = { ...milk, id: 'oat', name: 'Oat milk', packName: 'Carton' };

const entry = (
  changes: Partial<StockMovementListItem> = {},
): StockMovementListItem => ({
  id: 'first',
  locationId: null,
  businessDate: '2026-07-30',
  inventoryItemId: 'milk',
  itemName: 'Milk',
  type: MovementType.DELIVERY,
  quantity: 24_000,
  baseUnit: StockBaseUnit.ML,
  recordedByStaffMemberId: null,
  recordedByNameSnapshot: 'Maya',
  reason: '2 cases of 12 cartons',
  recordedAt: '2026-07-30T02:00:00.000Z',
  correctsStockMovementId: null,
  correctedByStockMovementId: null,
  ...changes,
});

describe.each([
  ['the owner', <DeliveriesPage key="owner" />, true],
  ['the POS', <StockMovementsPage key="pos" />, false],
])('a delivery by pack from %s', (_who, page, isOwner) => {
  const fetchMock = vi.fn<typeof fetch>();
  let today: StockMovementListItem[];
  let saves: CreateStockMovementInput[];
  /** `null` is a reply that never arrives. */
  let answers: ([number, unknown] | null)[];
  let items: object[];

  beforeEach(() => {
    today = [];
    saves = [];
    answers = [];
    items = [milk, straws, syrup, oatMilk, cups];
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => {
    fetchMock.mockReset();
    vi.unstubAllGlobals();
  });

  async function open() {
    const json = (status: number, body: unknown) =>
      new Response(JSON.stringify(body), {
        status,
        headers: { 'Content-Type': 'application/json' },
      });
    fetchMock.mockImplementation(async (url, init) => {
      const path = new URL(String(url)).pathname;
      if (init?.method === 'POST') {
        const input = JSON.parse(String(init.body)) as CreateStockMovementInput;
        saves.push(input);
        const answer = answers.shift();
        if (answer === null) throw new TypeError('Failed to fetch');
        if (answer) return json(...answer);
        const saved = entry({
          id: `saved-${saves.length}`,
          inventoryItemId: input.inventoryItemId,
          type: input.type,
          quantity: input.quantity,
          baseUnit: input.baseUnit ?? null,
          reason: input.reason ?? null,
        });
        today = [saved, ...today];
        return json(201, saved);
      }
      const businessDay = {
        isOpen: true,
        businessDate: '2026-07-30',
        dayType: DayType.NORMAL,
        openingFloatCents: cents(0),
        openedByDisplayName: 'Maya',
        openedAt: '2026-07-30T00:00:00.000Z',
      };
      if (path.endsWith('/history')) {
        return json(200, { entries: [], total: 0, page: 1, pageSize: 25 });
      }
      if (path.endsWith('/movements')) {
        return json(200, { businessDay, movements: today });
      }
      if (path.endsWith('/closing-sheet')) {
        return json(200, {
          phase: 'close',
          businessDay,
          items,
          submittedCount: null,
          lastClosingCount: null,
        });
      }
      if (path.endsWith('/staff')) return json(200, []);
      if (path.endsWith('/items')) return json(200, items);
      return json(200, []);
    });
    render(
      <SignedInAs staffMemberId={null}>
        <MemoryRouter>{page}</MemoryRouter>
      </SignedInAs>,
    );
    await screen.findByLabelText(/^Item \*/);
    return userEvent.setup();
  }

  type User = ReturnType<typeof userEvent.setup>;
  const saveButton = () =>
    screen.getByRole('button', {
      name: isOwner ? /^Save (delivery|wastage)$/ : 'Record movement',
    });
  const itemField = () =>
    within(saveButton().closest('form')!).getByRole('combobox', { name: 'Item' });
  async function fill(user: User, packs: string) {
    await chooseItem(user, itemField(), 'Milk');
    await user.click(
      screen.getByRole('radio', { name: isOwner ? 'Packs' : 'Cases' }),
    );
    await user.type(
      screen.getByLabelText(/^How many cases/),
      packs,
    );
  }

  it('saves the exact amount, with the pack size of the owner', async () => {
    const user = await open();
    await fill(user, '2');
    expect(
      screen.getByText('2 cases of 12 cartons = 24 cartons'),
    ).toBeInTheDocument();
    await user.click(saveButton());

    expect(saves).toEqual([
      expect.objectContaining({
        inventoryItemId: 'milk',
        quantity: 24_000,
        baseUnit: 'ML',
        reason: '2 cases of 12 cartons',
      }),
    ]);
    expect(await screen.findAllByText(/^(Added )?24 cartons$/)).not.toHaveLength(0);
  });

  it('saves 84 cases, and refuses what is too large for the server', async () => {
    const user = await open();
    await fill(user, '8334');
    await user.click(saveButton());
    expect(screen.getByText(/^This is too large\./)).toBeInTheDocument();
    expect(saves).toEqual([]);

    const packs = screen.getByLabelText(/^How many cases/);
    await user.clear(packs);
    await user.type(packs, '84');
    await user.click(saveButton());
    expect(saves).toEqual([
      expect.objectContaining({ quantity: 1_008_000, baseUnit: 'ML' }),
    ]);
  });

  it('starts on packs when the size is known', async () => {
    const user = await open();
    const packs = () =>
      screen.getByRole('radio', { name: isOwner ? 'Packs' : /^(Cases|Packs)/ });
    await user.click(
      screen.getByRole('radio', {
        name: isOwner ? 'Total amount' : 'Single units',
      }),
    );
    await chooseItem(user, itemField(), 'Milk');
    expect(packs()).toBeChecked();
    if (isOwner) {
      expect(screen.getByLabelText(/^In one case \(cartons\)/)).toHaveValue(12);
    } else {
      await chooseItem(user, itemField(), 'Straws');
      expect(packs()).toBeDisabled();
      expect(screen.getByRole('radio', { name: 'Pieces' })).toBeChecked();

      // A pack that is one bottle: the same choice twice would not help.
      await chooseItem(user, itemField(), 'Syrup');
      const enterBy = within(screen.getByRole('group', { name: 'Enter by' }));
      expect(enterBy.getAllByRole('radio')).toHaveLength(1);
      expect(enterBy.getByRole('radio', { name: 'Bottles' })).toBeChecked();

      await chooseItem(user, itemField(), 'Oat milk');
      expect(enterBy.getAllByRole('radio')).toHaveLength(2);
      expect(enterBy.getByRole('radio', { name: 'Packs of 12' })).toBeChecked();
      await user.type(screen.getByLabelText(/^How many packs/), '2');
      expect(
        screen.getByText('2 packs of 12 cartons = 24 cartons'),
      ).toBeInTheDocument();
      await user.click(enterBy.getByRole('radio', { name: 'Single cartons' }));
      expect(
        screen.getByLabelText(/^Total amount \(cartons\)/),
      ).toBeEnabled();
    }
  });

  it('says to enter 1 or more', async () => {
    const user = await open();
    await chooseItem(user, itemField(), 'Milk');
    await user.click(saveButton());
    expect(screen.getByText(/1 or more\.$/)).toBeInTheDocument();

    await fill(user, '0');
    await user.click(saveButton());
    expect(screen.getByText(/1 or more\.$/)).toBeInTheDocument();
    expect(saves).toEqual([]);
  });

  it('saves wastage by the single one without a pack unit', async () => {
    const user = await open();
    await chooseItem(user, itemField(), 'Milk');
    await user.click(screen.getByRole('radio', { name: 'Wastage' }));
    await user.click(
      screen.getByRole('radio', {
        name: isOwner ? 'Total amount' : 'Cartons',
      }),
    );
    await user.type(
      screen.getByRole('spinbutton', { name: /mount \(cartons\)/ }),
      '1',
    );
    await user.click(saveButton());

    expect(saves[0]).toMatchObject({ quantity: 1, type: 'WASTAGE' });
    expect(saves[0]!.baseUnit).toBeUndefined();
  });

  it('asks about a repeat in the unit of each delivery', async () => {
    const user = await open();
    answers = [
      [
        409,
        {
          message: 'Already there',
          reason: 'LIKELY_REPEAT',
          repeats: [entry(), entry({ id: 'old', quantity: 6, baseUnit: null })],
        },
      ],
    ];
    await fill(user, '2');
    await user.click(saveButton());
    const dialog = await screen.findByRole('dialog', {
      name: 'Is this the same delivery?',
    });

    expect(within(dialog).getByText('24 cartons')).toBeInTheDocument();
    expect(within(dialog).getByText('6 cartons')).toBeInTheDocument();
    expect(
      within(dialog).getByText('2 cases of 12 cartons = 24 cartons'),
    ).toBeInTheDocument();
    await user.click(
      within(dialog).getByRole('button', { name: 'Save as another delivery' }),
    );
    expect(saves[1]).toMatchObject({
      clientGeneratedId: saves[0]!.clientGeneratedId,
      quantity: 24_000,
      baseUnit: 'ML',
      seenDeliveryIds: ['first', 'old'],
    });
  });

  it('says what to do when the owner changed the sizes since', async () => {
    const user = await open();
    const message =
      'The owner changed the sizes of this item. Reload this page, then enter the amount again.';
    answers = [[400, { message, reason: 'UNIT_CHANGED' }]];
    await fill(user, '2');
    await user.click(saveButton());

    expect(await screen.findByRole('alert')).toHaveTextContent(message);
  });

  it('waits for a server that does not know packs yet', async () => {
    const user = await open();
    answers = [[400, { message: ['property baseUnit should not exist'] }]];
    await fill(user, '2');
    await user.click(saveButton());

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The system is being updated. What you typed is kept. Try again soon.',
    );
  });

  async function openFix() {
    const user = await open();
    await user.click(screen.getByRole('button', { name: /^Fix/ }));
    const dialog = within(
      screen.getByRole('dialog', { name: 'Fix this entry' }),
    );
    return {
      user,
      dialog,
      type: async (field: HTMLElement, value: string) => {
        await user.clear(field);
        await user.type(field, value);
      },
      save: () =>
        user.click(dialog.getByRole('button', { name: 'Save correction' })),
    };
  }
  const sleeve = (changes: Partial<StockMovementListItem> = {}) =>
    entry({
      inventoryItemId: 'cups',
      itemName: 'Cups',
      quantity: 50,
      baseUnit: StockBaseUnit.PIECE,
      reason: '1 sleeve of 50',
      ...changes,
    });

  it('fixes 1 sleeve of 50 to 3 sleeves, not to 3 pieces', async () => {
    today = [sleeve()];
    const { dialog, type, save } = await openFix();
    await type(dialog.getAllByRole('spinbutton')[0]!, '3');
    await save();

    expect(saves[0]).toMatchObject({
      quantity: 150,
      baseUnit: 'PIECE',
      reason: '3 sleeves of 50',
    });
  });

  it('shows what is saved, and keeps the words of the person', async () => {
    today = [sleeve({ reason: '1 sleeve of 50, Morning van' })];
    const { dialog, type, save } = await openFix();
    expect(dialog.getByLabelText(/^How many sleeves/)).toHaveValue(1);
    expect(dialog.getByLabelText(/^In one sleeve \(pieces\)/)).toHaveValue(50);
    expect(dialog.getByLabelText(/^Reason/)).toHaveValue('Morning van');
    expect(
      dialog.getByText(
        /^You are fixing: Delivery, Cups, 1 sleeve of 50 = 50 pieces\./,
      ),
    ).toBeInTheDocument();
    await save();
    expect(dialog.getByText(/^Nothing is different yet/)).toBeInTheDocument();

    await type(dialog.getByLabelText(/^How many sleeves/), '3');
    expect(
      dialog.getByText('3 sleeves of 50 = 150 pieces'),
    ).toBeInTheDocument();
    await type(dialog.getByLabelText(/^In one sleeve/), '25');
    await save();
    expect(saves).toEqual([
      expect.objectContaining({
        quantity: 75,
        reason: '3 sleeves of 25, Morning van',
      }),
    ]);
  });

  it('fixes cases of cartons that are saved in ml', async () => {
    today = [entry({ quantity: 1_008_000, reason: '84 cases of 12 cartons' })];
    const { dialog, type, save } = await openFix();
    expect(dialog.getByLabelText(/^In one case \(cartons\)/)).toHaveValue(12);
    await type(dialog.getByLabelText(/^How many cases/), '85');
    expect(
      dialog.getByText('85 cases of 12 cartons = 1,020 cartons'),
    ).toBeInTheDocument();
    await save();
    expect(saves[0]).toMatchObject({
      quantity: 1_020_000,
      baseUnit: 'ML',
      reason: '85 cases of 12 cartons',
    });
  });

  it('fixes packs of an item without a pack size', async () => {
    today = [
      entry({
        inventoryItemId: 'straws',
        itemName: 'Straws',
        quantity: 2000,
        baseUnit: null,
        reason: '2 packs of 1,000',
      }),
    ];
    const { dialog, type, save } = await openFix();
    await type(dialog.getByLabelText(/^How many packs/), '3');
    await save();
    expect(saves[0]).toMatchObject({
      quantity: 3000,
      reason: '3 packs of 1,000',
    });
    expect(saves[0]!.baseUnit).toBeUndefined();
  });

  it.each([
    ['another amount', { quantity: 3 }],
    ['words in an unknown unit', { reason: '1 sleeve of 50 lids' }],
    ['no pack words', { reason: 'Morning van' }],
  ])('opens in the total for %s', async (_name, changes) => {
    today = [sleeve(changes)];
    const { dialog } = await openFix();
    expect(dialog.getByRole('radio', { name: 'Total amount' })).toBeChecked();
    expect(dialog.getByLabelText(/^Total amount \(pieces\)/)).toHaveValue(
      today[0]!.quantity,
    );
    expect(dialog.getByLabelText(/^Reason/)).toHaveValue(today[0]!.reason);
  });

  const warning = (words: string, amount: string, end: string) =>
    `The reason says “${words}”, but the amount is ${amount}. ${end}`;
  const choosePacks = 'To fix the amount, choose Packs.';

  it('repairs an entry that already contradicts itself', async () => {
    today = [sleeve({ quantity: 3, reason: '1 sleeve of 50, Morning van' })];
    const { user, dialog, type, save } = await openFix();
    expect(
      dialog.getByText(warning('1 sleeve of 50', '3 pieces', choosePacks)),
    ).toBeInTheDocument();
    await user.click(dialog.getByRole('radio', { name: 'Packs' }));
    expect(dialog.queryByText(/^The reason says/)).toBeNull();
    expect(dialog.getByLabelText(/^How many sleeves/)).toHaveValue(null);
    await type(dialog.getByLabelText(/^How many sleeves/), '3');
    await save();
    expect(saves[0]).toMatchObject({
      quantity: 150,
      reason: '3 sleeves of 50, Morning van',
    });
  });

  it('warns when the packs are typed in the reason and not in the amount', async () => {
    today = [sleeve({ quantity: 3 })];
    const { user, dialog, type, save } = await openFix();
    await type(dialog.getByLabelText(/^Reason/), '3 sleeves of 50');
    expect(
      dialog.getByText(warning('3 sleeves of 50', '3 pieces', choosePacks)),
    ).toBeInTheDocument();
    await type(dialog.getByLabelText(/^Total amount \(/), '150');
    expect(dialog.queryByText(/^The reason says/)).toBeNull();

    await type(dialog.getByLabelText(/^Total amount \(/), '3');
    await user.click(dialog.getByRole('radio', { name: 'Packs' }));
    expect(dialog.getByLabelText(/^Reason/)).toHaveValue('');
    await type(dialog.getByLabelText(/^How many sleeves/), '3');
    await save();
    expect(saves[0]).toMatchObject({
      quantity: 150,
      reason: '3 sleeves of 50',
    });
  });

  it('warns in packs too, and not about a note that was there', async () => {
    today = [sleeve({ reason: '1 sleeve of 50, 2 boxes of 40 for Bruno' })];
    const { user, dialog, type } = await openFix();
    expect(dialog.queryByText(/^The reason says/)).toBeNull();
    await user.click(dialog.getByRole('radio', { name: 'Total amount' }));
    await user.click(dialog.getByRole('radio', { name: 'Packs' }));
    expect(dialog.getByLabelText(/^Reason/)).toHaveValue(
      '2 boxes of 40 for Bruno',
    );
    await type(dialog.getByLabelText(/^Reason/), '4 sleeves of 50');
    expect(
      dialog.getByText(
        warning(
          '4 sleeves of 50',
          '50 pieces',
          'Check the amount, or change the reason.',
        ),
      ),
    ).toBeInTheDocument();
  });

  it('says what to do when the new item has no pack', async () => {
    today = [sleeve({ quantity: 3 })];
    const { user, dialog, type } = await openFix();
    await user.selectOptions(dialog.getByLabelText(/^Item/), 'straws');
    await type(dialog.getByLabelText(/^Total amount \(/), '3');
    expect(
      dialog.getByText(
        warning(
          '1 sleeve of 50',
          '3 pieces',
          isOwner ? choosePacks : 'Enter the total amount.',
        ),
      ),
    ).toBeInTheDocument();
  });

  it('takes the size of a pack from the words of the entry', async () => {
    today = [
      entry({
        inventoryItemId: 'straws',
        itemName: 'Straws',
        quantity: 3,
        baseUnit: null,
        reason: '1 pack of 1,000',
      }),
    ];
    const { user, dialog, type, save } = await openFix();
    await user.click(dialog.getByRole('radio', { name: 'Packs' }));
    expect(dialog.getByLabelText(/^In one pack \(pieces\)/)).toHaveValue(1000);
    await type(dialog.getByLabelText(/^How many packs/), '3');
    await save();
    expect(saves[0]).toMatchObject({
      quantity: 3000,
      reason: '3 packs of 1,000',
    });
    expect(saves[0]!.baseUnit).toBeUndefined();
  });

  it('offers packs without a known size only to the owner', async () => {
    today = [
      entry({
        inventoryItemId: 'straws',
        itemName: 'Straws',
        quantity: 3,
        baseUnit: null,
        reason: 'Morning van',
      }),
    ];
    const { user, dialog, type, save } = await openFix();
    if (!isOwner) {
      expect(dialog.queryByRole('radio')).toBeNull();
      return;
    }
    await user.click(dialog.getByRole('radio', { name: 'Packs' }));
    expect(dialog.getByLabelText(/^In one pack \(pieces\)/)).toHaveValue(null);
    await type(dialog.getByLabelText(/^How many packs/), '3');
    await type(dialog.getByLabelText(/^In one pack/), '200');
    await save();
    expect(saves[0]).toMatchObject({
      quantity: 600,
      reason: '3 packs of 200, Morning van',
    });
  });

  it('switches to the total and removes pack words that are not true', async () => {
    today = [entry({ reason: '2 cases of 12 cartons, Morning van' })];
    const { user, dialog, type, save } = await openFix();
    const total = () => dialog.getByLabelText(/^Total amount \(ml\)/);
    await user.click(dialog.getByRole('radio', { name: 'Total amount' }));
    expect(total()).toHaveValue(24_000);
    expect(total()).toHaveAccessibleDescription(/^This is 24 cartons\./);
    await save();
    expect(dialog.getByText(/^Nothing is different yet/)).toBeInTheDocument();

    await type(total(), '36000');
    await user.click(dialog.getByRole('radio', { name: 'Packs' }));
    expect(dialog.getByLabelText(/^How many cases/)).toHaveValue(3);
    await user.click(dialog.getByRole('radio', { name: 'Total amount' }));
    await type(total(), '5000');
    await save();
    expect(saves).toEqual([
      expect.objectContaining({
        quantity: 5000,
        baseUnit: 'ML',
        reason: 'Morning van',
      }),
    ]);
  });

  it('saves a mistake as 0 packs, without pack words', async () => {
    today = [sleeve({ reason: '1 sleeve of 50, Morning van' })];
    const { dialog, type, save } = await openFix();
    const packs = dialog.getByLabelText(/^How many sleeves/);
    expect(packs).toHaveAccessibleDescription(
      'If this entry is a mistake, enter 0.',
    );
    await type(packs, '0');
    expect(dialog.getByText('0 pieces')).toBeInTheDocument();
    await save();
    expect(saves[0]).toMatchObject({ quantity: 0, reason: 'Morning van' });
  });

  it('refuses packs that are empty, broken or too large', async () => {
    today = [sleeve()];
    const { user, dialog, type, save } = await openFix();
    const packs = dialog.getByLabelText(/^How many sleeves/);
    const size = dialog.getByLabelText(/^In one sleeve/);
    await user.clear(packs);
    await type(size, '2.5');
    await save();
    expect(
      dialog.getByText('Enter a whole number, zero or more.'),
    ).toBeInTheDocument();
    expect(
      dialog.getByText('Enter a whole number, 1 or more.'),
    ).toBeInTheDocument();
    expect(packs).toHaveFocus();

    await type(packs, '20001');
    expect(dialog.queryByText(/zero or more/)).toBeNull();
    expect(dialog.getByText(/1 or more/)).toBeInTheDocument();
    await save();
    expect(size).toHaveFocus();
    await type(size, '50');
    expect(dialog.queryByRole('alert')).toBeNull();
    await save();
    expect(dialog.getByText(/^This is too large\./)).toBeInTheDocument();
    await type(size, '5000');
    expect(dialog.queryByRole('alert')).toBeNull();
    expect(saves).toEqual([]);
  });

  it('puts the focus on a wrong total, and clears its error', async () => {
    today = [sleeve({ reason: null })];
    const { user, dialog, save } = await openFix();
    const total = dialog.getByLabelText(/^Total amount \(/);
    await user.clear(total);
    await save();
    expect(dialog.getByRole('alert')).toBeInTheDocument();
    expect(total).toHaveFocus();
    await user.keyboard('4');
    expect(dialog.queryByRole('alert')).toBeNull();
  });

  it('uses the pack of a new item, or none', async () => {
    today = [sleeve({ reason: '1 sleeve of 50, Morning van' })];
    const { user, dialog, type, save } = await openFix();
    const item = dialog.getByLabelText(/^Item/);
    await user.selectOptions(item, 'straws');
    if (isOwner) {
      expect(dialog.getByLabelText(/^How many packs/)).toHaveValue(null);
      expect(dialog.getByLabelText(/^In one pack/)).toHaveValue(null);
    } else {
      expect(dialog.queryByRole('radio')).toBeNull();
      expect(dialog.getByLabelText(/^Total amount \(/)).toHaveValue(null);
    }

    await user.selectOptions(item, 'cups');
    expect(dialog.getByLabelText(/^How many sleeves/)).toHaveValue(1);

    await user.selectOptions(item, 'milk');
    expect(dialog.getByLabelText(/^How many cases/)).toHaveValue(null);
    expect(dialog.getByLabelText(/^In one case \(cartons\)/)).toHaveValue(12);
    await type(dialog.getByLabelText(/^How many cases/), '2');
    await save();
    expect(saves[0]).toMatchObject({
      inventoryItemId: 'milk',
      quantity: 24_000,
      baseUnit: 'ML',
      reason: '2 cases of 12 cartons, Morning van',
    });
  });

  it('says in the window too that the owner changed the sizes', async () => {
    today = [sleeve()];
    const { dialog, type, save } = await openFix();
    const message =
      'The owner changed the sizes of this item. Reload this page, then enter the amount again.';
    answers = [[400, { message, reason: 'UNIT_CHANGED' }]];
    await type(dialog.getByLabelText(/^How many sleeves/), '3');
    await save();
    expect(await dialog.findByRole('alert')).toHaveTextContent(message);
  });

  it.each([
    ['a comma', 'Box, large', '1 Box, large of 50', '3 Box, larges of 50'],
    ['"of"', 'Box of 6', '1 Box of 6 of 50', '3 Box of 6s of 50'],
    ['signs', 'Box (+)', '1 Box (+) of 50', '3 Box (+)s of 50'],
  ])('fixes packs with %s in the name', async (_name, packName, before, after) => {
    items = [{ ...cups, packName }];
    today = [sleeve({ reason: `${before}, Morning van` })];
    const { dialog, type, save } = await openFix();
    await type(dialog.getAllByRole('spinbutton')[0]!, '3');
    await save();
    expect(saves[0]).toMatchObject({
      quantity: 150,
      reason: `${after}, Morning van`,
    });
  });

  describe('old pack words in a reason that was edited', () => {
    async function openEdited(typed: string, reason = '1 sleeve of 50, Morning van') {
      today = [sleeve({ quantity: 3, reason })];
      const window = await openFix();
      const field = window.dialog.getByLabelText(/^Reason/);
      await window.type(field, typed);
      return { ...window, field };
    }
    it.each([
      ['1 sleeve of 50, Morning van late', 'Morning van late'],
      ['Late, 1 sleeve of 50, Morning van', 'Late, Morning van'],
    ])('go when “%s” is saved in packs', async (typed, own) => {
      const { user, dialog, type, save } = await openEdited(typed);
      await user.click(dialog.getByRole('radio', { name: 'Packs' }));
      await type(dialog.getByLabelText(/^How many sleeves/), '3');
      await save();
      expect(saves[0]).toMatchObject({
        quantity: 150,
        reason: `3 sleeves of 50, ${own}`,
      });
    });

    it.each([
      '1 sleeve of 50, Morning van late',
      '1 sleeve of 50 Morning van',
      'Morning van,1 sleeve of 50',
    ])('are still pointed at in “%s”', async (typed) => {
      const { dialog, type } = await openEdited(typed);
      await type(dialog.getByLabelText(/^Total amount \(/), '150');
      expect(
        dialog.getByText(warning('1 sleeve of 50', '150 pieces', choosePacks)),
      ).toBeInTheDocument();
    });

    it('are read again when the person changed the number', async () => {
      const { user, dialog, field } = await openEdited('1 sleeve of 500');
      expect(
        dialog.getByText(warning('1 sleeve of 500', '3 pieces', choosePacks)),
      ).toBeInTheDocument();
      await user.click(dialog.getByRole('radio', { name: 'Packs' }));
      expect(field).toHaveValue('');
    });
  });

  it.each([
    ['1 sleeve of 50 lids, Morning van', 'lids, Morning van'],
    ['1 sleeve of 50 expired', 'expired'],
  ])('keeps the words of the person in “%s”', async (reason, own) => {
    today = [sleeve({ reason })];
    const { user, dialog, type, save } = await openFix();
    expect(dialog.getByRole('radio', { name: 'Total amount' })).toBeChecked();
    expect(dialog.queryByText(/^The reason says/)).toBeNull();
    await user.click(dialog.getByRole('radio', { name: 'Packs' }));
    expect(dialog.getByLabelText(/^How many sleeves/)).toHaveValue(1);
    await type(dialog.getByLabelText(/^How many sleeves/), '3');
    await save();
    expect(saves[0]).toMatchObject({
      quantity: 150,
      reason: `3 sleeves of 50, ${own}`,
    });
  });

  it.each([
    [5, '5 pieces from the box of 50'],
    [5, '5 from the box of 50'],
    [3, '3 out of 50 cracked'],
    [2, '2 pieces of 50 broken'],
    [2, '2 broken out of 50'],
    [2, '2 cups of 16 oz dropped'],
  ])('does not warn about %i for the note “%s”', async (quantity, reason) => {
    today = [sleeve({ quantity, reason })];
    const { dialog } = await openFix();
    expect(dialog.queryByText(/^The reason says/)).toBeNull();
  });

  it('does not read 750 ml as a pack of 750 bottles', async () => {
    items = [{ ...syrup, ...NO_ITEM_SIZES }];
    today = [
      entry({
        inventoryItemId: 'syrup',
        itemName: 'Syrup',
        quantity: 1,
        baseUnit: null,
        reason: '1 bottle of 750 ml broke',
      }),
    ];
    const { user, dialog } = await openFix();
    expect(dialog.queryByText(/^The reason says/)).toBeNull();
    if (!isOwner) {
      expect(dialog.queryByRole('radio')).toBeNull();
      return;
    }
    await user.click(dialog.getByRole('radio', { name: 'Packs' }));
    expect(dialog.getByLabelText(/^In one pack \(bottles\)/)).toHaveValue(null);
  });

  it('changes only the type, and keeps the packs', async () => {
    today = [sleeve({ reason: '1 sleeve of 50, Morning van' })];
    const { user, dialog, save } = await openFix();
    await user.selectOptions(dialog.getByLabelText(/^Type/), 'WASTAGE');
    await save();
    expect(saves[0]).toMatchObject({
      type: 'WASTAGE',
      quantity: 50,
      baseUnit: 'PIECE',
      reason: '1 sleeve of 50, Morning van',
    });
  });

  it('fixes a correction again in packs', async () => {
    today = [
      sleeve({
        id: 'second',
        quantity: 150,
        reason: '3 sleeves of 50',
        correctsStockMovementId: 'first',
      }),
      sleeve({ correctedByStockMovementId: 'second' }),
    ];
    const { dialog, type, save } = await openFix();
    const packs = dialog.getByLabelText(/^How many sleeves/);
    expect(packs).toHaveValue(3);
    await type(packs, '2');
    await save();
    expect(fetchMock.mock.calls.map(([url]) => String(url))).toContainEqual(
      expect.stringMatching(/\/movements\/second\/corrections$/),
    );
    expect(saves[0]).toMatchObject({
      quantity: 100,
      reason: '2 sleeves of 50',
    });
  });

  it('counts the pack words in the length of the reason', async () => {
    today = [sleeve()];
    const { user, dialog, type, save } = await openFix();
    await type(dialog.getByLabelText(/^How many sleeves/), '3');
    const reason = dialog.getByLabelText(/^Reason/);
    const paste = async (text: string) => {
      await user.clear(reason);
      await user.paste(text);
    };
    await paste('x'.repeat(104));
    await save();
    expect(reason).toHaveAccessibleDescription('Make this shorter.');
    expect(saves).toEqual([]);

    await paste('x'.repeat(103));
    await save();
    expect(saves[0]!.reason).toHaveLength(120);
  });

  it('sends the same packs with the same id after a lost reply', async () => {
    today = [sleeve()];
    const { dialog, type, save } = await openFix();
    answers = [null];
    await type(dialog.getByLabelText(/^How many sleeves/), '3');
    await save();
    expect(await dialog.findByRole('alert')).toHaveTextContent(
      /^We could not confirm/,
    );
    await save();
    expect(saves).toHaveLength(2);
    expect(saves[1]).toEqual(saves[0]);
    expect(saves[1]).toMatchObject({ quantity: 150, reason: '3 sleeves of 50' });
  });

  it('corrects a total in its own unit, and never moves it to another', async () => {
    today = [entry({ reason: null })];
    const { user, dialog, type, save } = await openFix();
    const total = () => dialog.getByLabelText(/^Total amount \(/);
    expect(dialog.getByLabelText(/^Total amount \(ml\)/)).toHaveValue(24_000);

    await user.selectOptions(dialog.getByLabelText(/^Item/), 'straws');
    expect(dialog.getByLabelText(/^Total amount \(pieces\)/)).toHaveValue(null);
    await user.selectOptions(dialog.getByLabelText(/^Item/), 'milk');
    expect(total()).toHaveValue(24_000);
    await type(total(), '12000');
    await save();
    expect(saves[0]).toMatchObject({ quantity: 12_000, baseUnit: 'ML' });
  });

  it('says what belongs here and what changes the lists', async () => {
    await open();
    expect(
      screen.getByText(
        isOwner
          ? 'Record what arrived or was thrown away. The Buy list shows what to buy. It changes when an item is counted again, not after a delivery. Staff see the same entries on the POS.'
          : 'Record what arrived or was thrown away. Restock shows what to bring to the counter or buy. It changes when an item is counted again, not after a delivery.',
      ),
    ).toBeInTheDocument();
  });

  it('writes every amount of the POS list with its unit', async () => {
    if (isOwner) return;
    today = [
      entry({
        id: 'second',
        quantity: 36_000,
        reason: '3 cases of 12 cartons',
        correctsStockMovementId: 'first',
      }),
      entry({ correctedByStockMovementId: 'second' }),
      entry({ id: 'third', quantity: 3, baseUnit: null, reason: null }),
    ];
    await open();
    const list = within(screen.getByRole('list', { name: 'Entries of 30 Jul 2026' }));
    const [fixed, , single] = list.getAllByRole('listitem');
    expect(within(fixed!).getByText('Added 36 cartons')).toBeInTheDocument();
    expect(
      within(fixed!).getByText(/^Delivery, Milk, 24 cartons, 2 cases of 12 cartons\./),
    ).toBeInTheDocument();
    expect(
      within(fixed!).getByRole('button', {
        name: /^Fix Delivery: Milk, 36 cartons, /,
      }),
    ).toBeInTheDocument();
    expect(within(single!).getByText('Added 3 cartons')).toBeInTheDocument();
  });
});
