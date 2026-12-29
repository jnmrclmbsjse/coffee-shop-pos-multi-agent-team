import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  cents,
  CountMethod,
  DayType,
  StockBaseUnit,
  StockGapReason,
  StockLevel,
  type CountSheet,
  type CountSheetItem,
  type ExpectedAmountsInput,
  type SubmitStockCountInput,
  type SubmittedStockCountLine,
} from '@coffee-shop/shared';
import { SignedInAs } from '../auth/session-test-utils';
import { ClosingCountPage, OpeningCountPage } from './StaffInventoryPages';

const maya = {
  id: '8ce77958-342f-4c1a-a8dd-bc3fcd71a96a',
  displayName: 'Maya Santos',
};

const item = (
  id: string,
  name: string,
  rest: Partial<CountSheetItem> = {},
): CountSheetItem => ({
  id,
  name,
  size: null,
  unit: 'pcs',
  countMethod: CountMethod.QUANTITY,
  critical: true,
  reconciled: true,
  categoryId: 'packaging',
  categoryName: 'Packaging',
  lastStorageQuarters: 400,
  lastStorageDate: '2026-07-29',
  ...rest,
});
const cup = item('cup-id', 'Cup', { size: '16 oz' });
const lid = item('lid-id', 'Lid');
const napkin = item('napkin-id', 'Napkin', { reconciled: false });

const line = (
  counted: CountSheetItem,
  quantity: number | null,
  storage: number | null,
  rest: Partial<SubmittedStockCountLine> = {},
): SubmittedStockCountLine => ({
  inventoryItemId: counted.id,
  itemName: counted.name,
  quantity,
  level: null,
  storageQuarters: storage === null ? null : storage * 4,
  totalQuantity:
    quantity === null || storage === null ? null : quantity + storage,
  notes: null,
  expectedQuantity: null,
  gapReason: null,
  gapReasonNotes: null,
  ...rest,
});

const savedCount = (
  lines: SubmittedStockCountLine[],
  phase: 'open' | 'close' = 'close',
): NonNullable<CountSheet['submittedCount']> => ({
  id: 'saved-id',
  locationId: null,
  businessDate: '2026-07-30',
  phase,
  submittedByStaffMemberId: maya.id,
  submittedByNameSnapshot: maya.displayName,
  shiftLeadStaffMemberId: null,
  shiftLeadNameSnapshot: null,
  notes: null,
  recordedAt: '2026-07-30T13:00:00.000Z',
  cutOffAt: '2026-07-30T12:00:00.000Z',
  lines,
});

const sheetWith = (
  items: CountSheetItem[],
  rest: Partial<CountSheet> = {},
): CountSheet => ({
  phase: 'close',
  businessDay: {
    isOpen: true,
    businessDate: '2026-07-30',
    dayType: DayType.NORMAL,
    openingFloatCents: cents(50_000),
    openedByDisplayName: maya.displayName,
    openedAt: '2026-07-30T07:00:00.000Z',
  },
  items,
  submittedCount: null,
  lastClosingCount: null,
  ...rest,
});

const response = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

