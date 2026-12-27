import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from 'react';
import {
  CountMethod,
  MovementType,
  StockLevel,
  type CountSheet,
  type CountSheetItem,
  type InventoryStaffOption,
  type RestockStatus,
  type RestockStatusResult,
  type StockCountPhase,
  type StockMovementList,
  type SubmitStockCountLineInput,
  type SubmittedStockCount,
} from '@coffee-shop/shared';
import {
  defaultStaffSelection,
  useSignedInStaffMemberId,
} from '../auth/signed-in-staff';
import { StaffPageHeading } from '../staff/StaffPageHeading';
import {
  InventoryApiError,
  createStockMovement,
  getClosingCountSheet,
  getOpeningCountSheet,
  getRestockStatus,
  listActiveInventoryStaff,
  listStockMovements,
  submitStockCount,
} from './api';

const LEVEL_OPTIONS = [
  [StockLevel.EMPTY, 'Empty'],
  [StockLevel.LOW, 'Low'],
  [StockLevel.QUARTER, 'Quarter'],
  [StockLevel.ONE_THIRD, 'One-third'],
  [StockLevel.HALF, 'Half'],
  [StockLevel.TWO_THIRDS, 'Two-thirds'],
  [StockLevel.THREE_QUARTERS, 'Three-quarters'],
  [StockLevel.FULL, 'Full'],
] as const;

const LEVEL_LABELS = Object.fromEntries(LEVEL_OPTIONS) as Record<
  StockLevel,
  string
>;

const STATUS_LABELS: Record<RestockStatus, string> = {
  URGENT: 'Urgent',
  LOW: 'Low',
  BELOW_PAR: 'Below par',
  ENOUGH: 'Enough',
};

const MOVEMENT_OPTIONS: ReadonlyArray<readonly [MovementType, string]> = [
  [MovementType.DELIVERY, 'Delivery'],
  [MovementType.WASTAGE, 'Wastage'],
];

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
}

// Mirrors the API's MaxLength(500) on SubmitStockCountDto.notes and the
// stock_counts_notes_length_check database constraint. Kept as one constant so
// the counter is warned before submitting rather than after a 400.
const NOTES_MAX_LENGTH = 500;

function formatBusinessDate(value: string | null): string {
  if (!value) return '';
  const [year, month, day] = value.split('-').map(Number);
  return new Intl.DateTimeFormat('en-PH', {
    dateStyle: 'medium',
    timeZone: 'Asia/Manila',
  }).format(new Date(Date.UTC(year!, month! - 1, day)));
}

function formatRecordedAt(value: string): string {
  return new Intl.DateTimeFormat('en-PH', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Asia/Manila',
  }).format(new Date(value));
}

function itemMeta(item: Pick<CountSheetItem, 'size' | 'unit'>): string {
  return [item.size, item.unit].filter(Boolean).join(' · ');
}

function itemSelectLabel(item: CountSheetItem): string {
  return item.size ? `${item.name} · ${item.size}` : item.name;
}

function errorMessages(error: unknown, fallback: string): string[] {
  // A server or gateway failure can arrive after the save went through.
  if (
    error instanceof InventoryApiError &&
    error.status < 500 &&
    error.messages.length > 0
  ) {
    return error.messages;
  }
  return [fallback];
}

function loadCountSheet(phase: StockCountPhase): Promise<CountSheet> {
  return phase === 'open' ? getOpeningCountSheet() : getClosingCountSheet();
}

function countValueLabel(line: SubmittedStockCount['lines'][number]): string {
  return line.level === null
    ? String(line.quantity ?? '')
    : LEVEL_LABELS[line.level];
}

/** An earlier try reached the server, but its reply never reached this page. */
function isAlreadySaved(error: unknown): error is InventoryApiError {
  return (
    error instanceof InventoryApiError &&
    error.reason === 'ALREADY_SAVED_DIFFERENTLY'
  );
}

/**
 * One id per save. A retry sends the same id, so the server returns the first
 * record instead of saving a second one.
 */
