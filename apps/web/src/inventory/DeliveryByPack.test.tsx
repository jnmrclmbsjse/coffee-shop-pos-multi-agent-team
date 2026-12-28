import { render, screen, within } from '@testing-library/react';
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
  let answers: [number, unknown][];

  beforeEach(() => {
    today = [];
    saves = [];
    answers = [];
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
          items: [milk, straws, syrup, oatMilk],
          submittedCount: null,
          lastClosingCount: null,
        });
      }
      if (path.endsWith('/staff')) return json(200, []);
      if (path.endsWith('/items')) return json(200, [milk, straws, syrup, oatMilk]);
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
  async function fill(user: User, packs: string) {
    await user.selectOptions(screen.getByLabelText(/^Item \*/), 'milk');
    await user.click(
      screen.getByRole('radio', { name: isOwner ? 'Packs' : 'Cases' }),
    );
    await user.type(
      screen.getByLabelText(isOwner ? /^How many packs/ : /^How many cases/),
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
    expect(await screen.findAllByText('24 cartons')).not.toHaveLength(0);
  });

  it('saves 84 cases, and refuses what is too large for the server', async () => {
    const user = await open();
    await fill(user, '8334');
    await user.click(saveButton());
    expect(screen.getByText(/^This is too large\./)).toBeInTheDocument();
    expect(saves).toEqual([]);

    const packs = screen.getByLabelText(
      isOwner ? /^How many packs/ : /^How many cases/,
    );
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
    await user.selectOptions(screen.getByLabelText(/^Item \*/), 'milk');
    expect(packs()).toBeChecked();
    if (isOwner) {
      expect(screen.getByLabelText(/^In one pack \(cartons\)/)).toHaveValue(12);
    } else {
      await user.selectOptions(screen.getByLabelText(/^Item \*/), 'straws');
      expect(packs()).toBeDisabled();
      expect(screen.getByRole('radio', { name: 'Pieces' })).toBeChecked();

      // A pack that is one bottle: the same choice twice would not help.
      await user.selectOptions(screen.getByLabelText(/^Item \*/), 'syrup');
      const enterBy = within(screen.getByRole('group', { name: 'Enter by' }));
      expect(enterBy.getAllByRole('radio')).toHaveLength(1);
      expect(enterBy.getByRole('radio', { name: 'Bottles' })).toBeChecked();

      await user.selectOptions(screen.getByLabelText(/^Item \*/), 'oat');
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
    await user.selectOptions(screen.getByLabelText(/^Item \*/), 'milk');
    await user.click(saveButton());
    expect(screen.getByText('Enter 1 or more.')).toBeInTheDocument();

    await fill(user, '0');
    await user.click(saveButton());
    expect(screen.getByText('Enter 1 or more.')).toBeInTheDocument();
    expect(saves).toEqual([]);
  });

  it('fixes a delivery of 84 cases', async () => {
    today = [entry({ quantity: 1_008_000 })];
    const user = await open();
    await user.click(screen.getByRole('button', { name: /^(Fix|Correct)/ }));
    const dialog = within(
      screen.getByRole('dialog', { name: 'Fix this entry' }),
    );
    const amount = dialog.getByLabelText(/^Total amount/);
    expect(amount).toHaveAccessibleDescription(/^This is 1,008 cartons\./);
    await user.clear(amount);
    await user.type(amount, '1020000');
    await user.click(dialog.getByRole('button', { name: 'Save correction' }));

    expect(saves[0]).toMatchObject({ quantity: 1_020_000, baseUnit: 'ML' });
  });

  it('saves wastage by the single one without a pack unit', async () => {
    const user = await open();
    await user.selectOptions(screen.getByLabelText(/^Item \*/), 'milk');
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

  it('corrects an amount in its own unit, and never moves it to another', async () => {
    today = [entry()];
    const user = await open();
    await user.click(screen.getByRole('button', { name: /^(Fix|Correct)/ }));
    const dialog = within(
      screen.getByRole('dialog', { name: 'Fix this entry' }),
    );
    const amount = () => dialog.getByLabelText(/^Total amount/);
    expect(dialog.getByLabelText(/^Total amount \(ml\)/)).toHaveValue(24_000);

    await user.selectOptions(dialog.getByLabelText(/^Item/), 'straws');
    expect(dialog.getByLabelText(/^Total amount \(pieces\)/)).toHaveValue(null);
    await user.selectOptions(dialog.getByLabelText(/^Item/), 'milk');
    expect(amount()).toHaveValue(24_000);
    await user.clear(amount());
    await user.type(amount(), '12000');
    expect(
      dialog.getByText(/This still says “2 cases of 12 cartons”/),
    ).toBeInTheDocument();
    await user.click(dialog.getByRole('button', { name: 'Save correction' }));
    expect(saves[0]).toMatchObject({ quantity: 12_000, baseUnit: 'ML' });
  });
});