describe('cups and lids are counted first', () => {
  let asked: ExpectedAmountsInput[];
  let posted: SubmitStockCountInput[];
  let expectedOf: Record<string, number | null>;
  let answerAsk: () => Promise<Response | null>;
  let answerSave: (input: SubmitStockCountInput) => SubmittedStockCountLine[];

  function install(sheet: CountSheet) {
    vi.mocked(fetch).mockImplementation(async (url, init) => {
      const path = new URL(String(url)).pathname;
      if (path === '/inventory/counts/staff') return response(200, [maya]);
      if (path === '/inventory/counts/expected-amounts') {
        const input = JSON.parse(String(init!.body)) as ExpectedAmountsInput;
        asked.push(input);
        return (
          (await answerAsk()) ??
          response(200, {
            lines: input.lines.map(({ inventoryItemId }) => ({
              inventoryItemId,
              expectedQuantity: expectedOf[inventoryItemId] ?? null,
            })),
          })
        );
      }
      if (init?.method === 'POST') {
        const input = JSON.parse(String(init.body)) as SubmitStockCountInput;
        posted.push(input);
        return response(201, savedCount(answerSave(input), sheet.phase));
      }
      return response(200, sheet);
    });
  }

  async function open(sheet: CountSheet) {
    install(sheet);
    const page = render(
      <SignedInAs staffMemberId={maya.id}>
        <MemoryRouter>
          {sheet.phase === 'open' ? <OpeningCountPage /> : <ClosingCountPage />}
        </MemoryRouter>
      </SignedInAs>,
    );
    await screen.findByRole('heading', { name: 'Packaging' });
    return page;
  }

  const counter = (name = 'Cup') =>
    screen.getByLabelText(new RegExp(`^Quantity for ${name}`));
  const storage = (name = 'Cup') =>
    screen.getByLabelText(new RegExp(`^Storage for ${name}`));
  const press = (name: string | RegExp) =>
    userEvent.click(screen.getByRole('button', { name }));
  const submit = () => press(/^Submit (opening|closing) count$/);

  const chooseFor = (name = 'Cup · 16 oz') =>
    press(`Choose a reason for ${name}`);
  const offered = () =>
    screen
      .getAllByRole('radio')
      .map((radio) => (radio as HTMLInputElement).labels![0]!.textContent);
  /** After the moment in which the page ignores a second quick tap. */
  let laterBy = 0;
  const later = () => (laterBy += 600);
  /** What the screen reader is told. */
  const announced = () =>
    document.querySelector('.sr-only[aria-live="polite"]')!.textContent;

  /** Types both answers of the cup, then leaves the box. */
  async function countCup(atCounter: string, inStorage: string) {
    const user = userEvent.setup();
    await press('1. Counter');
    await user.clear(counter());
    await user.type(counter(), atCounter);
    await press('2. Storage');
    await user.clear(storage());
    await user.type(storage(), inStorage);
    await user.tab();
  }

  beforeEach(() => {
    window.localStorage.clear();
    laterBy = 0;
    const now = Date.now;
    vi.spyOn(Date, 'now').mockImplementation(() => now() + laterBy);
    vi.stubGlobal('fetch', vi.fn());
    asked = [];
    posted = [];
    expectedOf = { 'cup-id': 129, 'lid-id': 50 };
    answerAsk = async () => null;
    answerSave = (input) =>
      input.lines.map((given) =>
        line(
          given.inventoryItemId === lid.id ? lid : cup,
          given.quantity ?? null,
          given.storageQuarters == null ? null : given.storageQuarters / 4,
          {
            expectedQuantity: expectedOf[given.inventoryItemId] ?? null,
            gapReason: given.gapReason ?? null,
            gapReasonNotes: given.gapReasonNotes ?? null,
          },
        ),
      );
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('asks for the number only after both answers, and names them', async () => {
    await open(sheetWith([cup, lid]));
    const user = userEvent.setup();
    await user.type(counter(), '27');
    await press('2. Storage');
    expect(asked).toEqual([]);
    expect(document.body).not.toHaveTextContent('expected');

    // Not while the last number is still being typed.
    await user.type(storage(), '100');
    expect(asked).toEqual([]);
    await user.tab();

    expect(
      await screen.findByText('127 counted · 129 expected'),
    ).toBeInTheDocument();
    expect(screen.getByText('2 pieces short')).toBeInTheDocument();
    expect(asked).toEqual([
      {
        businessDate: '2026-07-30',
        phase: 'close',
        lines: [
          { inventoryItemId: cup.id, quantity: 27, storageQuarters: 400 },
        ],
      },
    ]);
    expect(announced()).toBe(
      'Cup · 16 oz: 127 counted, 129 expected, 2 pieces short',
    );
    // Reasons never open by themselves: staff may be tapping in the next row.
    expect(screen.queryByRole('radio')).not.toBeInTheDocument();
  });

  it('asks after "Use 100", which leaves no box to go out of', async () => {
    await open(sheetWith([cup]));
    fireEvent.change(counter(), { target: { value: '29' } });
    await press('2. Storage');
    fireEvent.click(screen.getByRole('button', { name: /^Use 100, the last count,/ }));

    expect(
      await screen.findByText('129 counted · 129 expected'),
    ).toBeInTheDocument();
    expect(screen.getByText('No difference')).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /^Choose a reason/ }),
    ).not.toBeInTheDocument();
  });

  it('says that it is checking while the number is on its way', async () => {
    answerAsk = () => new Promise(() => {});
    await open(sheetWith([cup]));
    await countCup('27', '100');
    expect(screen.getByText('Checking…')).toBeInTheDocument();
  });

  it('announces every new gap, also when only the count changed', async () => {
    await open(sheetWith([cup]));
    await countCup('28', '100');
    await screen.findByText('1 piece short');
    await press('1. Counter');
    const user = userEvent.setup();
    await user.clear(counter());
    await user.type(counter(), '27');
    // Not for each key.
    expect(announced()).toContain('1 piece short');
    await user.tab();
    expect(announced()).toBe(
      'Cup · 16 oz: 127 counted, 129 expected, 2 pieces short',
    );
    expect(asked).toHaveLength(1);
  });

  it('asks after Return in the last box', async () => {
    await open(sheetWith([cup]));
    const user = userEvent.setup();
    await user.type(counter(), '27');
    await press('2. Storage');
    await user.type(storage(), '100{Enter}');
    expect(await screen.findByText('2 pieces short')).toBeInTheDocument();
    expect(announced()).toContain('2 pieces short');
    expect(posted).toEqual([]);
  });

  it('never asks for an item that is not compared', async () => {
    await open(sheetWith([napkin]));
    const user = userEvent.setup();
    await user.type(counter('Napkin'), '5');
    await press('2. Storage');
    await user.type(storage('Napkin'), '5');
    await user.tab();
    await submit();
    await waitFor(() => expect(posted).toHaveLength(1));
    expect(asked).toEqual([]);
    expect(
      screen.queryByText('Count both places to see the difference.'),
    ).not.toBeInTheDocument();
    expect(posted[0]!.lines[0]).not.toHaveProperty('gapReason');
  });

  it('shows no gap while one box is empty again', async () => {
    await open(sheetWith([cup]));
    await countCup('27', '100');
    await screen.findByText('2 pieces short');
    await userEvent.clear(storage());
    expect(screen.queryByText('2 pieces short')).not.toBeInTheDocument();
    expect(
      screen.queryByText('127 counted · 129 expected'),
    ).not.toBeInTheDocument();
  });

  it('works on the opening count too, and says why there is no number yet', async () => {
    expectedOf = {};
    await open(sheetWith([cup, lid], { phase: 'open' }));
    fireEvent.change(counter('Lid'), { target: { value: '5' } });
    await press('2. Storage');
    fireEvent.change(storage('Lid'), { target: { value: '5' } });
    await countCup('27', '100');
    // On the screen once, not in each row, and once for people who listen.
    await waitFor(() =>
      expect(
        screen.getAllByText(
          'No expected number yet. It starts after the first count with storage.',
        ),
      ).toHaveLength(2),
    );
    expect(screen.getByText('127 counted')).toBeInTheDocument();
    expect(asked[0]!.phase).toBe('open');
    await submit();
    await waitFor(() => expect(posted).toHaveLength(1));
  });

  it('says it in the row when only one item has no number yet', async () => {
    expectedOf = { 'cup-id': 129 };
    await open(sheetWith([cup, lid]));
    fireEvent.change(counter('Lid'), { target: { value: '5' } });
    await press('2. Storage');
    fireEvent.change(storage('Lid'), { target: { value: '5' } });
    await countCup('27', '100');
    expect(
      await screen.findByText('10 counted · no expected number yet'),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(/It starts after the first count/),
    ).not.toBeInTheDocument();
  });

  it('offers reasons that fit "short", then the ones that fit "over"', async () => {
    await open(sheetWith([cup]));
    await countCup('27', '100');
    await screen.findByText('2 pieces short');
    await chooseFor();
    const group = screen.getByRole('group', {
      name: 'What happened? Choose the closest reason. Cup · 16 oz is short.',
    });
    expect(offered()).toEqual([
      'Cracked or damaged',
      'Spilled or remade',
      'I do not know',
    ]);
    await userEvent.click(within(group).getByRole('button', { name: 'More…' }));
    expect(offered()).toHaveLength(8);
    expect(offered()).not.toContain('New stock was not recorded');
    expect(screen.getByLabelText('Extra given to a customer')).toHaveFocus();
    await userEvent.click(screen.getByLabelText('I do not know'));
    later();

    await countCup('31', '100');
    expect(await screen.findByText('2 pieces over')).toBeInTheDocument();
    // They were opened for the cups that were short.
    expect(screen.queryByRole('radio')).not.toBeInTheDocument();
    await chooseFor();
    expect(offered()).toEqual([
      'New stock was not recorded',
      'Drink not made or cancelled',
      'Earlier count was wrong',
      'I do not know',
      'Other',
    ]);
    expect(
      screen.queryByRole('button', { name: 'More…' }),
    ).not.toBeInTheDocument();
    for (const radio of screen.getAllByRole('radio')) {
      expect(radio).not.toBeChecked();
    }
  });

  it('can close the reasons, change one and remove it again', async () => {
    await open(sheetWith([cup]));
    await countCup('27', '100');
    await screen.findByText('2 pieces short');
    await chooseFor();
    await press('Close for Cup · 16 oz');
    expect(screen.queryByRole('radio')).not.toBeInTheDocument();
    await chooseFor();
    await userEvent.click(screen.getByLabelText('Cracked or damaged'));
    // A choice closes the list, and the focus has a place to go.
    expect(screen.queryByRole('radio')).not.toBeInTheDocument();
    expect(screen.getByText('Reason: Cracked or damaged')).toBeInTheDocument();
    const change = screen.getByRole('button', {
      name: 'Change reason for Cup · 16 oz',
    });
    expect(change).toHaveFocus();
    // The rows moved up: the second tap of a double tap does nothing.
    await userEvent.click(change);
    expect(screen.queryByRole('radio')).not.toBeInTheDocument();
    later();
    await userEvent.click(change);
    expect(
      screen.getByRole('button', { name: 'Done for Cup · 16 oz' }),
    ).toBeInTheDocument();
    await press('Remove reason');
    for (const radio of screen.getAllByRole('radio')) {
      expect(radio).not.toBeChecked();
    }
    expect(
      screen.getByRole('button', { name: 'Close for Cup · 16 oz' }),
    ).toHaveFocus();
    await submit();
    await userEvent.click(
      screen.getByRole('button', { name: 'Submit anyway' }),
    );
    await waitFor(() => expect(posted).toHaveLength(1));
    expect(posted[0]!.lines[0]).not.toHaveProperty('gapReason');
  });

  describe('going through the gaps', () => {
    const twoGaps = async () => {
      await open(sheetWith([cup, lid]));
      fireEvent.change(counter('Lid'), { target: { value: '5' } });
      await press('2. Storage');
      fireEvent.change(storage('Lid'), { target: { value: '5' } });
      await countCup('27', '100');
      await screen.findByText('All counted. 2 reasons left');
    };
    const isOpen = (name: string) =>
      screen.queryByRole('button', { name: `Close for ${name}` }) !== null;
    const [first, second] = ['Cup · 16 oz', 'Lid'];

    it('takes two taps for each gap: Next, then a reason', async () => {
      await twoGaps();
      expect(screen.queryByRole('radio')).not.toBeInTheDocument();
      await press('Next');
      expect([isOpen(first!), isOpen(second!)]).toEqual([true, false]);
      expect(screen.getByLabelText('Cracked or damaged')).toHaveFocus();
      expect(screen.getByLabelText('Cracked or damaged')).not.toBeChecked();
      later();
      await userEvent.click(screen.getByLabelText('I do not know'));
      expect(
        screen.getByText('All counted. 1 reason left'),
      ).toBeInTheDocument();
      // At once: the steps do not move when a list closes.
      await press('Next');
      expect([isOpen(first!), isOpen(second!)]).toEqual([false, true]);
      later();
      await userEvent.click(screen.getByLabelText('I do not know'));
      expect(screen.getByText('All counted')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();
      await submit();
      await waitFor(() => expect(posted).toHaveLength(1));
      expect(posted[0]!.lines.map((given) => given.gapReason)).toEqual([
        StockGapReason.UNKNOWN,
        StockGapReason.UNKNOWN,
      ]);
    });

    it('ignores a second quick tap on Next', async () => {
      await twoGaps();
      await press('Next');
      await press('Next');
      expect([isOpen(first!), isOpen(second!)]).toEqual([true, false]);
      await userEvent.click(screen.getByLabelText('I do not know'));
      expect(screen.getByLabelText('I do not know')).not.toBeChecked();
      expect(screen.getByLabelText('Cracked or damaged')).toHaveFocus();
      later();
      // Now it is meant: on to the other gap, with only that list open.
      await press('Next');
      expect([isOpen(first!), isOpen(second!)]).toEqual([false, true]);
    });

    it('opens the reasons after "Go back", and ignores a second quick tap', async () => {
      await twoGaps();
      await submit();
      await press('Go back and choose a reason');
      expect([isOpen(first!), isOpen(second!)]).toEqual([true, false]);
      await userEvent.click(screen.getByLabelText('Cracked or damaged'));
      await submit();
      expect(screen.getByLabelText('Cracked or damaged')).not.toBeChecked();
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(posted).toEqual([]);
      later();
      await userEvent.click(screen.getByLabelText('Cracked or damaged'));
      expect(
        screen.getByText('Reason: Cracked or damaged'),
      ).toBeInTheDocument();
    });

    it('lets arrow keys go through the reasons without closing them', async () => {
      await twoGaps();
      await press('Next');
      later();
      await userEvent.keyboard('{ArrowDown}');
      expect(screen.getByLabelText('Spilled or remade')).toBeChecked();
      expect(screen.getByLabelText('Spilled or remade')).toHaveFocus();
    });
  });

  it('shows the line at the counter only for items with a storage answer', async () => {
    await open(sheetWith([cup, lid]));
    const hint = 'Count both places to see the difference.';
    expect(screen.queryByText(hint)).not.toBeInTheDocument();
    await userEvent.type(counter(), '27');
    expect(screen.queryByText(hint)).not.toBeInTheDocument();
    await press('2. Storage');
    expect(screen.getAllByText(hint)).toHaveLength(2);
    fireEvent.change(storage('Lid'), { target: { value: '5' } });
    await press('1. Counter');
    // The lid has storage: its number will need this room.
    expect(screen.getAllByText(hint)).toHaveLength(1);
  });

  it('sends the reason, and the words of "Other"', async () => {
    await open(sheetWith([cup]));
    await countCup('27', '100');
    await screen.findByText('2 pieces short');
    await chooseFor();
    await press('More…');
    await userEvent.click(screen.getByLabelText('Other'));
    const words = screen.getByLabelText(
      'Write a few words (needed for Other) about Cup · 16 oz',
    );
    expect(words).toHaveFocus();
    await userEvent.type(words, ' Box was wet ');
    await submit();

    expect(await screen.findByText('Count submitted')).toBeInTheDocument();
    expect(posted[0]!.lines).toEqual([
      {
        inventoryItemId: cup.id,
        quantity: 27,
        storageQuarters: 400,
        notes: null,
        gapReason: StockGapReason.OTHER,
        gapReasonNotes: 'Box was wet',
      },
    ]);
    expect(screen.getByText('2 pieces short').parentElement).toHaveTextContent(
      '129 expected · 2 pieces short',
    );
    expect(screen.getByText('Reason: Other: Box was wet')).toBeInTheDocument();
  });

  it('lists gaps without a reason before saving, and still saves', async () => {
    await open(sheetWith([cup, lid, napkin]));
    await countCup('27', '100');
    await screen.findByText('2 pieces short');
    await submit();

    const window = screen.getByRole('dialog', {
      name: '2 not counted, 1 difference without a reason',
    });
    expect(window).toHaveTextContent('No reason yet (1): Cup 16 oz');
    expect(window).toHaveTextContent(
      'You can still submit. You can add a reason later.',
    );
    await userEvent.click(
      within(window).getByRole('button', { name: 'Submit anyway' }),
    );
    await waitFor(() => expect(posted).toHaveLength(1));
    expect(posted[0]!.lines[0]).not.toHaveProperty('gapReason');
    expect(await screen.findByText('No reason given')).toBeInTheDocument();
  });

  it('goes back to the words that "Other" needs', async () => {
    await open(sheetWith([cup]));
    await countCup('27', '100');
    await screen.findByText('2 pieces short');
    await chooseFor();
    await press('More…');
    await userEvent.click(screen.getByLabelText('Other'));
    // It needs words, so the list stays open.
    await press('Done for Cup · 16 oz');
    await submit();
    const window = screen.getByRole('dialog', {
      name: '1 difference without a reason',
    });
    expect(window).toHaveTextContent('Other needs a few words (1): Cup 16 oz');
    expect(window).not.toHaveTextContent('No reason yet');
    await userEvent.click(
      within(window).getByRole('button', {
        name: 'Go back and write a few words',
      }),
    );
    await waitFor(() =>
      expect(screen.getByLabelText(/^Write a few words/)).toHaveFocus(),
    );
  });

  it('waits for the number when staff submit straight from the last box', async () => {
    let release!: () => void;
    answerAsk = () => new Promise((resolve) => (release = () => resolve(null)));
    await open(sheetWith([cup]));
    const user = userEvent.setup();
    await user.type(counter(), '27');
    await press('2. Storage');
    await user.type(storage(), '100');
    await submit();
    expect(posted).toEqual([]);
    release();
    expect(
      await screen.findByRole('dialog', {
        name: '1 difference without a reason',
      }),
    ).toBeInTheDocument();
    expect(asked).toHaveLength(1);
  });

  it('submits without the number when it takes too long', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      answerAsk = () => new Promise(() => {});
      await open(sheetWith([cup]));
      fireEvent.change(counter(), { target: { value: '27' } });
      fireEvent.click(screen.getByRole('button', { name: '2. Storage' }));
      fireEvent.change(storage(), { target: { value: '100' } });
      fireEvent.click(
        screen.getByRole('button', { name: 'Submit closing count' }),
      );
      await vi.advanceTimersByTimeAsync(4000);
      expect(posted).toEqual([]);
      await vi.advanceTimersByTimeAsync(2000);
      await waitFor(() => expect(posted).toHaveLength(1));
    } finally {
      vi.useRealTimers();
    }
  });

  it('says once that numbers did not load, and can try again', async () => {
    answerAsk = async () => response(500, {});
    await open(sheetWith([cup, lid]));
    fireEvent.change(counter('Lid'), { target: { value: '5' } });
    await press('2. Storage');
    fireEvent.change(storage('Lid'), { target: { value: '5' } });
    await countCup('27', '100');
    const failed =
      'Expected numbers did not load. Keep counting, you can still submit.';
    await waitFor(() => expect(announced()).toBe(failed));
    // On the screen once, and once for people who listen to it.
    expect(screen.getAllByText(failed)).toHaveLength(2);
    expect(
      await screen.findByText('127 counted · expected number did not load'),
    ).toBeInTheDocument();
    answerAsk = async () => null;
    await press('Try again');
    expect(await screen.findByText('2 pieces short')).toBeInTheDocument();
    expect(await screen.findByText('40 pieces short')).toBeInTheDocument();
    expect(screen.queryByText(failed)).not.toBeInTheDocument();
  });

  it('can submit when the number cannot be loaded, and says that nobody asked', async () => {
    answerAsk = async () => response(500, {});
    answerSave = () => [
      line(cup, 27, 100, { expectedQuantity: 129, numberShown: false }),
    ];
    await open(sheetWith([cup]));
    await countCup('27', '100');
    await submit();
    await waitFor(() => expect(posted).toHaveLength(1));
    expect(
      await screen.findByText('Not asked. The number did not load.'),
    ).toBeInTheDocument();
    expect(screen.queryByText('No reason given')).not.toBeInTheDocument();
  });

  it('says so when the number moved while staff counted', async () => {
    await open(sheetWith([cup]));
    await countCup('27', '100');
    await screen.findByText('2 pieces short');
    await chooseFor();
    await userEvent.click(screen.getByLabelText('Cracked or damaged'));
    answerSave = () => [line(cup, 27, 100, { expectedQuantity: 126 })];
    await submit();
    expect(
      await screen.findByText(
        'A sale or delivery was recorded while you counted. Cup 16 oz is now 1 piece over. To give a reason, tap Record another closing count. Your earlier reason was not kept.',
      ),
    ).toBeInTheDocument();
  });

  it('asks for no reason when the moved gap kept the one it has', async () => {
    await open(sheetWith([cup]));
    await countCup('27', '100');
    await screen.findByText('2 pieces short');
    await chooseFor();
    await userEvent.click(screen.getByLabelText('Cracked or damaged'));
    answerSave = () => [
      line(cup, 27, 100, {
        expectedQuantity: 130,
        gapReason: StockGapReason.DAMAGED,
      }),
    ];
    await submit();
    expect(
      await screen.findByText(
        'A sale or delivery was recorded while you counted. Cup 16 oz is now 3 pieces short.',
      ),
    ).toBeInTheDocument();
  });

  it('says so when the server saved the count without its number', async () => {
    await open(sheetWith([cup]));
    await countCup('27', '100');
    await screen.findByText('2 pieces short');
    await chooseFor();
    await userEvent.click(screen.getByLabelText('Cracked or damaged'));
    answerSave = () => [line(cup, 27, 100, { numberShown: true })];
    await submit();
    expect(
      await screen.findByText(
        'Your count is saved, but your reasons were not kept.',
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText('The expected number did not load.'),
    ).toBeInTheDocument();
  });

  it('saves the count without its reasons on an older server', async () => {
    await open(sheetWith([cup]));
    await countCup('27', '100');
    await screen.findByText('2 pieces short');
    await chooseFor();
    await userEvent.click(screen.getByLabelText('Cracked or damaged'));
    const answer = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementation(async (url, init) => {
      if (String(init?.body).includes('gapReason')) {
        posted.push(JSON.parse(String(init!.body)) as SubmitStockCountInput);
        return response(400, {
          message: ['lines.0.property gapReason should not exist'],
        });
      }
      return answer(url, init);
    });
    await submit();
    expect(await screen.findByText('Count submitted')).toBeInTheDocument();
    expect(posted).toHaveLength(2);
    expect(posted[1]!.clientGeneratedId).toBe(posted[0]!.clientGeneratedId);
    // The server still checks for a newer count.
    expect(posted[1]).toHaveProperty('seenStockCountId', null);
    expect(posted[1]!.lines).toEqual([
      {
        inventoryItemId: cup.id,
        quantity: 27,
        storageQuarters: 400,
        notes: null,
      },
    ]);
    expect(
      screen.getByText('Your count is saved, but your reasons were not kept.'),
    ).toBeInTheDocument();
  });

  it('keeps the reasons on a server that only lacks the count that was seen', async () => {
    await open(sheetWith([cup]));
    await countCup('27', '100');
    await screen.findByText('2 pieces short');
    await chooseFor();
    await userEvent.click(screen.getByLabelText('Cracked or damaged'));
    const answer = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementation(async (url, init) => {
      if (String(init?.body).includes('seenStockCountId')) {
        posted.push(JSON.parse(String(init!.body)) as SubmitStockCountInput);
        return response(400, {
          message: ['property seenStockCountId should not exist'],
        });
      }
      return answer(url, init);
    });
    await submit();
    expect(await screen.findByText('Count submitted')).toBeInTheDocument();
    expect(posted).toHaveLength(2);
    const { seenStockCountId, ...withoutSeen } = posted[0]!;
    expect(seenStockCountId).toBeNull();
    expect(withoutSeen.lines[0]).toHaveProperty('gapReason');
    // The same ID, so a lost answer cannot save it twice.
    expect(posted[1]).toEqual(withoutSeen);
  });

  it('does not send the count again when the server refuses the count that was seen', async () => {
    await open(sheetWith([cup]));
    await countCup('29', '100');
    await screen.findByText('129 counted · 129 expected');
    const answer = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementation(async (url, init) => {
      if (String(init?.body).includes('seenStockCountId')) {
        posted.push(JSON.parse(String(init!.body)) as SubmitStockCountInput);
        return response(400, { message: ['seenStockCountId must be a UUID'] });
      }
      return answer(url, init);
    });
    await submit();
    expect(
      await screen.findByText(/seenStockCountId must be a UUID/),
    ).toBeInTheDocument();
    expect(posted).toHaveLength(1);
    expect(screen.queryByText('Count submitted')).not.toBeInTheDocument();
  });

  it('drops both on a server that knows neither', async () => {
    await open(sheetWith([cup]));
    await countCup('27', '100');
    await screen.findByText('2 pieces short');
    await chooseFor();
    await userEvent.click(screen.getByLabelText('Cracked or damaged'));
    const answer = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementation(async (url, init) => {
      const body = String(init?.body);
      const message = [
        ...(body.includes('seenStockCountId')
          ? ['property seenStockCountId should not exist']
          : []),
        ...(body.includes('gapReason')
          ? ['lines.0.property gapReason should not exist']
          : []),
      ];
      return message.length > 0 ? response(400, { message }) : answer(url, init);
    });
    await submit();
    expect(await screen.findByText('Count submitted')).toBeInTheDocument();
    expect(posted).toHaveLength(1);
    expect(posted[0]).not.toHaveProperty('seenStockCountId');
    expect(posted[0]!.lines[0]).not.toHaveProperty('gapReason');
  });

  it('keeps the number and the reason after a reload, without asking again', async () => {
    const page = await open(sheetWith([cup]));
    await countCup('27', '100');
    await screen.findByText('2 pieces short');
    await chooseFor();
    await userEvent.click(screen.getByLabelText('I do not know'));
    page.unmount();

    await open(sheetWith([cup]));
    expect(await screen.findByText('2 pieces short')).toBeInTheDocument();
    expect(screen.getByText('Reason: I do not know')).toBeInTheDocument();
    // It is not news.
    expect(announced()).toBe('');
    expect(asked).toHaveLength(1);
  });

  it('asks again on another business day', async () => {
    await open(sheetWith([cup]));
    await countCup('27', '100');
    await screen.findByText('2 pieces short');
    await chooseFor();
    await userEvent.click(screen.getByLabelText('I do not know'));

    expectedOf = { 'cup-id': 127 };
    const nextDay = sheetWith([cup]);
    nextDay.businessDay.businessDate = '2026-07-31';
    install(nextDay);
    const answer = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementation(async (url, init) =>
      init?.method === 'POST' && String(url).endsWith('/inventory/counts')
        ? response(409, {
            code: 'OTHER_DAY_OPEN',
            message: 'The open day is now 31 Jul.',
            openBusinessDate: '2026-07-31',
          })
        : answer(url, init),
    );
    await submit();
    expect(
      await screen.findByText('127 counted · 127 expected'),
    ).toBeInTheDocument();
    expect(asked.map((input) => input.businessDate)).toEqual([
      '2026-07-30',
      '2026-07-31',
    ]);
  });

  describe('correcting a saved count', () => {
    const explained = line(cup, 27, 100, {
      expectedQuantity: 129,
      gapReason: StockGapReason.DAMAGED,
    });
    const correct = async (saved: SubmittedStockCountLine) => {
      await open(sheetWith([cup], { submittedCount: savedCount([saved]) }));
      await press('Record another closing count');
    };

    it('shows the saved gap and reason, and asks only when the gap changes', async () => {
      await correct(explained);
      expect(
        screen.getByText('127 counted · 129 expected'),
      ).toBeInTheDocument();
      expect(
        screen.getByText('Reason: Cracked or damaged'),
      ).toBeInTheDocument();

      // Two cups moved to the counter. The gap stays.
      await countCup('29', '98');
      expect(
        screen.getByText('Reason: Cracked or damaged'),
      ).toBeInTheDocument();
      await submit();
      await waitFor(() => expect(posted).toHaveLength(1));
      expect(posted[0]!.lines[0]).toMatchObject({
        gapReason: StockGapReason.DAMAGED,
      });
    });

    it('asks for a reason again after the gap changed', async () => {
      await correct(explained);
      await userEvent.type(counter(), '26');
      await userEvent.tab();
      expect(await screen.findByText('3 pieces short')).toBeInTheDocument();
      expect(
        screen.queryByText('Reason: Cracked or damaged'),
      ).not.toBeInTheDocument();
      await submit();
      expect(
        screen.getByRole('dialog', { name: '1 difference without a reason' }),
      ).toBeInTheDocument();
    });

    it('does not ask about a saved gap that nobody changes', async () => {
      await correct(line(cup, 27, 100, { expectedQuantity: 129 }));
      await countCup('27', '100');
      await submit();
      await waitFor(() => expect(posted).toHaveLength(1));
    });

    it('can add a reason alone, without counting again', async () => {
      await correct(line(cup, 27, 100, { expectedQuantity: 129 }));
      expect(
        screen.getByRole('button', { name: 'Submit closing count' }),
      ).toBeDisabled();
      await chooseFor();
      await press('More…');
      await userEvent.click(screen.getByLabelText('Used by staff'));
      await submit();
      await waitFor(() => expect(posted).toHaveLength(1));
      expect(posted[0]).toMatchObject({
        correctsStockCountId: 'saved-id',
        lines: [
          {
            inventoryItemId: cup.id,
            storageQuarters: 400,
            gapReason: StockGapReason.USED_BY_STAFF,
          },
        ],
      });
    });

    it('can take the saved reason away', async () => {
      await correct(explained);
      await press('Change reason for Cup · 16 oz');
      await press('Remove reason');
      await submit();
      await press('Submit anyway');
      await waitFor(() => expect(posted).toHaveLength(1));
      expect(posted[0]!.lines).toEqual([
        { inventoryItemId: cup.id, storageQuarters: 400, gapReason: null },
      ]);
    });

    it('asks with the saved answer when only the other box is added', async () => {
      await correct(line(cup, 27, null));
      expect(screen.queryByText(/expected/)).not.toBeInTheDocument();
      await press('2. Storage');
      await userEvent.type(storage(), '100');
      await userEvent.tab();
      expect(await screen.findByText('2 pieces short')).toBeInTheDocument();
      expect(asked[0]!.lines).toEqual([
        { inventoryItemId: cup.id, quantity: 27, storageQuarters: 400 },
      ]);
    });

    it('does not take saved packs for a number of cups', async () => {
      await correct(line(cup, 27, 2, { storageByPack: true }));
      await press('2. Storage');
      expect(
        screen.getByText('Count both places to see the difference.'),
      ).toBeInTheDocument();
      expect(asked).toEqual([]);
      await userEvent.type(storage(), '100');
      await userEvent.tab();
      expect(await screen.findByText('2 pieces short')).toBeInTheDocument();
    });
  });

  it('asks how full the open one is beside the line of a cup', async () => {
    const milk = item('milk-id', 'Milk', {
      unit: 'carton',
      reconciled: false,
      baseUnit: StockBaseUnit.ML,
      fullSize: 1000,
      openOneMeasured: true,
    });
    await open(sheetWith([cup, milk]));
    const user = userEvent.setup();
    await user.type(counter('Milk'), '3');
    await user.click(screen.getByLabelText('Half'));
    await press('2. Storage');
    await user.type(storage('Milk'), '4');
    await countCup('27', '100');
    await screen.findByText('2 pieces short');
    expect(asked.flatMap(({ lines }) => lines)).toEqual([
      { inventoryItemId: cup.id, quantity: 27, storageQuarters: 400 },
    ]);

    await press('1. Counter');
    expect(screen.getByLabelText('Half')).toBeChecked();
    expect(screen.getByText('2 pieces short')).toBeInTheDocument();
    await press('Next');
    later();
    await user.click(screen.getByLabelText('Cracked or damaged'));
    expect(screen.getByLabelText('Half')).toBeChecked();
    expect(screen.getByText('All counted')).toBeInTheDocument();
    await submit();
    await waitFor(() => expect(posted).toHaveLength(1));
    expect(posted[0]!.lines).toEqual([
      expect.objectContaining({
        inventoryItemId: cup.id,
        gapReason: StockGapReason.DAMAGED,
      }),
      expect.objectContaining({
        inventoryItemId: milk.id,
        quantity: 3,
        openLevel: StockLevel.HALF,
        storageQuarters: 16,
      }),
    ]);
  });
});
