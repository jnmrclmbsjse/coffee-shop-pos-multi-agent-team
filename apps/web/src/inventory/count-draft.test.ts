import { CountMethod, DayType, StockGapReason, StockLevel, cents } from '@coffee-shop/shared';
import type { CountAgain, CountSheet } from '@coffee-shop/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  decideCountDraft,
  openKey,
  readCountDraft,
  writeCountDraft,
  type StoredCountDraft,
} from './count-draft';

const item = (id: string, countMethod: CountMethod) => ({
  id,
  name: id,
  size: null,
  unit: 'pcs',
  countMethod,
  critical: true,
  reconciled: false,
  categoryId: 'category',
  categoryName: 'Category',
  lastStorageQuarters: null,
  lastStorageDate: null,
});

const saved = (
  id: string,
  quantity: number,
): NonNullable<CountSheet['submittedCount']> => ({
  id,
  locationId: null,
  businessDate: '2026-12-28',
  phase: 'close',
  submittedByStaffMemberId: 'staff',
  submittedByNameSnapshot: 'Maya',
  shiftLeadStaffMemberId: null,
  shiftLeadNameSnapshot: null,
  notes: null,
  recordedAt: '2026-12-28T12:00:00.000Z',
  cutOffAt: '2026-12-28T12:00:00.000Z',
  lines: [
    { inventoryItemId: 'cup', itemName: 'cup', quantity, level: null, storageQuarters: null, totalQuantity: null, notes: null },
    {
      inventoryItemId: 'milk',
      itemName: 'milk',
      quantity: null,
      level: StockLevel.HALF,
      storageQuarters: null,
      totalQuantity: null,
      notes: null,
    },
  ],
});

const sheet = (overrides: Partial<CountSheet> = {}): CountSheet => ({
  phase: 'close',
  businessDay: {
    isOpen: true,
    businessDate: '2026-12-28',
    dayType: DayType.NORMAL,
    openingFloatCents: cents(0),
    openedByDisplayName: 'Maya',
    openedAt: '2026-12-28T00:00:00.000Z',
  },
  items: [
    item('cup', CountMethod.QUANTITY),
    item('milk', CountMethod.LEVEL),
  ],
  submittedCount: null,
  lastClosingCount: null,
  ...overrides,
});

const draft = (overrides: Partial<StoredCountDraft> = {}): StoredCountDraft => ({
  businessDate: '2026-12-28',
  typedFor: null,
  correctsStockCountId: null,
  correctsCutOffAt: null,
  reopeningId: null,
  signedInStaffMemberId: 'staff',
  submittedBy: 'staff',
  shiftLead: '',
  notes: '',
  packItems: [],
  filledStorage: [],
  values: { cup: '9', milk: StockLevel.HALF },
  storage: {},
  step: 'counter',
  fillState: { cup: 'touched' },
  itemNotes: {},
  suggestions: {},
  cups: { expected: {}, answers: {} },
  saveId: null,
  sentItemIds: [],
  changedAt: '2026-12-28T11:00:00.000Z',
  ...overrides,
});

const again = (changes: Partial<CountAgain> = {}): CountAgain => ({
  reopeningId: 'reopening',
  laterBusinessDate: null,
  ...changes,
});

