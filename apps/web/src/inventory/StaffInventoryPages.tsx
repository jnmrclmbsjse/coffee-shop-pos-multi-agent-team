import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from 'react';
import { flushSync } from 'react-dom';
import {
  CountMethod,
  largestMovementAmount,
  MovementType,
  StockLevel,
  STORAGE_QUARTERS_PER_UNIT,
  type CountSheet,
  type CounterStock,
  type CountSheetItem,
  type InventoryStaffOption,
  type StockCountPhase,
  type StockMovementList,
  type StockMovementListItem,
  type SubmitStockCountLineInput,
  type SubmittedStockCount,
} from '@coffee-shop/shared';
import {
  defaultStaffSelection,
  useSignedInStaffMemberId,
} from '../auth/signed-in-staff';
import { readTime } from '../dashboard/keep-answer';
import { useCheckOnReturn } from '../dashboard/use-check-on-return';
import { shopDate } from '../reporting/format';
import { StaffPageHeading } from '../staff/StaffPageHeading';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { Field as SharedField } from '../ui/Field';
import { SearchSelect, type UnfinishedText } from '../ui/SearchSelect';
import {
  formatDate,
  formatDateTime,
  formatDayAndMonth,
} from '../ui/format';
import {
  MOVEMENT_LABELS,
  MovementCorrectionDialog,
  type CorrectionOutcome,
} from './MovementCorrectionDialog';
import { NotSavedMessage, RepeatDeliveryDialog } from './RepeatDeliveryDialog';
import {
  InventoryApiError,
  createStockMovement,
  getClosingCountSheet,
  getOpeningCountSheet,
  listActiveInventoryStaff,
  listStockMovements,
  submitStockCount,
} from './api';
import { CountHelp } from './CountHelp';
import {
  clearCountDraft,
  decideCountDraft,
  isFromEarlierReopening,
  isStoredByPack,
  lastStorageQuartersOf,
  keepRightStorage,
  mayCountAgain,
  openKey,
  readCountDraft,
  withLastChange,
  withoutFilledCups,
  writeCountDraft,
  type CountStep,
  type StoredCountDraft,
} from './count-draft';
import { toCountColumns, type CountGroup } from './count-columns';
import { CountListTop, CupGap, SavedCupGap } from './CupGap';
import {
  LONGEST_REASON,
  amountWords,
  enteredWords,
  packOf,
  packWords,
  toChains,
  unitWord,
} from './delivery-words';
import { byLabel, emptyListWords, itemOptions, labelIn, NOT_AN_ITEM } from './item-search';
import { LevelChoice } from './LevelChoice';
import { LevelViewSwitch, useLevelView } from './LevelViewSwitch';
import { MovementAmountFields } from './MovementAmountFields';
import { entryItemLabel, MovementEntryList } from './MovementEntryList';
import { Choice } from './PackFields';
import {
  answerErrorId,
  chooseWithoutScroll,
  CountAnswer,
  counterLabel,
  CountStepBar,
  findMissing,
  findWrongAnswer,
  itemNames,
  itemSelectLabel,
  MissingAnswersDialog,
  SavedCounter,
  SavedPlaces,
  StorageControl,
  storageLabel,
  toStorageQuarters,
  useCountSteps,
  type WrongAnswer,
} from './count-steps';
import { cupGapReasonsId, cupGapWordsId } from './gap-words';
import {
  AcceptSuggestion,
  SuggestionHelp,
  suggestionId,
  SuggestionText,
} from './SuggestionRow';
import { suggestedValues } from './closing-suggestions';
import { useClosingSuggestions } from './use-closing-suggestions';
import { useCupChecks } from './use-cup-checks';
import { OpenOneControl } from './OpenOneControl';
import {
  errorMessages,
  isAlreadySaved,
  isNewCountRefused,
  isOtherDayOpen,
  isRefused,
  isServerOlder,
  outOfDateMessage,
  unknownFields,
  useSaveId,
  useTypedForDay,
} from './saving';
import './deliveries.css';
import './count-sheet.css';

type CountDraft = Record<string, string>;
type FillState = Record<string, 'filled' | 'touched'>;

interface CountDraftState {
  values: CountDraft;
  fillState: FillState;
  fillStatus: string;
}

interface CountFieldErrors {
  submittedBy?: string;
  shiftLead?: string;
  notes?: string;
  lines?: string;
  answer?: WrongAnswer;
}

// Mirrors the API's MaxLength(500) on SubmitStockCountDto.notes and the
// stock_counts_notes_length_check database constraint. Kept as one constant so
// the counter is warned before submitting rather than after a 400.
const NOTES_MAX_LENGTH = 500;
const NOTHING_COUNTED = 'Count at least one item to enable submission.';

function itemMeta(item: Pick<CountSheetItem, 'size' | 'unit'>): string {
  return [item.size, item.unit].filter(Boolean).join(' · ');
}

function loadCountSheet(phase: StockCountPhase): Promise<CountSheet> {
  return phase === 'open' ? getOpeningCountSheet() : getClosingCountSheet();
}

function useDocumentTitle(title: string) {
  useEffect(() => {
    document.title = `${title} · UCM Coffee Studio`;
  }, [title]);
}

function LoadingState() {
  return (
    <div className="staff-inventory-loading" aria-live="polite">
      <span>Loading inventory workspace…</span>
      <div aria-hidden="true" />
      <div aria-hidden="true" />
      <div aria-hidden="true" />
    </div>
  );
}

function LoadError({
  message,
  retry,
}: {
  message: string;
  retry: () => void;
}) {
  return (
    <div className="staff-inventory-blocking" role="alert">
      <p>{message}</p>
      <button type="button" className="staff-inventory-button secondary" onClick={retry}>
        Try again
      </button>
    </div>
  );
}

function NoOpenDay({ children }: { children?: ReactNode }) {
  return (
    <div className="staff-inventory-blocking" role="status">
      <p>No business day is open.</p>
      {children}
    </div>
  );
}

function Field({
  label,
  htmlFor,
  optional,
  error,
  children,
}: {
  label: string;
  htmlFor: string;
  optional?: boolean;
  error?: string;
  children: ReactNode;
}) {
  const errorId = `${htmlFor}-error`;
  return (
    <div className="staff-inventory-field">
      <label htmlFor={htmlFor}>
        {label}
        {optional ? (
          <span className="staff-inventory-helper"> (optional)</span>
        ) : (
          <span className="staff-inventory-required" aria-hidden="true">
            {' '}*
          </span>
        )}
      </label>
      {children}
      {error && (
        <p className="staff-inventory-field-error" id={errorId}>
          {error}
        </p>
      )}
    </div>
  );
}

/**
 * Groups a count sheet by category while preserving the order the API sent,
 * which already sorts by category weight and then by item.
 */
function toCountGroups(items: CountSheetItem[]): CountGroup[] {
  const groups: CountGroup[] = [];
  for (const item of items) {
    const current = groups.at(-1);
    if (current?.categoryId === item.categoryId) {
      current.items.push(item);
      continue;
    }
    groups.push({
      categoryId: item.categoryId,
      categoryName: item.categoryName,
      items: [item],
    });
  }
  return groups;
}

function toCountLines(
  items: CountSheetItem[],
  values: CountDraft,
  storage: CountDraft,
  itemNotes: CountDraft,
): SubmitStockCountLineInput[] {
  const lines: SubmitStockCountLineInput[] = [];
  for (const item of items) {
    const value = values[item.id] ?? '';
    const stored = storage[item.id] ?? '';
    const openLevel = item.openOneMeasured
      ? (values[openKey(item.id)] ?? '')
      : '';
    if (value === '' && stored === '' && openLevel === '') continue;
    const line: SubmitStockCountLineInput = { inventoryItemId: item.id };
    if (value !== '') {
      if (item.countMethod === CountMethod.QUANTITY) {
        line.quantity = Number(value);
      } else {
        line.level = value as StockLevel;
      }
      // The note belongs to the counter. The page disables the note field
      // until the counter is counted, so this cannot surprise anyone.
      line.notes = (itemNotes[item.id] ?? '').trim() || null;
    }
    if (openLevel !== '') {
      line.openLevel = openLevel as StockLevel;
    } else if (
      line.quantity !== undefined &&
      item.openOneMeasured &&
      !item.reconciled
    ) {
      // Asked, but not answered.
      line.openLevel = null;
    }
    if (stored !== '') {
      line.storageQuarters = toStorageQuarters(stored)!;
      if (isStoredByPack(item)) line.storageByPack = true;
    }
    lines.push(line);
  }
  return lines;
}

/** The answers in a line, named as in `sentItemIds`. */
function answersOf(line: SubmitStockCountLineInput): string[] {
  const id = line.inventoryItemId;
  return [
    ...(line.quantity !== undefined || line.level !== undefined ? [id] : []),
    ...(line.openLevel ? [openKey(id)] : []),
    ...(line.storageQuarters !== undefined ? [`${id}:storage`] : []),
  ];
}

function countServerErrors(messages: string[]): CountFieldErrors {
  const joined = messages.join(' ');
  // Checked before the staff branches: a notes message is specific, whereas
  // /shift lead/ is broad enough to swallow one that happens to mention it.
  if (/\bnotes?\b/i.test(joined)) {
    return { notes: joined };
  }
  if (/submittedBy|submitting staff|submitter/i.test(joined)) {
    return { submittedBy: joined };
  }
  if (/shiftLead|shift lead/i.test(joined)) {
    return { shiftLead: joined };
  }
  return { lines: joined };
}

/** The items in two columns, or in one where there is no room for two. */
function CountColumns({
  phase,
  items,
  renderItem,
}: {
  phase: string;
  items: CountSheetItem[];
  renderItem: (item: CountSheetItem) => ReactNode;
}) {
  const columns = useMemo(() => toCountColumns(toCountGroups(items)), [items]);
  return columns.map(
    (groups, index) =>
      groups.length > 0 && (
        <div className="staff-count-column" key={index}>
          {groups.map(({ categoryId, categoryName, items: rows, isRest }) => {
            const titleId = `${phase}-category-${categoryId}`;
            return (
              <section
                className={`staff-count-group${isRest ? ' is-rest' : ''}`}
                key={categoryId}
                aria-labelledby={titleId}
              >
                {isRest ? (
                  // Only for the eye: the heading was read out before.
                  <p className="staff-count-group-title" aria-hidden="true">
                    {categoryName}
                  </p>
                ) : (
                  <h3 className="staff-count-group-title" id={titleId}>
                    {categoryName}
                  </h3>
                )}
                <div className="staff-count-list">{rows.map(renderItem)}</div>
              </section>
            );
          })}
        </div>
      ),
  );
}

function ReadOnlyCount({
  sheet,
  submitted,
  justSaved,
  savedMessage,
  onRecordAnother,
  onCountAgain,
}: {
  sheet: CountSheet;
  submitted: SubmittedStockCount;
  /** Shows staff at once that it was saved: they were at the bottom. */
  justSaved: boolean;
  /** What is not as it was before saving, or an empty string. */
  savedMessage: string;
  /** Left out while an unfinished count waits for a decision. */
  onRecordAnother?: () => void;
  onCountAgain: () => void;
}) {
  const lines = new Map(
    submitted.lines.map((line) => [line.inventoryItemId, line]),
  );
  const messageRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!justSaved) return;
    window.scrollTo(0, 0);
    messageRef.current?.focus({ preventScroll: true });
  }, [justSaved]);

  return (
    <div className="staff-inventory-panel">
      <div className="staff-submitted-banner">
        <div ref={messageRef} tabIndex={-1}>
          <strong>Count submitted</strong>
          <span>
            {formatDateTime(submitted.recordedAt)} by{' '}
            {submitted.submittedByNameSnapshot}
          </span>
        </div>
        {onRecordAnother && !sheet.countAgain && (
          <button
            className="staff-inventory-button secondary"
            type="button"
            onClick={onRecordAnother}
          >
            Record another {sheet.phase === 'open' ? 'opening' : 'closing'}{' '}
            count
          </button>
        )}
      </div>
      {savedMessage && (
        <p className="staff-inventory-message" role="status">
          {savedMessage}
        </p>
      )}
      {onRecordAnother && sheet.countAgain && (
        <CountAgainOrCorrect
          laterBusinessDate={sheet.countAgain.laterBusinessDate}
          countTime={formatDateTime(submitted.cutOffAt)}
          onCountAgain={onCountAgain}
          onCorrect={onRecordAnother}
        />
      )}
      {submitted.notes !== null && (
        <section
          className="staff-submitted-notes"
          aria-labelledby="submitted-notes-title"
        >
          <h3 id="submitted-notes-title">Notes</h3>
          <p>{submitted.notes}</p>
        </section>
      )}
      <div className="staff-count-groups">
        <CountColumns
          phase="submitted"
          items={sheet.items}
          renderItem={(item) => {
            const line = lines.get(item.id);
            return (
              <div className="staff-count-row" key={item.id}>
                <CountItemIdentity item={item} />
                <SavedPlaces item={item} line={line} />
                <SavedCupGap item={item} line={line} />
                {line?.notes && (
                  <p className="staff-readonly-item-note">
                    <span className="sr-only">Note for {item.name}: </span>
                    {line.notes}
                  </p>
                )}
              </div>
            );
          }}
        />
      </div>
    </div>
  );
}

