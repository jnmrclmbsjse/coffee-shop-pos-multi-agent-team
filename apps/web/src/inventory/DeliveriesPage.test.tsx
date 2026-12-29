import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { chooseItem } from '../test/choose-item';
import { Link, MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  MovementType,
  type CreateStockMovementInput,
  type StockMovementHistoryEntry,
  type StockMovementListItem,
} from '@coffee-shop/shared';
import { lateRouter } from '../ui/late-router';
import { DeliveriesPage } from './DeliveriesPage';

const cupId = 'f82df0bd-a75b-4e8d-9f93-54dc8bc24446';
const milkId = 'b3ac6b77-6207-47c0-9277-c1d0d7cbefba';
const syrupId = '27df3ef7-5f1b-4e1f-b9bb-e2135ff27750';

const items = [
  { id: cupId, name: 'PET cup', size: '16oz', unit: 'pcs', active: true },
  { id: milkId, name: 'Milk', size: null, unit: 'cartons', active: true },
  { id: syrupId, name: 'Old syrup', size: null, unit: 'bottles', active: false },
];

let nextId = 0;
function entry(
  overrides: Partial<StockMovementHistoryEntry> = {},
): StockMovementHistoryEntry {
  nextId += 1;
  return {
    id: `entry-${nextId}`,
    locationId: null,
    businessDate: '2026-12-27',
    inventoryItemId: cupId,
    itemName: 'PET cup',
    type: MovementType.DELIVERY,
    quantity: 200,
    recordedByStaffMemberId: null,
    recordedByNameSnapshot: 'Maya',
    reason: null,
    recordedAt: '2026-12-27T02:45:00.000Z',
    correctsStockMovementId: null,
    correctedByStockMovementId: null,
    canCorrect: false,
    replaced: [],
    ...overrides,
  };
}

type Answer = [status: number, body: unknown] | 'offline';

/** Answers like the API, and keeps what was sent to it. */
let shop: {
  isOpen: boolean;
  date: string;
  today: StockMovementListItem[];
  history: StockMovementHistoryEntry[];
  totalPages: number;
  saves: CreateStockMovementInput[];
  historyQueries: string[];
  onSave: (input: CreateStockMovementInput) => Answer;
  onList: () => Answer | Promise<Answer>;
  onHistory: () => Answer | Promise<Answer>;
};

const lost = () => 'offline' as const;