describe('unfinished count', () => {
  beforeEach(() => window.localStorage.clear());

  it('reads back what was stored, for its own phase only', () => {
    writeCountDraft('close', draft());

    expect(readCountDraft('close')).toEqual(draft());
    expect(readCountDraft('open')).toBeNull();
  });

  it('reads a draft from before storage was counted', () => {
    const older: Partial<StoredCountDraft> = draft();
    delete older.storage;
    delete older.filledStorage;
    delete older.step;
    delete older.typedFor;
    delete older.reopeningId;
    delete older.correctsCutOffAt;
    window.localStorage.setItem(
      'ucm.stock-count.close.v1',
      JSON.stringify(older),
    );

    expect(readCountDraft('close')).toEqual(draft());
  });

  it('keeps the time of the last change when only the page was opened', () => {
    const later = { changedAt: '2026-12-28T12:00:00.000Z' };
    writeCountDraft('close', draft());
    writeCountDraft('close', draft({ ...later, submittedBy: '' }));
    expect(readCountDraft('close')).toEqual(draft({ submittedBy: '' }));

    writeCountDraft('close', draft({ ...later, values: { cup: '8' } }));
    expect(readCountDraft('close')).toMatchObject(later);
  });

  it.each(['not json', '{}', '[]', '{"values":{"cup":9}}'])(
    'ignores stored text it cannot use: %s',
    (text) => {
      window.localStorage.setItem('ucm.stock-count.close.v1', text);

      expect(readCountDraft('close')).toBeNull();
    },
  );

  it.each<[string, Partial<CountSheet>, Partial<StoredCountDraft>, string]>([
    ['nothing was saved', {}, {}, 'resume'],
    [
      'it corrects the saved count',
      { submittedCount: saved('a', 1) },
      { correctsStockCountId: 'a' },
      'resume',
    ],
    ['another count was saved', { submittedCount: saved('b', 1) }, {}, 'ask'],
    [
      'its count was corrected by someone else',
      { submittedCount: saved('b', 1) },
      { correctsStockCountId: 'a' },
      'ask',
    ],
    ['its values are all saved', { submittedCount: saved('b', 9) }, {}, 'remove'],
    [
      'only its storage is not saved',
      { submittedCount: saved('b', 9) },
      { storage: { cup: '50' } },
      'ask',
    ],
    [
      'only a note is not saved',
      { submittedCount: saved('b', 9) },
      { itemNotes: { cup: 'cracked' } },
      'ask',
    ],
    ['its day is over', {}, { businessDate: '2026-12-27' }, 'remove'],
    [
      'it counts again and nobody else did',
      { submittedCount: saved('b', 1), countAgain: again() },
      { reopeningId: 'reopening' },
      'resume',
    ],
    [
      'it counts again and someone else already did',
      { submittedCount: saved('b', 1), countAgain: null },
      { reopeningId: 'reopening' },
      'ask',
    ],
    [
      'it counts again and the day was closed and opened once more',
      { submittedCount: saved('b', 1), countAgain: again({ reopeningId: 'next' }) },
      { reopeningId: 'reopening' },
      'ask',
    ],
    [
      'it has the saved numbers, but the day was opened once more',
      { submittedCount: saved('b', 9), countAgain: again({ reopeningId: 'next' }) },
      { reopeningId: 'reopening' },
      'ask',
    ],
    [
      'it counts again and a later day was opened',
      {
        submittedCount: saved('b', 1),
        countAgain: again({ laterBusinessDate: '2026-12-29' }),
      },
      { reopeningId: 'reopening' },
      'ask',
    ],
  ])('when %s', (_label, sheetChange, draftChange, action) => {
    expect(decideCountDraft(draft(draftChange), sheet(sheetChange)).action).toBe(
      action,
    );
  });

  it('waits while no day is open', () => {
    const closed = { ...sheet().businessDay, isOpen: false, businessDate: null };

    expect(decideCountDraft(draft(), sheet({ businessDay: closed })).action).toBe(
      'none',
    );
  });

  it('leaves out items that left the sheet or are counted another way', () => {
    const decision = decideCountDraft(
      draft({
        values: { cup: '9', milk: StockLevel.HALF, gone: '3' },
        storage: { cup: '50', milk: '2.75', gone: '1' },
        itemNotes: { cup: 'cracked', milk: 'open', gone: 'old' },
        suggestions: { cup: '9|', milk: '|HALF', gone: '3|' },
      }),
      sheet({
        items: [
          item('cup', CountMethod.QUANTITY),
          item('milk', CountMethod.QUANTITY),
        ],
      }),
    );

    expect(decision).toMatchObject({
      action: 'resume',
      draft: {
        values: { cup: '9' },
        storage: { cup: '50' },
        itemNotes: { cup: 'cracked' },
        suggestions: { cup: '9|' },
      },
    });
  });

  it('forgets a suggestion when the item now has a number and an open one', () => {
    const milk = { ...item('milk', CountMethod.QUANTITY), openOneMeasured: true };
    const suggestionsAfter = (values: Record<string, string>) => {
      const decision = decideCountDraft(
        draft({
          values: { cup: '9', ...values },
          suggestions: { milk: '|HALF' },
        }),
        sheet({ items: [item('cup', CountMethod.QUANTITY), milk] }),
      );
      return decision.action === 'resume' && decision.draft.suggestions;
    };

    expect(suggestionsAfter({ milk: StockLevel.HALF })).toEqual({});
    // Only the open one is answered: that is an answer too.
    expect(suggestionsAfter({ [openKey('milk')]: StockLevel.HALF })).toEqual({
      milk: '|HALF',
    });
  });

  it('opens a draft from before the cup check', () => {
    const older: Partial<StoredCountDraft> = draft();
    delete older.cups;
    delete older.suggestions;
    window.localStorage.setItem(
      'ucm.stock-count.close.v1',
      JSON.stringify(older),
    );
    expect(readCountDraft('close')?.cups ?? null).toEqual({
      expected: {},
      answers: {},
    });
    expect(readCountDraft('close')?.suggestions).toEqual({});
  });

  it('continues a draft of each version before the two were joined', () => {
    const cup = { ...item('cup', CountMethod.QUANTITY), reconciled: true };
    const milk = {
      ...item('milk', CountMethod.QUANTITY),
      storageByPack: true,
      openOneMeasured: true,
    };
    const continued = (missing: keyof StoredCountDraft, typed: object) => {
      const older: Partial<StoredCountDraft> = {
        ...draft({ values: { cup: '9', milk: '3' } }),
        ...typed,
      };
      delete older[missing];
      window.localStorage.setItem(
        'ucm.stock-count.close.v1',
        JSON.stringify(older),
      );
      const decision = decideCountDraft(
        readCountDraft('close'),
        sheet({ items: [cup, milk] }),
      );
      expect(decision.action).toBe('resume');
      return (decision as { draft: StoredCountDraft }).draft;
    };

    // It knew the gaps of cups, and typed all storage one by one.
    const cups = {
      expected: { cup: 111 },
      answers: {
        cup: { reason: StockGapReason.DAMAGED, words: '', isShort: true },
      },
    };
    expect(
      continued('packItems', { cups, storage: { cup: '100', milk: '24' } }),
    ).toMatchObject({
      values: { cup: '9', milk: '3' },
      // 24 cartons are not 24 cases, so staff count the milk again.
      storage: { cup: '100' },
      packItems: ['milk'],
      cups,
    });

    // It knew packs and the open one.
    const values = { cup: '9', milk: '3', 'milk:open': StockLevel.HALF };
    const byPack = {
      values,
      storage: { cup: '100', milk: '2.75' },
      packItems: ['milk'],
    };
    expect(continued('cups', byPack)).toMatchObject({
      ...byPack,
      cups: { expected: {}, answers: {} },
    });
  });

  it('drops a filled number when the item became a compared cup or lid', () => {
    const items = [{ ...item('cup', CountMethod.QUANTITY), reconciled: true }];
    const valuesAfter = (state: 'filled' | 'touched') => {
      const decision = decideCountDraft(
        draft({ fillState: { cup: state }, itemNotes: { cup: 'Two are torn' } }),
        sheet({ items }),
      );
      if (decision.action !== 'resume') return null;
      const { values, itemNotes } = decision.draft;
      return { values, note: itemNotes.cup };
    };
    const note = 'Two are torn';
    expect(valuesAfter('touched')).toEqual({ values: { cup: '9' }, note });
    expect(valuesAfter('filled')).toEqual({ values: {}, note });
  });

  it('knows a reason that the saved count does not have yet', () => {
    const count = saved('count', 9);
    count.lines[0] = {
      ...count.lines[0]!,
      storageQuarters: 0,
      totalQuantity: 9,
      expectedQuantity: 10,
      gapReason: null,
    };
    const typed = draft({
      cups: {
        expected: { cup: 10 },
        answers: {
          cup: { reason: StockGapReason.DAMAGED, words: '', isShort: true },
        },
      },
    });
    const items = [{ ...item('cup', CountMethod.QUANTITY), reconciled: true }];
    const decide = (gapReason: StockGapReason | null) => {
      count.lines[0]!.gapReason = gapReason;
      return decideCountDraft(
        { ...typed, values: { cup: '9' } },
        sheet({ items, submittedCount: count }),
      ).action;
    };
    expect(decide(StockGapReason.DAMAGED)).not.toBe(decide(null));
  });
});
