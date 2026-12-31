import {
  cents,
  CountMethod,
  type CupsAlert,
  NO_ITEM_SIZES,
  type RestockStatusRow,
} from '@coffee-shop/shared';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AttentionPanel } from './AttentionPanel';
import {
  type AttentionItem,
  type AttentionSource,
  buyItem,
  cashItem,
  cupsItem,
  journalItem,
  paydayItem,
  salaryItem,
} from './attention-sources';

const item = (
  itemName: string,
  changes: Partial<RestockStatusRow> = {},
): RestockStatusRow => ({
  ...NO_ITEM_SIZES,
  inventoryItemId: itemName,
  itemName,
  size: null,
  unit: 'pcs',
  critical: false,
  countMethod: CountMethod.QUANTITY,
  quantity: 10,
  level: null,
  storageQuarters: 0,
  totalQuantity: 10,
  refill: null,
  buy: null,
  reason: null,
  par: 5,
  parLevel: null,
  status: 'ENOUGH',
  notes: null,
  ...changes,
});
const toBuy = (
  itemName: string,
  status: RestockStatusRow['status'] = 'BELOW_PAR',
  changes: Partial<RestockStatusRow> = {},
) =>
  item(itemName, {
    status,
    buy: { quantity: 1, unit: 'ITEM', status },
    ...changes,
  });
const stock = (rows: RestockStatusRow[], hasCount = true) => ({
  businessDay: {
    isOpen: false,
    businessDate: null,
    dayType: null,
    openingFloatCents: null,
    openedByDisplayName: null,
    openedAt: null,
  },
  hasCount,
  selectedPhase: hasCount ? ('close' as const) : null,
  selectedCountId: null,
  selectedCountRecordedAt: hasCount ? '2026-12-26T12:00:00.000Z' : null,
  rows,
});

const CLEAR: Record<string, unknown> = {
  cups: { days: [] },
  'buy-list': stock([item('Straws')]),
  cash: {
    lastClosedDay: { businessDate: '2026-12-26', varianceCents: 0 },
    recentDays: {
      from: '2026-12-20',
      to: '2026-12-26',
      shortCents: 0,
      overCents: 0,
      uncountedDates: [],
    },
  },
  payday: { payday: null },
  salary: { days: [] },
  journal: { ledgers: [] },
};

const BUSY: Record<string, unknown> = {
  cups: {
    days: [
      {
        businessDate: '2026-12-26',
        uncounted: null,
        withoutNumber: 0,
        items: [
          {
            itemName: 'PET cup',
            size: '16oz',
            phase: 'close',
            state: 'COUNTED',
            gapQty: -4,
          },
        ],
      },
    ],
  },
  'buy-list': stock([
    toBuy('Napkins'),
    toBuy('Chocolate powder', 'URGENT'),
    item('Syrup', { reason: 'SIZE_MISSING' }),
  ]),
  cash: {
    lastClosedDay: { businessDate: '2026-12-26', varianceCents: -12_000 },
    recentDays: {
      from: '2026-12-20',
      to: '2026-12-26',
      shortCents: 20_500,
      overCents: 12_000,
      uncountedDates: [],
    },
  },
  payday: { payday: { date: '2027-01-05', daysAway: 3 } },
  salary: {
    days: [
      { businessDate: '2026-12-24', staff: [
          { displayName: 'Maya', isActive: true },
          { displayName: 'Bruno', isActive: false },
        ] },
      { businessDate: '2026-12-25', staff: [] },
    ],
  },
  journal: {
    ledgers: [
      { ledgerId: 'rent', name: 'Rent', daysNotRecorded: 3 },
      { ledgerId: 'chair', name: 'Chair', daysNotRecorded: 2 },
    ],
  },
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-27T04:00:00.000Z'));
});
afterEach(() => vi.useRealTimers());