function useSaveId() {
  const ref = useRef<string | null>(null);
  return {
    isPending: () => ref.current !== null,
    current: () => (ref.current ??= globalThis.crypto.randomUUID()),
    renew: () => {
      ref.current = null;
    },
  };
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

function NoOpenDay() {
  return (
    <div className="staff-inventory-blocking" role="status">
      <p>No business day is open.</p>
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

interface CountCategoryGroup {
  categoryId: string;
  categoryName: string;
  items: CountSheetItem[];
}

/**
 * Groups a count sheet by category while preserving the order the API sent,
 * which already sorts by category weight and then by item.
 */
function toCountGroups(items: CountSheetItem[]): CountCategoryGroup[] {
  const groups: CountCategoryGroup[] = [];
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
  itemNotes: CountDraft,
): SubmitStockCountLineInput[] {
  const lines: SubmitStockCountLineInput[] = [];
  for (const item of items) {
    const value = values[item.id];
    // A note without a count has nowhere to live: lines are keyed to a counted
    // item, and an uncounted item produces no line at all. The UI disables the
    // note field until the item is counted so this cannot surprise anyone.
    if (value === undefined || value === '') continue;
    const note = (itemNotes[item.id] ?? '').trim();
    lines.push({
      ...(item.countMethod === CountMethod.QUANTITY
        ? { inventoryItemId: item.id, quantity: Number(value) }
        : { inventoryItemId: item.id, level: value as StockLevel }),
      notes: note === '' ? null : note,
    });
  }
  return lines;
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

function ReadOnlyCount({
  sheet,
  submitted,
  onRecordAnother,
}: {
  sheet: CountSheet;
  submitted: SubmittedStockCount;
  onRecordAnother: () => void;
}) {
  const lines = new Map(
    submitted.lines.map((line) => [line.inventoryItemId, line]),
  );

  return (
    <div className="staff-inventory-panel">
      <div className="staff-submitted-banner">
        <div>
          <strong>Count submitted</strong>
          <span>
            {formatRecordedAt(submitted.recordedAt)} by{' '}
            {submitted.submittedByNameSnapshot}
          </span>
        </div>
        <button
          className="staff-inventory-button secondary"
          type="button"
          onClick={onRecordAnother}
        >
          Record another {sheet.phase === 'open' ? 'opening' : 'closing'} count
        </button>
      </div>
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
        {toCountGroups(sheet.items).map((group) => (
          <section
            className="staff-count-group"
            key={group.categoryId}
            aria-labelledby={`submitted-category-${group.categoryId}`}
          >
            <h3
              className="staff-count-group-title"
              id={`submitted-category-${group.categoryId}`}
            >
              {group.categoryName}
            </h3>
            <div className="staff-count-list">
              {group.items.map((item) => {
                const line = lines.get(item.id);
                let value = 'Not counted';
                if (line?.quantity !== null && line?.quantity !== undefined) {
                  value = `${line.quantity} ${item.unit}`;
                } else if (line?.level) {
                  value = LEVEL_LABELS[line.level];
                }
                return (
                  <div className="staff-count-row" key={item.id}>
                    <CountItemIdentity item={item} />
                    <div
                      className={`staff-readonly-count${line ? '' : ' not-counted'}`}
                    >
                      {value}
                    </div>
                    {line?.notes && (
                      <p className="staff-readonly-item-note">
                        <span className="sr-only">
                          Note for {item.name}:{' '}
                        </span>
                        {line.notes}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}

function CountItemIdentity({ item }: { item: CountSheetItem }) {
  return (
    <div>
      <div className="staff-count-item-name">
        {item.name}
        {item.critical && <span>Critical</span>}
      </div>
      <div className="staff-count-item-meta">{itemMeta(item)}</div>
    </div>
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
  // Per-item notes, keyed by inventory item id — the same shape as `values`,
  // so one item's note travels with its count.
  const [itemNotes, setItemNotes] = useState<CountDraft>({});
  const [fieldErrors, setFieldErrors] = useState<CountFieldErrors>({});
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [recordingAnother, setRecordingAnother] = useState(false);
  const saveId = useSaveId();
  const sentItemIds = useRef(new Set<string>());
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
        setSubmittedBy(
          defaultStaffSelection(nextStaff, signedInStaffMemberId),
        );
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

  const lines = useMemo(
    () => (sheet ? toCountLines(sheet.items, values, itemNotes) : []),
    // itemNotes belongs here: without it a note typed after the count is
    // entered never reaches the memoised lines, and the submit silently posts
    // notes: null.
    [sheet, values, itemNotes],
  );
  const countGroups = useMemo(
    () => (sheet ? toCountGroups(sheet.items) : []),
    [sheet],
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
      } else if (
        item.countMethod === CountMethod.LEVEL &&
        line.level !== null
      ) {
        sources[item.id] = line.level;
      }
    }
    return sources;
  }, [lastClosingCount, sheet]);
  const canSubmit = Boolean(submittedBy) && lines.length > 0 && !isSubmitting;

  function isFillable(itemId: string, draft = countDraft): boolean {
    const value = draft.values[itemId];
    return (
      closingSourceValues[itemId] !== undefined &&
      (value === undefined || value === '') &&
      draft.fillState[itemId] !== 'touched'
    );
  }

  function fillAllFromLastClosing() {
    if (!lastClosingCount) return;
    setCountDraft((current) => {
      const nextValues = { ...current.values };
      const nextFillState = { ...current.fillState };
      let filledCount = 0;

      for (const item of sheet?.items ?? []) {
        if (!isFillable(item.id, current)) continue;
        nextValues[item.id] = closingSourceValues[item.id]!;
        nextFillState[item.id] = 'filled';
        filledCount += 1;
      }

      const sourceDate = formatBusinessDate(lastClosingCount.businessDate);
      return {
        values: nextValues,
        fillState: nextFillState,
        fillStatus:
          filledCount === 0
            ? 'No empty fields to fill.'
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
          [item.id]: closingSourceValues[item.id]!,
        },
        fillState: { ...current.fillState, [item.id]: 'filled' },
        fillStatus: `Filled ${item.name} from the closing count of ${formatBusinessDate(lastClosingCount.businessDate)}.`,
      };
    });
  }

  function changeCountValue(itemId: string, value: string) {
    setCountDraft((current) => ({
      ...current,
      values: { ...current.values, [itemId]: value },
      fillState: { ...current.fillState, [itemId]: 'touched' },
    }));
  }

  function resetDraft() {
    saveId.renew();
    setSubmittedBy(defaultStaffSelection(staff, signedInStaffMemberId));
    setShiftLead('');
    setNotes('');
    setCountDraft({ values: {}, fillState: {}, fillStatus: '' });
    setItemNotes({});
    setFieldErrors({});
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
    setSheet(current);
    setRecordingAnother(current.submittedCount !== null);
    setFieldErrors({ lines: savedTryMessage(current, savedId, countedDate) });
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
    const typed = new Set(lines.map((line) => line.inventoryItemId));
    const message: string[] = [];
    if (newest.id === savedId) {
      message.push(
        'An earlier try was saved, without your latest changes. Submit again to correct it with the values shown here.',
      );
    } else {
      const values = newest.lines
        .filter((line) => typed.has(line.inventoryItemId))
        .map((line) => `${itemLabel(line)}: ${countValueLabel(line)}`);
      message.push(
        `An earlier try was saved, without your latest changes. ${newest.submittedByNameSnapshot} saved a newer count after it${values.length > 0 ? ` (${values.join(', ')})` : ''}.`,
        'Submit again only if your values should replace those.',
      );
    }
    // An item left empty keeps its saved value, so a value that staff took out
    // after an earlier try would come back without a word.
    const cleared = newest.lines.filter(
      (line) =>
        sentItemIds.current.has(line.inventoryItemId) &&
        !typed.has(line.inventoryItemId),
    );
    if (cleared.length > 0) {
      message.push(
        `Enter the right count for ${cleared.map(itemLabel).join(', ')}: an empty item keeps its saved value.`,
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
    } else if (
      lines.some(
        (line) =>
          line.quantity !== undefined &&
          (!Number.isInteger(line.quantity) || line.quantity < 0),
      )
    ) {
      nextErrors.lines = 'Quantities must be whole numbers at or above zero.';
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

    setIsSubmitting(true);
    try {
      // Any earlier try may be the one that was saved, so remember them all.
      if (!saveId.isPending()) sentItemIds.current = new Set();
      for (const line of lines) sentItemIds.current.add(line.inventoryItemId);
      const submitted = await submitStockCount({
        clientGeneratedId: saveId.current(),
        phase,
        submittedByStaffMemberId: submittedBy,
        shiftLeadStaffMemberId: shiftLead || null,
        notes: notes.trim() || null,
        // "Record another count" corrects the count that was on screen, so the
        // back office can label it a correction rather than a second count.
        correctsStockCountId: recordingAnother
          ? (sheet.submittedCount?.id ?? null)
          : null,
        lines,
      });
      setSheet({ ...sheet, submittedCount: submitted });
      setRecordingAnother(false);
      resetDraft();
    } catch (error) {
      if (isAlreadySaved(error)) {
        await continueAfterSavedTry(
          error.savedId,
          sheet.businessDay.businessDate,
        );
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
  const isEmptyOpening = phase === 'open' && sheet.items.length === 0;

  return (
    <main id="staff-main" className="staff-inventory-workspace">
      <section className="staff-inventory-screen" aria-labelledby={`${phase}-title`}>
        <StaffPageHeading
          headingId={`${phase}-title`}
          title={pageName}
          description={
            phase === 'open'
              ? 'Count the critical items, cups and lids before service begins.'
              : 'Record the physical count for every active stock item.'
          }
        />
        {!sheet.businessDay.isOpen ? (
          <>
            {fieldErrors.lines && (
              <p className="staff-inventory-message" role="alert">
                {fieldErrors.lines}
              </p>
            )}
            <NoOpenDay />
          </>
        ) : isEmptyOpening ? (
          <div className="staff-inventory-blocking" role="status">
            <p>No active critical items, cups or lids to count.</p>
          </div>
        ) : submitted ? (
          <ReadOnlyCount
            sheet={sheet}
            submitted={submitted}
            onRecordAnother={() => {
              resetDraft();
              setRecordingAnother(true);
            }}
          />
        ) : (
          <form
            className="staff-inventory-panel"
            noValidate
            onSubmit={handleSubmit}
          >
            {recordingAnother && (
              <p className="staff-inventory-message">
                This corrects the latest{' '}
                {phase === 'open' ? 'opening' : 'closing'} count. Items you
                leave empty keep their earlier count.
              </p>
            )}
            {phase === 'open' &&
              (lastClosingCount ? (
                <div className="staff-fill-source">
                  <div className="staff-fill-source-banner">
                    <div className="staff-fill-source-copy">
                      <strong>Fill from the last closing count</strong>
                      <span>
                        Closing count for{' '}
                        {formatBusinessDate(lastClosingCount.businessDate)}, submitted
                        by {lastClosingCount.submittedByNameSnapshot}.
                      </span>
                      {recordingAnother && (
                        <span>
                          Filling still uses the last closing count, not that
                          opening count.
                        </span>
                      )}
                      <span className="staff-fill-rule">
                        Fills only untouched empty fields. Values you entered are kept.
                      </span>
                    </div>
                    <button
                      type="button"
                      className="staff-inventory-button secondary"
                      disabled={isSubmitting}
                      onClick={fillAllFromLastClosing}
                    >
                      Fill all from last closing count
                    </button>
                  </div>
                  <p
                    className={`staff-fill-status${
                      fillStatus ? ' staff-inventory-message success' : ''
                    }`}
                    role="status"
                    aria-live="polite"
                  >
                    {fillStatus}
                  </p>
                </div>
              ) : (
                <p className="staff-inventory-message staff-fill-no-source">
                  No previous closing count. There is nothing to fill from yet, so
                  enter this opening count by hand.
                </p>
              ))}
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
            <div className="staff-count-groups">
              {countGroups.map((group) => (
                <section
                  className="staff-count-group"
                  key={group.categoryId}
                  aria-labelledby={`${phase}-category-${group.categoryId}`}
                >
                  <h3
                    className="staff-count-group-title"
                    id={`${phase}-category-${group.categoryId}`}
                  >
                    {group.categoryName}
                  </h3>
                  <div className="staff-count-list">
                    {group.items.map((item) => {
                      const filled = fillState[item.id] === 'filled';
                      const fillable = isFillable(item.id);
                      const indicatorId = `${phase}-${item.id}-filled`;
                      return (
                <div className="staff-count-row" key={item.id}>
                  <CountItemIdentity item={item} />
                  <div className="staff-count-control">
                    {item.countMethod === CountMethod.QUANTITY ? (
                      <Field
                        label={`Quantity for ${item.name}`}
                        htmlFor={`${phase}-${item.id}`}
                      >
                        <input
                          className="staff-quantity-input"
                          id={`${phase}-${item.id}`}
                          type="number"
                          inputMode="numeric"
                          min="0"
                          step="1"
                          value={values[item.id] ?? ''}
                          disabled={isSubmitting}
                          aria-describedby={filled ? indicatorId : undefined}
                          onChange={(event) => {
                            const next =
                              Number(event.target.value) < 0
                                ? '0'
                                : event.target.value;
                            changeCountValue(item.id, next);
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
                            }));
                          }}
                        />
                      </Field>
                    ) : (
                      <fieldset
                        className="staff-level-fieldset"
                        aria-describedby={filled ? indicatorId : undefined}
                      >
                        <legend className="sr-only">
                          Level for {item.name}
                        </legend>
                        <div className="staff-level-options">
                          {LEVEL_OPTIONS.map(([level, label]) => {
                            const id = `${phase}-${item.id}-${level}`;
                            return (
                              <div className="staff-radio-option" key={level}>
                                <input
                                  id={id}
                                  type="radio"
                                  name={`${phase}-${item.id}`}
                                  value={level}
                                  checked={values[item.id] === level}
                                  disabled={isSubmitting}
                                  onChange={() => {
                                    changeCountValue(item.id, level);
                                    setFieldErrors((current) => ({
                                      ...current,
                                      lines: undefined,
                                    }));
                                  }}
                                />
                                <label htmlFor={id}>{label}</label>
                              </div>
                            );
                          })}
                        </div>
                      </fieldset>
                    )}
                    {(filled || fillable) && (
                      <p className="staff-count-fill-row">
                        {filled && (
                          <span className="staff-fill-indicator" id={indicatorId}>
                            From last closing
                            <span className="sr-only">
                              {' '}— from the closing count of{' '}
                              {formatBusinessDate(lastClosingCount!.businessDate)}
                            </span>
                          </span>
                        )}
                        {fillable && (
                          <button
                            type="button"
                            className="staff-inventory-button secondary staff-count-fill"
                            aria-label={`Fill ${item.name} from last closing count`}
                            disabled={isSubmitting}
                            onClick={() => fillItemFromLastClosing(item)}
                          >
                            Fill from last closing
                          </button>
                        )}
                      </p>
                    )}
                  </div>
                  <Field
                    label={`Note for ${item.name}`}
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
                        }));
                      }}
                    />
                  </Field>
                </div>
                      );
                    })}
                  </div>
                </section>
              ))}
            </div>
            {fieldErrors.lines && (
              <p className="staff-inventory-message error" role="alert">
                {fieldErrors.lines}
              </p>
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
                {`${notes.trim().length} of ${NOTES_MAX_LENGTH} characters. A submitted note cannot be edited — record a new count to correct it.`}
              </p>
            </Field>
            <div className="staff-inventory-actions">
              <button
                className="staff-inventory-button primary"
                type="submit"
                disabled={!canSubmit}
                aria-busy={isSubmitting}
              >
                {isSubmitting
                  ? 'Submitting count…'
                  : `Submit ${phase === 'open' ? 'opening' : 'closing'} count`}
              </button>
              {!submittedBy && (
                <span>Choose Submitted by to enable submission.</span>
              )}
              {submittedBy && lines.length === 0 && (
                <span>Count at least one item to enable submission.</span>
              )}
            </div>
          </form>
        )}
      </section>
    </main>
  );
}

export function OpeningCountPage() {
  return <CountSheetPage phase="open" />;
}

export function ClosingCountPage() {
  return <CountSheetPage phase="close" />;
}

export function RestockStatusPage() {
  useDocumentTitle('Restock status');
  const [result, setResult] = useState<RestockStatusResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadVersion, setLoadVersion] = useState(0);
  const [loadError, setLoadError] = useState('');

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError('');
    getRestockStatus()
      .then((next) => {
        if (!cancelled) setResult(next);
      })
      .catch(() => {
        if (!cancelled) {
          setLoadError('Restock status could not be loaded. Try again.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [loadVersion]);

  if (loading) {
    return (
      <main id="staff-main" className="staff-inventory-workspace">
        <LoadingState />
      </main>
    );
  }

  if (loadError || !result) {
    return (
      <main id="staff-main" className="staff-inventory-workspace">
        <StaffPageHeading title="Restock status" description="Review the most urgent items first." />
        <LoadError
          message={loadError}
          retry={() => setLoadVersion((version) => version + 1)}
        />
      </main>
    );
  }

  return (
    <main id="staff-main" className="staff-inventory-workspace">
      <section className="staff-inventory-screen" aria-labelledby="restock-title">
        <StaffPageHeading
          headingId="restock-title"
          title="Restock status"
          description="Review stock status from the latest count for this business day."
        />
        {!result.businessDay.isOpen ? (
          <NoOpenDay />
        ) : !result.hasCount ? (
          <div className="staff-inventory-blocking" role="status">
            <p>No count has been submitted for this day yet.</p>
          </div>
        ) : (
          <>
            <p className="staff-restock-source">
              Using {result.selectedPhase === 'close' ? 'closing' : 'opening'}{' '}
              count submitted at{' '}
              {formatRecordedAt(result.selectedCountRecordedAt!)}
            </p>
            <div className="staff-inventory-table-wrap">
              <table>
                <caption>
                  Restock status for{' '}
                  {formatBusinessDate(result.businessDay.businessDate)}
                </caption>
                <thead>
                  <tr>
                    <th scope="col">Item</th>
                    <th scope="col">Counted</th>
                    <th scope="col">Par</th>
                    <th scope="col">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {result.rows.map((row) => (
                    <tr key={row.inventoryItemId}>
                      <td>
                        <strong>{row.itemName}</strong>
                        {row.critical && <small>Critical</small>}
                      </td>
                      <td className="staff-number-cell">
                        {row.countMethod === CountMethod.LEVEL ? (
                          <span className="staff-counted-level">
                            <strong>{LEVEL_LABELS[row.level!]}</strong>
                            <small>Level</small>
                          </span>
                        ) : (
                          row.quantity
                        )}
                      </td>
                      <td className="staff-number-cell">
                        {row.countMethod === CountMethod.LEVEL
                          ? row.parLevel === null
                            ? '—'
                            : LEVEL_LABELS[row.parLevel]
                          : (row.par ?? '—')}
                      </td>
                      <td>
                        <span
                          className={`staff-restock-status ${row.status
                            .toLowerCase()
                            .replace('_', '-')}`}
                        >
                          {STATUS_LABELS[row.status]}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="staff-table-scroll-hint">
              Swipe table sideways to compare all columns.
            </p>
          </>
        )}
      </section>
    </main>
  );
}

interface MovementDraft {
  itemId: string;
  type: MovementType;
  quantity: string;
  recordedBy: string;
  reason: string;
}

const EMPTY_MOVEMENT_DRAFT: MovementDraft = {
  itemId: '',
  type: MovementType.DELIVERY,
  quantity: '',
  recordedBy: '',
  reason: '',
};

export function StockMovementsPage() {
  useDocumentTitle('Deliveries & wastage');
  const [data, setData] = useState<StockMovementList | null>(null);
  const [items, setItems] = useState<CountSheetItem[]>([]);
  const [staff, setStaff] = useState<InventoryStaffOption[]>([]);
  const [draft, setDraft] = useState<MovementDraft>(EMPTY_MOVEMENT_DRAFT);
  const saveId = useSaveId();
  const [loading, setLoading] = useState(true);
  const [loadVersion, setLoadVersion] = useState(0);
  const [loadError, setLoadError] = useState('');
  const [formError, setFormError] = useState('');
  const [notice, setNotice] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError('');
    Promise.all([
      listStockMovements(),
      getClosingCountSheet(),
      listActiveInventoryStaff(),
    ])
      .then(([nextData, sheet, nextStaff]) => {
        if (cancelled) return;
        setData(nextData);
        setItems(
          [...sheet.items].sort((a, b) => a.name.localeCompare(b.name)),
        );
        setStaff(nextStaff);
      })
      .catch(() => {
        if (!cancelled) {
          setLoadError('Deliveries and wastage could not be loaded. Try again.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [loadVersion]);

  function updateDraft(patch: Partial<MovementDraft>) {
    setDraft((current) => ({ ...current, ...patch }));
    setFormError('');
    setNotice('');
  }

  async function showSavedMovement(savedId: string | undefined) {
    let current: StockMovementList;
    try {
      current = await listStockMovements();
    } catch {
      setFormError(
        'An earlier try was saved, but the list could not be loaded. Your latest changes were not saved. Record again to load the list.',
      );
      return;
    }
    saveId.renew();
    setData(current);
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
    if (!draft.itemId) {
      setFormError('Select an item and try again.');
      return;
    }
    if (draft.quantity === '') {
      setFormError('Enter a quantity and try again.');
      return;
    }
    const quantity = Number(draft.quantity);
    if (!Number.isInteger(quantity) || quantity < 0) {
      setFormError('Quantity must be a whole number at or above zero.');
      return;
    }

    setIsSubmitting(true);
    try {
      const movement = await createStockMovement({
        clientGeneratedId: saveId.current(),
        inventoryItemId: draft.itemId,
        type: draft.type,
        quantity,
        recordedByStaffMemberId: draft.recordedBy || null,
        reason: draft.reason.trim() || null,
      });
      setData({
        ...data,
        movements: [movement, ...data.movements],
      });
      saveId.renew();
      setDraft(EMPTY_MOVEMENT_DRAFT);
      setNotice('Movement recorded. The form is ready for another entry.');
    } catch (error) {
      if (isAlreadySaved(error)) {
        await showSavedMovement(error.savedId);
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
          description="Record stock changes between physical counts."
        />
        <LoadError
          message={loadError}
          retry={() => setLoadVersion((version) => version + 1)}
        />
      </main>
    );
  }

  return (
    <main id="staff-main" className="staff-inventory-workspace">
      <section className="staff-inventory-screen" aria-labelledby="movements-title">
        <StaffPageHeading
          headingId="movements-title"
          title="Deliveries & wastage"
          description="Record stock changes between physical counts."
        />
        {!data.businessDay.isOpen ? (
          <>
            {formError && (
              <p className="staff-inventory-message" role="alert">
                {formError}
              </p>
            )}
            <NoOpenDay />
          </>
        ) : (
          <>
            <form
              className="staff-inventory-panel"
              noValidate
              onSubmit={handleSubmit}
            >
              <p className="staff-permanence-warning">
                Each entry is permanent. Check the item, type, and quantity
                before recording.
              </p>
              <div className="staff-movement-form">
                <Field label="Item" htmlFor="movement-item">
                  <select
                    id="movement-item"
                    required
                    value={draft.itemId}
                    disabled={isSubmitting}
                    onChange={(event) => updateDraft({ itemId: event.target.value })}
                  >
                    <option value="">Select item</option>
                    {items.map((item) => (
                      <option key={item.id} value={item.id}>
                        {itemSelectLabel(item)}
                      </option>
                    ))}
                  </select>
                </Field>
                <fieldset className="staff-movement-type">
                  <legend>
                    Type
                    <span className="staff-inventory-required" aria-hidden="true">
                      {' '}*
                    </span>
                  </legend>
                  <div className="staff-type-options">
                    {MOVEMENT_OPTIONS.map(([type, label]) => {
                      const id = `movement-${type.toLowerCase()}`;
                      return (
                        <div className="staff-radio-option" key={type}>
                          <input
                            id={id}
                            type="radio"
                            name="movement-type"
                            value={type}
                            checked={draft.type === type}
                            disabled={isSubmitting}
                            onChange={() => updateDraft({ type })}
                          />
                          <label htmlFor={id}>{label}</label>
                        </div>
                      );
                    })}
                  </div>
                </fieldset>
                <Field label="Quantity" htmlFor="movement-quantity">
                  <input
                    id="movement-quantity"
                    type="number"
                    inputMode="numeric"
                    min="0"
                    step="1"
                    required
                    placeholder="Whole units"
                    value={draft.quantity}
                    disabled={isSubmitting}
                    onChange={(event) =>
                      updateDraft({ quantity: event.target.value })
                    }
                  />
                </Field>
                <Field label="Recorded by" htmlFor="movement-recorded-by" optional>
                  <select
                    id="movement-recorded-by"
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
                </Field>
                <Field label="Reason" htmlFor="movement-reason" optional>
                  <input
                    id="movement-reason"
                    type="text"
                    maxLength={120}
                    placeholder="e.g. AM delivery, dropped tray"
                    value={draft.reason}
                    disabled={isSubmitting}
                    onChange={(event) => updateDraft({ reason: event.target.value })}
                  />
                </Field>
              </div>
              <div className="staff-inventory-actions">
                <button
                  className="staff-inventory-button primary"
                  type="submit"
                  disabled={isSubmitting}
                  aria-busy={isSubmitting}
                >
                  {isSubmitting ? 'Recording movement…' : 'Record movement'}
                </button>
              </div>
              {formError && (
                <p className="staff-inventory-message error" role="alert">
                  {formError}
                </p>
              )}
              {notice && (
                <p className="staff-inventory-message success" role="status">
                  {notice}
                </p>
              )}
            </form>
            <section
              className="staff-movement-table-section"
              aria-labelledby="today-movements"
            >
              <h2 id="today-movements">Today&apos;s entries</h2>
              {data.movements.length === 0 ? (
                <div className="staff-inventory-blocking" role="status">
                  <p>No movements recorded today.</p>
                </div>
              ) : (
                <>
                  <div className="staff-inventory-table-wrap" aria-live="polite">
                    <table>
                      <caption>
                        Movements recorded on{' '}
                        {formatBusinessDate(data.businessDay.businessDate)},
                        newest first
                      </caption>
                      <thead>
                        <tr>
                          <th scope="col">Item</th>
                          <th scope="col">Type</th>
                          <th scope="col">Quantity</th>
                          <th scope="col">Reason</th>
                          <th scope="col">Who</th>
                        </tr>
                      </thead>
                      <tbody>
                        {data.movements.map((movement) => (
                          <tr key={movement.id}>
                            <td><strong>{movement.itemName}</strong></td>
                            <td>
                              {movement.type === MovementType.DELIVERY
                                ? 'Delivery'
                                : 'Wastage'}
                            </td>
                            <td className="staff-number-cell">
                              {movement.quantity}
                            </td>
                            <td>{movement.reason || '—'}</td>
                            <td>{movement.recordedByNameSnapshot || '—'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <p className="staff-table-scroll-hint">
                    Swipe table sideways to review every field.
                  </p>
                </>
              )}
            </section>
          </>
        )}
      </section>
    </main>
  );
}
