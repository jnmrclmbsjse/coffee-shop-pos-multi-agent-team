import { useEffect, useState } from 'react';
import {
  SuggestionResponse,
  type ClosingSuggestion,
  type CounterStock,
  type CountSheetItem,
  type SubmitStockCountLineInput,
} from '@coffee-shop/shared';
import { getClosingSuggestions } from './api';
import {
  fromSuggestionKey,
  noSuggestionWords,
  responseTo,
  suggestionKey,
} from './closing-suggestions';
import { openKey } from './count-draft';

type ByItem = Record<string, string>;

/** What the row says. `EMPTY` only keeps the room. */
export type SuggestionOnRow =
  | { state: 'EMPTY' }
  | { state: 'NONE'; words: string }
  | {
      state: 'OPEN';
      suggestion: CounterStock;
      mayBeTooHighFor: string[];
      /** It was accepted before, and is another one now. */
      hasChanged: boolean;
    }
  | { state: SuggestionResponse; suggestion: CounterStock };

const isBlank = (values: ByItem, itemId: string) =>
  !values[itemId] && !values[openKey(itemId)];

/**
 * The suggestions beside a new closing count (ADR 0041). They load after the
 * page. When they do not load, staff count as they did before there were any.
 */
export function useClosingSuggestions({
  isOn,
  round,
  items,
  values,
  onAskAgain,
}: {
  /** A new closing count is on the page, not a correction. */
  isOn: boolean;
  /** Another day, or another count of this day, asks again. */
  round: string;
  items: CountSheetItem[];
  values: ByItem;
  /** Takes out the counter answers of these items. */
  onAskAgain: (itemIds: string[]) => void;
}) {
  const [loaded, setLoaded] = useState<Map<string, ClosingSuggestion> | null>(
    null,
  );
  /** The suggestion that staff saw when they answered, by item. */
  const [seen, setSeen] = useState<ByItem>({});
  const [askedAgain, setAskedAgain] = useState<string[]>([]);
  const canHaveOne = items.some(({ suggestAtClosing }) => suggestAtClosing);

  useEffect(() => {
    setLoaded(null);
    if (!isOn || !canHaveOne) return;
    let isCurrent = true;
    getClosingSuggestions().then(
      (answer) => {
        if (!isCurrent || !Array.isArray(answer.items)) return;
        setLoaded(
          new Map(answer.items.map((item) => [item.inventoryItemId, item])),
        );
      },
      () => {},
    );
    return () => {
      isCurrent = false;
    };
  }, [isOn, canHaveOne, round]);

  // An unfinished count can hold a "Looks right" for what is not so any more.
  useEffect(() => {
    if (loaded === null) return;
    const outOfDate = items.filter((item) => {
      const key = seen[item.id];
      const now = loaded.get(item.id)?.suggestion;
      return (
        key !== undefined &&
        now != null &&
        suggestionKey(now) !== key &&
        onRow(item)?.state !== SuggestionResponse.CHANGED
      );
    });
    if (outOfDate.length === 0) return;
    const ids = outOfDate.map(({ id }) => id);
    setSeen((current) => without(current, ids));
    setAskedAgain(ids);
    onAskAgain(ids);
    // Only when they arrive. After that, the save works them out again.
  }, [loaded]);

  function onRow(item: CountSheetItem): SuggestionOnRow | null {
    if (!isOn || !item.suggestAtClosing) return null;
    const key = seen[item.id];
    if (key !== undefined && !isBlank(values, item.id)) {
      const suggestion = fromSuggestionKey(key);
      // Milk can have one of its two answers, and that one is as suggested.
      const isPart =
        !values[item.id] || (item.openOneMeasured && !values[openKey(item.id)]);
      const isSoFar =
        (!values[item.id] || Number(values[item.id]) === suggestion.quantity) &&
        (!values[openKey(item.id)] ||
          values[openKey(item.id)] === suggestion.level);
      if (!isPart || !isSoFar) {
        return { state: responseTo(item, values, suggestion), suggestion };
      }
      return {
        state: 'OPEN',
        suggestion,
        mayBeTooHighFor: loaded?.get(item.id)?.mayBeTooHighFor ?? [],
        hasChanged: false,
      };
    }
    const found = loaded?.get(item.id);
    // Counted before it came: then it has nothing to add.
    if (!found || !isBlank(values, item.id)) return { state: 'EMPTY' };
    if (found.suggestion === null) {
      const words = found.reason && noSuggestionWords(item, found.reason);
      return words ? { state: 'NONE', words } : { state: 'EMPTY' };
    }
    return {
      state: 'OPEN',
      suggestion: found.suggestion,
      mayBeTooHighFor: found.mayBeTooHighFor,
      hasChanged: askedAgain.includes(item.id),
    };
  }

  return {
    seen,
    onRow,
    canHaveOne: isOn && canHaveOne,
    hasAny: [...(loaded?.values() ?? [])].some(
      ({ suggestion }) => suggestion !== null,
    ),
    restore: (stored: ByItem) => {
      setSeen(stored);
      setAskedAgain([]);
    },
    /** Staff answered this item, or emptied it. `next` is what is there now. */
    answered(item: CountSheetItem, next: ByItem) {
      const row = onRow(item);
      setAskedAgain((current) => current.filter((id) => id !== item.id));
      if (isBlank(next, item.id)) {
        setSeen((current) => without(current, [item.id]));
      } else if (row?.state === 'OPEN') {
        setSeen((current) => ({
          ...current,
          [item.id]: suggestionKey(row.suggestion),
        }));
      }
    },
    addResponses(lines: SubmitStockCountLineInput[]) {
      if (!isOn) return lines;
      const byId = new Map(items.map((item) => [item.id, item]));
      return lines.map((line) => {
        const item = byId.get(line.inventoryItemId);
        const key = seen[line.inventoryItemId];
        const hasCounter =
          line.quantity !== undefined || line.level !== undefined;
        return item && key !== undefined && hasCounter
          ? {
              ...line,
              suggestionResponse: responseTo(item, values, fromSuggestionKey(key)),
            }
          : line;
      });
    },
  };
}

const without = (entries: ByItem, ids: string[]) =>
  Object.fromEntries(Object.entries(entries).filter(([id]) => !ids.includes(id)));
