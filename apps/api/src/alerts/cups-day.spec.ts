import type {
  StockGapCount,
  StockGapRow,
  StockGapsReport,
} from '@coffee-shop/shared';
import { cupsDay } from './cups-day';

const row = (itemName: string, changes: Partial<StockGapRow>): StockGapRow => ({
  inventoryItemId: itemName,
  itemName,
  size: null,
  unit: 'pcs',
  state: 'COUNTED',
  missingPlace: null,
  countedQty: 10,
  expectedQty: 10,
  gapQty: 0,
  reasonAsked: false,
  numberNotLoaded: false,
  reason: null,
  reasonNotes: null,
  firstQty: null,
  firstSeenAt: null,
  laterExpectedQty: null,
  ...changes,
});
const skipped = { state: 'NOT_COUNTED', countedQty: null, gapQty: null } as const;
const count = (
  phase: StockGapCount['phase'],
  ...rows: StockGapRow[]
): StockGapCount => ({
  phase,
  submittedByNameSnapshot: 'Maya',
  recordedAt: '2026-12-26T12:00:00.000Z',
  rows,
});
const report = (...counts: StockGapCount[]): StockGapsReport => ({
  businessDate: '2026-12-26',
  counts,
  seenWithoutCount: [],
});
const SINCE = '2026-12-01';

describe('the cups and lids of one day', () => {
  it('repeats the saved gaps, opening and closing apart', () => {
    expect(
      cupsDay(
        report(
          count('open', row('Cup', { gapQty: 2 }), row('Lid', {})),
          count(
            'close',
            row('Cup', { size: '16oz', gapQty: -4 }),
            row('Lid', {}),
          ),
        ),
        SINCE,
      ),
    ).toEqual({
      businessDate: '2026-12-26',
      uncounted: null,
      withoutNumber: 0,
      items: [
        { itemName: 'Cup', size: null, phase: 'open', state: 'COUNTED', gapQty: 2 },
        { itemName: 'Cup', size: '16oz', phase: 'close', state: 'COUNTED', gapQty: -4 },
      ],
    });
  });

  it('has nothing to say about a day without a gap', () => {
    expect(
      cupsDay(
        // The closing count compares with the last full count, so an item that
        // only the opening count skipped is still checked.
        report(count('open', row('Cup', skipped)), count('close', row('Cup', {}))),
        SINCE,
      ),
    ).toBeNull();
  });

  it('names an item that the closing count skipped or half counted', () => {
    expect(
      cupsDay(
        report(
          count(
            'close',
            row('Cup', skipped),
            row('Lid', { ...skipped, state: 'HALF_COUNTED' }),
            row('Hot cup', {}),
          ),
        ),
        SINCE,
      )?.items.map(({ itemName, state }) => [itemName, state]),
    ).toEqual([
      ['Cup', 'NOT_COUNTED'],
      ['Lid', 'HALF_COUNTED'],
    ]);
  });

  it.each([
    ['no count was saved', report(), 'DAY'],
    ['every cup was skipped', report(count('close', row('Cup', skipped))), 'DAY'],
    [
      'only the opening count was saved',
      report(count('open', row('Cup', {}))),
      'CLOSING',
    ],
  ])('says so when %s', (_, day, uncounted) => {
    expect(cupsDay(day, SINCE)).toMatchObject({ uncounted, items: [] });
  });

  it('does not ask for cups before the shop compared any', () => {
    expect(cupsDay(report(), null)).toBeNull();
    expect(cupsDay(report(), '2026-12-27')).toBeNull();
    expect(cupsDay(report(count('close')), SINCE)).toBeNull();
  });

  it('counts the items without an expected number, never as clear', () => {
    expect(
      cupsDay(
        report(
          count('close', row('Cup', { expectedQty: null, gapQty: null })),
        ),
        SINCE,
      ),
    ).toMatchObject({ withoutNumber: 1, items: [] });
  });
});
