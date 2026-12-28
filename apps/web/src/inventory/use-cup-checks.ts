import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
} from 'react';
import {
  countedPieces,
  CountMethod,
  reasonsForGap,
  stockGap,
  STORAGE_QUARTERS_PER_UNIT,
  StockGapReason,
  type CountSheet,
  type CountSheetItem,
  type StockCountPhase,
  type SubmitStockCountLineInput,
  type SubmittedStockCount,
  type SubmittedStockCountLine,
} from '@coffee-shop/shared';
import { getExpectedAmounts } from './api';
import type { CountStep } from './count-draft';
import { itemNames, itemSelectLabel, toStorageQuarters } from './count-steps';
import { countWords, gapWords } from './gap-words';

export interface GapAnswer {
  reason: StockGapReason | null;
  /** Only sent with "Other". */
  words: string;
}

/** Kept with an unfinished count. */
export interface StoredCupChecks {
  /** Null when there was no number to show. */
  expected: Record<string, number | null>;
  answers: Record<string, GapAnswer & { isShort: boolean }>;
}

export const NO_CUP_CHECKS: StoredCupChecks = { expected: {}, answers: {} };

/** A cup or lid with both places answered. */
export interface CupCheck {
  countedQty: number;
  /** Undefined until the server gave it. */
  expectedQty: number | null | undefined;
  gapQty: number | null;
  reasons: readonly StockGapReason[];
  answer: GapAnswer;
  /** Staff should still choose a reason. */
  needsReason: boolean;
  isLoading: boolean;
  couldNotLoad: boolean;
  /** The gap and its reason are those of the count that this one corrects. */
  isSaved: boolean;
  showsReasons: boolean;
}

export const EXPECTED_FAILED =
  'Expected numbers did not load. Keep counting, you can still submit.';
export const NO_EXPECTED_YET =
  'No expected number yet. It starts after the first count with storage.';

const LONGEST_WAIT_MS = 5000;
/** The second tap of a double tap lands on whatever moved under the finger. */
const QUICK_TAP_MS = 500;

const NO_ANSWER: GapAnswer = { reason: null, words: '' };

const isAnswered = ({ reason, words }: GapAnswer) =>
  reason !== null && (reason !== StockGapReason.OTHER || words.trim() !== '');

/**
 * The expected number of each cup and lid, once staff answered both places,
 * and their reasons for a gap (ADR 0035).
 */
