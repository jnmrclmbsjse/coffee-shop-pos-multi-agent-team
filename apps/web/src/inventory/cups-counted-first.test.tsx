import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  cents,
  CountMethod,
  DayType,
  StockGapReason,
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
  afterEach(() => vi.unstubAllGlobals());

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
    // For people who listen to the screen.
    expect(
      screen.getByText(
        'Cup · 16 oz: 127 counted, 129 expected, 2 pieces short',
      ),
    ).toHaveAttribute('aria-live', 'polite');
  });

  it('asks after "Still 100", which leaves no box to go out of', async () => {
    await open(sheetWith([cup]));
    fireEvent.change(counter(), { target: { value: '29' } });
    await press('2. Storage');
    fireEvent.click(screen.getByRole('button', { name: /^Still 100/ }));

    expect(
      await screen.findByText('129 counted · 129 expected'),
    ).toBeInTheDocument();
    expect(screen.getByText('No difference')).toBeInTheDocument();
    expect(screen.queryByRole('radio')).not.toBeInTheDocument();
  });

  it('asks after Return in the last box', async () => {
    await open(sheetWith([cup]));
    const user = userEvent.setup();
    await user.type(counter(), '27');
    await press('2. Storage');
    await user.type(storage(), '100{Enter}');
    expect(await screen.findByText('2 pieces short')).toBeInTheDocument();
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
    await open(sheetWith([cup], { phase: 'open' }));
    await countCup('27', '100');
    expect(
      await screen.findByText(
        'No expected number yet. It starts after the first count with storage.',
      ),
    ).toBeInTheDocument();
    expect(asked[0]!.phase).toBe('open');
    await submit();
    await waitFor(() => expect(posted).toHaveLength(1));
  });

  it('offers reasons that fit "short", then the ones that fit "over"', async () => {
    await open(sheetWith([cup]));
    await countCup('27', '100');
    const group = await screen.findByRole('group', {
      name: 'Why is Cup · 16 oz short?',
    });
    const offered = () =>
      screen
        .getAllByRole('radio')
        .map((radio) => (radio as HTMLInputElement).labels![0]!.textContent);
    expect(offered()).toEqual([
      'Cracked or damaged',
      'Extra given to a customer',
      'Used by staff',
    ]);
    await userEvent.click(within(group).getByRole('button', { name: 'More…' }));
    expect(offered()).toHaveLength(8);
    expect(offered()).not.toContain('New stock was not recorded');
    await userEvent.click(screen.getByLabelText('I do not know'));

    await countCup('31', '100');
    expect(await screen.findByText('2 pieces over')).toBeInTheDocument();
    expect(
      screen.getByRole('group', { name: 'Why is Cup · 16 oz over?' }),
    ).toBeInTheDocument();
    // "I do not know" was about the cups that were short.
    for (const radio of screen.getAllByRole('radio')) {
      expect(radio).not.toBeChecked();
    }
    await press('More…');
    expect(offered()).toContain('New stock was not recorded');
    expect(offered()).not.toContain('Cracked or damaged');
  });

  it('sends the reason, and the words of "Other"', async () => {
    await open(sheetWith([cup]));
    await countCup('27', '100');
    await screen.findByText('2 pieces short');
    await press('More…');
    await userEvent.click(screen.getByLabelText('Other'));
    await userEvent.type(
      screen.getByLabelText('A few words about Cup · 16 oz'),
      ' Box was wet ',
    );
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
    await press('More…');
    // "Other" without words is not a reason yet.
    await userEvent.click(screen.getByLabelText('Other'));
    await submit();

    const window = screen.getByRole('dialog', {
      name: '2 not counted, 1 gap without a reason',
    });
    expect(window).toHaveTextContent('Gap without a reason (1): Cup 16 oz');
    expect(window).toHaveTextContent('The owner sees the same list.');
    await userEvent.click(
      within(window).getByRole('button', { name: 'Submit anyway' }),
    );
    await waitFor(() => expect(posted).toHaveLength(1));
    expect(posted[0]!.lines[0]).not.toHaveProperty('gapReason');
    expect(await screen.findByText('No reason given')).toBeInTheDocument();
  });

  it('goes back to the reasons when only a reason is missing', async () => {
    await open(sheetWith([cup]));
    await countCup('27', '100');
    await screen.findByText('2 pieces short');
    await submit();
    await userEvent.click(
      within(
        screen.getByRole('dialog', { name: '1 gap without a reason' }),
      ).getByRole('button', { name: 'Go back and choose a reason' }),
    );
    await waitFor(() =>
      expect(screen.getByLabelText('Cracked or damaged')).toHaveFocus(),
    );
  });

  it('waits for the number when staff submit straight from the last box', async () => {
    let release!: () => void;
    answerAsk = () =>
      new Promise((resolve) => (release = () => resolve(null)));
    await open(sheetWith([cup]));
    const user = userEvent.setup();
    await user.type(counter(), '27');
    await press('2. Storage');
    await user.type(storage(), '100');
    await submit();
    expect(posted).toEqual([]);
    release();
    expect(
      await screen.findByRole('dialog', { name: '1 gap without a reason' }),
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

  it('can submit when the number cannot be loaded, and can try again', async () => {
    answerAsk = async () => response(500, {});
    await open(sheetWith([cup]));
    await countCup('27', '100');
    expect(
      await screen.findByText(
        'The expected number could not be loaded. You can still submit.',
      ),
    ).toBeInTheDocument();
    answerAsk = async () => null;
    await press('Try again');
    expect(await screen.findByText('2 pieces short')).toBeInTheDocument();

    answerAsk = async () => response(500, {});
    await userEvent.click(screen.getByLabelText('Used by staff'));
    await submit();
    await waitFor(() => expect(posted).toHaveLength(1));
  });

  it('says so when the number moved while staff counted', async () => {
    await open(sheetWith([cup]));
    await countCup('27', '100');
    await screen.findByText('2 pieces short');
    await userEvent.click(screen.getByLabelText('Cracked or damaged'));
    answerSave = () => [line(cup, 27, 100, { expectedQuantity: 126 })];
    await submit();
    expect(
      await screen.findByText(
        'The expected number changed while you counted: Cup · 16 oz is now 1 piece over.',
      ),
    ).toBeInTheDocument();
  });

  it('keeps the number and the reason after a reload, without asking again', async () => {
    const page = await open(sheetWith([cup]));
    await countCup('27', '100');
    await screen.findByText('2 pieces short');
    await userEvent.click(screen.getByLabelText('Used by staff'));
    page.unmount();

    await open(sheetWith([cup]));
    expect(await screen.findByText('2 pieces short')).toBeInTheDocument();
    expect(screen.getByLabelText('Used by staff')).toBeChecked();
    expect(asked).toHaveLength(1);
  });

  it('asks again on another business day', async () => {
    await open(sheetWith([cup]));
    await countCup('27', '100');
    await screen.findByText('2 pieces short');
    await userEvent.click(screen.getByLabelText('Used by staff'));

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
      expect(screen.getByText('127 counted · 129 expected')).toBeInTheDocument();
      expect(screen.getByLabelText('Cracked or damaged')).toBeChecked();

      // Two cups moved to the counter. The gap stays.
      await countCup('29', '98');
      expect(screen.getByLabelText('Cracked or damaged')).toBeChecked();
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
      expect(screen.getByLabelText('Cracked or damaged')).not.toBeChecked();
      await submit();
      expect(
        screen.getByRole('dialog', { name: '1 gap without a reason' }),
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
  });
});
