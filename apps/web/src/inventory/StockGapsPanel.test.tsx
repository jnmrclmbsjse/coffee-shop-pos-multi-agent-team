import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  StockGapReason,
  type StockGapRow,
  type StockGapsReport,
} from '@coffee-shop/shared';
import { StockGapsPanel } from './StockGapsPanel';

const row = (
  itemName: string,
  rest: Partial<StockGapRow> = {},
): StockGapRow => ({
  inventoryItemId: itemName,
  itemName,
  size: null,
  unit: 'pcs',
  state: 'COUNTED',
  missingPlace: null,
  countedQty: 127,
  expectedQty: 129,
  gapQty: -2,
  reasonAsked: true,
  numberNotLoaded: false,
  reason: null,
  reasonNotes: null,
  firstQty: null,
  firstSeenAt: null,
  laterExpectedQty: null,
  ...rest,
});

const report = (
  rows: StockGapRow[],
  phase: 'open' | 'close' = 'close',
): StockGapsReport => ({
  businessDate: '2026-12-27',
  counts: [
    {
      phase,
      submittedByNameSnapshot: 'Maya',
      recordedAt: '2026-12-27T13:04:00.000Z',
      rows,
    },
  ],
  seenWithoutCount: [],
});

const answer = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

const show = async (body: StockGapsReport) => {
  vi.mocked(fetch).mockResolvedValue(answer(body));
  render(<StockGapsPanel businessDate="2026-12-27" />);
  await screen.findByRole('heading', { name: 'Gaps in cups and lids' });
  await vi.waitFor(() =>
    expect(screen.queryByText('Loading gaps…')).not.toBeInTheDocument(),
  );
};
const rowOf = (name: string) =>
  screen.getByRole('rowheader', { name: new RegExp(`^${name}`) }).closest('tr')!;

