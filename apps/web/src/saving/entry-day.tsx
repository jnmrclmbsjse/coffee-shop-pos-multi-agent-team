import { shopDate } from '../reporting/format';
import { formatDate, formatFullDate, formatMoney } from '../ui/format';
import { bringIntoView } from './save-id';

export interface DayChange {
  businessDate: string;
  /** A save was refused, because it was for the day before. */
  wasRefused: boolean;
}

/** The day that a new cash entry goes into. The same rule for every form. */
export interface EntryDay {
  /** The day on the screen. The save sends it, and no other day takes it. */
  businessDate: string;
  /** Another day opened after the person started. */
  change: DayChange | null;
  onOtherDay: (openBusinessDate: string) => void;
}

/**
 * True when the server refused a save because another day is open now. The page
 * then shows that day, and the person decides again. Nothing is stored, also
 * not from an earlier try: the server looks for that one first.
 */
export function isOtherDayRefusal(
  error: unknown,
  day: EntryDay | undefined,
): boolean {
  const { code, openBusinessDate } = error as {
    code?: unknown;
    openBusinessDate?: unknown;
  };
  if (code !== 'OTHER_DAY_OPEN' || typeof openBusinessDate !== 'string') {
    return false;
  }
  day?.onOtherDay(openBusinessDate);
  return true;
}

/** Goes right above the button that saves. */
export function DayChangeNote({
  day,
  isEmpty,
}: {
  day: EntryDay | undefined;
  /** Nothing is chosen or typed yet, so there is nothing to check. */
  isEmpty: boolean;
}) {
  if (!day?.change) return null;
  const { businessDate, wasRefused } = day.change;
  return (
    <p
      className="pos-note is-warning"
      role="alert"
      ref={wasRefused ? bringIntoView : undefined}
    >
      {wasRefused && !isEmpty && 'This entry is not recorded yet. '}
      The open day is now {formatFullDate(businessDate)}.
      {!isEmpty &&
        ' This entry goes into that day. Check it before you record it.'}
    </p>
  );
}

/**
 * The answer to a save was lost, and its day closed after it. Without the amount
 * and the day, a person could think it was not saved and record it again.
 */
export function savedBeforeClose(
  businessDate: string,
  /** Null when the values were changed after the first try. */
  amountCents: number | null,
): string {
  const day = formatDate(businessDate);
  return [
    `${amountCents === null ? 'Your first try' : formatMoney(amountCents)} was saved in ${day}, before that day closed.`,
    ...(amountCents === null ? ['Your later change was not saved.'] : []),
    `Do not record it again. Ask the owner to check ${day}.`,
  ].join(' ');
}

/** " in 27 Dec 2026", or nothing when that is today. */
export function inOtherDay(businessDate: string | undefined): string {
  return !businessDate || businessDate === shopDate()
    ? ''
    : ` in ${formatDate(businessDate)}`;
}
