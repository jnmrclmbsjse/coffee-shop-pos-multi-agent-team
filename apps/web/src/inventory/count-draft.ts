import {
  CountMethod,
  reasonsForGap,
  stockGap,
  StockGapReason,
  StockLevel,
  STORAGE_QUARTERS_PER_UNIT,
  type CountSheet,
  type CountSheetItem,
  type StockCountPhase,
} from '@coffee-shop/shared';
import { NO_CUP_CHECKS, type StoredCupChecks } from './use-cup-checks';

type ByItem = Record<string, string>;
export type CountStep = 'counter' | 'storage';

/** The key in `values` of how full the open one is. */
export const openKey = (itemId: string) => `${itemId}:open`;

/** A counted item can be stored in single ones or in packs. */
export const isStoredByPack = (item: CountSheetItem) =>
  item.countMethod === CountMethod.QUANTITY && item.storageByPack === true;

/** In the unit of today. An older server does not send it. */
export const lastStorageQuartersOf = (item: CountSheetItem) =>
  (isStoredByPack(item)
    ? item.lastStoragePackQuarters
    : item.lastStorageQuarters) ?? null;

/**
 * 24 cartons must never become 24 cases when the owner changes the unit. A cup
 * or lid is never filled, also when it became one after the fill.
 */
export function keepRightStorage(
  storage: ByItem,
  items: CountSheetItem[],
  packItems: string[],
  filledStorage: string[],
): ByItem {
  const inPacks = new Set(packItems);
  const kept = new Set(
    items
      .filter(
        (item) =>
          (item.countMethod === CountMethod.LEVEL ||
            isStoredByPack(item) === inPacks.has(item.id)) &&
          !(item.reconciled && filledStorage.includes(item.id)),
      )
      .map(({ id }) => id),
  );
  return Object.fromEntries(
    Object.entries(storage).filter(([itemId]) => kept.has(itemId)),
  );
}