describe('StockGapsPanel', () => {
  beforeEach(() => vi.stubGlobal('fetch', vi.fn()));
  afterEach(() => vi.unstubAllGlobals());

  it('shows counted, expected, gap, reason and words of the day it is given', async () => {
    await show(
      report([
        row('Cup', {
          size: '16 oz',
          reason: StockGapReason.OTHER,
          reasonNotes: 'Box was wet',
        }),
        row('Lid', { countedQty: 131, gapQty: 2 }),
      ]),
    );
    const url = new URL(String(vi.mocked(fetch).mock.calls[0]![0]));
    expect(url.pathname + url.search).toBe(
      '/inventory/gaps?businessDate=2026-12-27',
    );
    expect(
      screen.getByRole('table', { name: 'Closing count by Maya' }),
    ).toBeInTheDocument();
    const cells = within(rowOf('Cup · 16 oz'))
      .getAllByRole('cell')
      .map((cell) => cell.textContent);
    expect(cells).toEqual(['127', '129', '2 pieces short', 'Other: Box was wet']);
    expect(rowOf('Lid')).toHaveTextContent('2 pieces over');
    expect(rowOf('Lid')).toHaveTextContent('No reason given');
  });

  it('says what explains a gap, and what an earlier count was', async () => {
    const body = report([
      row('Cup', { laterExpectedQty: 127, laterChange: 'SALE_ENTERED' }),
      row('Lid', { laterExpectedQty: 127, laterChange: 'WASTAGE' }),
      row('Straw', { laterExpectedQty: 127, laterChange: null }),
      row('Bowl', { laterExpectedQty: 128, laterChange: 'SALE_ENTERED' }),
      row('Sleeve', { countedQty: 129, gapQty: 0, earlierCountGapQty: -3 }),
      row('Tray', { countedQty: 129, gapQty: 0, earlierCountGapQty: null }),
    ]);
    body.counts[0]!.isCountAgain = true;
    await show(body);
    expect(
      screen.getByText('Counted again after the day was reopened.'),
    ).toBeInTheDocument();
    expect(rowOf('Cup')).toHaveTextContent(
      'With a sale that was entered later, expected is now 127: no gap now.',
    );
    expect(rowOf('Lid')).toHaveTextContent(
      'With wastage that was entered or changed later, expected is now 127: no gap now.',
    );
    expect(rowOf('Straw')).toHaveTextContent(
      'With later changes to sales or stock, expected is now 127: no gap now.',
    );
    expect(rowOf('Bowl')).toHaveTextContent(
      'With a sale that was entered later, expected is now 128.',
    );
    expect(rowOf('Sleeve')).toHaveTextContent(
      'An earlier count of this day: 3 pieces short.',
    );
    expect(screen.getByText('1 item had no gap.')).toBeInTheDocument();
  });

  it('keeps a gap in sight that staff saw and that was gone when they saved', async () => {
    const noGap = { countedQty: 378, expectedQty: 378, gapQty: 0 };
    await show(
      report([
        row('Cup', { ...noGap, firstExpectedQty: 379 }),
        row('Lid', { ...noGap, firstExpectedQty: null }),
      ]),
    );
    expect(rowOf('Cup')).toHaveTextContent(
      'Expected was 379 when staff first saw it.',
    );
    expect(screen.getByText('1 item had no gap.')).toBeInTheDocument();
  });

  it('does not call an ordinary count a new one', async () => {
    await show(report([row('Cup')]));
    expect(screen.queryByText(/Counted again/)).not.toBeInTheDocument();
  });

  it('never shows a skipped item as zero', async () => {
    const skipped = { countedQty: null, gapQty: null, reasonAsked: false };
    await show(
      report([
        row('Cup', { ...skipped, state: 'NOT_COUNTED' }),
        row('Lid', {
          ...skipped,
          state: 'HALF_COUNTED',
          missingPlace: 'STORAGE',
        }),
        row('Sleeve', {
          ...skipped,
          state: 'HALF_COUNTED',
          missingPlace: 'COUNTER',
          expectedQty: null,
        }),
      ]),
    );
    expect(rowOf('Cup')).toHaveTextContent('Not counted');
    expect(rowOf('Cup')).toHaveTextContent('About 129 (estimate)');
    expect(rowOf('Lid')).toHaveTextContent('Half counted');
    expect(rowOf('Lid')).toHaveTextContent('Storage not counted');
    expect(rowOf('Sleeve')).toHaveTextContent('Counter not counted');
    expect(rowOf('Sleeve')).toHaveTextContent('No number yet');
    for (const name of ['Cup', 'Lid', 'Sleeve']) {
      expect(rowOf(name)).not.toHaveTextContent(/\b0\b/);
      expect(rowOf(name)).toHaveTextContent('Needs a count first');
      expect(rowOf(name)).not.toHaveTextContent('Not asked');
    }
  });

  it('shows the first value when it was changed', async () => {
    await show(
      report([
        row('Cup', {
          countedQty: 129,
          gapQty: 0,
          firstQty: 127,
          firstSeenAt: '2026-12-27T10:02:00.000Z',
        }),
        row('Straw', { countedQty: 129, gapQty: 0, firstQty: 127 }),
        row('Lid', { countedQty: 50, expectedQty: 50, gapQty: 0, firstQty: 50 }),
        row('Sleeve', {
          state: 'NOT_COUNTED',
          countedQty: null,
          gapQty: null,
          reasonAsked: false,
          firstQty: 40,
        }),
      ]),
    );
    expect(rowOf('Cup')).toHaveTextContent(
      'First count: 127 at 6:02 PM. Changed to 129 after the expected number was shown. A second count is often right.',
    );
    expect(rowOf('Straw')).toHaveTextContent('First count: 127. Changed to 129');
    expect(rowOf('Sleeve')).toHaveTextContent(
      'First count: 40. The expected number was shown, but this item was not saved.',
    );
    // The same value again is not a change.
    expect(screen.queryByRole('rowheader', { name: 'Lid' })).toBeNull();
    expect(screen.getByText('1 item had no gap.')).toBeInTheDocument();
  });

  it('says when a later record moved the expected number', async () => {
    await show(report([row('Cup', { laterExpectedQty: 126 })]));
    expect(rowOf('Cup')).toHaveTextContent(
      'With later changes to sales or stock, expected is now 126.',
    );
  });

  it('says that nobody was asked in an older count', async () => {
    await show(report([row('Cup', { reasonAsked: false })]));
    expect(rowOf('Cup')).toHaveTextContent('Not asked');
    expect(rowOf('Cup')).not.toHaveTextContent('No reason given');
  });

  it('says that the number did not load, never that staff gave no reason', async () => {
    await show(
      report([row('Cup', { reasonAsked: false, numberNotLoaded: true })]),
    );
    expect(rowOf('Cup')).toHaveTextContent(
      'Not asked. The number did not load.',
    );
    expect(rowOf('Cup')).not.toHaveTextContent('No reason given');
  });

  it('puts gaps first, then changed counts, half counted and not counted', async () => {
    const skipped = { countedQty: null, gapQty: null, reasonAsked: false };
    await show(
      report([
        row('A', { ...skipped, state: 'NOT_COUNTED' }),
        row('B', {
          ...skipped,
          state: 'HALF_COUNTED',
          missingPlace: 'STORAGE',
        }),
        row('C', { countedQty: 129, gapQty: 0, firstQty: 127 }),
        row('D'),
        row('E', { gapQty: 2 }),
      ]),
    );
    expect(
      screen.getAllByRole('rowheader').map((cell) => cell.textContent![0]),
    ).toEqual(['D', 'E', 'C', 'B', 'A']);
  });

  it('names a new closing count that nobody saved', async () => {
    const seen = {
      inventoryItemId: 'cup-id',
      itemName: 'Cup',
      size: '16 oz',
      firstQty: 96,
      expectedQty: 97,
      seenAt: '2026-12-27T12:50:00.000Z',
    };
    await show({
      businessDate: '2026-12-27',
      counts: [],
      seenWithoutCount: [
        { phase: 'close', items: [seen] },
        { phase: 'close', isCountAgain: true, items: [seen] },
      ],
    });
    expect(
      screen.getAllByRole('heading', { level: 3 }).map((heading) => heading.textContent),
    ).toEqual([
      'Closing number seen 8:50 PM, no closing count saved',
      'New closing number seen 8:50 PM, no new closing count saved',
    ]);
  });

  it('shows a number that staff saw without saving a count', async () => {
    await show({
      businessDate: '2026-12-27',
      counts: [],
      seenWithoutCount: [
        {
          phase: 'open',
          items: [
            {
              inventoryItemId: 'cup-id',
              itemName: 'Cup',
              size: '16 oz',
              firstQty: 2,
              expectedQty: 1154,
              seenAt: '2026-12-27T10:02:00.000Z',
            },
          ],
        },
      ],
    });
    expect(
      screen.getByRole('heading', {
        name: 'Opening number seen 6:02 PM, no opening count saved',
      }),
    ).toBeInTheDocument();
    expect(screen.getByRole('listitem')).toHaveTextContent(
      'Cup · 16 oz: 2 typed at 6:02 PM, then the expected number 1,154 was shown.',
    );
  });

  it('sums up what needs no look', async () => {
    const fine = { countedQty: 50, expectedQty: 50, gapQty: 0 };
    await show(
      report(
        [
          row('Cup', fine),
          row('Lid', fine),
          row('Sleeve', { expectedQty: null, gapQty: null, reasonAsked: false }),
        ],
        'open',
      ),
    );
    expect(
      screen.getByRole('heading', { name: 'Opening count by Maya' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    expect(
      screen.getByText(
        '2 items had no gap. 1 item has no expected number yet.',
      ),
    ).toBeInTheDocument();
  });

  it('says so when there is no count', async () => {
    await show({ businessDate: '2026-12-27', counts: [], seenWithoutCount: [] });
    expect(
      screen.getByText('No count to compare on this day.'),
    ).toBeInTheDocument();
  });

  it('never shows the gaps of another day, and can try again', async () => {
    vi.mocked(fetch).mockResolvedValue(answer(report([row('Cup')])));
    const { rerender } = render(<StockGapsPanel businessDate="2026-12-27" />);
    await screen.findByRole('rowheader', { name: 'Cup' });
    vi.mocked(fetch).mockResolvedValue(answer({}, 500));
    rerender(<StockGapsPanel businessDate="2026-12-28" />);
    expect(
      await screen.findByText('The gaps could not be loaded.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('rowheader')).not.toBeInTheDocument();

    vi.mocked(fetch).mockResolvedValue(answer(report([row('Lid')])));
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(
      await screen.findByRole('rowheader', { name: 'Lid' }),
    ).toBeInTheDocument();
  });
});