const COUNT_LAST =
  'Enter all sales, deliveries and wastage first. Count last, then close the day.';

/** The day was opened again after its closing count. */
function CountAgainOrCorrect({
  laterBusinessDate,
  countTime,
  onCountAgain,
  onCorrect,
}: {
  laterBusinessDate: string | null;
  countTime: string;
  onCountAgain: () => void;
  onCorrect: () => void;
}) {
  return (
    <section
      className="staff-inventory-message staff-count-draft"
      aria-label="This day was opened again"
    >
      {laterBusinessDate === null ? (
        <>
          <p>
            This day was opened again after this count. Did somebody enter a
            sale, a delivery or wastage since, also a forgotten one? Then count
            again: enter what is there now. This count stays as it is.
          </p>
          <p>
            Is a number in this count wrong? Then correct it: enter what was
            there at {countTime}. If both are true, count again.
          </p>
          <p>{COUNT_LAST}</p>
        </>
      ) : (
        <p>
          You cannot count this day again. {formatDate(laterBusinessDate)} was
          already opened, so what is there now is not the stock of this day.
          You can only correct a mistake in this count: enter what was there at{' '}
          {countTime}.
        </p>
      )}
      <div className="staff-count-draft-actions">
        {laterBusinessDate === null && (
          <Button kind="primary" onClick={onCountAgain}>
            Count again
          </Button>
        )}
        <Button onClick={onCorrect}>Correct this count</Button>
      </div>
    </section>
  );
}

function CountItemIdentity({ item }: { item: CountSheetItem }) {
  return (
    <div>
      <div className="staff-count-item-name">{item.name}</div>
      <div className="staff-count-item-meta">
        {itemMeta(item)}
        {item.critical && <span>Critical</span>}
      </div>
    </div>
  );
}

const lastCounted = (item: CountSheetItem) =>
  lastStorageQuartersOf(item) !== null && item.lastStorageDate
    ? ` (last count ${formatDayAndMonth(item.lastStorageDate)})`
    : ' (no last count)';

function FillBanner({
  title,
  action,
  status,
  disabled,
  onFill,
  advice,
  children,
}: {
  title: string;
  action: string;
  status: string;
  disabled: boolean;
  onFill: () => void;
  /** Stays under the result too. */
  advice?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="staff-fill-source">
      <div className="staff-fill-source-banner">
        <div className="staff-fill-source-copy">
          <strong>{title}</strong>
          {/* The result takes the place of the rules, which keep their room, so
              that the list below does not move. */}
          <div className={status ? 'staff-fill-source-done' : undefined}>
            <div>
              <p className="staff-fill-status" role="status" aria-live="polite">
                {status}
              </p>
              {status && advice}
            </div>
            <div className="staff-fill-source-rules">
              {children}
              {advice}
            </div>
          </div>
        </div>
        <button
          type="button"
          className="staff-inventory-button secondary"
          disabled={disabled}
          onClick={onFill}
        >
          {action}
        </button>
      </div>
    </div>
  );
}

/** What to count by hand, then what the button does. */
function FillRules({
  countedByStaff,
  children,
}: {
  countedByStaff: CountSheetItem[];
  children?: ReactNode;
}) {
  return (
    <>
      {countedByStaff.length > 0 && (
        <span>Count these yourself: {itemNames(countedByStaff)}.</span>
      )}
      {children}
      <span className="staff-fill-rule">
        Fills only untouched empty fields. Values you entered are kept.
      </span>
    </>
  );
}