/** An unfinished count, kept on this device until it is submitted. */
export interface StoredCountDraft {
  /** The day it is for: the open day on the page. */
  businessDate: string;
  /** The day that was on the page when it was typed, if another day opened since. */
  typedFor: string | null;
  /** The count that was on screen, when this one corrects it. */
  correctsStockCountId: string | null;
  /** The time that it was counted for. Null when it is not known. */
  correctsCutOffAt: string | null;
  /** Set for "Count again": the reopening after which everything is counted. */
  reopeningId: string | null;
  signedInStaffMemberId: string | null;
  submittedBy: string;
  shiftLead: string;
  notes: string;
  /** At the counter. */
  values: ByItem;
  /** In storage, in units: "100", or "2.75" packs. */
  storage: ByItem;
  /** Items whose storage was typed in packs. The others are single ones. */
  packItems: string[];
  /** Items whose storage the button filled, and nobody changed since. */
  filledStorage: string[];
  step: CountStep;
  fillState: Record<string, 'filled' | 'touched'>;
  itemNotes: ByItem;
  /** The suggestion that staff saw when they answered, by item. */
  suggestions: ByItem;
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
      correctsCutOffAt:
        typeof stored.correctsCutOffAt === 'string'
          ? stored.correctsCutOffAt
          : null,
      reopeningId:
        typeof stored.reopeningId === 'string' ? stored.reopeningId : null,
      storage: isByItem(stored.storage) ? stored.storage : {},
      packItems: Array.isArray(stored.packItems) ? stored.packItems : [],
      filledStorage: Array.isArray(stored.filledStorage)
        ? stored.filledStorage
        : [],
      step: stored.step === 'storage' ? 'storage' : 'counter',
      suggestions: isByItem(stored.suggestions) ? stored.suggestions : {},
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

/** Storing or sending a count is no change, so `changedAt` moves only with it. */
export function withLastChange(
  phase: StockCountPhase,
  draft: StoredCountDraft,
): StoredCountDraft {
  const stored = readCountDraft(phase);
  return stored !== null && countedPart(stored) === countedPart(draft)
    ? { ...draft, changedAt: stored.changedAt }
    : draft;
}

/** False when the device refuses to store it: full, or private browsing. */
export function writeCountDraft(
  phase: StockCountPhase,
  draft: StoredCountDraft,
): boolean {
  try {
    window.localStorage.setItem(
      storageKey(phase),
      JSON.stringify(withLastChange(phase, draft)),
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

/** A cup or lid is never filled, also when it became one after the fill. */
export function withoutFilledCups<
  Typed extends Pick<StoredCountDraft, 'values' | 'fillState'>,
>(typed: Typed, items: CountSheetItem[]): Typed {
  const values = { ...typed.values };
  const fillState = { ...typed.fillState };
  for (const { id, reconciled } of items) {
    if (!reconciled || fillState[id] !== 'filled') continue;
    delete values[id];
    delete fillState[id];
  }
  return { ...typed, values, fillState };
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
          isStoredByPack(item) ||
          Number.isInteger(Number(draft.storage[item.id] ?? 0)),
      )
      .map((item) => item.id),
  );
  const compared = new Set(
    sheet.items.filter((item) => item.reconciled).map((item) => item.id),
  );
  const keptValues = new Set([
    ...kept,
    ...sheet.items
      .filter(
        (item) =>
          item.openOneMeasured && item.countMethod === CountMethod.QUANTITY,
      )
      .map(({ id }) => openKey(id)),
  ]);
  const values = pick(draft.values, keptValues);
  const isAnswered = (itemId: string) =>
    Boolean(values[itemId] || values[openKey(itemId)]);
  const storage = keepRightStorage(
    pick(draft.storage, keptStorage),
    sheet.items,
    draft.packItems,
    draft.filledStorage,
  );
  return {
    ...draft,
    ...withoutFilledCups(
      {
        values,
        fillState: pick(draft.fillState),
      },
      sheet.items,
    ),
    storage,
    filledStorage: draft.filledStorage.filter((id) => storage[id] !== undefined),
    packItems: sheet.items.filter(isStoredByPack).map(({ id }) => id),
    itemNotes: pick(draft.itemNotes),
    // Without its answer, a suggestion that staff saw says nothing.
    suggestions: pick(
      draft.suggestions,
      new Set(sheet.items.map(({ id }) => id).filter(isAnswered)),
    ),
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
    .every(([itemId, value]) => {
      const line = lines.get(itemId);
      return (
        line?.storageQuarters === Number(value) * STORAGE_QUARTERS_PER_UNIT &&
        (line.quantity === null ||
          (line.storageByPack ?? false) === draft.packItems.includes(itemId))
      );
    });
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
  const typed = Object.entries(draft.values).filter(
    ([, value]) => value !== '',
  );
  const openLevels = new Map(
    saved.lines.map((line) => [openKey(line.inventoryItemId), line.openLevel]),
  );
  const isOpenOne = ([key]: [string, string]) => key.endsWith(openKey(''));
  if (
    !typed
      .filter(isOpenOne)
      .every(([key, value]) => openLevels.get(key) === value)
  ) {
    return false;
  }
  return typed
    .filter((entry) => !isOpenOne(entry))
    .every(([itemId, value]) => {
      const line = lines.get(itemId);
      return (
        line !== undefined &&
        value === String(line.level ?? line.quantity) &&
        (draft.itemNotes[itemId] ?? '').trim() === (line.notes ?? '')
      );
    });
}

/** Nobody saved a newer closing count since, and no later day was opened. */
export const mayCountAgain = (
  { countAgain }: CountSheet,
  reopeningId: string | null,
) =>
  reopeningId !== null &&
  countAgain?.reopeningId === reopeningId &&
  countAgain.laterBusinessDate === null;

/**
 * A new count from before the day was closed and opened once more. It can go on
 * as the new count of now, when staff say that its numbers are still right.
 */
export const isFromEarlierReopening = (
  { countAgain }: CountSheet,
  reopeningId: string | null,
) =>
  reopeningId !== null &&
  countAgain?.laterBusinessDate === null &&
  countAgain.reopeningId !== reopeningId;

export type DraftDecision =
  | { action: 'none' }
  /** The draft belongs to a day that is over, or is already saved. */
  | { action: 'remove'; expiredDate: string | null }
  | { action: 'resume'; draft: StoredCountDraft }
  /** Another count was saved, or the day was opened again: staff decide. */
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
  if (mayCountAgain(sheet, draft.reopeningId)) {
    return { action: 'resume', draft };
  }
  if (saved === null || saved.id === draft.correctsStockCountId) {
    return { action: 'resume', draft: { ...draft, reopeningId: null } };
  }
  return !isFromEarlierReopening(sheet, draft.reopeningId) &&
    isInSavedCount(draft, sheet)
    ? { action: 'remove', expiredDate: null }
    : { action: 'ask', draft };
}
