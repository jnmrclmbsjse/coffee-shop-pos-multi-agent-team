import type { StockGapCount, StockGapRow } from '@coffee-shop/shared';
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
const report = (...counts: StockGapCount[]) => ({
  businessDate: '2026-12-26',
  counts,
});
const COMPARED = new Set(['Cup', 'Lid', 'Hot cup']);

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
        COMPARED,
        true,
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

  it('goes by the expected number of now when a later record moved it', () => {
    const day = cupsDay(
      report(
        count(
          'close',
          row('Cup', { countedQty: 97, expectedQty: 98, gapQty: -1, laterExpectedQty: 97 }),
          row('Lid', { countedQty: 98, expectedQty: 98, gapQty: 0, laterExpectedQty: 97 }),
        ),
      ),
      COMPARED,
      true,
    );
    expect(day?.items).toMatchObject([{ itemName: 'Lid', gapQty: 1 }]);
    expect(day?.explained).toMatchObject([
      { itemName: 'Cup', atCount: { gapQty: -1 }, change: null },
    ]);
  });

  it.each([
    ['has no number', skipped, 'NOT_COUNTED'],
    ['compares with nothing', { expectedQty: null, gapQty: null }, 'COUNTED'],
  ])('keeps the gap of an earlier count when the new one %s', (_, changes, state) => {
    expect(
      cupsDay(
        report(count('close', row('Cup', { ...changes, earlierCountGapQty: -3 }))),
        COMPARED,
        true,
      )?.items,
    ).toEqual([
      {
        itemName: 'Cup',
        size: null,
        phase: 'close',
        state,
        gapQty: null,
        atCount: { gapQty: -3, isEarlierCount: true },
      },
    ]);
  });

  it.each([
    ['no gap', 0, { newCountGapQty: 0 }],
    ['another gap', -2, { newCountGapQty: -2 }],
    ['the gap of now', -1, {}],
  ])('gives the gap of three moments when the new count had %s', (_, gapQty, given) => {
    const expectedQty = 10 - gapQty;
    expect(
      cupsDay(
        report(
          count(
            'close',
            row('Cup', {
              expectedQty,
              gapQty,
              laterExpectedQty: 11,
              earlierCountGapQty: -3,
            }),
          ),
        ),
        COMPARED,
        true,
      )?.items,
    ).toEqual([
      {
        itemName: 'Cup',
        size: null,
        phase: 'close',
        state: 'COUNTED',
        gapQty: -1,
        atCount: { gapQty: -3, isEarlierCount: true },
        ...given,
      },
    ]);
  });

  it('has nothing to say about a day without a gap', () => {
    expect(
      cupsDay(
        // The closing count compares with the last full count, so an item that
        // only the opening count skipped is still checked.
        report(count('open', row('Cup', skipped)), count('close', row('Cup', {}))),
        COMPARED,
        true,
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
        COMPARED,
        true,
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
    expect(cupsDay(day, COMPARED, true)).toMatchObject({ uncounted, items: [] });
  });

  it('says nothing about cups that the day did not compare', () => {
    const none = new Set<string>();
    expect(cupsDay(report(), none, true)).toBeNull();
    expect(
      cupsDay(report(count('close', row('Cup', skipped))), none, true),
    ).toBeNull();
    expect(
      cupsDay(
        report(
          count('close', row('Cup', { gapQty: -4 }), row('Lid', { gapQty: -2 })),
        ),
        new Set(['Lid']),
        true,
      )?.items.map(({ itemName }) => itemName),
    ).toEqual(['Lid']);
    expect(cupsDay(report(count('close')), COMPARED, true)).toBeNull();
  });

  it('asks for no count in a shop that compares no cups any more', () => {
    expect(cupsDay(report(), COMPARED, false)).toBeNull();
    expect(
      cupsDay(
        report(count('close', row('Cup', skipped), row('Lid', skipped))),
        COMPARED,
        false,
      ),
    ).toBeNull();
  });

  it('counts the items without an expected number, never as clear', () => {
    expect(
      cupsDay(
        report(
          count('close', row('Cup', { expectedQty: null, gapQty: null })),
        ),
        COMPARED,
        true,
      ),
    ).toMatchObject({ withoutNumber: 1, items: [] });
  });
});