export function CountSheetPage({ phase }: { phase: StockCountPhase }) {
  const pageName = phase === 'open' ? 'Opening count' : 'Closing count';
  useDocumentTitle(pageName);
  const [sheet, setSheet] = useState<CountSheet | null>(null);
  const [staff, setStaff] = useState<InventoryStaffOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadVersion, setLoadVersion] = useState(0);
  const [loadError, setLoadError] = useState('');
  const [submittedBy, setSubmittedBy] = useState('');
  const [shiftLead, setShiftLead] = useState('');
  const [notes, setNotes] = useState('');
  const [countDraft, setCountDraft] = useState<CountDraftState>({
    values: {},
    fillState: {},
    fillStatus: '',
  });
  const { values, fillState, fillStatus } = countDraft;
  const [storage, setStorage] = useState<CountDraft>({});
  const [filledStorage, setFilledStorage] = useState<string[]>([]);
  const [storageFillStatus, setStorageFillStatus] = useState('');
  const { step, setStep, goTo, goToMissing, goToNext, goOnWithReturn, listTopRef } =
    useCountSteps(phase, sheet?.items ?? []);
  // Per-item notes, keyed by inventory item id — the same shape as `values`,
  // so one item's note travels with its count.
  const [itemNotes, setItemNotes] = useState<CountDraft>({});
  const [openNotes, setOpenNotes] = useState<string[]>([]);
  const [fieldErrors, setFieldErrors] = useState<CountFieldErrors>({});
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [recordingAnother, setRecordingAnother] = useState(false);
  // "Count again" is a new count beside the saved one, so it corrects nothing.
  const [againAfter, setAgainAfter] = useState<string | null>(null);
  const [justSaved, setJustSaved] = useState(false);
  const [savedMessage, setSavedMessage] = useState('');
  // An unfinished count from this device, continued on this page.
  const [resumedAt, setResumedAt] = useState<string | null>(null);
  // One that waits, because another count was saved after it was started.
  const [waitingDraft, setWaitingDraft] = useState<StoredCountDraft | null>(
    null,
  );
  // Why the count that waits was not saved a moment ago.
  const [refusal, setRefusal] = useState('');
  const [checking, setChecking] = useState(false);
  const [checkedAt, setCheckedAt] = useState<number | null>(null);
  const [expiredDate, setExpiredDate] = useState<string | null>(null);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [confirmingMissing, setConfirmingMissing] = useState(false);
  const [canStoreDraft, setCanStoreDraft] = useState(true);
  const saveId = useSaveId();
  // An item id for the counter, and `<id>:storage` for the storage.
  const sentItemIds = useRef(new Set<string>());
  // The day on the page when the numbers were typed, once another day is open.
  // It stays until staff submit them or start again.
  const [typedFor, setTypedFor] = useState<string | null>(null);
  const screenRef = useRef<HTMLElement>(null);
  // Only after an action whose button is gone when the window closes.
  const returnFocusRef = useRef<HTMLElement>(null);
  const signedInStaffMemberId = useSignedInStaffMemberId();

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError('');
    Promise.all([loadCountSheet(phase), listActiveInventoryStaff()])
      .then(([nextSheet, nextStaff]) => {
        if (cancelled) return;
        setSheet(nextSheet);
        setStaff(nextStaff);
        setCheckedAt(Date.now());
        // The page can load again for another person: start from nothing.
        clearForm(nextStaff);
        setRecordingAnother(false);
        setJustSaved(false);
        setExpiredDate(null);
        const decision = decideCountDraft(readCountDraft(phase), nextSheet);
        setWaitingDraft(decision.action === 'ask' ? decision.draft : null);
        setRefusal('');
        if (decision.action === 'resume') {
          applyDraft(decision.draft, nextStaff);
          setRecordingAnother(nextSheet.submittedCount !== null);
        } else if (decision.action === 'remove') {
          clearCountDraft(phase);
          setExpiredDate(decision.expiredDate);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setLoadError('The count sheet could not be loaded. Try again.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [phase, loadVersion, signedInStaffMemberId]);

  const { lines: listError, submittedBy: by, shiftLead: lead, notes: note } =
    fieldErrors;
  // Save is always in view, and what went wrong can be off the screen.
  useEffect(() => {
    const name =
      (listError && 'lines') ||
      (by && 'submitted-by') ||
      (lead && 'shift-lead') ||
      (note && 'notes');
    if (!name) return;
    document
      .getElementById(`${phase}-${name}-error`)
      ?.scrollIntoView?.({ block: 'nearest' });
  }, [listError, by, lead, note, phase]);

  const countLines = useMemo(
    () =>
      sheet ? toCountLines(sheet.items, values, storage, itemNotes) : [],
    // itemNotes belongs here: without it a note typed after the count is
    // entered never reaches the memoised lines, and the submit silently posts
    // notes: null.
    [sheet, values, storage, itemNotes],
  );
  const isEditing =
    !loading &&
    loadError === '' &&
    sheet !== null &&
    sheet.businessDay.isOpen &&
    waitingDraft === null &&
    (sheet.submittedCount === null || recordingAnother);
  const corrected =
    recordingAnother && againAfter === null
      ? (sheet?.submittedCount ?? null)
      : null;
  const correctedLines = useMemo(
    () =>
      new Map(corrected?.lines.map((line) => [line.inventoryItemId, line])),
    [corrected],
  );
  const [levelView, setLevelView] = useLevelView();
  const cups = useCupChecks({
    phase,
    sheet,
    step,
    values,
    storage,
    correctedLines,
    reopeningId: againAfter,
    enabled: isEditing,
  });
  const suggestions = useClosingSuggestions({
    isOn: phase === 'close' && isEditing && corrected === null,
    round: `${sheet?.businessDay.businessDate} ${againAfter}`,
    items: sheet?.items ?? [],
    values,
    onAskAgain: (itemIds) =>
      setCountDraft((current) => ({
        ...current,
        values: {
          ...current.values,
          ...Object.fromEntries(
            itemIds.flatMap((id) => [
              [id, ''],
              [openKey(id), ''],
            ]),
          ),
        },
      })),
  });
  const answeredLines = suggestions.addResponses(countLines);
  const lines = cups.addReasons(answeredLines);
  const missing = useMemo(
    () => findMissing({ items: sheet?.items ?? [], values, storage, corrected }),
    [sheet, values, storage, corrected],
  );
  const lastClosingCount = phase === 'open' ? sheet?.lastClosingCount : null;
  const closingSourceValues = useMemo(() => {
    const sources: CountDraft = {};
    if (!sheet || !lastClosingCount) return sources;

    const closingLines = new Map(
      lastClosingCount.lines.map((line) => [line.inventoryItemId, line]),
    );
    for (const item of sheet.items) {
      const line = closingLines.get(item.id);
      if (!line) continue;
      if (
        item.countMethod === CountMethod.QUANTITY &&
        line.quantity !== null
      ) {
        sources[item.id] = String(line.quantity);
        if (item.openOneMeasured && line.openLevel) {
          sources[openKey(item.id)] = line.openLevel;
        }
      } else if (
        item.countMethod === CountMethod.LEVEL &&
        line.level !== null
      ) {
        sources[item.id] = line.level;
      }
    }
    return sources;
  }, [lastClosingCount, sheet]);
  const canSubmit = Boolean(submittedBy) && lines.length > 0;

  function isFillable(itemId: string, draft = countDraft): boolean {
    const value = draft.values[itemId];
    return (
      sheet?.items.find(({ id }) => id === itemId)?.reconciled === false &&
      closingSourceValues[itemId] !== undefined &&
      (value === undefined || value === '') &&
      draft.fillState[itemId] !== 'touched'
    );
  }

  /** The full ones, and the open one unless staff already answered it. */
  function closingValues(itemId: string, typed: CountDraft): CountDraft {
    const open = closingSourceValues[openKey(itemId)];
    return {
      [itemId]: closingSourceValues[itemId]!,
      ...(open && !typed[openKey(itemId)] ? { [openKey(itemId)]: open } : {}),
    };
  }

  function fillAllFromLastClosing() {
    if (!lastClosingCount) return;
    setCountDraft((current) => {
      const nextValues = { ...current.values };
      const nextFillState = { ...current.fillState };
      let filledCount = 0;

      for (const item of sheet?.items ?? []) {
        if (!isFillable(item.id, current)) continue;
        Object.assign(nextValues, closingValues(item.id, current.values));
        nextFillState[item.id] = 'filled';
        filledCount += 1;
      }

      const sourceDate = formatDate(lastClosingCount.businessDate);
      return {
        values: nextValues,
        fillState: nextFillState,
        fillStatus:
          filledCount === 0
            ? 'Nothing more to fill.'
            : `Filled ${filledCount} ${filledCount === 1 ? 'item' : 'items'} from the closing count of ${sourceDate}.`,
      };
    });
  }

  function fillItemFromLastClosing(item: CountSheetItem) {
    if (!lastClosingCount) return;
    setCountDraft((current) => {
      if (!isFillable(item.id, current)) return current;
      return {
        values: {
          ...current.values,
          ...closingValues(item.id, current.values),
        },
        fillState: { ...current.fillState, [item.id]: 'filled' },
        fillStatus: `Filled ${item.name} from the closing count of ${formatDate(lastClosingCount.businessDate)}.`,
      };
    });
  }

  // Not older than the last closing count, and not from this day itself.
  const isFreshStorage = (item: CountSheetItem) => {
    const today = sheet?.businessDay.businessDate;
    if (!lastClosingCount || !today || !item.lastStorageDate) return false;
    return (
      lastStorageQuartersOf(item) !== null &&
      item.lastStorageDate >= lastClosingCount.businessDate &&
      item.lastStorageDate < today
    );
  };
  const notCompared = (sheet?.items ?? []).filter(
    ({ reconciled }) => !reconciled,
  );
  // When staff correct a count, an empty box keeps the saved storage.
  const withoutSavedStorage = notCompared.filter(
    ({ id }) => (correctedLines.get(id)?.storageQuarters ?? null) === null,
  );
  const storageToFill = withoutSavedStorage.filter(isFreshStorage);
  const storageToCount = withoutSavedStorage.filter(
    (item) => !isFreshStorage(item),
  );

  function fillStorageFromLastCount() {
    const filled: CountDraft = {};
    for (const item of storageToFill) {
      // An empty text is a box that a person cleared.
      if (storage[item.id] !== undefined) continue;
      filled[item.id] = String(
        lastStorageQuartersOf(item)! / STORAGE_QUARTERS_PER_UNIT,
      );
    }
    const ids = Object.keys(filled);
    const count = ids.length;
    setStorage((current) => ({ ...filled, ...current }));
    setFilledStorage((current) => [...current, ...ids]);
    setStorageFillStatus(
      count === 0
        ? 'Nothing more to fill.'
        : `Filled ${count} ${count === 1 ? 'item from its' : 'items from their'} last count.`,
    );
  }

  function acceptSuggestion(item: CountSheetItem, stock: CounterStock) {
    const answer = suggestedValues(item, stock);
    suggestions.answered(item, { ...values, ...answer });
    setCountDraft((current) => ({
      ...current,
      values: { ...current.values, ...answer },
      fillState: { ...current.fillState, [item.id]: 'touched' },
    }));
    setFieldErrors((current) => ({
      ...current,
      lines: undefined,
      answer: undefined,
    }));
  }

  function changeCountValue(item: CountSheetItem, value: string) {
    const itemId = item.id;
    suggestions.answered(item, { ...values, [itemId]: value });
    setCountDraft((current) => ({
      ...current,
      values: { ...current.values, [itemId]: value },
      fillState: { ...current.fillState, [itemId]: 'touched' },
    }));
  }

  function changeOpenLevel(item: CountSheetItem, level: StockLevel) {
    const itemId = item.id;
    suggestions.answered(item, { ...values, [openKey(itemId)]: level });
    setCountDraft((current) => ({
      ...current,
      values: { ...current.values, [openKey(itemId)]: level },
      fillState:
        current.fillState[itemId] === 'filled'
          ? { ...current.fillState, [itemId]: 'touched' }
          : current.fillState,
    }));
  }

  function applyDraft(
    draft: StoredCountDraft,
    availableStaff: InventoryStaffOption[],
  ) {
    const isActive = (id: string) =>
      availableStaff.some((person) => person.id === id);
    // Whoever is signed in now submits it, unless the same person continues. A
    // login without a staff member does not tell who that is.
    if (
      signedInStaffMemberId !== null &&
      draft.signedInStaffMemberId === signedInStaffMemberId &&
      isActive(draft.submittedBy)
    ) {
      setSubmittedBy(draft.submittedBy);
    }
    setShiftLead(isActive(draft.shiftLead) ? draft.shiftLead : '');
    setNotes(draft.notes);
    setCountDraft({
      values: draft.values,
      fillState: draft.fillState,
      fillStatus: '',
    });
    setStorage(draft.storage);
    setFilledStorage(draft.filledStorage);
    setStorageFillStatus('');
    setStep(draft.step);
    setItemNotes(draft.itemNotes);
    setOpenNotes(
      Object.keys(draft.itemNotes).filter((id) => draft.itemNotes[id] !== ''),
    );
    cups.restore(draft.cups);
    suggestions.restore(draft.suggestions);
    setTypedFor(draft.typedFor);
    setAgainAfter(draft.reopeningId);
    saveId.restore(draft.saveId);
    sentItemIds.current = new Set(draft.sentItemIds);
    setResumedAt(draft.changedAt);
  }

  const packItems = (sheet?.items ?? [])
    .filter(isStoredByPack)
    .map(({ id }) => id);

  const toDraft = (businessDate: string): StoredCountDraft => ({
    businessDate,
    typedFor,
    correctsStockCountId: corrected?.id ?? null,
    correctsCutOffAt: corrected?.cutOffAt ?? null,
    reopeningId: againAfter,
    signedInStaffMemberId,
    submittedBy,
    shiftLead,
    notes,
    values,
    storage,
    packItems,
    filledStorage,
    step,
    fillState,
    itemNotes,
    suggestions: suggestions.seen,
    cups: cups.checks,
    saveId: saveId.pending(),
    sentItemIds: [...sentItemIds.current],
    changedAt: new Date().toISOString(),
  });

  const hasEntries = () =>
    saveId.pending() !== null ||
    notes.trim() !== '' ||
    cups.hasAnswers ||
    // A number that the page took out can leave its note behind.
    [values, storage, itemNotes].some((entries) =>
      Object.values(entries).some((value) => value !== ''),
    );

  function storeDraft() {
    if (!isEditing || sheet.businessDay.businessDate === null) return;
    if (!hasEntries()) {
      clearCountDraft(phase);
      setTypedFor(null);
      return;
    }
    setCanStoreDraft(
      writeCountDraft(phase, toDraft(sheet.businessDay.businessDate)),
    );
  }

  // Keeps every entry on this device, so a reload, a new sign-in or another
  // page does not lose a long count.
  useEffect(storeDraft, [
    isEditing,
    sheet,
    recordingAnother,
    againAfter,
    typedFor,
    submittedBy,
    shiftLead,
    notes,
    values,
    storage,
    filledStorage,
    step,
    fillState,
    itemNotes,
    suggestions.seen,
    cups.checks,
  ]);

  // Typed numbers that wait for a day stay as they are.
  const canCheckDay =
    !loading &&
    sheet !== null &&
    !sheet.businessDay.isOpen &&
    !fieldErrors.lines &&
    !hasEntries();
  const focusAfterLoad = useRef(false);
  const isCheckRunning = useRef(false);
  const checkDay = useRef<(() => Promise<void>) | null>(null);
  checkDay.current = canCheckDay
    ? async () => {
        if (isCheckRunning.current) return;
        isCheckRunning.current = true;
        setChecking(true);
        try {
          const current = await loadCountSheet(phase);
          // The page went on meanwhile, and may hold a count by now.
          if (checkDay.current === null) return;
          if (current.businessDay.isOpen) {
            focusAfterLoad.current = true;
            setLoadVersion((version) => version + 1);
          } else {
            setCheckedAt(Date.now());
          }
        } catch {
          if (checkDay.current === null) return;
          setLoadError('The count sheet could not be loaded. Try again.');
        } finally {
          isCheckRunning.current = false;
          setChecking(false);
        }
      }
    : null;
  useCheckOnReturn(useCallback(() => void checkDay.current?.(), []));
  useEffect(() => {
    if (loading || !sheet?.businessDay.isOpen || !focusAfterLoad.current) return;
    focusAfterLoad.current = false;
    screenRef.current?.focus();
  }, [loading, sheet]);

  function continueWaitingDraft(draft: StoredCountDraft, current: CountSheet) {
    // It now corrects the saved count, or it is the new count after another
    // reopening. So it is a new save.
    applyDraft(
      {
        ...draft,
        reopeningId: isFromEarlierReopening(current, draft.reopeningId)
          ? current.countAgain!.reopeningId
          : null,
        // Shown for the time of another count.
        cups: { ...draft.cups, expected: {} },
        saveId: null,
        sentItemIds: [],
      },
      staff,
    );
    setWaitingDraft(null);
    setRefusal('');
    setRecordingAnother(true);
    screenRef.current?.focus();
  }

  function goToTop() {
    window.scrollTo(0, 0);
    screenRef.current?.focus({ preventScroll: true });
  }

  function deleteDraft() {
    // It may be saved after all. Then the next count must correct that one.
    if (saveId.pending() !== null) setLoadVersion((version) => version + 1);
    returnFocusRef.current = screenRef.current;
    setConfirmingDelete(false);
    setWaitingDraft(null);
    setRefusal('');
    setRecordingAnother(false);
    resetDraft();
  }

  function resetDraft() {
    clearCountDraft(phase);
    setExpiredDate(null);
    clearForm(staff);
  }

  function clearForm(availableStaff: InventoryStaffOption[]) {
    setResumedAt(null);
    saveId.renew();
    sentItemIds.current = new Set();
    setTypedFor(null);
    setAgainAfter(null);
    setSubmittedBy(
      defaultStaffSelection(availableStaff, signedInStaffMemberId),
    );
    setShiftLead('');
    setNotes('');
    setCountDraft({ values: {}, fillState: {}, fillStatus: '' });
    setStorage({});
    setFilledStorage([]);
    setStorageFillStatus('');
    setStep('counter');
    setItemNotes({});
    setOpenNotes([]);
    cups.clear();
    suggestions.restore({});
    setFieldErrors({});
  }

  /** Shows a newly loaded sheet around the numbers that staff typed. */
  function showSheet(current: CountSheet, shownDate: string | null) {
    const typedDate = typedFor ?? shownDate;
    if (current.businessDay.businessDate !== shownDate) {
      cups.forgetExpected();
      setStorageFillStatus('');
    }
    setTypedFor(
      typedDate === current.businessDay.businessDate ? null : typedDate,
    );
    setSheet(current);
    setStorage((typed) =>
      keepRightStorage(typed, current.items, packItems, filledStorage),
    );
    setCountDraft((typed) => withoutFilledCups(typed, current.items));
    setRecordingAnother(current.submittedCount !== null);
    setAgainAfter((after) => (mayCountAgain(current, after) ? after : null));
  }

  // Staff changed the sheet after a try that was in fact saved. Keep what they
  // typed, and say exactly what the next submit will do.
  async function continueAfterSavedTry(
    savedId: string | undefined,
    countedDate: string | null,
  ) {
    let current: CountSheet;
    try {
      current = await loadCountSheet(phase);
    } catch {
      setFieldErrors({
        lines:
          'An earlier try was saved, but it could not be loaded. Your latest changes were not saved. Submit again to load it.',
      });
      return;
    }
    saveId.renew();
    showSheet(current, countedDate);
    setFieldErrors({ lines: savedTryMessage(current, savedId, countedDate) });
  }

  // Nothing was saved. Show the count that is there now, and keep what staff
  // typed beside it until they decide.
  async function letStaffDecide(why: string, countedDate: string) {
    saveId.renew();
    let current: CountSheet;
    try {
      current = await loadCountSheet(phase);
    } catch {
      storeDraft();
      setFieldErrors({
        lines: `${why} The saved count could not be loaded. Your entries are still here. Submit again to load it.`,
      });
      return;
    }
    const decision = decideCountDraft(
      withLastChange(phase, toDraft(countedDate)),
      current,
    );
    const isOtherDay =
      decision.action === 'remove' && decision.expiredDate !== null;
    if (isOtherDay) {
      showOtherDay(current, countedDate);
      return;
    }
    if (decision.action === 'ask') {
      writeCountDraft(phase, decision.draft);
      clearForm(staff);
      setWaitingDraft(decision.draft);
      setRefusal(why);
    } else if (decision.action === 'remove') {
      resetDraft();
      setSavedMessage(
        `${current.submittedCount!.submittedByNameSnapshot} already saved the same numbers. You do not have to do anything.`,
      );
    } else {
      showSheet(current, countedDate);
      setFieldErrors({ lines: why });
      return;
    }
    setSheet(current);
    setRecordingAnother(false);
    goToTop();
  }

  // Nothing was saved. Show the sheet of the day that is open now, with what
  // staff typed, so that they decide whether it belongs to that day.
  async function continueOnOtherDay(
    refusal: string,
    countedDate: string | null,
  ) {
    // The refused save stays with its day. The next submit is a new one.
    saveId.renew();
    let current: CountSheet;
    try {
      current = await loadCountSheet(phase);
    } catch {
      storeDraft();
      setFieldErrors({
        lines: `This was not saved. ${refusal} That day could not be loaded. Your entries are still here. Submit again to load it.`,
      });
      return;
    }
    showOtherDay(current, countedDate);
  }

  function showOtherDay(current: CountSheet, countedDate: string | null) {
    showSheet(current, countedDate);
    setFieldErrors({
      lines: current.businessDay.isOpen
        ? `This was not saved. The open day is now ${formatDate(current.businessDay.businessDate!)}.`
        : 'This was not saved. The business day has closed.',
    });
  }

  function savedTryMessage(
    current: CountSheet,
    savedId: string | undefined,
    countedDate: string | null,
  ): string {
    if (!current.businessDay.isOpen) {
      return 'An earlier try was saved, but the business day has closed since then. Your latest changes were not saved.';
    }
    const newest = current.submittedCount;
    if (
      newest === null ||
      (newest.id !== savedId && current.businessDay.businessDate !== countedDate)
    ) {
      return `An earlier try was saved for an earlier business day. Your latest changes were not saved. Submit again only if these values are for the day that is open now${newest === null ? '' : `: they will correct the count that ${newest.submittedByNameSnapshot} already saved for it`}.`;
    }
    const sheetItems = new Map(current.items.map((item) => [item.id, item]));
    const itemLabel = (line: SubmittedStockCount['lines'][number]) => {
      const item = sheetItems.get(line.inventoryItemId);
      return item ? itemSelectLabel(item) : line.itemName;
    };
    const isLevelItem = (id: string) =>
      sheetItems.get(id)?.countMethod === CountMethod.LEVEL;
    const typed = new Set(lines.flatMap(answersOf));
    const message: string[] = [];
    if (newest.id === savedId) {
      message.push(
        'An earlier try was saved, without your latest changes. Submit again to correct it with the values shown here.',
      );
    } else {
      const values = newest.lines.flatMap((line) => {
        const id = line.inventoryItemId;
        const saved = [
          (typed.has(id) || typed.has(openKey(id))) &&
            counterLabel(line, sheetItems.get(id)),
          typed.has(`${id}:storage`) &&
            line.storageQuarters !== null &&
            storageLabel(line, sheetItems.get(id)),
        ].filter(Boolean);
        return saved.length > 0
          ? [`${itemLabel(line)}: ${saved.join(' and ')}`]
          : [];
      });
      message.push(
        `An earlier try was saved, without your latest changes. ${newest.submittedByNameSnapshot} saved a newer count after it${values.length > 0 ? ` (${values.join(', ')})` : ''}.`,
        'Submit again only if your values should replace those.',
      );
    }
    // An item left empty keeps its saved value, so a value that staff took out
    // after an earlier try would come back without a word.
    const cleared = newest.lines.flatMap((line) => {
      const isCleared = (answer: string) =>
        sentItemIds.current.has(answer) && !typed.has(answer);
      const id = line.inventoryItemId;
      return [
        ...(isCleared(id) ? [itemLabel(line)] : []),
        ...(isCleared(openKey(id)) ? [`${itemLabel(line)} (open one)`] : []),
        ...(isCleared(`${id}:storage`)
          ? [
              `${itemLabel(line)} (${isLevelItem(id) ? 'sealed' : 'storage'})`,
            ]
          : []),
      ];
    });
    if (cleared.length > 0) {
      message.push(
        `Enter the right count for ${cleared.join(', ')}: an empty item keeps its saved value.`,
      );
    }
    return message.join(' ');
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!sheet || isSubmitting) return;

    const nextErrors: CountFieldErrors = {};
    if (!submittedBy) {
      nextErrors.submittedBy = 'Choose the staff member submitting this count.';
    }
    if (lines.length === 0) {
      nextErrors.lines = 'Count at least one item before submitting.';
    } else {
      const wrong = findWrongAnswer(
        step === 'counter' ? ['counter', 'storage'] : ['storage', 'counter'],
        sheet.items,
        { counter: values, storage },
        corrected,
      );
      if (wrong) {
        nextErrors.answer = wrong;
        goTo(wrong.step, wrong.itemId);
      }
    }
    if (notes.trim().length > NOTES_MAX_LENGTH) {
      nextErrors.notes = `Notes must not exceed ${NOTES_MAX_LENGTH} characters.`;
    }
    if (
      Object.values(itemNotes).some(
        (note) => note.trim().length > NOTES_MAX_LENGTH,
      )
    ) {
      nextErrors.lines = `An item note must not exceed ${NOTES_MAX_LENGTH} characters.`;
    }
    setFieldErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) return;
    let gaps = cups.gapsWithoutReason;
    if (cups.isWaiting()) {
      setIsSubmitting(true);
      gaps = await cups.settle();
      setIsSubmitting(false);
    }
    if (
      missing.counter.length > 0 ||
      missing.storage.length > 0 ||
      gaps.length > 0
    ) {
      setConfirmingMissing(true);
      return;
    }
    void save();
  }

  async function save() {
    if (!sheet) return;
    setConfirmingMissing(false);
    const isRetry = saveId.pending() !== null;
    setIsSubmitting(true);
    try {
      // Any earlier try may be the one that was saved, so remember them all.
      if (saveId.pending() === null) sentItemIds.current = new Set();
      for (const answer of lines.flatMap(answersOf)) {
        sentItemIds.current.add(answer);
      }
      const clientGeneratedId = saveId.current();
      // Before it is sent: a page that reloads now can still retry it safely.
      storeDraft();
      const seenStockCountId =
        againAfter === null ? (sheet.submittedCount?.id ?? null) : undefined;
      const send = (
        sent: SubmitStockCountLineInput[],
        seen: string | null | undefined,
      ) =>
        submitStockCount({
          clientGeneratedId,
          businessDate: sheet.businessDay.businessDate ?? undefined,
          phase,
          submittedByStaffMemberId: submittedBy,
          shiftLeadStaffMemberId: shiftLead || null,
          notes: notes.trim() || null,
          // "Record another count" corrects the count that was on screen, so the
          // back office can label it a correction rather than a second count.
          correctsStockCountId: corrected?.id ?? null,
          reopeningId: againAfter ?? undefined,
          seenStockCountId: seen,
          lines: sent,
        });
      const submitted = await send(lines, seenStockCountId).catch(
        (error: unknown) => {
          // An older server gets the count without what it does not know yet.
          // The count matters more.
          const unknown = unknownFields(error);
          const dropsSeen = unknown.includes('seenStockCountId');
          const dropsResponses = unknown.includes('suggestionResponse');
          const dropsReasons =
            unknown.some(
              (field) =>
                field !== 'seenStockCountId' && field !== 'suggestionResponse',
            ) &&
            lines.some((line) => line.gapReason !== undefined) &&
            countLines.length > 0;
          if (!dropsSeen && !dropsReasons && !dropsResponses) throw error;
          const kept = dropsReasons ? answeredLines : lines;
          return send(
            dropsResponses
              ? kept.map((line) => ({ ...line, suggestionResponse: undefined }))
              : kept,
            dropsSeen ? undefined : seenStockCountId,
          );
        },
      );
      setSavedMessage(cups.savedMessage(submitted, lines));
      setSheet({
        ...sheet,
        submittedCount: submitted,
        countAgain: againAfter === null ? sheet.countAgain : null,
      });
      setRecordingAnother(false);
      setJustSaved(true);
      resetDraft();
    } catch (error) {
      if (isAlreadySaved(error)) {
        await continueAfterSavedTry(
          error.savedId,
          sheet.businessDay.businessDate,
        );
        return;
      }
      if (isOtherDayOpen(error)) {
        await continueOnOtherDay(
          error.message,
          sheet.businessDay.businessDate,
        );
        return;
      }
      if (isNewCountRefused(error)) {
        await letStaffDecide(error.message, sheet.businessDay.businessDate!);
        return;
      }
      if (isRefused(error) && !isRetry) {
        saveId.renew();
        storeDraft();
      }
      if (isServerOlder(error)) {
        setFieldErrors({
          lines:
            'The system is being updated. Your count is kept. Try again soon.',
        });
        return;
      }
      setFieldErrors(
        countServerErrors(
          errorMessages(
            error,
            'We could not confirm that the count was saved. Your entries are still here. Submit again: it will not be saved twice.',
          ),
        ),
      );
    } finally {
      setIsSubmitting(false);
    }
  }

  if (loading) {
    return (
      <main id="staff-main" className="staff-inventory-workspace">
        <LoadingState />
      </main>
    );
  }
  if (loadError || !sheet) {
    return (
      <main id="staff-main" className="staff-inventory-workspace">
        <StaffPageHeading title={pageName} description="Record the physical stock on hand." />
        <LoadError
          message={loadError}
          retry={() => setLoadVersion((version) => version + 1)}
        />
      </main>
    );
  }

  const submitted = !recordingAnother ? sheet.submittedCount : null;
  const countName = phase === 'open' ? 'opening' : 'closing';
  // An older server does not send the time.
  const countTime = corrected?.cutOffAt
    ? formatDateTime(corrected.cutOffAt)
    : null;
  const countedByStaff = sheet.items.filter(({ reconciled }) => reconciled);
  const isEmptyOpening = phase === 'open' && sheet.items.length === 0;
  // Without a saved count to go back to, deleting means an empty form.
  const startsAgain = sheet.submittedCount === null;
  const askToDelete = () => {
    returnFocusRef.current = null;
    setConfirmingDelete(true);
  };
  const goBackToSavedCount = () => {
    setRecordingAnother(false);
    resetDraft();
    goToTop();
  };
  /** A correction, or a new count after this reopening. */
  const startAnotherCount = (reopeningId: string | null) => {
    resetDraft();
    setJustSaved(false);
    setSavedMessage('');
    setRecordingAnother(true);
    setAgainAfter(reopeningId);
    // What the count is for stands above the first item.
    goToTop();
  };
  const startAgainButton = (
    <div className="staff-count-draft-actions">
      <Button disabled={isSubmitting} onClick={askToDelete}>
        {startsAgain ? 'Start again' : 'Delete unfinished count'}
      </Button>
    </div>
  );
  // The other messages have their own way back.
  const backToSavedCount = resumedAt === null && typedFor === null && (
    <div className="staff-count-draft-actions">
      <Button
        disabled={isSubmitting}
        onClick={hasEntries() ? askToDelete : goBackToSavedCount}
      >
        Back to the saved count
      </Button>
    </div>
  );
  const laterDay = sheet.countAgain?.laterBusinessDate ?? null;
  const isWaitingNewCount = (waitingDraft?.reopeningId ?? null) !== null;
  const isForClosedReopening =
    waitingDraft !== null &&
    isFromEarlierReopening(sheet, waitingDraft.reopeningId);
  const isAfterLaterDay = isWaitingNewCount && laterDay !== null;
  const waitsForNewerCount = !isForClosedReopening && !isAfterLaterDay;
  // A correction is already for the time below, unless a new count came since.
  const isForOtherTime =
    waitingDraft !== null &&
    (waitingDraft.correctsStockCountId === null ||
      waitingDraft.correctsCutOffAt !==
        (sheet.submittedCount?.cutOffAt ?? null));
  const useWaitingDraft = (
    <Button onClick={() => continueWaitingDraft(waitingDraft!, sheet)}>
      Use unfinished count
    </Button>
  );
  const deleteWaitingDraft = (
    <Button onClick={askToDelete}>Delete unfinished count</Button>
  );
  const answerError = (answerStep: CountStep, itemId: string) => {
    const wrong = fieldErrors.answer;
    return wrong && wrong.step === answerStep && wrong.itemId === itemId
      ? wrong.message
      : null;
  };
  const goToGap = (item: CountSheetItem) => {
    cups.openReasons(item);
    const target = cups.otherWithoutWords.includes(item)
      ? cupGapWordsId
      : cupGapReasonsId;
    goTo(step, item.id, target(phase, item.id));
  };
  const otherStep: CountStep = step === 'counter' ? 'storage' : 'counter';
  const hasLevelItems = sheet.items.some(
    ({ countMethod }) => countMethod === CountMethod.LEVEL,
  );
  const asksLevel =
    hasLevelItems || sheet.items.some(({ openOneMeasured }) => openOneMeasured);

  const goesOnToStorage = step === 'counter' && missing.storage.length > 0;
  const noteHintId = `${phase}-note-hint`;
  const submitHintId = `${phase}-submit-hint`;
  const submitHints = [
    !submittedBy && 'Choose Submitted by to enable submission.',
    submittedBy &&
      lines.length === 0 &&
      NOTHING_COUNTED,
    !canStoreDraft && 'Submit this count before you leave this page.',
  ].filter(Boolean);

  return (
    <main id="staff-main" className="staff-inventory-workspace">
      <section
        className="staff-inventory-screen"
        aria-labelledby={`${phase}-title`}
        ref={screenRef}
        tabIndex={-1}
      >
        <StaffPageHeading
          headingId={`${phase}-title`}
          title={pageName}
          description={
            phase === 'open'
              ? 'Count the critical items, cups and lids before service begins.'
              : 'Record the physical count for every active stock item.'
          }
        />
        {expiredDate && (
          <p className="staff-inventory-message" role="status">
            This device had an unfinished {countName} count for{' '}
            {formatDate(expiredDate)}. That day is no longer open, so
            the unfinished count was removed.
          </p>
        )}
        {!sheet.businessDay.isOpen ? (
          <>
            {fieldErrors.lines && (
              <p className="staff-inventory-message" role="alert">
                {fieldErrors.lines}
              </p>
            )}
            <NoOpenDay>
              {canCheckDay && (
                <>
                  {checkedAt !== null && (
                    <p className="staff-inventory-checked" role="status">
                      Checked at {readTime(checkedAt)}.
                    </p>
                  )}
                  <Button busy={checking} onClick={() => void checkDay.current?.()}>
                    Check again
                  </Button>
                </>
              )}
            </NoOpenDay>
          </>
        ) : isEmptyOpening ? (
          <div className="staff-inventory-blocking" role="status">
            <p>No active critical items, cups or lids to count.</p>
          </div>
        ) : submitted ? (
          <>
            {waitingDraft && (
              <div className="staff-inventory-message staff-count-draft staff-count-decision">
                {isAfterLaterDay ? (
                  // Also after a reload, when the refusal is gone.
                  <p role="alert">
                    <strong>
                      {formatDate(laterDay)} was already opened, so what is
                      there now is not the stock of{' '}
                      {formatDate(waitingDraft.businessDate)}.
                      {waitingDraft.saveId === null &&
                        ' This count was not saved.'}
                    </strong>
                  </p>
                ) : (
                  refusal && (
                    <p role="alert">
                      <strong>
                        {isForClosedReopening
                          ? 'This count was not saved.'
                          : refusal}
                      </strong>
                    </p>
                  )
                )}
                <p>
                  {submitted.submittedByNameSnapshot} saved the {countName}{' '}
                  count below on {formatDateTime(submitted.recordedAt)}.{' '}
                  {refusal && waitsForNewerCount
                    ? 'Your numbers are still on this device as an unfinished count'
                    : `This device also has an unfinished ${countName} count`}
                  , last changed {formatDateTime(waitingDraft.changedAt)}.
                </p>
                {waitingDraft.saveId !== null && (
                  <p>
                    The unfinished count was submitted from this device, but we
                    could not confirm it. It may already be saved.
                  </p>
                )}
                {isForClosedReopening ? (
                  <p>
                    The day was closed and opened again since. Count the items
                    again if something was sold, delivered or thrown away since.
                    If you use the unfinished count, it is a new count. The
                    saved count stays as it is.
                  </p>
                ) : isAfterLaterDay ? (
                  <p>
                    You counted later, so your numbers are probably not right
                    for {formatDateTime(submitted.cutOffAt)}. Delete the
                    unfinished count. Use it only if you know that it shows what
                    was there at {formatDateTime(submitted.cutOffAt)}: its
                    values then replace the saved ones.
                  </p>
                ) : (
                  <>
                    <p>
                      To use your numbers, tap Use unfinished count, check them
                      and submit. They then replace the saved ones.
                      {isForOtherTime &&
                        ` Do this only if they are right for ${formatDateTime(submitted.cutOffAt)}, the time of the count below.`}{' '}
                      Nothing is saved until you submit.
                    </p>
                    <p>
                      To keep the count below, tap Delete unfinished count. This
                      removes only your numbers from this device.
                    </p>
                  </>
                )}
                {!waitsForNewerCount && (
                  <p>
                    Use unfinished count opens your numbers first. Nothing is
                    saved until you submit.
                  </p>
                )}
                <div className="staff-count-draft-actions">
                  {isAfterLaterDay ? (
                    <>
                      {deleteWaitingDraft}
                      {useWaitingDraft}
                    </>
                  ) : (
                    <>
                      {useWaitingDraft}
                      {deleteWaitingDraft}
                    </>
                  )}
                </div>
              </div>
            )}
            <ReadOnlyCount
              sheet={sheet}
              submitted={submitted}
              justSaved={justSaved}
              savedMessage={savedMessage}
              onRecordAnother={
                waitingDraft ? undefined : () => startAnotherCount(null)
              }
              onCountAgain={() =>
                startAnotherCount(sheet.countAgain!.reopeningId)
              }
            />
          </>
        ) : (
          <form
            className="staff-inventory-panel"
            noValidate
            onSubmit={handleSubmit}
            onMouseDownCapture={cups.ignoreQuickTap('form')}
            onClickCapture={cups.ignoreQuickTap('form')}
          >
            {resumedAt && (
              <div className="staff-inventory-message staff-count-draft">
                <p role="status">
                  This device has an unfinished {countName} count, last changed{' '}
                  {formatDateTime(resumedAt)}. Check the values before you
                  submit.
                </p>
                {typedFor === null && startAgainButton}
              </div>
            )}
            {!canStoreDraft && (
              <p className="staff-inventory-message error" role="alert">
                This device cannot keep an unfinished count. Submit it before
                you leave or reload this page.
              </p>
            )}
            {againAfter !== null && (
              <div className="staff-inventory-message staff-count-draft">
                <p>
                  This is a new count. Count everything that is there now, at
                  the counter and in storage. The earlier closing count stays as
                  it is.
                </p>
                <p>{COUNT_LAST}</p>
                {backToSavedCount}
              </div>
            )}
            {corrected && (
              <div className="staff-inventory-message staff-count-draft">
                <p>
                  This corrects the latest {countName} count. The values you
                  enter replace the saved ones. Items you leave empty keep their
                  saved count.{' '}
                  <span>
                    Enter what was there at{' '}
                    {countTime ?? 'the time of that count'}, not what is there
                    now.
                  </span>
                </p>
                {backToSavedCount}
              </div>
            )}
            <div className="staff-count-start">
              <div className="staff-count-selectors">
                <Field
                  label="Submitted by"
                  htmlFor={`${phase}-submitted-by`}
                  error={fieldErrors.submittedBy}
                >
                  <select
                    id={`${phase}-submitted-by`}
                    required
                    value={submittedBy}
                    aria-invalid={Boolean(fieldErrors.submittedBy)}
                    aria-describedby={
                      fieldErrors.submittedBy
                        ? `${phase}-submitted-by-error`
                        : undefined
                    }
                    disabled={isSubmitting}
                    onChange={(event) => {
                      setSubmittedBy(event.target.value);
                      setFieldErrors((current) => ({
                        ...current,
                        submittedBy: undefined,
                      }));
                    }}
                  >
                    <option value="">Select active staff</option>
                    {staff.map((person) => (
                      <option key={person.id} value={person.id}>
                        {person.displayName}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field
                  label="Shift lead"
                  htmlFor={`${phase}-shift-lead`}
                  optional
                  error={fieldErrors.shiftLead}
                >
                  <select
                    id={`${phase}-shift-lead`}
                    value={shiftLead}
                    aria-invalid={Boolean(fieldErrors.shiftLead)}
                    aria-describedby={
                      fieldErrors.shiftLead
                        ? `${phase}-shift-lead-error`
                        : undefined
                    }
                    disabled={isSubmitting}
                    onChange={(event) => {
                      setShiftLead(event.target.value);
                      setFieldErrors((current) => ({
                        ...current,
                        shiftLead: undefined,
                      }));
                    }}
                  >
                    <option value="">None</option>
                    {staff.map((person) => (
                      <option key={person.id} value={person.id}>
                        {person.displayName}
                      </option>
                    ))}
                  </select>
                </Field>
              </div>
              {step === 'counter' && asksLevel && (
                <LevelViewSwitch value={levelView} onChange={setLevelView} />
              )}
              {step === 'counter' &&
                phase === 'open' &&
                (lastClosingCount ? (
                  <FillBanner
                    title="Fill from the last closing count"
                    action="Fill counter except cups and lids"
                    status={fillStatus}
                    disabled={isSubmitting}
                    onFill={fillAllFromLastClosing}
                  >
                    <span>
                      Closing count for{' '}
                      {formatDate(lastClosingCount.businessDate)}, submitted
                      by {lastClosingCount.submittedByNameSnapshot}.
                    </span>
                    {recordingAnother && (
                      <span>
                        Filling still uses the last closing count, not that
                        opening count.
                      </span>
                    )}
                    <FillRules countedByStaff={countedByStaff} />
                  </FillBanner>
                ) : (
                  <p className="staff-inventory-message staff-fill-no-source">
                    No previous closing count. There is nothing to fill from yet, so
                    enter this opening count by hand.
                  </p>
                ))}
            </div>
            <p className="sr-only" aria-live="polite">
              {cups.announcement}
            </p>
            <CountStepBar
              step={step}
              missing={missing}
              reasonsLeft={cups.gapsWithoutReason.length}
              disabled={isSubmitting}
              onStep={(value) => goTo(value, null)}
              onNext={() =>
                goToNext(
                  missing,
                  undefined,
                  undefined,
                  cups.gapsWithoutReason,
                  goToGap,
                )
              }
            >
              <Button
                // One strong button at a time: first the way to the storage.
                kind={goesOnToStorage ? 'secondary' : 'primary'}
                type="submit"
                aria-describedby={
                  submitHints.length > 0 ? submitHintId : undefined
                }
                disabled={!canSubmit}
                busy={isSubmitting}
              >
                {isSubmitting
                  ? 'Submitting count…'
                  : `Submit ${phase === 'open' ? 'opening' : 'closing'} count`}
              </Button>
            </CountStepBar>
            <p className="sr-only" id={noteHintId}>
              Count the item first.
            </p>
            <div className="staff-count-list-head">
              <div>
                <CountListTop
                  topRef={listTopRef}
                  note={cups.listNote}
                  disabled={isSubmitting}
                  onAskAgain={cups.askAgain}
                >
                  {step === 'counter'
                    ? 'Count what is at the counter.'
                    : 'Count what is in storage.'}
                  {hasLevelItems &&
                    (step === 'counter'
                      ? ' If an item has levels, choose how full the open one is.'
                      : ' If a row says "sealed", add sealed ones at the counter.')}
                </CountListTop>
                {step === 'counter' && suggestions.canHaveOne && (
                  <SuggestionHelp isShown={suggestions.hasAny} />
                )}
                {/* Empty, it keeps its room, so that the list does not move. */}
                <p
                  className="staff-count-submit-hint"
                  id={submitHintId}
                  data-room={NOTHING_COUNTED}
                >
                  {submitHints.join(' ')}
                </p>
              </div>
              <CountHelp
                step={step}
                hasSuggestions={suggestions.canHaveOne}
                disabled={isSubmitting}
              />
            </div>
            {step === 'storage' &&
              phase === 'open' &&
              withoutSavedStorage.length > 0 &&
              (storageToFill.length > 0 ? (
                <FillBanner
                  title="Fill from the last count"
                  action="Fill storage except cups and lids"
                  status={storageFillStatus}
                  disabled={isSubmitting}
                  onFill={fillStorageFromLastCount}
                  advice={
                    <span>
                      Filled numbers are from{' '}
                      {formatDayAndMonth(lastClosingCount!.businessDate)} or later.
                      Change one if stock came in or went out since.
                    </span>
                  }
                >
                  <FillRules countedByStaff={countedByStaff}>
                    {storageToCount.length > 0 && (
                      <span>
                        Count these too: {itemNames(storageToCount, lastCounted)}.
                      </span>
                    )}
                    {withoutSavedStorage.length < notCompared.length && (
                      <span>Items with a saved storage count keep it.</span>
                    )}
                  </FillRules>
                </FillBanner>
              ) : (
                <p className="staff-inventory-message staff-fill-no-source">
                  No recent count to fill from, so count the storage by hand.
                </p>
              ))}
            <div
              className="staff-count-groups"
              onMouseDownCapture={cups.ignoreQuickTap('list')}
              onClickCapture={cups.ignoreQuickTap('list')}
              onClick={chooseWithoutScroll}
            >
              <CountColumns
                phase={phase}
                items={sheet.items}
                renderItem={(item) => {
                  const filled = fillState[item.id] === 'filled';
                  const fillable = isFillable(item.id);
                  const indicatorId = `${phase}-${item.id}-filled`;
                  const savedLine = correctedLines.get(item.id);
                  // At the counter, storage cannot change. So the line is
                  // either there from the start of the step or not at all.
                  const hasLine =
                    cups.isCompared(item) &&
                    (step === 'storage' || !missing.storage.includes(item));
                  const cupGap = hasLine && (
                    <CupGap
                      phase={phase}
                      item={item}
                      check={cups.checkOf(item)}
                      listNote={cups.listNote}
                      disabled={isSubmitting}
                      onAnswer={(answer) => cups.answer(item, answer)}
                      onShowReasons={(shows) => cups.showReasons(item, shows)}
                      onChosen={() => cups.closeAfterChoice(item)}
                    />
                  );
                  if (step === 'storage') {
                    return (
                      <div
                        className="staff-count-row"
                        key={item.id}
                        onKeyDown={(event) =>
                          goOnWithReturn(event, missing, item.id)
                        }
                        {...cups.rowEvents(item)}
                      >
                        <CountItemIdentity item={item} />
                        <StorageControl
                          phase={phase}
                          item={item}
                          value={storage[item.id] ?? ''}
                          isFilled={filledStorage.includes(item.id)}
                          savedLine={savedLine}
                          error={answerError('storage', item.id)}
                          disabled={isSubmitting}
                          onChange={(value) => {
                            setFilledStorage((current) =>
                              current.filter((id) => id !== item.id),
                            );
                            setStorage((current) => ({
                              ...current,
                              [item.id]: value,
                            }));
                            setFieldErrors((current) => ({
                              ...current,
                              lines: undefined,
                              answer: undefined,
                            }));
                          }}
                        />
                        {cupGap}
                      </div>
                    );
                  }
                  const wrongCounter = answerError('counter', item.id);
                  const hasNote = openNotes.includes(item.id);
                  const suggested = suggestions.onRow(item);
                  const suggestedLevel =
                    suggested && 'suggestion' in suggested
                      ? suggested.suggestion.level
                      : null;
                  const saved = savedLine &&
                    counterLabel(savedLine, item) !== '' && (
                      <p className="staff-storage-last">
                        Saved: <SavedCounter line={savedLine} item={item} />
                      </p>
                    );
                  return (
                    <div
                      className="staff-count-row"
                      key={item.id}
                      onKeyDown={(event) =>
                        goOnWithReturn(event, missing, item.id)
                      }
                      {...cups.rowEvents(item)}
                    >
                      <CountItemIdentity item={item} />
                      <CountAnswer
                        phase={phase}
                        step="counter"
                        itemId={item.id}
                        error={wrongCounter}
                      >
                        {suggested && (
                          <SuggestionText item={item} row={suggested} />
                        )}
                        {item.countMethod === CountMethod.QUANTITY ? (
                          <div className="staff-count-amount">
                            <Field
                              label={`Quantity for ${itemSelectLabel(item)}`}
                              htmlFor={`${phase}-${item.id}`}
                            >
                              <input
                                className="staff-quantity-input"
                                id={`${phase}-${item.id}`}
                                type="number"
                                inputMode="numeric"
                                enterKeyHint="next"
                                min="0"
                                step="1"
                                value={values[item.id] ?? ''}
                                disabled={isSubmitting}
                                aria-invalid={wrongCounter !== null}
                                aria-describedby={
                                  wrongCounter !== null
                                    ? answerErrorId(phase, 'counter', item.id)
                                    : filled
                                      ? indicatorId
                                      : suggested
                                        ? suggestionId(item.id)
                                        : undefined
                                }
                                onChange={(event) => {
                                  const next =
                                    Number(event.target.value) < 0
                                      ? '0'
                                      : event.target.value;
                                  changeCountValue(item, next);
                                  // Clearing the count clears its note too. Otherwise
                                  // the note field disables while still showing text
                                  // that the submit would silently drop, because an
                                  // uncounted item produces no line to carry it.
                                  if (next === '') {
                                    setItemNotes((current) => {
                                      if (!(item.id in current)) return current;
                                      const rest = { ...current };
                                      delete rest[item.id];
                                      return rest;
                                    });
                                  }
                                  setFieldErrors((current) => ({
                                    ...current,
                                    lines: undefined,
                                    answer: undefined,
                                  }));
                                }}
                              />
                            </Field>
                            <div className="staff-count-words">
                              <span>
                                {item.openOneMeasured
                                  ? `full ${unitWord(item.unit)} at the counter`
                                  : 'at the counter'}
                              </span>
                              {saved}
                            </div>
                          </div>
                        ) : (
                          <fieldset
                            className="staff-level-fieldset"
                            aria-describedby={
                              filled
                                ? indicatorId
                                : suggested
                                  ? suggestionId(item.id)
                                  : undefined
                            }
                          >
                            <legend className="sr-only">
                              Level for {itemSelectLabel(item)}
                            </legend>
                            <LevelChoice
                              idPrefix={`${phase}-${item.id}`}
                              view={levelView}
                              value={values[item.id]}
                              suggested={suggestedLevel}
                              disabled={isSubmitting}
                              onChange={(level) => {
                                changeCountValue(item, level);
                                setFieldErrors((current) => ({
                                  ...current,
                                  lines: undefined,
                                  answer: undefined,
                                }));
                              }}
                            />
                            {saved}
                          </fieldset>
                        )}
                        <div className="staff-count-actions">
                          {suggested && (
                            <AcceptSuggestion
                              item={item}
                              row={suggested}
                              disabled={isSubmitting}
                              onAccept={(stock) => acceptSuggestion(item, stock)}
                            />
                          )}
                          {filled && (
                            <span className="staff-fill-indicator" id={indicatorId}>
                              From last closing
                              <span className="sr-only">
                                {' '}— from the closing count of{' '}
                                {formatDate(lastClosingCount!.businessDate)}
                              </span>
                            </span>
                          )}
                          {fillable && (
                            <button
                              type="button"
                              className="staff-inventory-button secondary staff-count-fill"
                              aria-label={`Fill ${itemSelectLabel(item)} from last closing count`}
                              disabled={isSubmitting}
                              onClick={() => fillItemFromLastClosing(item)}
                            >
                              Fill from last closing
                            </button>
                          )}
                          {!hasNote && (
                            <Button
                              aria-label={`Add a note for ${itemSelectLabel(item)}`}
                              // As the note itself: see below.
                              disabled={isSubmitting || !values[item.id]}
                              aria-describedby={
                                values[item.id] ? undefined : noteHintId
                              }
                              onClick={() => {
                                flushSync(() =>
                                  setOpenNotes((current) => [...current, item.id]),
                                );
                                document
                                  .getElementById(`${phase}-${item.id}-note`)
                                  ?.focus();
                              }}
                            >
                              Note
                            </Button>
                          )}
                        </div>
                        {item.countMethod === CountMethod.QUANTITY &&
                          item.openOneMeasured && (
                            <OpenOneControl
                              phase={phase}
                              itemId={item.id}
                              name={itemSelectLabel(item)}
                              unit={item.unit}
                              value={values[openKey(item.id)]}
                              suggested={suggestedLevel}
                              disabled={isSubmitting}
                              onChange={(level) => {
                                changeOpenLevel(item, level);
                                setFieldErrors((current) => ({
                                  ...current,
                                  lines: undefined,
                                  answer: undefined,
                                }));
                              }}
                            />
                          )}
                      </CountAnswer>
                      {hasNote && (
                        <Field
                          label={`Note for ${itemSelectLabel(item)}`}
                          htmlFor={`${phase}-${item.id}-note`}
                          optional
                        >
                          <input
                            className="staff-item-note-input"
                            id={`${phase}-${item.id}-note`}
                            type="text"
                            value={itemNotes[item.id] ?? ''}
                            maxLength={NOTES_MAX_LENGTH}
                            placeholder="e.g. 3 lids cracked"
                            // A note needs a line to attach to, and an uncounted item
                            // produces no line. Disabling until the item is counted
                            // makes that visible instead of silently dropping it.
                            disabled={
                              isSubmitting ||
                              values[item.id] === undefined ||
                              values[item.id] === ''
                            }
                            onChange={(event) => {
                              setItemNotes((current) => ({
                                ...current,
                                [item.id]: event.target.value,
                              }));
                              setFieldErrors((current) => ({
                                ...current,
                                lines: undefined,
                                answer: undefined,
                              }));
                            }}
                          />
                        </Field>
                      )}
                      {cupGap}
                    </div>
                  );
                }}
              />
            </div>
            {step === 'counter' && (
              <Button
                className="staff-count-next-step"
                kind={goesOnToStorage ? 'primary' : 'secondary'}
                disabled={isSubmitting}
                onClick={() => goTo('storage', missing.storage[0]?.id ?? null)}
              >
                Go to 2. Storage
              </Button>
            )}
            {fieldErrors.lines && (
              <p
                className="staff-inventory-message error"
                id={`${phase}-lines-error`}
                role="alert"
              >
                {fieldErrors.lines}
              </p>
            )}
            {typedFor && (
              <div className="staff-inventory-message error staff-count-draft">
                <p>
                  These numbers were typed for {formatDate(typedFor)}. Check
                  that they are right for{' '}
                  {formatDate(sheet.businessDay.businessDate!)} before
                  you submit.
                  {corrected &&
                    ` They will correct the count that ${corrected.submittedByNameSnapshot} already saved.`}
                </p>
                {startAgainButton}
              </div>
            )}
            <Field
              label="Notes"
              htmlFor={`${phase}-notes`}
              optional
              error={fieldErrors.notes}
            >
              <textarea
                id={`${phase}-notes`}
                className="staff-count-notes"
                value={notes}
                rows={3}
                maxLength={NOTES_MAX_LENGTH}
                placeholder={
                  phase === 'open'
                    ? 'Anything worth recording about this opening count'
                    : 'Anything worth recording about this closing count'
                }
                aria-invalid={Boolean(fieldErrors.notes)}
                aria-describedby={
                  fieldErrors.notes
                    ? `${phase}-notes-error`
                    : `${phase}-notes-hint`
                }
                disabled={isSubmitting}
                onChange={(event) => {
                  setNotes(event.target.value);
                  setFieldErrors((current) => ({
                    ...current,
                    notes: undefined,
                  }));
                }}
              />
              <p className="staff-count-notes-hint" id={`${phase}-notes-hint`}>
                {`${notes.trim().length} of ${NOTES_MAX_LENGTH} characters. A submitted note cannot be edited. Record a new count to correct it.`}
              </p>
            </Field>
          </form>
        )}
      </section>
      {confirmingMissing && (
        <MissingAnswersDialog
          missing={missing}
          gapsWithoutReason={cups.gapsWithoutReason}
          otherWithoutWords={cups.otherWithoutWords}
          countedAt={countTime}
          onGoBack={() => {
            setConfirmingMissing(false);
            if (missing.counter.length === 0 && missing.storage.length === 0) {
              const withoutWords = cups.otherWithoutWords;
              const item =
                cups.gapsWithoutReason.find(
                  (gap) => !withoutWords.includes(gap),
                ) ?? withoutWords[0]!;
              goToGap(item);
              return;
            }
            const place = missing[step].length > 0 ? step : otherStep;
            goToMissing(missing, place, missing[place][0]!);
          }}
          onClose={() => setConfirmingMissing(false)}
          onSubmit={() => void save()}
        />
      )}
      {confirmingDelete && (
        <Dialog
          role="alertdialog"
          title={
            startsAgain
              ? 'Delete these values and start again?'
              : 'Delete the unfinished count?'
          }
          description="These values are removed from this device. Counts that are already saved do not change."
          returnFocusRef={returnFocusRef}
          onClose={() => setConfirmingDelete(false)}
          actions={
            <>
              <Button onClick={() => setConfirmingDelete(false)}>
                Keep it
              </Button>
              <Button kind="danger" onClick={deleteDraft}>
                {startsAgain
                  ? 'Delete and start again'
                  : 'Delete unfinished count'}
              </Button>
            </>
          }
        />
      )}
    </main>
  );
}

export function OpeningCountPage() {
  return <CountSheetPage phase="open" />;
}

export function ClosingCountPage() {
  return <CountSheetPage phase="close" />;
}

// App.tsx loads all staff inventory pages from this file.
export { RestockStatusPage } from './RestockPage';

interface MovementDraft {
  itemId: string;
  type: MovementType;
  /** Packs when `byPack`, else one by one. */
  quantity: string;
  byPack: boolean;
  recordedBy: string;
  reason: string;
}

const EMPTY_MOVEMENT_DRAFT: MovementDraft = {
  itemId: '',
  type: MovementType.DELIVERY,
  quantity: '',
  byPack: false,
  recordedBy: '',
  reason: '',
};

/** What happened, and what to do when the entry is still in the list. */
const CORRECTION_MESSAGES: Record<CorrectionOutcome, [string, string]> = {
  saved: [
    'Correction saved.',
    'The new entry is used. The old entry stays in the list, but it is not used.',
  ],
  alreadySaved: [
    'Your first correction was saved. Your later changes were not saved.',
    'Check the list below.',
  ],
  alreadyCorrected: [
    'Your correction was not saved. Someone already corrected this entry.',
    'Check the list below. If the new entry is wrong, fix that one.',
  ],
  dayClosed: [
    'Your correction was not saved. The business day of this entry is closed, so the entry cannot be changed.',
    '',
  ],
  unconfirmed: [
    'We do not know if your correction was saved.',
    'Look for it in the list below.',
  ],
};

interface CorrectionResult {
  saved: boolean;
  message: string;
}

/** `current` is null when the list could not be loaded again. */
function correctionResult(
  outcome: CorrectionOutcome,
  current: StockMovementList | null,
  movementId: string,
): CorrectionResult {
  const [result, nextStep] = CORRECTION_MESSAGES[outcome];
  let ending = nextStep;
  if (current === null) {
    ending =
      'The list could not be loaded again, so it may be out of date. Reload this page.';
  } else if (!current.movements.some(({ id }) => id === movementId)) {
    ending =
      outcome === 'dayClosed'
        ? ''
        : 'The business day of this entry is closed now, so it is not on this page.';
    if (outcome === 'unconfirmed') ending += ' Tell the shift lead.';
  }
  return {
    saved: outcome === 'saved',
    message: [result, ending].filter(Boolean).join(' '),
  };
}

function CorrectionMessage({ result }: { result: CorrectionResult | null }) {
  if (result === null) return null;
  return (
    <p
      className={`staff-inventory-message ${result.saved ? 'success' : 'error'}`}
      role={result.saved ? 'status' : 'alert'}
    >
      {result.message}
    </p>
  );
}

function ListIsOld({ children }: { children: ReactNode }) {
  return (
    <div className="staff-inventory-message error" role="alert">
      <p>The list could not be loaded again, so it may be out of date.</p>
      {children}
    </div>
  );
}

const MOVEMENTS_DESCRIPTION =
  'Record what arrived or was thrown away. Restock shows what to bring to the counter or buy. It changes when an item is counted again, not after a delivery.';

export function StockMovementsPage() {
  useDocumentTitle('Deliveries & wastage');
  const [data, setData] = useState<StockMovementList | null>(null);
  const [items, setItems] = useState<CountSheetItem[]>([]);
  const [staff, setStaff] = useState<InventoryStaffOption[]>([]);
  const [draft, setDraft] = useState<MovementDraft>(EMPTY_MOVEMENT_DRAFT);
  /** What was typed for the item is not a choice yet. */
  const [itemText, setItemText] = useState<UnfinishedText>(null);
  const saveId = useSaveId();
  const typedFor = useTypedForDay(data?.businessDay.businessDate ?? null);
  /** An answer is used only when no later one was asked for. */
  const latestLoad = useRef(0);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const isLoaded = useRef(false);
  const inUse = useRef(false);
  const [checking, setChecking] = useState(false);
  const [checkedAt, setCheckedAt] = useState<number | null>(null);
  /** The last read failed, and the list before it is still here. */
  const [listIsOld, setListIsOld] = useState(false);
  const [formError, setFormError] = useState('');
  const [notice, setNotice] = useState('');
  const [notSaved, setNotSaved] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [repeats, setRepeats] = useState<StockMovementListItem[] | null>(null);
  // Set while an earlier try may have been saved without an answer.
  const unconfirmed = useRef(false);
  const [correcting, setCorrecting] = useState<StockMovementListItem | null>(
    null,
  );
  const [correction, setCorrection] = useState<CorrectionResult | null>(null);
  const screenRef = useRef<HTMLElement>(null);
  const listHeadingRef = useRef<HTMLHeadingElement>(null);
  // Only after a save: the button that opened the window is then gone.
  const returnFocusRef = useRef<HTMLElement>(null);
  const recordButtonRef = useRef<HTMLButtonElement>(null);
  const itemRef = useRef<HTMLInputElement>(null);
  const messageRef = useRef<HTMLDivElement>(null);
  const signedInStaffMemberId = useSignedInStaffMemberId();

  // On a phone it can be under the menu or off the screen.
  useEffect(() => {
    if (formError || notice || notSaved) {
      messageRef.current?.scrollIntoView?.({ block: 'nearest' });
    }
  }, [formError, notice, notSaved, repeats]);

  const isInUse =
    isSubmitting ||
    repeats !== null ||
    correcting !== null ||
    itemText !== null ||
    [draft.itemId, draft.quantity, draft.recordedBy, draft.reason].some(
      (value) => value !== '',
    );
  useEffect(() => {
    inUse.current = isInUse;
  }, [isInUse]);

  /**
   * The items too, because the server sends none while no day is open. Null
   * when a later answer is asked for, or when `isUnwanted` says so by then.
   */
  const loadAll = useCallback(async (
    isUnwanted: () => boolean = () => false,
  ): Promise<StockMovementList | null> => {
    const load = ++latestLoad.current;
    const isLate = () => load !== latestLoad.current || isUnwanted();
    try {
      const [nextData, sheet, nextStaff] = await Promise.all([
        listStockMovements(),
        getClosingCountSheet(),
        listActiveInventoryStaff(),
      ]);
      if (isLate()) return null;
      // The day opened or closed between the two answers, so there are no items yet.
      if (nextData.businessDay.isOpen && !sheet.businessDay.isOpen) {
        throw new Error('The count sheet is of a closed day.');
      }
      isLoaded.current = true;
      setData(nextData);
      setItems([...sheet.items].sort(byLabel));
      setStaff(nextStaff);
      setCheckedAt(Date.now());
      setListIsOld(false);
      return nextData;
    } catch (error) {
      if (isLate()) return null;
      setListIsOld(isLoaded.current);
      throw error;
    }
  }, []);

  const loadPage = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    try {
      if (await loadAll()) setLoading(false);
    } catch {
      setLoadError('Deliveries and wastage could not be loaded. Try again.');
      setLoading(false);
    }
  }, [loadAll]);

  const check = useCallback(() => {
    if (!isLoaded.current) void loadPage();
    else if (!inUse.current) {
      // The page says that the list may be old.
      void loadAll(() => inUse.current).catch(() => undefined);
    }
  }, [loadAll, loadPage]);
  useCheckOnReturn(check);

  async function checkAgain(isUnwanted?: () => boolean) {
    setChecking(true);
    try {
      const next = await loadAll(isUnwanted);
      // The button is about to go.
      if (next?.businessDay.isOpen) screenRef.current?.focus();
    } catch {
      // `listIsOld` says so on the page.
    } finally {
      setChecking(false);
    }
  }

  const listIsOldMessage = listIsOld && (
    <ListIsOld>
      <Button
        busy={checking}
        // Without an open day there is no form, but a draft can still be kept.
        disabled={isInUse && data?.businessDay.isOpen}
        onClick={() =>
          void checkAgain(() =>
            Boolean(data?.businessDay.isOpen && inUse.current),
          )
        }
      >
        Try again
      </Button>
    </ListIsOld>
  );

  const draftItem = items.find(({ id }) => id === draft.itemId);
  const pack = draft.byPack ? packOf(draftItem) : null;
  const movementQuantity = Number(draft.quantity) * (pack?.packSize ?? 1);
  const packText =
    pack && packWords(Number(draft.quantity), pack.size, pack);
  const movementReason = [packText, draft.reason.trim()]
    .filter(Boolean)
    .join(', ');
  const enteredAmount = pack
    ? enteredWords(Number(draft.quantity), pack.size, pack, draftItem)
    : amountWords(movementQuantity, draftItem?.unit);

  function updateDraft(patch: Partial<MovementDraft>) {
    const next = { ...draft, ...patch };
    typedFor.typed(next);
    setDraft(next);
    setFormError('');
    setNotice('');
    setNotSaved(false);
  }

  /** Null when the list could not be loaded. */
  async function reloadList(): Promise<StockMovementList | null> {
    const load = ++latestLoad.current;
    try {
      const current = await listStockMovements();
      if (load === latestLoad.current) {
        setData(current);
        setCheckedAt(Date.now());
        setListIsOld(false);
      }
      return current;
    } catch {
      return null;
    }
  }

  async function finishCorrection(
    outcome: CorrectionOutcome,
    movementId: string,
  ) {
    const current = await reloadList();
    setCorrection(correctionResult(outcome, current, movementId));
    // A closed day has no list, so its heading is about to go.
    returnFocusRef.current =
      current?.businessDay.isOpen === false
        ? screenRef.current
        : listHeadingRef.current;
    setCorrecting(null);
  }

  async function showSavedMovement(savedId: string | undefined) {
    const current = await reloadList();
    if (current === null) {
      setFormError(
        'An earlier try was saved, but the list could not be loaded. Your latest changes were not saved. Record again to load the list.',
      );
      return;
    }
    saveId.renew();
    setFormError(savedMovementMessage(current, savedId));
  }

  function savedMovementMessage(
    current: StockMovementList,
    savedId: string | undefined,
  ): string {
    if (!current.businessDay.isOpen) {
      return 'An earlier try was saved, but the business day has closed since then. Your latest changes were not saved.';
    }
    if (!current.movements.some((movement) => movement.id === savedId)) {
      return 'An earlier try was saved for an earlier business day, so it is not in the list below. Your latest changes were not saved. Record this only if it is a separate entry for the day that is open now.';
    }
    return 'An earlier try was saved. It is in the list below. Your latest changes were not saved. Record this only if it is a separate entry.';
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!data || isSubmitting) return;
    // The same error again is then a new one, and scrolls into view.
    flushSync(() => setFormError(''));
    if (itemText) {
      setItemText('left');
      itemRef.current?.focus();
      return;
    }
    if (!draft.itemId) {
      setFormError('Select an item and try again.');
      return;
    }
    if (draft.quantity === '') {
      setFormError(
        pack ? 'Enter 1 or more.' : 'Enter the total amount and try again.',
      );
      return;
    }
    const quantity = Number(draft.quantity);
    if (!Number.isInteger(quantity) || quantity < 0) {
      setFormError('The total amount must be a whole number, zero or more.');
      return;
    }

    if (pack && quantity === 0) {
      setFormError('Enter 1 or more.');
      return;
    }
    if (movementQuantity > largestMovementAmount(pack?.baseUnit)) {
      setFormError('This is too large. Check the number.');
      return;
    }
    if (movementReason.length > LONGEST_REASON) {
      setFormError('Make the reason shorter.');
      return;
    }

    await recordMovement([]);
  }

  async function recordMovement(seenDeliveryIds: string[]) {
    setCorrection(null);
    setFormError('');
    setNotSaved(false);
    setIsSubmitting(true);
    try {
      const movement = await createStockMovement({
        clientGeneratedId: saveId.current(),
        inventoryItemId: draft.itemId,
        type: draft.type,
        quantity: movementQuantity,
        ...(pack ? { baseUnit: pack.baseUnit } : {}),
        recordedByStaffMemberId: draft.recordedBy || null,
        reason: movementReason || null,
        seenDeliveryIds,
        businessDate: typedFor.current(),
      });
      // After a lost reply, the list can already show this entry.
      setData((current) =>
        current === null ||
        // A retry can return an entry of an earlier day.
        current.businessDay.businessDate !== movement.businessDate ||
        current.movements.some(({ id }) => id === movement.id)
          ? current
          : { ...current, movements: [movement, ...current.movements] },
      );
      saveId.renew();
      typedFor.forget();
      unconfirmed.current = false;
      setRepeats(null);
      setDraft(EMPTY_MOVEMENT_DRAFT);
      setNotice('Movement recorded. The form is ready for another entry.');
      // An older list can still be on its way, without this entry.
      void reloadList();
      // The next line of the receipt starts with its item. The message stays in
      // view.
      requestAnimationFrame(() =>
        itemRef.current?.focus({ preventScroll: true }),
      );
    } catch (error) {
      if (isAlreadySaved(error)) {
        unconfirmed.current = false;
        await showSavedMovement(error.savedId);
        setRepeats(null);
        return;
      }
      if (error instanceof InventoryApiError && error.repeats) {
        unconfirmed.current = false;
        if (repeats) {
          setFormError(
            'Another delivery was just recorded. Check the list again.',
          );
        }
        setRepeats(error.repeats);
        return;
      }
      if (isOtherDayOpen(error)) {
        typedFor.remember(error.openBusinessDate);
        unconfirmed.current = false;
        await reloadList();
        setRepeats(null);
        setFormError(`This was not saved. ${error.message}`);
        return;
      }
      if (isRefused(error)) setRepeats(null);
      else unconfirmed.current = true;
      if (error instanceof InventoryApiError && error.status === 400) {
        setFormError(
          outOfDateMessage(error) ??
            (error.message.startsWith('recordedByStaffMemberId')
              ? 'This was not saved. The staff member may be switched off. Choose another name and save again.'
              : 'This was not saved. The item may be switched off. Choose another item and save again.'),
        );
        return;
      }
      setFormError(
        errorMessages(
          error,
          'We could not confirm that the movement was saved. Your entry is still here. Record it again: it will not be saved twice.',
        ).join(' '),
      );
    } finally {
      setIsSubmitting(false);
    }
  }

  async function doNotSave() {
    const mayBeSaved = unconfirmed.current;
    setRepeats(null);
    setFormError(
      mayBeSaved
        ? 'We do not know if this delivery was saved. Look for it in the list below before you record it again.'
        : '',
    );
    setNotSaved(!mayBeSaved);
    const loading = reloadList();
    const load = latestLoad.current;
    if ((await loading) === null && load === latestLoad.current) {
      setFormError(
        'The list could not be loaded again, so it may be out of date. Reload this page before you record this delivery again.',
      );
    }
  }

  if (loading) {
    return (
      <main id="staff-main" className="staff-inventory-workspace">
        <LoadingState />
      </main>
    );
  }

  if (loadError || !data) {
    return (
      <main id="staff-main" className="staff-inventory-workspace">
        <StaffPageHeading
          headingId="movements-title"
          title="Deliveries & wastage"
          description={MOVEMENTS_DESCRIPTION}
        />
        <LoadError
          message={loadError}
          retry={() => void loadPage()}
        />
      </main>
    );
  }

  const { businessDate } = data.businessDay;
  const isToday = businessDate === null || businessDate === shopDate();
  const entriesName = isToday
    ? "Today's entries"
    : `Entries of ${formatDate(businessDate)}`;

  return (
    <main id="staff-main" className="staff-inventory-workspace">
      <section
        className="staff-inventory-screen deliveries-page"
        aria-labelledby="movements-title"
        ref={screenRef}
        tabIndex={-1}
      >
        <StaffPageHeading
          headingId="movements-title"
          title="Deliveries & wastage"
          description={MOVEMENTS_DESCRIPTION}
        />
        {!data.businessDay.isOpen ? (
          <>
            <CorrectionMessage result={correction} />
            {formError && (
              <p className="staff-inventory-message" role="alert">
                {formError}
              </p>
            )}
            {listIsOldMessage}
            <NoOpenDay>
              {checkedAt !== null && (
                <p className="staff-inventory-checked">
                  Checked at {readTime(checkedAt)}.
                </p>
              )}
              <Button busy={checking} onClick={() => void checkAgain()}>
                Check again
              </Button>
            </NoOpenDay>
          </>
        ) : (
          <div className="delivery-parts">
            <form className="delivery-form" noValidate onSubmit={handleSubmit}>
              <p className="staff-permanence-warning">
                Check the item, type and amount before recording. You can
                fix an entry until the business day closes.
              </p>
              <div className="delivery-form-fields">
                <SharedField
                  id="movement-item"
                  label="Item"
                  required
                  error={itemText === 'left' && NOT_AN_ITEM}
                  className="is-wide"
                >
                  {(control) => (
                    <SearchSelect
                      control={control}
                      inputRef={itemRef}
                      options={itemOptions(items)}
                      value={draft.itemId}
                      placeholder="Select item"
                      clearLabel="Clear item"
                      noMatch={emptyListWords(items)}
                      disabled={isSubmitting}
                      onUnfinished={(text) => {
                        setItemText(text);
                        if (text === 'typing') updateDraft({});
                      }}
                      onChange={(itemId) => {
                        const nextItem = items.find(({ id }) => id === itemId);
                        updateDraft({
                          itemId,
                          byPack: packOf(nextItem) !== null,
                          // 2 cases of one item are not 2 of the next.
                          ...(pack || packOf(nextItem) ? { quantity: '' } : {}),
                        });
                      }}
                    />
                  )}
                </SharedField>
                <MovementAmountFields
                  item={draftItem}
                  byPack={draft.byPack}
                  hidesTotal={itemText !== null}
                  value={draft.quantity}
                  disabled={isSubmitting}
                  onByPack={(byPack) => updateDraft({ byPack, quantity: '' })}
                  onChange={(quantity) => updateDraft({ quantity })}
                >
                  <Choice
                    legend="Type"
                    name="movement-type"
                    options={MOVEMENT_LABELS}
                    value={draft.type}
                    disabled={isSubmitting}
                    onChange={(type) => updateDraft({ type })}
                  />
                </MovementAmountFields>
                <div className="delivery-pair is-wide">
                  <SharedField
                    id="movement-recorded-by"
                    label="Recorded by (optional)"
                  >
                    {(control) => (
                      <select
                        {...control}
                        value={draft.recordedBy}
                        disabled={isSubmitting}
                        onChange={(event) =>
                          updateDraft({ recordedBy: event.target.value })
                        }
                      >
                        <option value="">—</option>
                        {staff.map((person) => (
                          <option key={person.id} value={person.id}>
                            {person.displayName}
                          </option>
                        ))}
                      </select>
                    )}
                  </SharedField>
                  <SharedField
                    id="movement-reason"
                    label="Reason (optional)"
                  >
                    {(control) => (
                      <input
                        {...control}
                        type="text"
                        maxLength={120}
                        placeholder="e.g. AM delivery, dropped tray"
                        value={draft.reason}
                        disabled={isSubmitting}
                        onChange={(event) =>
                          updateDraft({ reason: event.target.value })
                        }
                      />
                    )}
                  </SharedField>
                </div>
              </div>
              <div className="delivery-form-end">
                <Button
                  kind="primary"
                  type="submit"
                  ref={recordButtonRef}
                  disabled={isSubmitting}
                  aria-busy={isSubmitting}
                >
                  {isSubmitting ? 'Recording movement…' : 'Record movement'}
                </Button>
              </div>
              <div className="delivery-message" ref={messageRef}>
                {formError && repeats === null && (
                  <p className="staff-inventory-message error" role="alert">
                    {formError}
                  </p>
                )}
                {notice && (
                  <p className="staff-inventory-message success" role="status">
                    {notice}
                  </p>
                )}
                {notSaved && <NotSavedMessage />}
              </div>
            </form>
            <section className="delivery-today" aria-labelledby="today-movements">
              <h2 id="today-movements" ref={listHeadingRef} tabIndex={-1}>
                {entriesName}
              </h2>
              <CorrectionMessage result={correction} />
              {listIsOldMessage}
              {data.movements.length === 0 ? (
                <p className="delivery-quiet" role="status">
                  {isToday
                    ? 'No movements recorded today.'
                    : 'No movements recorded on this day.'}
                </p>
              ) : (
                <>
                  <p className="delivery-quiet">
                    Movements recorded on{' '}
                    {formatDate(data.businessDay.businessDate ?? '')}, newest first
                  </p>
                  <div aria-live="polite">
                    <MovementEntryList
                      label={entriesName}
                      entries={toChains(data.movements)}
                      items={items}
                      busy={isSubmitting}
                      onFix={(movement) => {
                        returnFocusRef.current = null;
                        setCorrection(null);
                        setNotice('');
                        setCorrecting(movement);
                      }}
                    />
                  </div>
                </>
              )}
            </section>
          </div>
        )}
      </section>
      {repeats && draftItem && (
        <RepeatDeliveryDialog
          itemLabel={labelIn(items, draftItem)}
          item={draftItem}
          entered={enteredAmount}
          repeats={repeats}
          error={formError}
          saving={isSubmitting}
          // Fields are off during a save, so the one that sent it lost focus.
          returnFocusRef={recordButtonRef}
          onCancel={() => void doNotSave()}
          onSave={() =>
            void recordMovement(repeats.map(({ id }) => id))
          }
        />
      )}
      {correcting && (
        <MovementCorrectionDialog
          movement={correcting}
          items={items}
          staff={staff}
          defaultCorrectedBy={defaultStaffSelection(
            staff,
            signedInStaffMemberId,
          )}
          movementLabel={entryItemLabel(correcting, items)}
          itemLabel={(item) => labelIn(items, item)}
          measuredItem={(itemId) => items.find(({ id }) => id === itemId)}
          returnFocusRef={returnFocusRef}
          onCancel={() => setCorrecting(null)}
          onDone={(outcome) => finishCorrection(outcome, correcting.id)}
        />
      )}
    </main>
  );
}
