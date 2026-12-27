import {
  CountMethod,
  reasonsForGap,
  stockGap,
  StockGapReason,
  StockLevel,
  STORAGE_QUARTERS_PER_UNIT,
  type CountSheet,
  type StockCountPhase,
} from '@coffee-shop/shared';
import { NO_CUP_CHECKS, type StoredCupChecks } from './use-cup-checks';

type ByItem = Record<string, string>;
export type CountStep = 'counter' | 'storage';

/** An unfinished count, kept on this device until it is submitted. */
export interface StoredCountDraft {
  /** The day it is for: the open day on the page. */
  businessDate: string;
  /** The day that was on the page when it was typed, if another day opened since. */
  typedFor: string | null;
  /** The count that was on screen, when this one corrects it. */
  correctsStockCountId: string | null;
  signedInStaffMemberId: string | null;
  submittedBy: string;
  shiftLead: string;
  notes: string;
  /** At the counter. */
  values: ByItem;
  /** In storage, in units: "100", or "2.75" packs. */
  storage: ByItem;
  step: CountStep;
  fillState: Record<string, 'filled' | 'touched'>;
  itemNotes: ByItem;
  /** Expected numbers that were shown, and the reasons for a gap. */
  cups: StoredCupChecks;
  /** Set once a save was sent, so a retry after a reload still saves once. */
  saveId: string | null;
  sentItemIds: string[];
  changedAt: string;
}

const storageKey = (phase: StockCountPhase) => `ucm.stock-count.${phase}.v1`;

const isObject = (value: unknown) => typeof value === 'object' && value !== null;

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
    if (!isStoredCountDraft(stored)) return null;
    // A draft from an earlier version has only some of these.
    return {
      ...stored,
      typedFor: typeof stored.typedFor === 'string' ? stored.typedFor : null,
      storage: isByItem(stored.storage) ? stored.storage : {},
      step: stored.step === 'storage' ? 'storage' : 'counter',
      cups: isObject(stored.cups?.expected) && isObject(stored.cups?.answers)
        ? stored.cups
        : NO_CUP_CHECKS,
    };
  } catch {
    return null;
  }
}

const countedPart = ({
  values,
  storage,
  itemNotes,
  notes,
  cups,
}: StoredCountDraft) =>
  JSON.stringify([values, storage, itemNotes, notes, cups.answers]);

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
  const pick = <Value>(entries: Record<string, Value>, ids = kept) =>
    Object.fromEntries(
      Object.entries(entries).filter(([itemId]) => ids.has(itemId)),
    );
  // Part of a pack makes no sense for an item that is now counted in pieces.
  const keptStorage = new Set(
    sheet.items
      .filter(
        (item) =>
          item.countMethod === CountMethod.LEVEL ||
          Number.isInteger(Number(draft.storage[item.id] ?? 0)),
      )
      .map((item) => item.id),
  );
  const compared = new Set(
    sheet.items.filter((item) => item.reconciled).map((item) => item.id),
  );
  return {
    ...draft,
    storage: pick(draft.storage, keptStorage),
    values: pick(draft.values),
    fillState: pick(draft.fillState),
    itemNotes: pick(draft.itemNotes),
    cups: {
      expected: pick(draft.cups.expected, compared),
      answers: pick(draft.cups.answers, compared),
    },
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
  const isStorageSaved = Object.entries(draft.storage)
    .filter(([, value]) => value !== '')
    .every(
      ([itemId, value]) =>
        lines.get(itemId)?.storageQuarters ===
        Number(value) * STORAGE_QUARTERS_PER_UNIT,
    );
  if (!isStorageSaved) return false;
  const areReasonsSaved = Object.entries(draft.cups.answers).every(
    ([itemId, { reason, words, isShort }]) => {
      const line = lines.get(itemId);
      const gapQty = stockGap(
        line?.totalQuantity ?? null,
        line?.expectedQuantity ?? null,
      );
      // A reason for another gap than the saved one was not sent, or not kept.
      return (
        reason === null ||
        isShort !== (gapQty ?? 0) < 0 ||
        !reasonsForGap(gapQty).includes(reason) ||
        (line?.gapReason === reason &&
          (reason !== StockGapReason.OTHER ||
            words.trim() === (line.gapReasonNotes ?? '')))
      );
    },
  );
  if (!areReasonsSaved) return false;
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
