import type { JournalMissingDay } from '@coffee-shop/shared';
import { useState } from 'react';
import { currencyToCents } from '../journal/domain';
import { formatDay, formatMoney } from '../ui/format';

export type TickedDay = { day: JournalMissingDay; amount: string };

export function isWrongAmount(amount: string): boolean {
  return (
    currencyToCents(amount, 'Deposit amount', { allowZero: true }).error !==
    undefined
  );
}

const totalText = (cents: number) => `Total to move ${formatMoney(cents)}`;

function leftOutText(days: readonly JournalMissingDay[]): string {
  if (days.length === 0) return '';
  const amount = formatMoney(
    days.reduce((sum, day) => sum + day.gcash!.shortfallCents, 0),
  );
  return days.length === 1
    ? `Does not include ${amount} that went out on ${shortDate(days[0]!.businessDate)}. Record a withdrawal for it.`
    : `Does not include ${amount} that went out on ${days.length} of the ticked days. Record a withdrawal for each.`;
}

export const isShort = (day: JournalMissingDay) =>
  (day.gcash?.shortfallCents ?? 0) > 0;

/** A notice with these words must be seen: nothing else asks for the withdrawal. */
export const REMINDER = 'Still to do:';

/** Goes after "… recorded.", because only the owner can do it. */
export function withdrawalReminder(days: readonly JournalMissingDay[]): string {
  const parts = days
    .filter(isShort)
    .map(
      (day) =>
        `of ${formatMoney(day.gcash!.shortfallCents)} for ${shortDate(day.businessDate)}`,
    );
  if (parts.length === 0) return '';
  const last = parts.pop()!;
  const list = parts.length ? `${parts.join(', ')} and ${last}` : last;
  return ` ${REMINDER} record a withdrawal ${list}.`;
}

export type BulkTotalText = {
  main: string;
  leftOut: string;
  /** Every text that a tick can bring, so the room for it is there already. */
  room: { main: string[]; leftOut: string[] };
};

export function bulkTotalText(
  ticked: readonly TickedDay[],
  days: readonly JournalMissingDay[],
): BulkTotalText {
  let totalCents = 0;
  let wrong = 0;
  for (const { amount } of ticked) {
    const parsed = currencyToCents(amount, 'Deposit amount', {
      allowZero: true,
    });
    if (parsed.error === undefined) totalCents += parsed.cents;
    else wrong += 1;
  }
  const short = days.filter(isShort);
  return {
    main: wrong
      ? `Fix ${wrong} ${wrong === 1 ? 'amount' : 'amounts'} to see the total`
      : totalText(totalCents),
    leftOut: wrong
      ? ''
      : leftOutText(ticked.map(({ day }) => day).filter(isShort)),
    room: {
      main: [`Fix ${days.length} amounts to see the total`],
      leftOut: [
        ...short.map((day) => leftOutText([day])),
        ...(short.length > 1 ? [leftOutText(short)] : []),
      ],
    },
  };
}

/** "24 Dec" */
const shortDate = (businessDate: string) =>
  formatDay(businessDate).replace(/^\S+ /, '');

/** Where a suggestion comes from. Swaps of zero are left out. */
export function gcashSources(day: JournalMissingDay): string | null {
  if (!day.gcash) return null;
  const { onlineSalesCents, receivedCents, sentCents } = day.gcash;
  return [
    `Online ${formatMoney(onlineSalesCents)}`,
    receivedCents ? `+ GCash received ${formatMoney(receivedCents)}` : '',
    sentCents ? `− GCash sent ${formatMoney(sentCents)}` : '',
  ]
    .filter(Boolean)
    .join(' ');
}

export function shortfallText(day: JournalMissingDay): string | null {
  if (!isShort(day)) return null;
  const amount = formatMoney(day.gcash!.shortfallCents);
  // Refunds alone can also take a day below zero.
  return day.gcash!.sentCents
    ? `${amount} more GCash was sent than came in from sales and customers.`
    : `${amount} more was refunded online than came in.`;
}

/**
 * The page can still hold the days of the last ledger while the new ones load.
 * They count as not loaded, so no amount crosses from one ledger to another.
 */
export function useOwnDays(
  ledgerId: string,
  days: JournalMissingDay[] | null,
  loading: boolean,
): JournalMissingDay[] | null {
  const [seen, setSeen] = useState({ ledgerId, old: loading ? days : null });
  if (seen.ledgerId !== ledgerId) setSeen({ ledgerId, old: days });
  return seen.ledgerId !== ledgerId || days === seen.old ? null : days;
}
