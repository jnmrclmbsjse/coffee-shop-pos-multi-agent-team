import type { JournalMissingDay } from '@coffee-shop/shared';
import { useEffect, useRef, useState } from 'react';
import { LateButton } from './LateButton';
import { isShort, withdrawalText } from './bulk-total';

type Item = {
  ledgerId: string;
  day: JournalMissingDay;
  /** False after a lost answer, until the day has left the list. */
  isSaved: boolean;
};

/**
 * Saved days on which more GCash went out than came in. They stay until the
 * owner is done: no other part of the page asks for the withdrawal.
 */
export function useWithdrawalsToDo(
  ledgerId: string,
  missingDays: readonly JournalMissingDay[] | null,
) {
  const [items, setItems] = useState<Item[]>([]);
  const announced = useRef(new Set<Item>());

  const visible = items.filter(
    ({ ledgerId: owner, day, isSaved }) =>
      owner === ledgerId &&
      (isSaved ||
        (missingDays !== null &&
          !missingDays.some((other) => other.businessDate === day.businessDate))),
  );

  function remember(days: readonly JournalMissingDay[], isSaved: boolean) {
    const added = days
      .filter(isShort)
      .map((day) => ({ ledgerId, day, isSaved }));
    setItems((current) => [
      ...current.filter(
        (item) =>
          !added.some(
            ({ day }) =>
              item.ledgerId === ledgerId &&
              item.day.businessDate === day.businessDate,
          ),
      ),
      ...added,
    ]);
  }

  return {
    days: visible
      .map(({ day }) => day)
      .sort((left, right) => right.businessDate.localeCompare(left.businessDate)),
    /** These days were saved. */
    add: (days: readonly JournalMissingDay[]) => remember(days, true),
    /** Nobody knows whether these days were saved. */
    addUnconfirmed: (days: readonly JournalMissingDay[]) =>
      remember(days, false),
    /** True once for each day, and not again after a look at another ledger. */
    takeNew: () => {
      const fresh = visible.filter((item) => !announced.current.has(item));
      fresh.forEach((item) => announced.current.add(item));
      return fresh.length > 0;
    },
    clear: () =>
      setItems((current) => current.filter((item) => !visible.includes(item))),
  };
}

export function WithdrawalsToDo({
  todo,
  isWindowOpen,
  onDone,
}: {
  todo: ReturnType<typeof useWithdrawalsToDo>;
  /** The reminder takes the focus only after the window is closed. */
  isWindowOpen: boolean;
  onDone: () => void;
}) {
  const textRef = useRef<HTMLParagraphElement>(null);
  const text = withdrawalText(todo.days);
  const takeNew = useRef(todo.takeNew);
  takeNew.current = todo.takeNew;

  // It is at the top, and Save at the end of a long page.
  useEffect(() => {
    if (!text || isWindowOpen || !takeNew.current()) return;
    textRef.current?.focus({ preventScroll: true });
    textRef.current?.scrollIntoView?.({ block: 'center' });
  }, [text, isWindowOpen]);

  if (!text) return null;
  return (
    <section className="gcash-todo" aria-label="Still to do">
      <div>
        <strong>Still to do</strong>
        <p ref={textRef} tabIndex={-1}>
          {text}
        </p>
      </div>
      <LateButton
        key={text}
        onClick={() => {
          todo.clear();
          onDone();
        }}
      >
        Done
      </LateButton>
    </section>
  );
}