beforeEach(() => {
  shop = {
    isOpen: true,
    date: '2026-12-27',
    today: [],
    history: [],
    totalPages: 1,
    saves: [],
    historyQueries: [],
    onSave: (input) => {
      const saved = entry({
        businessDate: shop.date,
        inventoryItemId: input.inventoryItemId,
        itemName: items.find(({ id }) => id === input.inventoryItemId)!.name,
        type: input.type,
        quantity: input.quantity,
        reason: input.reason ?? null,
        recordedByNameSnapshot: 'Bruno',
      });
      shop.today = [saved, ...shop.today];
      return [201, saved];
    },
    onList: () => [
      200,
      {
        businessDay: {
          isOpen: shop.isOpen,
          businessDate: shop.isOpen ? shop.date : null,
        },
        movements: shop.isOpen ? shop.today : [],
      },
    ],
    onHistory: () => [
      200,
      {
        entries: shop.history,
        page: 1,
        pageSize: 25,
        totalEntries: shop.history.length,
        totalPages: shop.totalPages,
      },
    ],
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string, init?: RequestInit) => {
      const url = new URL(input);
      const answer = await ((): Answer | Promise<Answer> => {
        if (url.pathname === '/inventory/items') return [200, items];
        if (url.pathname === '/inventory/movements/history') {
          shop.historyQueries.push(url.search);
          return shop.onHistory();
        }
        if (init?.method !== 'POST') return shop.onList();
        const sent = JSON.parse(String(init.body)) as CreateStockMovementInput;
        shop.saves.push(sent);
        return shop.onSave(sent);
      })();
      if (answer === 'offline') throw new TypeError('Failed to fetch');
      return new Response(JSON.stringify(answer[1]), { status: answer[0] });
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
});

function Address() {
  const { pathname, search } = useLocation();
  const navigate = useNavigate();
  return (
    <>
      <output aria-label="Address">{pathname + search}</output>
      <Link to="/elsewhere">Elsewhere</Link>
      <button onClick={() => navigate(-1)}>Browser back</button>
    </>
  );
}

async function openPage(address = '/deliveries') {
  const user = userEvent.setup();
  render(
    <MemoryRouter initialEntries={[address]}>
      <Address />
      <Routes>
        <Route path="/deliveries" element={<DeliveriesPage />} />
        <Route path="/elsewhere" element={<p>Another page</p>} />
      </Routes>
    </MemoryRouter>,
  );
  await waitFor(() =>
    expect(screen.queryByText(/^Loading/)).not.toBeInTheDocument(),
  );
  return user;
}

const form = () =>
  within(screen.getByRole('button', { name: /^Save (delivery|wastage)$/ }).closest('form')!);
const itemField = () => form().getByRole('combobox', { name: 'Item' });
const todayList = () => within(screen.getByRole('list', { name: 'Entries of the open day' }));

async function fillPacks(
  user: ReturnType<typeof userEvent.setup>,
  packs = '4',
  size = '50',
) {
  await chooseItem(user, itemField(), 'PET cup');
  await user.type(form().getByLabelText(/^How many packs/), packs);
  await user.type(form().getByLabelText(/^In one pack/), size);
}

const save = (user: ReturnType<typeof userEvent.setup>) =>
  user.click(form().getByRole('button', { name: 'Save delivery' }));

describe('Deliveries and wastage', () => {
  describe('recording', () => {
    it('shows the pieces before saving, then saves the total and keeps the pack words', async () => {
      const user = await openPage();
      await fillPacks(user);
      expect(form().getByText('4 packs of 50 = 200 pieces')).toBeInTheDocument();

      await user.type(form().getByLabelText('Reason (optional)'), 'Morning van');
      await save(user);

      expect(await form().findByText(/200 pieces of PET cup · 16oz/)).toBeInTheDocument();
      expect(shop.saves).toHaveLength(1);
      expect(shop.saves[0]).toMatchObject({
        inventoryItemId: cupId,
        type: 'DELIVERY',
        quantity: 200,
        reason: '4 packs of 50, Morning van',
        businessDate: '2026-12-27',
      });
      expect(todayList().getByText('Added 200 pieces')).toBeInTheDocument();
      expect(todayList().getByText(/Recorded by Bruno/)).toBeInTheDocument();
      expect(form().getByText('Delivery saved')).toBeInTheDocument();
      expect(itemField()).toHaveValue('');
    });

    it('scrolls to the answer, which can be under the fields', async () => {
      const shown: (string | null)[] = [];
      Element.prototype.scrollIntoView = function (options) {
        expect(options).toEqual({ block: 'nearest' });
        shown.push(this.textContent);
      };
      const user = await openPage();
      const answer = shop.onSave;
      shop.onSave = lost;
      await fillPacks(user);
      await save(user);
      await form().findByRole('alert');
      expect(shown.at(-1)).toContain('We could not confirm');

      shop.onSave = answer;
      await save(user);
      await form().findByText('Delivery saved');
      expect(shown.at(-1)).toContain('Delivery saved');
    });

    it('names the unit of the item for one pack', async () => {
      const user = await openPage();
      await chooseItem(user, itemField(), 'Milk');

      expect(form().getByLabelText(/^In one pack \(cartons\)/)).toBeInTheDocument();
    });

    it('explains a refused entry without the words of the server', async () => {
      const user = await openPage();
      shop.onSave = () => [400, { message: ['inventoryItemId must be active'] }];
      await fillPacks(user);
      await save(user);

      expect(await form().findByRole('alert')).toHaveTextContent(
        /^This was not saved\. The item may be switched off\. Choose another item and save again\.$/,
      );
    });

    it('saves a plain amount with one choice, and wastage too', async () => {
      const user = await openPage();
      await user.click(form().getByRole('radio', { name: 'Total amount' }));
      await user.click(form().getByRole('radio', { name: 'Wastage' }));
      await chooseItem(user, itemField(), 'Milk');
      await user.type(form().getByLabelText(/^Amount \(cartons\)/), '3');
      await user.click(form().getByRole('button', { name: 'Save wastage' }));

      await form().findByText(/3 cartons of Milk/);
      expect(shop.saves[0]).toMatchObject({
        type: 'WASTAGE',
        quantity: 3,
        reason: null,
      });
      expect(form().getByText('Wastage saved')).toBeInTheDocument();
      expect(form().getByRole('radio', { name: 'Wastage' })).toBeChecked();
    });

    it('says what to fix and sends nothing when a value is missing', async () => {
      const user = await openPage();
      await user.type(form().getByLabelText(/^How many packs/), '1.5');
      await save(user);

      expect(form().getByText('Choose an item.')).toBeInTheDocument();
      expect(form().getAllByText('Enter a whole number, 1 or more.')).toHaveLength(2);
      expect(form().getByLabelText(/^Item/)).toHaveFocus();
      expect(shop.saves).toEqual([]);
    });

    it('offers only items in use', async () => {
      const user = await openPage();
      await user.click(itemField());

      expect(form().getByRole('option', { name: /^PET cup/ })).toBeInTheDocument();
      expect(form().queryByRole('option', { name: /^Old syrup/ })).toBeNull();
    });

    it('keeps everything after a lost reply, and sends the same save again', async () => {
      const user = await openPage();
      const answer = shop.onSave;
      shop.onSave = lost;
      await fillPacks(user);
      await save(user);

      expect(await form().findByRole('alert')).toHaveTextContent(
        'We could not confirm that this delivery was saved.',
      );
      expect(form().getByLabelText(/^How many packs/)).toHaveValue(4);

      shop.onSave = answer;
      await save(user);
      await form().findByText(/200 pieces of PET cup/);
      expect(shop.saves[1]).toEqual(shop.saves[0]);
    });

    it('says so when an earlier try was saved with other values', async () => {
      const user = await openPage();
      shop.onSave = () => [
        409,
        { message: 'Already saved', reason: 'ALREADY_SAVED_DIFFERENTLY', savedId: 'x' },
      ];
      await fillPacks(user);
      await save(user);

      expect(await form().findByRole('alert')).toHaveTextContent(
        'An earlier try was saved.',
      );
    });

    it('says that the day closed, and removes the form', async () => {
      const user = await openPage();
      shop.onSave = () => [409, { message: 'No business day is open' }];
      await fillPacks(user);
      shop.isOpen = false;
      await save(user);

      expect(await screen.findByText('No business day is open.')).toBeInTheDocument();
      expect(screen.getByRole('alert')).toHaveTextContent(
        'The business day closed before this was saved.' +
          'Tell staff, or record it when the next day opens.',
      );
      expect(screen.getByRole('alert').parentElement).toHaveFocus();
      expect(screen.queryByRole('button', { name: 'Save delivery' })).toBeNull();
    });

    it('names the new open day, keeps the values, and saves only after a check', async () => {
      const user = await openPage();
      const answer = shop.onSave;
      shop.onSave = () => [
        409,
        {
          code: 'OTHER_DAY_OPEN',
          message: 'The open day is now 28 Dec 2026. Check that it is the right day before you save this entry.',
          openBusinessDate: '2026-12-28',
        },
      ];
      await fillPacks(user);
      shop.date = '2026-12-28';
      await save(user);

      expect(await form().findByRole('alert')).toHaveTextContent(
        'This was not saved. The open day is now 28 Dec 2026. Check that it is the right day before you save this entry.',
      );
      expect(screen.getByRole('heading', { name: 'Open day: 28 Dec 2026' })).toBeInTheDocument();
      expect(form().getByLabelText(/^How many packs/)).toHaveValue(4);
      expect(shop.saves).toHaveLength(1);

      shop.onSave = answer;
      await save(user);
      await form().findByText('Delivery saved');
      expect(shop.saves[1]).toMatchObject({ quantity: 200, businessDate: '2026-12-28' });
    });

    describe('when the page moves to another day', () => {
      const repeatOnce = () => {
        const answer = shop.onSave;
        shop.onSave = () => {
          shop.onSave = answer;
          return [409, { message: 'Repeat', reason: 'LIKELY_REPEAT', repeats: [entry()] }];
        };
      };

      it('still sends the day that the entry was typed for', async () => {
        const user = await openPage();
        const answer = shop.onSave;
        repeatOnce();
        await fillPacks(user);
        await save(user);
        shop.date = '2026-12-28';
        await user.click(await screen.findByRole('button', { name: 'Do not save' }));
        await screen.findByRole('heading', { name: 'Open day: 28 Dec 2026' });

        shop.onSave = () => [
          409,
          { code: 'OTHER_DAY_OPEN', message: 'The open day is now 28 Dec 2026.' },
        ];
        await save(user);
        expect(await form().findByRole('alert')).toHaveTextContent(/^This was not saved\./);
        expect(shop.saves[1]!.businessDate).toBe('2026-12-27');

        shop.onSave = answer;
        await save(user);
        await form().findByText('Delivery saved');
        expect(shop.saves[2]!.businessDate).toBe('2026-12-28');
      });

      const otherDay = (day: string): Answer => [
        409,
        {
          code: 'OTHER_DAY_OPEN',
          message: `The open day is now ${day} Dec 2026.`,
          openBusinessDate: `2026-12-${day}`,
        },
      ];

      it('sends the day the owner was told of, also after a question left overnight', async () => {
        const user = await openPage();
        const answer = shop.onSave;
        await fillPacks(user);
        shop.onSave = () => otherDay('28');
        shop.date = '2026-12-28';
        await save(user);
        await form().findByRole('alert');

        shop.onSave = answer;
        repeatOnce();
        await save(user);
        shop.date = '2026-12-29';
        await user.click(await screen.findByRole('button', { name: 'Do not save' }));
        await screen.findByRole('heading', { name: 'Open day: 29 Dec 2026' });
        await save(user);

        await waitFor(() => expect(shop.saves).toHaveLength(3));
        expect(shop.saves.map(({ businessDate }) => businessDate)).toEqual([
          '2026-12-27',
          '2026-12-28',
          '2026-12-28',
        ]);
      });

      it('sends the day the owner was told of, although the page could not load it', async () => {
        const user = await openPage();
        const answer = shop.onSave;
        await fillPacks(user);
        shop.onSave = () => otherDay('28');
        shop.onList = lost;
        await save(user);
        await form().findByRole('alert');

        shop.onSave = answer;
        await save(user);
        await form().findByText('Delivery saved');
        expect(shop.saves[1]!.businessDate).toBe('2026-12-28');
      });

      it.each([
        ['after a save', async (user: ReturnType<typeof userEvent.setup>) => {
          await fillPacks(user);
          shop.date = '2026-12-28';
          await save(user);
          await form().findByText('Delivery saved');
        }],
        ['after the fields were emptied by hand', async (user: ReturnType<typeof userEvent.setup>) => {
          await fillPacks(user);
          repeatOnce();
          await save(user);
          shop.date = '2026-12-28';
          await user.click(await screen.findByRole('button', { name: 'Do not save' }));
          await user.click(form().getByRole('button', { name: 'Clear item' }));
          await user.clear(form().getByLabelText(/^How many packs/));
          await user.clear(form().getByLabelText(/^In one pack/));
        }],
      ])('takes the new day %s', async (_label, prepare) => {
        const user = await openPage();
        await prepare(user);
        await screen.findByRole('heading', { name: 'Open day: 28 Dec 2026' });
        const before = shop.saves.length;
        await fillPacks(user);
        await save(user);

        await waitFor(() => expect(shop.saves).toHaveLength(before + 1));
        expect(shop.saves.at(-1)!.businessDate).toBe('2026-12-28');
      });
    });

    it('does not list a retried entry of an earlier day under the new day', async () => {
      const user = await openPage();
      shop.onSave = () => [201, entry({ businessDate: '2026-12-26' })];
      shop.onList = lost;
      await fillPacks(user);
      await save(user);

      await form().findByText('Delivery saved');
      expect(screen.getByText('Nothing is recorded for this day yet.')).toBeInTheDocument();
    });

    it('refuses an amount that is too large before it is sent', async () => {
      const user = await openPage();
      await fillPacks(user, '1001', '1000');
      await save(user);

      expect(form().getByText('This is too large. Check the numbers.')).toBeInTheDocument();
      expect(shop.saves).toEqual([]);
    });

    it('closes the question when the day closed, although the list cannot load', async () => {
      const user = await openPage();
      shop.onSave = () => [
        409,
        { message: 'Repeat', reason: 'LIKELY_REPEAT', repeats: [entry()] },
      ];
      await fillPacks(user);
      await save(user);
      const second = await screen.findByRole('button', { name: 'Save as another delivery' });
      shop.onSave = () => [409, { message: 'No business day is open' }];
      shop.onList = lost;
      await user.click(second);

      const message = await screen.findByText('The business day closed before this was saved.');
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(message.closest('[tabindex="-1"]')).toHaveFocus();
    });
  });

  describe('a likely repeat', () => {
    const maya = entry({ id: 'maya-1' });
    const askFirst = () => {
      const answer = shop.onSave;
      shop.onSave = (input) =>
        input.seenDeliveryIds?.includes('maya-1')
          ? answer(input)
          : [409, { message: 'Repeat', reason: 'LIKELY_REPEAT', repeats: [maya] }];
    };

    it('names the delivery that staff saved, although the page had not loaded it', async () => {
      const user = await openPage();
      askFirst();
      shop.today = [maya];
      await fillPacks(user);
      await save(user);

      const dialog = await screen.findByRole('dialog', {
        name: 'Is this the same delivery?',
      });
      expect(dialog).toHaveTextContent(
        'This item already has a delivery of 200 pieces at 10:45 AM by Maya.',
      );
      expect(dialog).toHaveTextContent('You are saving 4 packs of 50 = 200 pieces');

      await user.click(within(dialog).getByRole('button', { name: 'Do not save' }));
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(await todayList().findByText(/Recorded by Maya/)).toBeInTheDocument();
      expect(shop.saves).toHaveLength(1);
      expect(form().getByLabelText(/^How many packs/)).toHaveValue(4);
      expect(form().getByText('Not saved.')).toBeInTheDocument();
      expect(form().getByText('What you typed is still in the form.')).toBeInTheDocument();
    });

    it('says that nothing was saved after Esc too', async () => {
      const user = await openPage();
      askFirst();
      await fillPacks(user);
      await save(user);
      await screen.findByRole('dialog');
      await user.keyboard('{Escape}');

      expect(await form().findByText('Not saved.')).toBeInTheDocument();
      expect(screen.queryByRole('dialog')).toBeNull();
    });

    it('says so when another delivery came in while the question was open', async () => {
      const user = await openPage();
      askFirst();
      await fillPacks(user);
      await save(user);
      const dialog = await screen.findByRole('dialog');
      expect(within(dialog).queryByRole('alert')).toBeNull();
      shop.onSave = () => [
        409,
        {
          message: 'Repeat',
          reason: 'LIKELY_REPEAT',
          repeats: [entry({ quantity: 90 }), maya],
        },
      ];
      await user.click(
        within(dialog).getByRole('button', { name: 'Save as another delivery' }),
      );

      expect(await within(dialog).findByRole('alert')).toHaveTextContent(
        'Another delivery was just recorded. Check the list again.',
      );
      expect(within(dialog).getAllByRole('listitem')).toHaveLength(2);
    });

    it('saves after a second yes, with the same save id', async () => {
      const user = await openPage();
      askFirst();
      await fillPacks(user);
      await save(user);
      await user.click(
        await screen.findByRole('button', { name: 'Save as another delivery' }),
      );

      await form().findByText(/200 pieces of PET cup/);
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(shop.saves.map(({ seenDeliveryIds }) => seenDeliveryIds)).toEqual([
        [],
        ['maya-1'],
      ]);
      expect(shop.saves[1]!.clientGeneratedId).toBe(shop.saves[0]!.clientGeneratedId);
    });

    it('knows that an earlier unclear try was not saved', async () => {
      const user = await openPage();
      const answer = shop.onSave;
      shop.onSave = lost;
      await fillPacks(user);
      await save(user);
      await form().findByRole('alert');
      shop.onSave = answer;
      askFirst();
      await save(user);
      await user.click(await screen.findByRole('button', { name: 'Do not save' }));

      expect(await form().findByText('Not saved.')).toBeInTheDocument();
      expect(form().queryByRole('alert')).toBeNull();
    });

    it('stays open when the second yes gets no reply, and warns on leaving', async () => {
      const user = await openPage();
      askFirst();
      await fillPacks(user);
      await save(user);
      shop.onSave = lost;
      await user.click(
        await screen.findByRole('button', { name: 'Save as another delivery' }),
      );
      const dialog = screen.getByRole('dialog');
      expect(await within(dialog).findByRole('alert')).toHaveTextContent(
        'We could not confirm that this delivery was saved.',
      );

      await user.click(within(dialog).getByRole('button', { name: 'Do not save' }));
      expect(await form().findByRole('alert')).toHaveTextContent(
        'We do not know if this delivery was saved.',
      );
    });
  });

  describe('the open day', () => {
    it('says that nothing is recorded yet, with the rule for the opening count', async () => {
      const user = await openPage();

      expect(screen.getByRole('heading', { name: 'Open day: 27 Dec 2026' })).toBeInTheDocument();
      expect(screen.getByText('Nothing is recorded for this day yet.')).toBeInTheDocument();
      const rule =
        "Check that staff did not count these boxes in today's opening count. They would count twice.";
      // Below the choices, so the buttons stay where they are.
      expect(
        screen.getByText(rule).compareDocumentPosition(
          form().getByRole('radio', { name: 'Total amount' }),
        ),
      ).toBe(Node.DOCUMENT_POSITION_PRECEDING);
      await user.click(form().getByRole('radio', { name: 'Wastage' }));
      expect(screen.queryByText(rule)).toBeNull();
    });

    it('says that no day is open and still shows the history', async () => {
      shop.isOpen = false;
      shop.history = [
        entry({ inventoryItemId: milkId, itemName: 'Milk', quantity: 12, businessDate: '2026-12-20' }),
      ];
      await openPage();

      expect(screen.getByText('No business day is open.')).toBeInTheDocument();
      const day = within(screen.getByRole('list', { name: 'Entries of 20 Dec 2026' }));
      expect(day.getByText('Added 12 cartons')).toBeInTheDocument();
      expect(day.queryByRole('button', { name: /^Fix/ })).toBeNull();
    });

    it('offers to load again after a failure', async () => {
      const answer = shop.onList;
      shop.onList = lost;
      const user = await openPage();
      expect(screen.getByRole('alert')).toHaveTextContent(
        'The open day could not be loaded.',
      );

      shop.onList = answer;
      await user.click(screen.getByRole('button', { name: 'Try again' }));
      expect(
        await screen.findByRole('heading', { name: 'Open day: 27 Dec 2026' }),
      ).toBeInTheDocument();
    });

    it('loads the history again too', async () => {
      const answer = shop.onList;
      shop.onList = lost;
      const user = await openPage();
      const before = shop.historyQueries.length;
      shop.onList = answer;
      await user.click(screen.getByRole('button', { name: 'Try again' }));

      await screen.findByRole('heading', { name: 'Open day: 27 Dec 2026' });
      expect(shop.historyQueries).toHaveLength(before + 1);
    });

    it('keeps the newest list when an older answer arrives late', async () => {
      const user = await openPage();
      const answer = shop.onList;
      let late = () => {};
      shop.onList = () => {
        const old = answer();
        return new Promise((resolve) => (late = () => resolve(old)));
      };
      await fillPacks(user);
      await save(user);
      await form().findByText('Delivery saved');
      shop.onList = answer;
      await fillPacks(user, '1', '7');
      await save(user);
      await todayList().findByText('Added 7 pieces');
      late();
      await new Promise((resolve) => setTimeout(resolve, 50));

      expect(todayList().getByText('Added 7 pieces')).toBeInTheDocument();
    });

    it('refuses a correction that is too large, in plain words', async () => {
      shop.today = [entry()];
      const user = await openPage();
      await user.click(todayList().getByRole('button', { name: /^Fix/ }));
      const dialog = within(screen.getByRole('dialog'));
      await user.type(dialog.getByLabelText(/^Total amount \(/), '00000');
      await user.click(dialog.getByRole('button', { name: 'Save correction' }));

      expect(dialog.getByText('This is too large. Check the number.')).toBeInTheDocument();
      expect(shop.saves).toEqual([]);
    });

    it('shows a corrected entry once, with the old one marked', async () => {
      shop.today = [
        entry({ id: 'new', quantity: 50, correctsStockMovementId: 'old', recordedByNameSnapshot: 'Bruno' }),
        entry({ id: 'old', quantity: 500, correctedByStockMovementId: 'new', recordedByNameSnapshot: null }),
      ];
      await openPage();

      expect(todayList().getAllByRole('button', { name: /^Fix/ })).toHaveLength(1);
      const old = todayList().getByText('Old entry, not used').closest('li')!;
      expect(old).toHaveTextContent('Delivery, PET cup · 16oz, 500 pieces');
      expect(old).toHaveTextContent('no name given');
    });

    it('marks an entry that was fixed to 0', async () => {
      shop.today = [
        entry({ id: 'zero', quantity: 0, correctsStockMovementId: 'typo' }),
        entry({ id: 'typo', correctedByStockMovementId: 'zero' }),
      ];
      await openPage();

      expect(todayList().getAllByText('Mistake, counts as 0')).toHaveLength(1);
    });

    it('names the unit in the window, also for another item', async () => {
      shop.today = [entry({ quantity: 50 })];
      const user = await openPage();
      await user.click(
        todayList().getByRole('button', {
          name: 'Fix Delivery: PET cup · 16oz, 50 pieces, 10:45 AM',
        }),
      );
      const dialog = screen.getByRole('dialog', { name: 'Fix this entry' });
      expect(dialog).toHaveTextContent('Delivery, PET cup · 16oz, 50 pieces.');
      expect(within(dialog).getByLabelText(/^Total amount \(pieces\)/)).toHaveValue(50);

      await user.selectOptions(within(dialog).getByLabelText(/^Item/), milkId);
      expect(within(dialog).getByLabelText(/^Total amount \(cartons\)/)).toHaveValue(50);
      expect(dialog).toHaveTextContent('50 pieces');
    });

    it('says what was added and what was removed, with the words of the entry', async () => {
      shop.today = [
        entry({ quantity: 50, reason: '1 sleeve of 50' }),
        entry({ quantity: 3, type: MovementType.WASTAGE }),
      ];
      await openPage();
      const [delivery, wastage] = todayList().getAllByRole('listitem');

      expect(within(delivery!).getByText('Added 50 pieces').closest('p')).toHaveTextContent(
        /^Added 50 pieces: 1 sleeve of 50$/,
      );
      expect(within(wastage!).getByText('Removed 3 pieces')).toBeInTheDocument();
    });

    it('fixes an entry without asking who the owner is', async () => {
      shop.today = [entry({ id: 'wrong', reason: '4 packs of 50' })];
      const user = await openPage();
      await user.click(todayList().getByRole('button', { name: /^Fix/ }));
      const dialog = within(screen.getByRole('dialog', { name: 'Fix this entry' }));
      expect(dialog.queryByLabelText(/Corrected by/)).toBeNull();

      await user.clear(dialog.getByLabelText(/^How many packs/));
      await user.type(dialog.getByLabelText(/^How many packs/), '3');
      await user.click(dialog.getByRole('button', { name: 'Save correction' }));

      expect(await screen.findByText('Correction saved.')).toBeInTheDocument();
      expect(shop.saves[0]).toMatchObject({
        quantity: 150,
        reason: '3 packs of 50',
        recordedByStaffMemberId: null,
      });
    });

    it('explains the size of a pack before an item is chosen', async () => {
      await openPage();
      expect(form().getByLabelText(/^In one pack/)).toHaveAccessibleDescription(
        'How many pieces are inside one sleeve, box or case.',
      );
    });
  });

  describe('the history', () => {
    it('sends the filters, keeps them in the address, and finds them again after Back', async () => {
      const user = await openPage('/deliveries?page=3');
      const filters = within(screen.getByRole('region', { name: 'History' }));
      await chooseItem(user, filters.getByRole('combobox', { name: 'Item' }), 'Milk');
      await user.selectOptions(filters.getByLabelText('Type'), 'DELIVERY');

      const address = `?item=${milkId}&type=DELIVERY`;
      await waitFor(() =>
        expect(screen.getByLabelText('Address')).toHaveTextContent(
          `/deliveries${address}`,
        ),
      );
      expect(shop.historyQueries.at(-1)).toBe(
        `?inventoryItemId=${milkId}&type=DELIVERY`,
      );

      await user.click(screen.getByRole('link', { name: 'Elsewhere' }));
      await user.click(screen.getByRole('button', { name: 'Browser back' }));
      expect(
        within(await screen.findByRole('region', { name: 'History' })).getByRole(
          'combobox',
          { name: 'Item' },
        ),
      ).toHaveValue('Milk');
      expect(shop.historyQueries.at(-1)).toBe(
        `?inventoryItemId=${milkId}&type=DELIVERY`,
      );
    });

    it('keeps every filter when the address comes later than the next choice', async () => {
      const { LateRouter, showNext, waiting } = lateRouter('/deliveries');
      render(<DeliveriesPage />, { wrapper: LateRouter });
      await screen.findByText('No deliveries or wastage yet.');
      const filters = within(screen.getByRole('region', { name: 'History' }));
      const choose = (label: string, value: string) =>
        fireEvent.change(filters.getByLabelText(label), { target: { value } });

      choose('To', '2026-12-27');
      const item = filters.getByRole('combobox', { name: 'Item' });
      fireEvent.change(item, { target: { value: 'milk' } });
      fireEvent.click(filters.getByRole('option', { name: /^Milk/ }));
      showNext();
      choose('Type', MovementType.DELIVERY);
      expect(waiting().at(-1)).toBe(`?to=2026-12-27&item=${milkId}&type=DELIVERY`);

      showNext();
      showNext();
      expect(item).toHaveValue('Milk');
      expect(filters.getByLabelText('Type')).toHaveValue(MovementType.DELIVERY);
      await waitFor(() =>
        expect(shop.historyQueries.at(-1)).toContain(`inventoryItemId=${milkId}`),
      );
    });

    it('says when nothing matches, and clears the filters', async () => {
      const user = await openPage('/deliveries?from=2026-12-01&to=2026-12-02');
      expect(screen.getByText('Nothing matches these filters.')).toBeInTheDocument();
      expect(shop.historyQueries).toEqual(['?from=2026-12-01&to=2026-12-02']);

      await user.click(screen.getByRole('button', { name: 'Clear filters' }));
      expect(await screen.findByText('No deliveries or wastage yet.')).toBeInTheDocument();
      expect(screen.getByLabelText('Address')).toHaveTextContent(/^\/deliveries$/);
      expect(screen.getByRole('heading', { name: 'History' })).toHaveFocus();
    });

    it('finds this month and last month by the shop date', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      // Already 1 January in the shop.
      vi.setSystemTime('2026-12-31T16:30:00.000Z');
      const user = await openPage('/deliveries?type=DELIVERY&page=2');
      await user.click(screen.getByRole('button', { name: 'This month' }));
      expect(screen.getByLabelText('From')).toHaveValue('2027-01-01');
      expect(screen.getByLabelText('To')).toHaveValue('2027-01-31');

      await user.click(screen.getByRole('button', { name: 'Last month' }));
      await waitFor(() =>
        expect(shop.historyQueries.at(-1)).toBe(
          '?from=2026-12-01&to=2026-12-31&type=DELIVERY',
        ),
      );
    });

    it('is one link away from the top, and says what can be fixed', async () => {
      const user = await openPage();
      await user.click(screen.getByRole('link', { name: 'Go to history' }));

      expect(screen.getByRole('heading', { name: 'History' })).toHaveFocus();
      expect(
        screen.getByText('Only entries of the open day can be fixed.'),
      ).toBeInTheDocument();
    });

    it('says that it is updating until the new filter has its answer', async () => {
      shop.history = [entry()];
      const user = await openPage();
      let reply: (answer: Answer) => void = () => {};
      shop.onHistory = () => new Promise((resolve) => (reply = resolve));
      await user.selectOptions(screen.getByLabelText('Type'), 'WASTAGE');
      expect(await screen.findByText('Updating…')).toBeInTheDocument();
      expect(screen.queryByText('1 entry')).toBeNull();

      reply([
        200,
        { entries: [], page: 1, pageSize: 25, totalEntries: 0, totalPages: 1 },
      ]);
      expect(await screen.findByText('Nothing matches these filters.')).toBeInTheDocument();
      expect(screen.queryByText('Updating…')).toBeNull();
    });

    it('ignores values in the address that it does not know', async () => {
      await openPage('/deliveries?from=2026-02-31&item=milk&type=GIFT&page=-1');

      expect(shop.historyQueries).toEqual(['']);
      expect(screen.queryByRole('button', { name: 'Clear filters' })).toBeNull();
    });

    it('explains days in the wrong order and does not ask the server', async () => {
      await openPage('/deliveries?from=2026-12-09&to=2026-12-02');

      expect(
        screen.getByText('Choose a day on or after the From day.'),
      ).toBeInTheDocument();
      expect(shop.historyQueries).toEqual([]);
    });

    it('can filter by an item that is not in use any more', async () => {
      const user = await openPage();
      await chooseItem(
        user,
        within(screen.getByRole('region', { name: 'History' })).getByRole(
          'combobox',
          { name: 'Item' },
        ),
        'syrup',
        'Old syrup (not in use)',
      );

      await waitFor(() =>
        expect(shop.historyQueries.at(-1)).toBe(`?inventoryItemId=${syrupId}`),
      );
    });

    it('offers Fix for an entry of a day that is open again', async () => {
      shop.history = [entry({ canCorrect: true })];
      const user = await openPage('/deliveries?type=DELIVERY');
      const day = within(screen.getByRole('list', { name: 'Entries of 27 Dec 2026' }));
      await user.click(day.getByRole('button', { name: /^Fix Delivery/ }));

      expect(screen.getByRole('dialog', { name: 'Fix this entry' })).toBeInTheDocument();
    });

    it('does not repeat the open day, which is in the list above', async () => {
      shop.today = [entry({ id: 'same' })];
      shop.history = [entry({ id: 'same', canCorrect: true })];
      await openPage();

      expect(screen.getAllByRole('button', { name: /^Fix/ })).toHaveLength(1);
      expect(
        screen.getByText('The entries of this day are in the list above.'),
      ).toBeInTheDocument();
    });

    it('shows the open day when it has an entry that the list above lacks', async () => {
      const listed = entry({ id: 'same' });
      shop.today = [listed];
      shop.history = [entry({ id: 'same', canCorrect: true })];
      const user = await openPage('/deliveries?type=DELIVERY');
      shop.history = [
        entry({ id: 'new', quantity: 90, canCorrect: true }),
        ...shop.history,
      ];
      await user.click(screen.getByRole('button', { name: 'Clear filters' }));

      expect(await screen.findByText('Added 90 pieces')).toBeInTheDocument();
      expect(screen.queryByText('The entries of this day are in the list above.')).toBeNull();
    });

    it('goes to older entries', async () => {
      shop.history = [entry()];
      shop.totalPages = 2;
      const user = await openPage();
      await user.click(screen.getByRole('button', { name: 'Older' }));

      await waitFor(() => expect(shop.historyQueries.at(-1)).toBe('?page=2'));
      expect(screen.getByLabelText('Address')).toHaveTextContent('?page=2');
    });

    it('offers to load again after a failure', async () => {
      const answer = shop.onHistory;
      const list = shop.onList;
      let loads = 0;
      shop.onList = () => {
        loads += 1;
        return list();
      };
      shop.onHistory = () => [500, {}];
      const user = await openPage();
      expect(screen.getByRole('alert')).toHaveTextContent(
        'The history could not be loaded.',
      );

      shop.onHistory = answer;
      await user.click(screen.getByRole('button', { name: 'Try again' }));
      expect(await screen.findByText('No deliveries or wastage yet.')).toBeInTheDocument();
      expect(loads).toBe(2);
    });
  });
});
