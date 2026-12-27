import {
  CountMethod,
  StockLevel,
  type CountSheet,
  type StockCountPhase,
} from '@coffee-shop/shared';

type ByItem = Record<string, string>;

/** An unfinished count, kept on this device until it is submitted. */
export interface StoredCountDraft {
  businessDate: string;
  /** The count that was on screen, when this one corrects it. */
  correctsStockCountId: string | null;
  signedInStaffMemberId: string | null;
  submittedBy: string;
  shiftLead: string;
  notes: string;
  values: ByItem;
  fillState: Record<string, 'filled' | 'touched'>;
  itemNotes: ByItem;
  /** Set once a save was sent, so a retry after a reload still saves once. */
  saveId: string | null;
  sentItemIds: string[];
  changedAt: string;
}

const storageKey = (phase: StockCountPhase) => `ucm.stock-count.${phase}.v1`;

function isByItem(value: unknown): value is ByItem {
  return (
    typeof value === 'object' &&
    value !== null &&
    Object.values(value).every((entry) => typeof entry === 'string')
  );
}

function isStoredCountDraft(value: unknown): value is StoredCountDraft {
  if (typeof value !== 'object' || value === null) return false;
  const draft = value as Record<string, unknown>;
  const isText = (key: string) => typeof draft[key] === 'string';
  const isTextOrNull = (key: string) => draft[key] === null || isText(key);
  return (
    ['businessDate', 'submittedBy', 'shiftLead', 'notes', 'changedAt'].every(
      isText,
    ) &&
    ['correctsStockCountId', 'signedInStaffMemberId', 'saveId'].every(
      isTextOrNull,
    ) &&
    [draft.values, draft.fillState, draft.itemNotes].every(isByItem) &&
    Array.isArray(draft.sentItemIds)
  );
}

export function readCountDraft(
  phase: StockCountPhase,
): StoredCountDraft | null {
  try {
    const stored: unknown = JSON.parse(
      window.localStorage.getItem(storageKey(phase)) ?? 'null',
    );
    return isStoredCountDraft(stored) ? stored : null;
  } catch {
    return null;
  }
}

const countedPart = ({ values, itemNotes, notes }: StoredCountDraft) =>
  JSON.stringify([values, itemNotes, notes]);

/**
 * False when the device refuses to store it: full, or private browsing.
 * Opening the page also stores, so `changedAt` moves only with the count.
 */
export function writeCountDraft(
  phase: StockCountPhase,
  draft: StoredCountDraft,
): boolean {
  const stored = readCountDraft(phase);
  const changedAt =
    stored !== null && countedPart(stored) === countedPart(draft)
      ? stored.changedAt
      : draft.changedAt;
  try {
    window.localStorage.setItem(
      storageKey(phase),
      JSON.stringify({ ...draft, changedAt }),
    );
    return true;
  } catch {
    return false;
  }
}

export function clearCountDraft(phase: StockCountPhase) {
  try {
    window.localStorage.removeItem(storageKey(phase));
  } catch {
    // Nothing was stored on a device that refuses storage.
  }
}

/** Leaves out items that left the sheet or are now counted another way. */
function keepSheetItems(
  draft: StoredCountDraft,
  sheet: CountSheet,
): StoredCountDraft {
  const levels: string[] = Object.values(StockLevel);
  const kept = new Set(
    sheet.items
      .filter((item) => {
        const value = draft.values[item.id];
        if (value === undefined) return false;
        return item.countMethod === CountMethod.LEVEL
          ? levels.includes(value)
          : !levels.includes(value);
      })
      .map((item) => item.id),
  );
  const pick = <Value>(entries: Record<string, Value>) =>
    Object.fromEntries(
      Object.entries(entries).filter(([itemId]) => kept.has(itemId)),
    );
  return {
    ...draft,
    values: pick(draft.values),
    fillState: pick(draft.fillState),
    itemNotes: pick(draft.itemNotes),
  };
}

/** Every value in the draft is already in the saved count. */
function isInSavedCount(draft: StoredCountDraft, sheet: CountSheet): boolean {
  const saved = sheet.submittedCount;
  if (saved === null || draft.notes.trim() !== (saved.notes ?? '')) {
    return false;
  }
  const lines = new Map(
    saved.lines.map((line) => [line.inventoryItemId, line]),
  );
  return Object.entries(draft.values)
    .filter(([, value]) => value !== '')
    .every(([itemId, value]) => {
      const line = lines.get(itemId);
      return (
        line !== undefined &&
        value === String(line.level ?? line.quantity) &&
        (draft.itemNotes[itemId] ?? '').trim() === (line.notes ?? '')
      );
    });
}

export type DraftDecision =
  | { action: 'none' }
  /** The draft belongs to a day that is over, or is already saved. */
  | { action: 'remove'; expiredDate: string | null }
  | { action: 'resume'; draft: StoredCountDraft }
  /** Another count was saved since, so staff decide. */
  | { action: 'ask'; draft: StoredCountDraft };

export function decideCountDraft(
  stored: StoredCountDraft | null,
  sheet: CountSheet,
): DraftDecision {
  if (stored === null || !sheet.businessDay.isOpen) return { action: 'none' };
  if (stored.businessDate !== sheet.businessDay.businessDate) {
    return { action: 'remove', expiredDate: stored.businessDate };
  }
  const draft = keepSheetItems(stored, sheet);
  const saved = sheet.submittedCount;
  if (saved === null || saved.id === draft.correctsStockCountId) {
    return { action: 'resume', draft };
  }
  return isInSavedCount(draft, sheet)
    ? { action: 'remove', expiredDate: null }
    : { action: 'ask', draft };
}
