import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import {
  countedTotal,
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
import { itemSelectLabel, toStorageQuarters } from './count-steps';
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
  couldNotLoad: boolean;
}

const LONGEST_WAIT_MS = 5000;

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
  enabled,
}: {
  phase: StockCountPhase;
  sheet: CountSheet | null;
  step: CountStep;
  values: Record<string, string>;
  storage: Record<string, string>;
  /** Of the count that this one corrects. An empty box keeps its answer. */
  correctedLines: Map<string, SubmittedStockCountLine>;
  enabled: boolean;
}) {
  const [checks, setChecks] = useState(NO_CUP_CHECKS);
  const [failedIds, setFailedIds] = useState<string[]>([]);
  const [announcement, setAnnouncement] = useState('');
  // Staff can submit before the page has rendered a number that just arrived.
  const expectedRef = useRef(checks.expected);
  const asked = useRef(new Set<string>());
  const pending = useRef<Promise<void>>(Promise.resolve());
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
      stored === undefined ? (saved?.storageQuarters ?? null) : stored;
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
    const countedQty = countedTotal(counted)!;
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
    let answer = NO_ANSWER;
    // A reason for "short" says nothing about "over", "Other" included.
    if (typed && gapQty !== null && typed.isShort === gapQty < 0) {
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
      needsReason: reasons.length > 0 && !isAnswered(answer) && !isSavedGap,
      couldNotLoad: failedIds.includes(item.id),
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
    setFailedIds((current) => current.filter((id) => !ids.includes(id)));
    const version = formVersion.current;
    const request = getExpectedAmounts({
      businessDate: sheet?.businessDay.businessDate ?? undefined,
      phase,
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
        setChecks((current) => ({
          ...current,
          expected: { ...current.expected, ...received },
        }));
        setAnnouncement(
          ready
            .flatMap(({ item, counted }) => {
              const total = countedTotal(counted)!;
              const expected = received[item.id] ?? null;
              const gap = stockGap(total, expected);
              return gap === null
                ? []
                : `${itemSelectLabel(item)}: ${countWords(total)} counted, ${countWords(expected!)} expected, ${gapWords(gap, item.unit)}`;
            })
            .join('. '),
        );
      },
      () => {
        if (version !== formVersion.current) return;
        for (const id of ids) asked.current.delete(id);
        setFailedIds((current) => [...current, ...ids]);
      },
    );
    pending.current = Promise.all([pending.current, request]).then(() => {});
  }

  const isTyping = ({ id }: CountSheetItem) =>
    [`${phase}-${id}`, `${phase}-${id}-storage`].includes(
      document.activeElement?.id ?? '',
    );

  // After a button such as "Still 100", and for a count that was continued.
  // While a box has the focus, its number may not be complete.
  useEffect(() => {
    ask(items.filter((item) => !isTyping(item)));
  }, [enabled, sheet, step, values, storage]);

  function replace(next: StoredCupChecks) {
    formVersion.current += 1;
    asked.current = new Set();
    expectedRef.current = next.expected;
    setChecks(next);
    setFailedIds([]);
    setAnnouncement('');
  }

  function withoutReason(expected = checks.expected) {
    return items.filter((item) => checkOf(item, expected)?.needsReason);
  }

  return {
    checks,
    checkOf,
    announcement,
    gapsWithoutReason: withoutReason(),
    clear: () => replace(NO_CUP_CHECKS),
    restore: replace,
    /** The reasons stay: the gap on the new day decides if they still fit. */
    forgetExpected: () => replace({ ...checks, expected: {} }),
    /** Put on the row of an item, to ask once staff leave its box. */
    rowEvents: (item: CountSheetItem) => ({
      onBlur: () => ask([item]),
      onKeyUp: (event: KeyboardEvent) => {
        if (event.key === 'Enter') ask([item]);
      },
    }),
    askAgain: (item: CountSheetItem) => ask([item]),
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
        if (check === null || !isAnswered(check.answer)) continue;
        const { reason, words } = check.answer;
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
    /** Says which numbers a sale or a delivery changed during the count. */
    movedMessage: (submitted: SubmittedStockCount) => {
      const moved = submitted.lines.flatMap((line) => {
        const item = items.find(({ id }) => id === line.inventoryItemId);
        const before =
          checks.expected[line.inventoryItemId] ??
          correctedLines.get(line.inventoryItemId)?.expectedQuantity ??
          null;
        const gap = stockGap(line.totalQuantity, line.expectedQuantity ?? null);
        return item &&
          before !== null &&
          gap !== null &&
          before !== line.expectedQuantity
          ? [
              `${itemSelectLabel(item)} ${gap === 0 ? 'now has no difference' : `is now ${gapWords(gap, item.unit)}`}`,
            ]
          : [];
      });
      return moved.length === 0
        ? ''
        : `The expected number changed while you counted: ${moved.join(', ')}.`;
    },
  };
}