describe('AttentionPanel', () => {
  const answers = new Map<string, () => Promise<Response>>();

  const reply = (body: unknown, status = 200) => () =>
    Promise.resolve(new Response(JSON.stringify(body), { status }));

  function answerWith(bodies: Record<string, unknown>) {
    for (const [name, body] of Object.entries(bodies)) {
      answers.set(name, reply(body));
    }
  }

  /** Leaves the request open until the test answers it. */
  function holdAnswer(name: string) {
    const waiting: ((response: Response) => void)[] = [];
    answers.set(
      name,
      () => new Promise((resolve) => waiting.push(resolve)),
    );
    return {
      asked: () => waiting.length,
      answer: (body: unknown, status = 200) =>
        waiting.at(-1)!(new Response(JSON.stringify(body), { status })),
    };
  }

  function Address() {
    const { pathname, search, hash } = useLocation();
    return <output>{pathname + search + hash}</output>;
  }

  function renderPanel(sources?: AttentionSource[]) {
    render(
      <MemoryRouter initialEntries={['/dashboard']}>
        <AttentionPanel sources={sources} />
        <Address />
      </MemoryRouter>,
    );
    return within(
      screen.getByRole('region', { name: 'Needs your attention' }),
    );
  }

  beforeEach(() => {
    answers.clear();
    vi.stubGlobal('fetch', (url: string) =>
      answers.get(url.split('/').at(-1)!)!(),
    );
  });

  afterEach(() => vi.unstubAllGlobals());

  it('shows each alert as one cell with a link to its page, most serious first', async () => {
    answerWith(BUSY);
    const panel = renderPanel();

    await waitFor(() => expect(panel.getAllByRole('link')).toHaveLength(6));
    expect(
      panel
        .getAllByRole('listitem')
        .map((cell) => [
          Array.from(
            cell.querySelectorAll('h3, p, a'),
            (part) => part.getAttribute('aria-label') ?? part.textContent,
          ).join(' '),
          within(cell).getByRole('link').getAttribute('href'),
        ]),
    ).toEqual([
      [
        'Cash 26\u00a0Dec: ₱120.00 short 7 days to 26\u00a0Dec: ₱205.00 short, ₱120.00 over Open report: Cash',
        '/reports?from=2026-12-20&to=2026-12-26#daily-reconciliation',
      ],
      [
        'Cups and lids PET cup 16oz: 4 short on 26\u00a0Dec Open 26\u00a0Dec: Cups and lids',
        '/reports/daily-inventory?date=2026-12-26#cup-gaps',
      ],
      [
        'Buy Urgent: Chocolate powder Not urgent: Napkins Cannot tell yet for 1 item Buy list: Buy',
        '/buy-list',
      ],
      [
        'Payday 5\u00a0Jan, in 3 days Open Compensation: Payday',
        '/compensation?day=2026-12-31',
      ],
      [
        'Salary 24\u00a0Dec: no salary recorded for Maya, Bruno (No longer active) 25\u00a0Dec: no salary recorded Record salary: Salary',
        '/compensation?day=2026-12-24',
      ],
      [
        'Journal Rent: 3 days not recorded Chair: 2 days not recorded Record deposits: Journal',
        '/journal?ledger=rent',
      ],
    ]);
    expect(panel.getByRole('status')).toHaveTextContent(
      /^6 things need your attention\.$/,
    );
  });

  it('says all is clear only after the last row has loaded', async () => {
    answerWith(CLEAR);
    let finish = () => {};
    answers.set(
      'journal',
      () =>
        new Promise((resolve) => {
          finish = () =>
            resolve(new Response(JSON.stringify(CLEAR.journal)));
        }),
    );
    const panel = renderPanel();

    expect(panel.getByText('Checking…')).toBeVisible();
    expect(panel.queryByRole('listitem')).not.toBeInTheDocument();
    await waitFor(
      () => expect(panel.getAllByRole('listitem')).toHaveLength(1),
      { timeout: 3_000 },
    );
    expect(panel.getByRole('listitem')).toHaveTextContent('Checking…');
    expect(panel.getByRole('listitem')).toHaveTextContent('Journal');
    expect(panel.getByRole('status')).toBeEmptyDOMElement();

    finish();
    await waitFor(() =>
      expect(panel.getByRole('status')).toHaveTextContent(
        /^Nothing needs your attention\. ?Checked: cash, cups and lids, stock, payday, salary for the last 15 days, and the Journal\.$/,
      ),
    );
    expect(panel.queryByRole('listitem')).not.toBeInTheDocument();
  });

  it('does not say that all is clear from an old stock count', async () => {
    vi.setSystemTime(new Date('2026-12-29T04:00:00.000Z'));
    answerWith(CLEAR);
    const panel = renderPanel();

    expect(
      await panel.findByText('Last stock count: 26 Dec. Count again.'),
    ).toBeVisible();
    await waitFor(() => expect(panel.getAllByRole('listitem')).toHaveLength(1));
    expect(panel.getByRole('status')).not.toHaveTextContent('Nothing needs');
  });

  it('keeps a failed row on screen, and the other rows with it', async () => {
    answerWith({ ...CLEAR, cash: BUSY.cash });
    answers.set('journal', reply({}, 500));
    const panel = renderPanel();

    expect(
      await panel.findByText('Could not check the Journal.'),
    ).toBeInTheDocument();
    expect(await panel.findByRole('link', { name: /Cash/ })).toBeVisible();
    await waitFor(() =>
      expect(panel.getByRole('status')).toHaveTextContent(
        /^1 thing needs your attention\. 1 could not be checked\.$/,
      ),
    );
    expect(panel.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('never calls a failed row clear, even when it is the only one', async () => {
    answerWith(CLEAR);
    answers.set('salary', () => Promise.reject(new TypeError('offline')));
    const panel = renderPanel();

    expect(await panel.findByText('Could not check salary.')).toBeVisible();
    await waitFor(() => expect(panel.getAllByRole('listitem')).toHaveLength(1));
    expect(panel.getByRole('status')).toHaveTextContent(
      /^1 of 6 could not be checked\.$/,
    );
  });

  it.each([
    ['cups', 'Could not check cups and lids.'],
    ['buy-list', 'Could not check what to buy.'],
  ])('never calls %s clear when it does not load', async (name, words) => {
    answerWith(CLEAR);
    answers.set(name, reply({}, 500));
    const panel = renderPanel();

    expect(await panel.findByText(words)).toBeVisible();
    await waitFor(() =>
      expect(panel.getByRole('status')).toHaveTextContent(
        /^1 of 6 could not be checked\.$/,
      ),
    );
  });

  it.each([
    ['an alert', { cash: reply(BUSY.cash) }, 1],
    ['only a failed check', { cash: reply({}, 500) }, 0],
    ['nothing', {}, 0],
  ])('WarningMark_With_%s_ShowsOnlyForAnAlert', async (_case, some, marks) => {
    answerWith(CLEAR);
    for (const [name, answer] of Object.entries(some)) answers.set(name, answer);
    const panel = renderPanel();
    await waitFor(() =>
      expect(panel.getByRole('status')).not.toBeEmptyDOMElement(),
    );

    const heading = panel.getByRole('heading', { level: 2 });
    expect(heading.querySelectorAll('[data-icon="alert"]')).toHaveLength(marks);
    expect(heading).toHaveAccessibleName('Needs your attention');
  });

  it.each([
    ['only a quiet line', [], 0],
    ['an open gap beside it', [{ itemName: 'Lid', size: null, phase: 'close', state: 'COUNTED', gapQty: -1 }], 1],
  ])('WarningMark_With_%s', async (_case, items, marks) => {
    answerWith({
      ...CLEAR,
      cups: {
        days: [
          {
            businessDate: '2026-12-26',
            uncounted: null,
            withoutNumber: 0,
            items,
            explained: [
              {
                itemName: 'Cup',
                size: null,
                phase: 'close',
                atCount: { gapQty: -1, isEarlierCount: false },
                change: null,
              },
            ],
          },
        ],
      },
    });
    const panel = renderPanel();
    expect(await panel.findByText(/^Cup: 1 short at the count/)).toBeVisible();
    await waitFor(() =>
      expect(panel.getByRole('status')).not.toBeEmptyDOMElement(),
    );
    expect(
      panel.getByRole('heading', { level: 2 }).querySelectorAll('[data-icon="alert"]'),
    ).toHaveLength(marks);
  });

  it('checks only the failed row again, and keeps the button until it answers', async () => {
    const user = userEvent.setup();
    answerWith(CLEAR);
    answers.set('journal', reply({}, 500));
    const panel = renderPanel();
    const retry = await panel.findByRole('button', {
      name: 'Try again: Journal',
    });

    answers.set('cash', () => Promise.reject(new Error('must not be asked')));
    const journal = holdAnswer('journal');
    await user.click(retry);

    expect(retry).toHaveAttribute('aria-busy', 'true');
    expect(retry).toHaveFocus();
    await user.click(retry);
    expect(journal.asked()).toBe(1);

    journal.answer({}, 500);
    await waitFor(() => expect(retry).not.toHaveAttribute('aria-busy'));
    expect(retry).toHaveFocus();

    answers.set('journal', reply(BUSY.journal));
    await user.click(retry);
    const link = await panel.findByRole('link', { name: /Journal/ });
    expect(panel.getByText('Rent: 3 days not recorded')).toBeVisible();
    expect(link).toHaveFocus();
    expect(panel.getAllByRole('listitem')).toHaveLength(1);
  });

  it('shows a gap that a later change explains less strong than an open one', async () => {
    answerWith({
      ...CLEAR,
      cups: {
        days: [
          {
            businessDate: '2026-12-26',
            uncounted: null,
            withoutNumber: 0,
            items: [
              { itemName: 'Lid', size: null, phase: 'close', state: 'COUNTED', gapQty: -1 },
            ],
            explained: [
              {
                itemName: 'Cup',
                size: null,
                phase: 'close',
                atCount: { gapQty: -1, isEarlierCount: false },
                change: 'SALE_ENTERED',
              },
            ],
          },
        ],
      },
    });
    const panel = renderPanel();
    expect(
      await panel.findByText(/No gap now: a sale was entered later/),
    ).toHaveClass('attention-quiet');
    expect(panel.getByText(/Lid: 1 short/)).not.toHaveClass('attention-quiet');
  });

  describe('an alert with many lines', () => {
    const source = (item: AttentionItem): AttentionSource => ({
      id: 'cups',
      label: 'Cups and lids',
      subject: 'cups and lids',
      checked: 'cups and lids',
      check: async () => item,
    });
    const alertOf = (lines: string[]): AttentionItem => ({
      lines,
      to: '/reports',
      action: 'Open report',
    });
    const showAlert = async (item: AttentionItem) =>
      within(await renderPanel([source(item)]).findByRole('listitem'));
    const words = () =>
      Array.from(
        document.querySelectorAll('.attention-words p'),
        (line) => line.textContent,
      );
    const cup = (itemName: string, gapQty: number) => ({
      itemName,
      size: null,
      phase: 'close' as const,
      state: 'COUNTED' as const,
      gapQty,
    });
    const uncountedOn = (businessDate: string) => ({
      businessDate,
      uncounted: 'DAY' as const,
      withoutNumber: 0,
      items: [],
    });

    it('ShowMore_WhenPressed_OpensLinesWithoutLeaving', async () => {
      const user = userEvent.setup();
      const lines = ['A', 'B', 'C', 'D', 'E', 'F'];
      const alert = await showAlert(alertOf(lines));
      const more = alert.getByRole('button', {
        name: 'Show 3 more: Cups and lids',
      });
      expect(words()).toEqual(['A', 'B', 'C']);
      expect(more).toHaveAttribute('aria-expanded', 'false');
      expect(more.closest('a')).toBeNull();

      await user.click(more);
      expect(words()).toEqual(lines);
      expect(more).toHaveAttribute('aria-expanded', 'true');
      expect(more).toHaveAccessibleName('Show less: Cups and lids');
      expect(more).toHaveFocus();
      expect(document.querySelector('output')).toHaveTextContent(
        /^\/dashboard$/,
      );

      await user.click(more);
      expect(words()).toEqual(['A', 'B', 'C']);
      expect(more).toHaveFocus();
    });

    it.each([
      ['three', alertOf(['A', 'B', 'C']), 0],
      ['four', alertOf(['A', 'B', 'C', 'D']), 1],
      ['seven', alertOf(['A', 'B', 'C', 'D', 'E', 'F', 'G']), 4],
      ['two equal lines', alertOf(['A', 'B', 'C', 'D', 'D']), 2],
      [
        'cups with uncounted days',
        cupsItem({
          days: [
            uncountedOn('2026-12-26'),
            uncountedOn('2026-12-25'),
            {
              businessDate: '2026-12-24',
              uncounted: null,
              withoutNumber: 2,
              items: [cup('Lid', -1), cup('Cup', -5), cup('Cup', 2)],
            },
          ],
        })!,
        2,
      ],
    ])('AlertLines_AtTheFoldLimit_LoseNothing (%s)', async (_case, item, hidden) => {
      const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
      const user = userEvent.setup();
      const alert = await showAlert(item);

      expect(words()).toEqual(item.lines.slice(0, 3));
      if (item.to.includes('daily-inventory')) {
        expect(item.to).toContain('date=2026-12-24');
        expect(words()).toContain('Cup: 5 short on 24\u00a0Dec');
      }
      if (hidden === 0) {
        expect(alert.queryByRole('button')).not.toBeInTheDocument();
      } else {
        await user.click(
          alert.getByRole('button', {
            name: `Show ${hidden} more: Cups and lids`,
          }),
        );
      }
      expect(words()).toEqual(item.lines);
      // React says here when two lines share a key.
      expect(logged).not.toHaveBeenCalled();
      logged.mockRestore();
    });

    it('CashAlert_WithManyUncountedDays_KeepsTheShortageInSight', async () => {
      const item = cashItem({
        lastClosedDay: { businessDate: '2026-12-26', varianceCents: null },
        recentDays: {
          from: '2026-12-20',
          to: '2026-12-26',
          shortCents: cents(20_500),
          overCents: cents(0),
          uncountedDates: ['26', '25', '24', '23', '22'].map(
            (day) => `2026-12-${day}`,
          ),
        },
      })!;
      await showAlert(item);

      expect(words()).toEqual([
        '26\u00a0Dec: cash was not counted',
        '25\u00a0Dec: cash was not counted',
        '7 days to 26\u00a0Dec: ₱205.00 short',
      ]);
      expect(item.lines).toHaveLength(6);
    });
  });

  it('moves the keyboard to the heading only when the row goes away', async () => {
    const user = userEvent.setup();
    answerWith(CLEAR);
    answers.set('journal', reply({}, 500));
    const panel = renderPanel();
    const retry = await panel.findByRole('button', {
      name: 'Try again: Journal',
    });

    answers.set('journal', reply(CLEAR.journal));
    await user.click(retry);

    await waitFor(() =>
      expect(
        panel.getByRole('heading', { name: 'Needs your attention' }),
      ).toHaveFocus(),
    );
  });

  describe('when the owner comes back to the page', () => {
    afterEach(() => vi.restoreAllMocks());

    function show(state: 'visible' | 'hidden', secondsLater: number) {
      vi.setSystemTime(Date.now() + secondsLater * 1000);
      vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(state);
      act(() => {
        document.dispatchEvent(new Event('visibilitychange'));
      });
    }

    it('checks again and keeps the old rows until the new answers', async () => {
      answerWith({ ...CLEAR, cash: BUSY.cash });
      const panel = renderPanel();
      await waitFor(() =>
        expect(panel.getByRole('status')).toHaveTextContent('1 thing'),
      );

      const cash = holdAnswer('cash');
      const journal = holdAnswer('journal');
      show('visible', 61);

      expect(panel.getByRole('link', { name: /Cash/ })).toBeVisible();
      expect(panel.queryByText('Checking…')).not.toBeInTheDocument();
      expect(panel.getByRole('status')).toHaveTextContent('1 thing');

      cash.answer(CLEAR.cash);
      await waitFor(() =>
        expect(
          panel.queryByRole('link', { name: /Cash/ }),
        ).not.toBeInTheDocument(),
      );
      expect(panel.getByRole('status')).not.toHaveTextContent('Nothing needs');

      journal.answer(CLEAR.journal);
      await waitFor(() =>
        expect(panel.getByRole('status')).toHaveTextContent('Nothing needs'),
      );
    });

    it('OpenFold_WhenAlertsAreCheckedAgain_StaysOpen', async () => {
      const user = userEvent.setup();
      const days = ['23', '24', '25', '26'].map((day) => ({
        businessDate: `2026-12-${day}`,
        staff: [],
      }));
      answerWith({ ...CLEAR, salary: { days } });
      const panel = renderPanel();
      const more = await panel.findByRole('button', { name: /^Show 1 more/ });
      await user.click(more);

      const salary = holdAnswer('salary');
      show('visible', 61);
      expect(panel.getByText(/^26 Dec/)).toBeVisible();
      salary.answer({ days: [...days].reverse() });
      await waitFor(() =>
        expect(panel.getAllByText(/no salary/)[0]).toHaveTextContent('26 Dec'),
      );

      expect(panel.getAllByText(/no salary/)).toHaveLength(4);
      expect(more).toHaveAttribute('aria-expanded', 'true');
      expect(more).toHaveFocus();
    });

    it('Alerts_OfYesterday_GoAwayBeforeTheNewAnswer', async () => {
      answerWith({ ...CLEAR, cash: BUSY.cash });
      const panel = renderPanel();
      (await panel.findByRole('link', { name: /Cash/ })).focus();
      await waitFor(() =>
        expect(panel.getByRole('status')).toHaveTextContent('1 thing'),
      );

      const held = Object.keys(CLEAR).map((name) => holdAnswer(name));
      show('visible', 13 * 3600);
      expect(panel.queryByText(/₱/)).not.toBeInTheDocument();
      expect(panel.queryByRole('listitem')).not.toBeInTheDocument();
      expect(panel.getAllByText('Checking…')).toHaveLength(1);
      expect(panel.getByRole('status')).toBeEmptyDOMElement();
      expect(panel.getByRole('heading', { level: 2 })).toHaveFocus();

      Object.values(CLEAR).forEach((body, index) => held[index]!.answer(body));
      await waitFor(() =>
        expect(panel.getByRole('status')).toHaveTextContent('Nothing needs'),
      );
    });

    it('Alert_AfterASlowAnswer_IsFromTheStartOfTheCheck', async () => {
      answerWith(CLEAR);
      const cash = holdAnswer('cash');
      const panel = renderPanel();
      vi.setSystemTime(Date.now() + 5 * 60_000);
      cash.answer(BUSY.cash);
      await panel.findByRole('link', { name: /Cash/ });

      answers.set('cash', reply({}, 500));
      show('visible', 61);
      expect(await panel.findByText(/It is from 12:00 PM\.$/)).toBeVisible();
    });

    it('Alert_WhenANewCheckFails_KeepsTheLastAnswer', async () => {
      const user = userEvent.setup();
      answerWith({ ...CLEAR, cash: BUSY.cash });
      const panel = renderPanel();
      const link = await panel.findByRole('link', { name: /Cash/ });
      link.focus();

      answers.set('cash', reply({}, 500));
      show('visible', 61);
      const note =
        'This could not be updated. It is from 12:00 PM.';
      expect(await panel.findByText(note)).toBeVisible();
      expect(panel.getByText(note).textContent).toContain('12:00\u00a0PM');
      expect(panel.getByText(/₱205\.00 short/)).toBeVisible();
      expect(panel.queryByText(/Could not check/)).not.toBeInTheDocument();
      expect(link).toHaveFocus();
      await waitFor(() =>
        expect(panel.getByRole('status')).toHaveTextContent(
          /^1 thing needs your attention\. 1 could not be checked\.$/,
        ),
      );

      const cash = holdAnswer('cash');
      const retry = panel.getByRole('button', { name: 'Try again: Cash' });
      await user.click(retry);
      expect(retry).toHaveFocus();
      expect(panel.getByText(/₱205\.00 short/)).toBeVisible();
      cash.answer(BUSY.cash);
      await waitFor(() =>
        expect(panel.queryByText(note)).not.toBeInTheDocument(),
      );
      expect(panel.getByRole('link', { name: /Cash/ })).toHaveFocus();
    });

    it.each([
      ['another day', 13 * 3600, 500, 'cash'],
      ['no access', 61, 403, 'cash'],
      ['signed out', 61, 401, 'cash'],
      ['nothing to keep', 61, 500, 'journal'],
    ])(
      'Alert_WhenTheLastAnswerCannotStay_SaysItCouldNotCheck (%s)',
      async (_case, later, status, name) => {
        answerWith({ ...CLEAR, cash: BUSY.cash });
        const panel = renderPanel();
        await panel.findByRole('link', { name: /Cash/ });

        answers.set(name, reply({}, status));
        show('visible', later);
        expect(
          await panel.findByText(
            name === 'cash'
              ? 'Could not check cash.'
              : 'Could not check the Journal.',
          ),
        ).toBeVisible();
        expect(panel.queryByText(/could not be updated/)).not.toBeInTheDocument();
        if (name === 'cash') {
          expect(panel.queryByText(/₱/)).not.toBeInTheDocument();
        }
      },
    );

    it('ignores an older answer that arrives late', async () => {
      answerWith(CLEAR);
      const older = holdAnswer('journal');
      const panel = renderPanel();
      const newer = holdAnswer('journal');
      show('visible', 61);

      newer.answer(BUSY.journal);
      expect(await panel.findByText(/^Rent/)).toBeVisible();
      await act(async () => {
        older.answer(CLEAR.journal);
        await new Promise((resolve) => setTimeout(resolve, 20));
      });

      expect(panel.getByText(/^Rent/)).toBeVisible();
    });

    it('checks at most once a minute, and never while hidden', async () => {
      answerWith(CLEAR);
      const panel = renderPanel();
      await waitFor(() =>
        expect(panel.getByRole('status')).toHaveTextContent('Nothing needs'),
      );
      const cash = holdAnswer('cash');

      show('visible', 30);
      show('hidden', 60);
      expect(cash.asked()).toBe(0);
      show('visible', 1);
      expect(cash.asked()).toBe(1);
      show('visible', 30);
      expect(cash.asked()).toBe(1);
    });
  });
});

describe('the words of each alert', () => {
  it('keeps a bad week visible after a day that matched', () => {
    expect(
      cashItem({
        lastClosedDay: { businessDate: '2026-12-26', varianceCents: cents(0) },
        recentDays: {
          from: '2026-12-20',
          to: '2026-12-26',
          shortCents: cents(500),
          overCents: cents(0),
          uncountedDates: [],
        },
      })?.lines,
    ).toEqual(['7 days to 26\u00a0Dec: ₱5.00 short']);
  });

  it('says when a day was over', () => {
    expect(
      cashItem({
        lastClosedDay: { businessDate: '2026-12-26', varianceCents: cents(500) },
        recentDays: {
          from: '2026-12-20',
          to: '2026-12-26',
          shortCents: cents(0),
          overCents: cents(500),
          uncountedDates: [],
        },
      })?.lines,
    ).toEqual(['26\u00a0Dec: ₱5.00 over', '7 days to 26\u00a0Dec: ₱5.00 over']);
  });

  it('names each day without a cash count, next to the sums', () => {
    expect(
      cashItem({
        lastClosedDay: { businessDate: '2026-12-26', varianceCents: null },
        recentDays: {
          from: '2026-12-20',
          to: '2026-12-26',
          shortCents: cents(500),
          overCents: cents(0),
          uncountedDates: ['2026-12-26', '2026-12-23'],
        },
      })?.lines,
    ).toEqual([
      '26\u00a0Dec: cash was not counted',
      '23\u00a0Dec: cash was not counted',
      '7 days to 26\u00a0Dec: ₱5.00 short',
    ]);
  });

  it('reports nothing before the first closed day', () => {
    expect(cashItem({ lastClosedDay: null, recentDays: null })).toBeNull();
  });

  it.each([
    [3, '20\u00a0Feb, in 3 days'],
    [1, '20\u00a0Feb, tomorrow'],
    [0, '20\u00a0Feb, today'],
  ])('counts down to payday, %i days away', (daysAway, words) => {
    expect(
      paydayItem({ payday: { date: '2027-02-20', daysAway } })?.lines,
    ).toEqual([words]);
  });

  it.each([
    ['2026-12-20', '2026-12-15'],
    ['2027-01-05', '2026-12-31'],
    ['2027-03-05', '2027-02-28'],
  ])('Payday_On%s_OpensTheHalfMonthThatItPays', (date, lastPaidDay) => {
    expect(paydayItem({ payday: { date, daysAway: 0 } })?.to).toBe(
      `/compensation?day=${lastPaidDay}`,
    );
  });

  it('keeps every day without salary', () => {
    const days = ['20', '21', '22', '23', '24', '25', '26'].map((day) => ({
      businessDate: `2026-12-${day}`,
      staff: [],
    }));
    expect(salaryItem({ days })?.lines).toEqual([
      '20\u00a0Dec: no salary recorded',
      '21\u00a0Dec: no salary recorded',
      '22\u00a0Dec: no salary recorded',
      '23\u00a0Dec: no salary recorded',
      '24\u00a0Dec: no salary recorded',
      '25\u00a0Dec: no salary recorded',
      '26\u00a0Dec: no salary recorded',
    ]);
  });

  it('names the first five items to buy, urgent ones first', () => {
    const rows = [
      toBuy('Napkins'),
      toBuy('Straws', 'LOW'),
      toBuy('Lids'),
      toBuy('PET cup', 'URGENT', { size: '16oz' }),
      toBuy('Oats'),
      toBuy('Milk', 'BELOW_PAR', { critical: true }),
      toBuy('Sugar'),
    ];

    expect(buyItem(stock(rows))).toEqual({
      lines: [
        'Urgent: PET cup 16oz',
        'Not urgent: Straws, Milk, Lids, Napkins, and 2 more on the Buy list',
      ],
      to: '/buy-list',
      action: 'Buy list',
    });
    expect(buyItem(stock(rows.slice(0, 5)))?.lines).toEqual([
      'Urgent: PET cup 16oz',
      'Not urgent: Straws, Lids, Napkins, Oats',
    ]);
  });

  it('marks an item to buy that nobody counted', () => {
    const estimate = {
      parts: 0,
      notCountedOn: '2026-12-24',
      missingPlace: null,
      mayBeTooHighFor: [],
      buy: { quantity: 1, unit: 'PACK' as const, status: 'URGENT' as const },
      storageLimitNotChecked: false,
    };
    const lines = buyItem(
      stock([
        { ...item('Hazelnut syrup'), estimate },
        // Counted Empty at the counter, and storage was forgotten.
        {
          ...item('House beans'),
          reason: 'HALF_COUNTED' as const,
          estimate: {
            ...estimate,
            missingPlace: 'STORAGE' as const,
            buy: { ...estimate.buy, status: 'LOW' as const },
          },
        },
        { ...toBuy('Oats'), estimate: { ...estimate, buy: null } },
      ]),
    )?.lines;
    // For the oats, the last count asked for more, and the estimate does not.
    expect(lines).toEqual([
      'Urgent: Hazelnut syrup (estimate)',
      'Not urgent: House beans (estimate)',
    ]);
  });

  it('keeps five names in all when much is urgent', () => {
    const urgent = (count: number) =>
      ['A', 'B', 'C', 'D', 'E', 'F', 'G']
        .slice(0, count)
        .map((name) => toBuy(name, 'URGENT'));

    expect(buyItem(stock([...urgent(7), toBuy('Oats')]))?.lines).toEqual([
      'Urgent: A, B, C, D, E, and 2 more on the Buy list',
      '1 more to buy, not urgent',
    ]);
    expect(buyItem(stock(urgent(2)))?.lines).toEqual(['Urgent: A, B']);
  });

  describe('when the stock count is old', () => {
    const counted = (name: string, countedOn: string) =>
      item(name, { countedOn });

    it('asks for a new count after three days, and is never clear', () => {
      const oneCount = stock([counted('Oats', '2026-12-24')]);

      expect(buyItem(oneCount, '2026-12-26')).toBeNull();
      expect(buyItem(oneCount, '2026-12-27')?.lines).toEqual([
        'Last stock count: 24\u00a0Dec. Count again.',
      ]);
      expect(
        buyItem(
          stock([toBuy('Straws', 'LOW', { countedOn: '2026-12-10' })]),
          '2026-12-27',
        )?.lines,
      ).toEqual(['Last stock count: 10\u00a0Dec. Count again.', 'Not urgent: Straws']);
    });

    it('counts the items that were left out since', () => {
      const rows = [
        counted('Oats', '2026-12-26'),
        counted('Tea', '2026-12-20'),
        counted('Honey', '2026-12-10'),
        counted('Milk', '2026-12-24'),
      ];

      expect(buyItem(stock(rows), '2026-12-27')?.lines).toEqual([
        '3 items not counted for 3 days or more',
      ]);
      expect(buyItem(stock(rows.slice(0, 2)), '2026-12-27')?.lines).toEqual([
        '1 item not counted for 3 days or more',
      ]);
    });
  });

  it('says how many items cannot be worked out, also with nothing to buy', () => {
    const unknown = [
      item('Syrup', { reason: 'SIZE_MISSING' }),
      item('Honey', { quantity: null, reason: 'NOT_COUNTED_YET' }),
    ];

    expect(buyItem(stock(unknown))?.lines).toEqual([
      'Cannot tell yet for 2 items',
    ]);
    expect(buyItem(stock([toBuy('Oats'), ...unknown]))?.lines).toEqual([
      'Not urgent: Oats',
      'Cannot tell yet for 2 items',
    ]);
  });

  it('is not clear before the first stock count', () => {
    expect(buyItem(stock([], false))?.lines).toEqual([
      'No stock count has been saved yet',
    ]);
    expect(buyItem(stock([item('Oats')]))).toBeNull();
  });

  type CupsDay = CupsAlert['days'][number];
  const gap = (
    itemName: string,
    gapQty: number | null,
    changes: Partial<CupsDay['items'][number]> = {},
  ): CupsDay['items'][number] => ({
    itemName,
    size: null,
    phase: 'close',
    state: 'COUNTED',
    gapQty,
    ...changes,
  });
  const cupsOn = (day: string, changes: Partial<CupsDay>): CupsDay => ({
    businessDate: `2026-12-${day}`,
    uncounted: null,
    withoutNumber: 0,
    items: [],
    ...changes,
  });

  it('puts the largest cup shortage first, and opens its day', () => {
    expect(
      cupsItem({
        days: [
          cupsOn('26', {
            items: [
              gap('Lid', -1),
              gap('Cup', 6),
              gap('Cup', -2, { phase: 'open' }),
            ],
          }),
          cupsOn('25', { items: [gap('Cup', -4)] }),
        ],
      }),
    ).toEqual({
      lines: [
        'Cup: 4 short on 25\u00a0Dec',
        'Cup: 2 short at opening on 26\u00a0Dec',
        'Lid: 1 short on 26\u00a0Dec',
        'Cup: 6 over on 26\u00a0Dec',
      ],
      to: '/reports/daily-inventory?date=2026-12-25#cup-gaps',
      action: 'Open 25\u00a0Dec',
    });
  });

  it('opens the day of the largest gap, also below a day without a count', () => {
    const uncounted = cupsOn('26', { uncounted: 'DAY' });

    expect(
      cupsItem({
        days: [
          uncounted,
          cupsOn('25', { items: [gap('Lid', -2)] }),
          cupsOn('24', { items: [gap('Cup', -5)] }),
        ],
      }),
    ).toEqual({
      lines: [
        '26\u00a0Dec: cups were not counted',
        'Cup: 5 short on 24\u00a0Dec',
        'Lid: 2 short on 25\u00a0Dec',
      ],
      to: '/reports/daily-inventory?date=2026-12-24#cup-gaps',
      action: 'Open 24\u00a0Dec',
    });
    expect(cupsItem({ days: [uncounted] })).toMatchObject({
      to: '/reports/daily-inventory?date=2026-12-26#cup-gaps',
      action: 'Open 26\u00a0Dec',
    });
  });

  it('keeps the shortage it opens in sight below many days without a count', () => {
    const uncounted = ['22', '26', '25', '24', '23'].map((day) =>
      cupsOn(day, { uncounted: 'DAY' }),
    );

    expect(
      cupsItem({
        days: [...uncounted, cupsOn('21', { items: [gap('Cup', -5)] })],
      }),
    ).toEqual({
      lines: [
        'Cups were not counted on 5 days, last on 26\u00a0Dec',
        'Cup: 5 short on 21\u00a0Dec',
      ],
      to: '/reports/daily-inventory?date=2026-12-21#cup-gaps',
      action: 'Open 21\u00a0Dec',
    });
    expect(cupsItem({ days: uncounted })).toEqual({
      lines: ['Cups were not counted on 5 days, last on 26\u00a0Dec'],
      to: '/reports/daily-inventory?date=2026-12-26#cup-gaps',
      action: 'Open 26\u00a0Dec',
    });
  });

  type Explained = NonNullable<CupsDay['explained']>[number];
  const explained = (
    itemName: string,
    gapQty: number,
    changes: Partial<Explained> = {},
  ): Explained => ({
    itemName,
    size: null,
    phase: 'close',
    atCount: { gapQty, isEarlierCount: false },
    change: null,
    ...changes,
  });

  it('keeps a gap that a later change explains as a quiet line', () => {
    expect(
      cupsItem({
        days: [
          cupsOn('26', {
            items: [gap('Lid', -1)],
            explained: [
              explained('Cup', -1, { size: '16oz', change: 'SALE_ENTERED' }),
              explained('Cup', 2, { change: 'SALE_VOIDED' }),
              explained('Hot cup', -3, { change: 'WASTAGE' }),
            ],
          }),
          cupsOn('25', {
            explained: [
              explained('Cup', -4, { change: 'DELIVERY', phase: 'open' }),
              explained('Cup', -5),
              explained('Cup', -6, {
                atCount: { gapQty: -6, isEarlierCount: true },
              }),
              explained('Cup', -7, {
                atCount: { gapQty: -7, isEarlierCount: true },
                newCountGapQty: -1,
                change: 'SALE_ENTERED',
              }),
            ],
          }),
        ],
      }),
    ).toEqual({
      lines: ['Lid: 1 short on 26\u00a0Dec'],
      quietLines: [
        'Cup: 7 short at an earlier count on 25\u00a0Dec, 1 short at the new count. No gap now: a sale was entered later. Check that it is right.',
        'Cup: 6 short at an earlier count on 25\u00a0Dec. The new count has no gap.',
        'Cup: 5 short at the count on 25\u00a0Dec. No gap now: something was changed later. Check that it is right.',
        'Cup: 4 short at the opening count on 25\u00a0Dec. No gap now: a delivery was entered or changed later. Check that it is right.',
        'Hot cup: 3 short at the count on 26\u00a0Dec. No gap now: wastage was entered or changed later. Check that it is right.',
        'Cup: 2 over at the count on 26\u00a0Dec. No gap now: a sale was voided later. Check that it is right.',
        'Cup 16oz: 1 short at the count on 26\u00a0Dec. No gap now: a sale was entered later. Check that it is right.',
      ],
      to: '/reports/daily-inventory?date=2026-12-26#cup-gaps',
      action: 'Open 26\u00a0Dec',
    });
    expect(
      cupsItem({ days: [cupsOn('25', { explained: [explained('Cup', -1)] })] }),
    ).toMatchObject({
      lines: [],
      to: '/reports/daily-inventory?date=2026-12-25#cup-gaps',
    });
  });

  it('also says how large a gap was that is only partly explained', () => {
    const atCount = { gapQty: -3, isEarlierCount: false };
    expect(
      cupsItem({
        days: [
          cupsOn('26', {
            items: [
              gap('Cup', -1, { atCount }),
              gap('Lid', null, {
                state: 'NOT_COUNTED',
                atCount: { ...atCount, isEarlierCount: true },
              }),
              gap('Hot cup', -1, {
                atCount: { ...atCount, isEarlierCount: true },
                newCountGapQty: -2,
              }),
              gap('Hot cup', -1, {
                size: '16oz',
                atCount: { ...atCount, isEarlierCount: true },
                newCountGapQty: 0,
              }),
            ],
          }),
        ],
      })?.lines,
    ).toEqual([
      'Cup: 1 short on 26\u00a0Dec, 3 short at the count',
      'Hot cup: 1 short on 26\u00a0Dec. It was 3 short at an earlier count, then 2 short at the new count.',
      'Hot cup 16oz: 1 short on 26\u00a0Dec. It was 3 short at an earlier count, then no gap at the new count.',
      'Lid: not counted on 26\u00a0Dec, 3 short at an earlier count',
    ]);
  });

  it('says when cups were not counted, or cannot be compared', () => {
    expect(
      cupsItem({
        days: [
          cupsOn('26', {
            items: [
              gap('Lid', -1),
              gap('Cup', null, { state: 'NOT_COUNTED' }),
              gap('Hot cup', null, { state: 'HALF_COUNTED' }),
            ],
          }),
          cupsOn('25', { uncounted: 'DAY' }),
          cupsOn('24', { uncounted: 'CLOSING' }),
        ],
      })?.lines,
    ).toEqual([
      'Cups were not counted at closing on 2 days, last on 25\u00a0Dec',
      'Lid: 1 short on 26\u00a0Dec',
      'Cup: not counted on 26\u00a0Dec',
      'Hot cup: half counted on 26\u00a0Dec',
    ]);
    expect(
      cupsItem({
        days: [
          cupsOn('26', { withoutNumber: 3 }),
          cupsOn('25', { withoutNumber: 1 }),
        ],
      })?.lines,
    ).toEqual([
      '26\u00a0Dec: 3 items cannot be checked yet',
      '25\u00a0Dec: 1 item cannot be checked yet',
    ]);
  });

  it('keeps every cup line, the largest shortage first', () => {
    const items = [1, 2, 3, 4, 5, 6, 7].map((short) => gap('Cup', -short));

    expect(cupsItem({ days: [cupsOn('26', { items })] })?.lines).toEqual(
      [7, 6, 5, 4, 3, 2, 1].map((short) => `Cup: ${short} short on 26\u00a0Dec`),
    );
    expect(cupsItem({ days: [] })).toBeNull();
  });

  it('reports no ledger as nothing', () => {
    expect(journalItem({ ledgers: [] })).toBeNull();
  });
});
