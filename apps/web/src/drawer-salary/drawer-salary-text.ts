import type {
  ChangedDrawerSalary,
  UnconfirmedDrawerSalary,
} from '@coffee-shop/shared';
import { cutoffContaining } from '../compensation/domain';
import { shopDate } from '../reporting/format';
import { formatDate, formatMoney } from '../ui/format';

/** `16 to 31 Dec 2026`. A pay period never leaves its month. */
export function periodText(date: string): string {
  const { from, to } = cutoffContaining(date);
  return `${Number(from.slice(8))} to ${formatDate(to)}`;
}

export function periodHasEnded(date: string): boolean {
  return cutoffContaining(date).to < shopDate();
}

export function changeText(entry: ChangedDrawerSalary): string {
  const { advance, confirmed } = entry;
  const samePerson = entry.staffMemberId === advance.staffMemberId;
  let now = `changed to ${formatMoney(entry.amountCents)}`;
  if (entry.staffMemberId === null) {
    now += entry.category
      ? ` for ${entry.category}`
      : ' and is no longer an expense';
  } else if (!samePerson) {
    now += ` for ${entry.staffMemberName}`;
  }
  // "Changed to ₱500.00 after you confirmed ₱500.00" would explain nothing.
  const before =
    entry.amountCents === confirmed.amountCents
      ? `, but the Advance is ${formatMoney(advance.amountCents)}${samePerson ? '' : ` for ${confirmed.staffMemberName}`}`
      : ` after you confirmed ${formatMoney(confirmed.amountCents)}`;
  return `${confirmed.staffMemberName}: the drawer entry ${now}${before}.`;
}

export function changeAdvice(entry: ChangedDrawerSalary): string {
  const counted = formatMoney(entry.advance.amountCents);
  if (entry.staffMemberId === null) {
    return `Pay still counts ${counted}. If it was not salary, cancel the Advance.`;
  }
  const now = formatMoney(entry.amountCents);
  const [from, to] =
    entry.staffMemberId === entry.advance.staffMemberId
      ? ['', '']
      : [` for ${entry.confirmed.staffMemberName}`, ` for ${entry.staffMemberName}`];
  return `Pay still counts ${counted}${from}. To count ${now}${to}, cancel the Advance, then confirm the new amount.`;
}

/** Empty when no Advance can be the same money. */
export function nearbyText(entry: UnconfirmedDrawerSalary): string {
  // Another drawer entry is other money, unless staff recorded it twice.
  const advances = entry.nearbyAdvances.filter(
    ({ fromDrawer, amountCents }) =>
      !fromDrawer || amountCents === entry.amountCents,
  );
  if (advances.length === 0) return '';
  const found = advances
    .map(
      (advance) =>
        `${formatMoney(advance.amountCents)} on ${formatDate(advance.effectiveDate)}, “${advance.description}”`,
    )
    .join('; ');
  return `${entry.staffMemberName} already has ${advances.length === 1 ? 'an Advance' : `${advances.length} Advances`} near this date: ${found}. If it is the same money, choose Not salary.`;
}