export function useCupChecks({
  phase,
  sheet,
  step,
  values,
  storage,
  correctedLines,
  reopeningId,
  enabled,
}: {
  phase: StockCountPhase;
  sheet: CountSheet | null;
  step: CountStep;
  values: Record<string, string>;
  storage: Record<string, string>;
  /** Of the count that this one corrects. An empty box keeps its answer. */
  correctedLines: Map<string, SubmittedStockCountLine>;
  /** Set while staff count again. */
  reopeningId: string | null;
  enabled: boolean;
}) {
  const [checks, setChecks] = useState(NO_CUP_CHECKS);
  const [loadingIds, setLoadingIds] = useState<string[]>([]);
  const [failedIds, setFailedIds] = useState<string[]>([]);
  // The items whose reasons staff opened, and if those are for "short".
  const [opened, setOpened] = useState<Record<string, boolean>>({});
  const [announcement, setAnnouncement] = useState('');
  // What the screen reader was told, by item, and the notes for the whole list.
  const said = useRef(new Map<string, string>());
  const saidNotes = useRef(new Set<string>());
  // Return asks for a number, and the focus stays in the box.
  const arrived = useRef<string[]>([]);
  // Staff can submit before the page has rendered a number that just arrived.
  const expectedRef = useRef(checks.expected);
  const asked = useRef(new Set<string>());
  const pending = useRef<Promise<void>>(Promise.resolve());
  // Until when taps are ignored, in the list or in the whole form.
  const quietUntil = useRef({ list: 0, form: 0 });
  // An answer for a form that was cleared since then is dropped.
  const formVersion = useRef(0);

  const items = (sheet?.items ?? []).filter(
    ({ reconciled, countMethod }) =>
      reconciled && countMethod === CountMethod.QUANTITY,
  );

  function answersFor({ id }: CountSheetItem) {
    const saved = correctedLines.get(id);
    const quarters = (typed: string | undefined) =>
      typed ? toStorageQuarters(typed) : undefined;
    const counter = quarters(values[id]);
    const quantity =
      counter === undefined
        ? (saved?.quantity ?? null)
        : counter && counter / STORAGE_QUARTERS_PER_UNIT;
    const stored = quarters(storage[id]);
    const storageQuarters =
      stored === undefined
        ? // Packs, from before it was compared, are not a number of cups.
          saved?.storageByPack
          ? null
          : (saved?.storageQuarters ?? null)
        : stored;
    const isWhole =
      Number.isInteger(quantity) &&
      storageQuarters !== null &&
      storageQuarters % STORAGE_QUARTERS_PER_UNIT === 0;
    return isWhole ? { quantity: quantity!, storageQuarters } : null;
  }

  function checkOf(
    item: CountSheetItem,
    expected = checks.expected,
  ): CupCheck | null {
    const counted = items.includes(item) ? answersFor(item) : null;
    if (counted === null) return null;
    const saved = correctedLines.get(item.id);
    const countedQty = countedPieces(counted);
    const expectedQty =
      expected[item.id] ??
      saved?.expectedQuantity ??
      // Null was an answer from the server, undefined is not asked yet.
      (item.id in expected ? null : undefined);
    const gapQty = stockGap(countedQty, expectedQty ?? null);
    const reasons = reasonsForGap(gapQty);
    const isSavedGap =
      saved !== undefined &&
      gapQty !== null &&
      gapQty === stockGap(saved.totalQuantity, saved.expectedQuantity ?? null);
    const typed = checks.answers[item.id];
    const isShort = gapQty !== null && gapQty < 0;
    let answer = NO_ANSWER;
    // A reason for "short" says nothing about "over", "Other" included.
    if (typed && gapQty !== null && typed.isShort === isShort) {
      answer = gapQty === 0 ? NO_ANSWER : typed;
    } else if (isSavedGap && saved.gapReason) {
      answer = { reason: saved.gapReason, words: saved.gapReasonNotes ?? '' };
    }
    return {
      countedQty,
      expectedQty,
      gapQty,
      reasons,
      answer,
      needsReason:
        reasons.length > 0 &&
        !isAnswered(answer) &&
        // Nobody has to explain an old gap, unless they take its reason away.
        (!isSavedGap || answer === typed),
      isLoading: loadingIds.includes(item.id),
      couldNotLoad: failedIds.includes(item.id),
      isSaved: isSavedGap && !typed,
      showsReasons: reasons.length > 0 && opened[item.id] === isShort,
    };
  }

  function ask(candidates: CountSheetItem[]) {
    if (!enabled) return;
    const ready = candidates.flatMap((item) => {
      const check = checkOf(item);
      return check !== null &&
        check.expectedQty === undefined &&
        !asked.current.has(item.id)
        ? [{ item, counted: answersFor(item)! }]
        : [];
    });
    if (ready.length === 0) return;
    const ids = ready.map(({ item }) => item.id);
    for (const id of ids) asked.current.add(id);
    const without = (current: string[]) =>
      current.filter((id) => !ids.includes(id));
    setLoadingIds((current) => [...current, ...ids]);
    const version = formVersion.current;
    const request = getExpectedAmounts({
      businessDate: sheet?.businessDay.businessDate ?? undefined,
      phase,
      reopeningId: reopeningId ?? undefined,
      lines: ready.map(({ item, counted }) => ({
        inventoryItemId: item.id,
        ...counted,
      })),
    }).then(
      ({ lines }) => {
        if (version !== formVersion.current) return;
        const received = Object.fromEntries(
          lines.map((line) => [line.inventoryItemId, line.expectedQuantity]),
        );
        expectedRef.current = { ...expectedRef.current, ...received };
        arrived.current.push(...ids);
        setChecks((current) => ({
          ...current,
          expected: { ...current.expected, ...received },
        }));
        setLoadingIds(without);
        setFailedIds(without);
        saidNotes.current.delete(EXPECTED_FAILED);
      },
      () => {
        if (version !== formVersion.current) return;
        for (const id of ids) asked.current.delete(id);
        setLoadingIds(without);
        setFailedIds((current) => [...without(current), ...ids]);
      },
    );
    pending.current = Promise.all([pending.current, request]).then(() => {});
  }

  const isTyping = ({ id }: CountSheetItem) =>
    [`${phase}-${id}`, `${phase}-${id}-storage`].includes(
      document.activeElement?.id ?? '',
    );

  /** Tells the screen reader each gap that is new since the last time. */
  function announce(candidates: CountSheetItem[]) {
    if (!enabled) return;
    const news = candidates.flatMap((item) => {
      const check = checkOf(item);
      if (check === null || check.gapQty === null) return [];
      const words = `${itemSelectLabel(item)}: ${countWords(check.countedQty)} counted, ${countWords(check.expectedQty!)} expected, ${gapWords(check.gapQty, item.unit)}`;
      const before = said.current.get(item.id);
      said.current.set(item.id, words);
      // An empty text stands for a gap that was on this page from the start.
      return words === before ||
        before === '' ||
        (before === undefined && check.isSaved)
        ? []
        : [words];
    });
    if (news.length > 0) setAnnouncement(news.join('. '));
  }

  // After a button such as "Use 100", and for a count that was continued.
  // While a box has the focus, its number may not be complete.
  useEffect(() => {
    ask(items.filter((item) => !isTyping(item)));
  }, [enabled, sheet, step, values, storage]);

  useEffect(() => {
    announce(
      items.filter(
        (item) => !isTyping(item) || arrived.current.includes(item.id),
      ),
    );
    arrived.current = [];
    // Reasons that were closed by another gap do not open again by themselves.
    setOpened((current) => {
      const kept = Object.entries(current).filter(([id, isShort]) => {
        const gapQty =
          checkOf(items.find((item) => item.id === id)!)?.gapQty ?? 0;
        return gapQty !== 0 && gapQty < 0 === isShort;
      });
      return kept.length === Object.keys(current).length
        ? current
        : Object.fromEntries(kept);
    });
  }, [enabled, sheet, step, values, storage, checks.expected]);

  const given = items.flatMap((item) => checkOf(item) ?? []);
  let listNote: string | null = null;
  if (given.some((check) => check.couldNotLoad)) {
    listNote = EXPECTED_FAILED;
  } else if (
    given.some(({ expectedQty }) => expectedQty === null) &&
    !given.some(({ gapQty }) => gapQty !== null)
  ) {
    listNote = NO_EXPECTED_YET;
  }
  useEffect(() => {
    if (!enabled || listNote === null || saidNotes.current.has(listNote))
      return;
    saidNotes.current.add(listNote);
    setAnnouncement(listNote);
  }, [enabled, listNote]);

  function replace(next: StoredCupChecks) {
    formVersion.current += 1;
    asked.current = new Set();
    expectedRef.current = next.expected;
    said.current = new Map(Object.keys(next.expected).map((id) => [id, '']));
    saidNotes.current = new Set();
    setChecks(next);
    setLoadingIds([]);
    setFailedIds([]);
    setOpened({});
    setAnnouncement('');
  }

  function withoutReason(expected = checks.expected) {
    return items.filter((item) => checkOf(item, expected)?.needsReason);
  }

  return {
    checks,
    checkOf,
    announcement,
    /** One message for the whole list, or null. */
    listNote,
    gapsWithoutReason: withoutReason(),
    otherWithoutWords: withoutReason().filter(
      (item) => checkOf(item)!.answer.reason === StockGapReason.OTHER,
    ),
    isCompared: (item: CountSheetItem) => items.includes(item),
    clear: () => replace(NO_CUP_CHECKS),
    restore: replace,
    /** The reasons stay: the gap on the new day decides if they still fit. */
    forgetExpected: () => replace({ ...checks, expected: {} }),
    /** Put on the row of an item, to ask once staff leave its box. */
    rowEvents: (item: CountSheetItem) => ({
      onBlur: () => {
        ask([item]);
        announce([item]);
      },
      onKeyUp: (event: KeyboardEvent) => {
        if (event.key !== 'Enter') return;
        ask([item]);
        announce([item]);
      },
    }),
    askAgain: () => {
      saidNotes.current.delete(EXPECTED_FAILED);
      setAnnouncement('');
      setFailedIds([]);
      ask(items);
    },
    /** For "Next" and "Go back": opens this list only, as the page moves. */
    openReasons: (item: CountSheetItem) => {
      quietUntil.current.form = Date.now() + QUICK_TAP_MS;
      setOpened({ [item.id]: checkOf(item)!.gapQty! < 0 });
    },
    /** The rows below move up. The steps do not, so "Next" works at once. */
    closeAfterChoice: (item: CountSheetItem) => {
      quietUntil.current.list = Date.now() + QUICK_TAP_MS;
      setOpened(({ ...current }) => {
        delete current[item.id];
        return current;
      });
    },
    /** For the click, and for the mouse down, which would move the focus. */
    ignoreQuickTap: (area: 'list' | 'form') => (event: MouseEvent) => {
      if (Date.now() >= quietUntil.current[area]) return;
      event.preventDefault();
      event.stopPropagation();
    },
    showReasons: (item: CountSheetItem, shows: boolean) =>
      setOpened((current) => {
        const next = { ...current };
        delete next[item.id];
        if (shows) next[item.id] = checkOf(item)!.gapQty! < 0;
        return next;
      }),
    answer: (item: CountSheetItem, answer: GapAnswer) =>
      setChecks((current) => ({
        ...current,
        answers: {
          ...current.answers,
          [item.id]: { ...answer, isShort: checkOf(item)!.gapQty! < 0 },
        },
      })),
    hasAnswers: Object.values(checks.answers).some(
      ({ reason }) => reason !== null,
    ),
    /** Some items have both answers, and their number is not here yet. */
    isWaiting: () =>
      enabled &&
      items.some((item) => {
        const check = checkOf(item);
        return check !== null && check.expectedQty === undefined;
      }),
    /** Asks for what is missing, then gives the gaps without a reason. */
    settle: async () => {
      ask(items);
      // A slow connection must not stop staff from submitting.
      await Promise.race([
        pending.current,
        new Promise((resolve) => setTimeout(resolve, LONGEST_WAIT_MS)),
      ]);
      return withoutReason(expectedRef.current);
    },
    /**
     * Adds the reasons to the lines. In a correction, staff can give a reason
     * alone: the line then repeats the saved storage, which changes nothing.
     */
    addReasons: (lines: SubmitStockCountLineInput[]) => {
      const byId = new Map(lines.map((line) => [line.inventoryItemId, line]));
      for (const item of items) {
        const check = checkOf(item);
        if (check === null) continue;
        const isRemoved =
          check.needsReason && correctedLines.get(item.id)?.gapReason;
        if (!isAnswered(check.answer) && !isRemoved) continue;
        const { reason, words } = isRemoved ? NO_ANSWER : check.answer;
        const gapReasonNotes =
          reason === StockGapReason.OTHER ? words.trim() : null;
        const saved = correctedLines.get(item.id);
        const line = byId.get(item.id);
        if (
          !line &&
          reason === saved?.gapReason &&
          gapReasonNotes === (saved?.gapReasonNotes ?? null)
        ) {
          continue;
        }
        byId.set(item.id, {
          ...(line ?? {
            inventoryItemId: item.id,
            storageQuarters: saved!.storageQuarters,
          }),
          gapReason: reason,
          ...(gapReasonNotes !== null && { gapReasonNotes }),
        });
      }
      return [...byId.values()];
    },
    /** Says what is not as it was on the page before saving. */
    savedMessage: (
      submitted: SubmittedStockCount,
      sent: SubmitStockCountLineInput[],
    ) => {
      const saved = new Map(
        submitted.lines.map((line) => [line.inventoryItemId, line]),
      );
      const isReasonLost = sent.some(
        (line) => line.gapReason && !saved.get(line.inventoryItemId)?.gapReason,
      );
      const moved = items.flatMap((item) => {
        const line = saved.get(item.id);
        const before =
          checks.expected[item.id] ??
          correctedLines.get(item.id)?.expectedQuantity ??
          null;
        const now = line?.expectedQuantity ?? null;
        const gap = stockGap(line?.totalQuantity ?? null, now);
        return before !== null && gap !== null && before !== now
          ? [{ item, gap, hasReason: Boolean(line?.gapReason) }]
          : [];
      });
      if (moved.length === 0) {
        return isReasonLost
          ? 'Your count is saved, but your reasons were not kept.'
          : '';
      }
      const gaps = moved.map(
        ({ item, gap }) =>
          `${itemNames([item])} ${gap === 0 ? 'now has no difference' : `is now ${gapWords(gap, item.unit)}`}`,
      );
      return [
        'A sale or delivery was recorded while you counted.',
        `${gaps.join(', ')}.`,
        moved.some(({ gap, hasReason }) => gap !== 0 && !hasReason) &&
          `To give a reason, tap Record another ${phase === 'open' ? 'opening' : 'closing'} count.`,
        isReasonLost && 'Your earlier reason was not kept.',
      ]
        .filter(Boolean)
        .join(' ');
    },
  };
}
