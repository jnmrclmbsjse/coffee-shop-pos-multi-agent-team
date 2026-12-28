import type {
  ChangedDrawerSalary,
  UnconfirmedDrawerSalary,
} from '@coffee-shop/shared';
import { cutoffContaining } from '../compensation/domain';
import { formatDate, formatMoney } from '../ui/format';

/** `16 to 31 Dec 2026`. A pay period never leaves its month. */
export function periodText(date: string): string {
  const { from, to } = cutoffContaining(date);
  return `${Number(from.slice(8))} to ${formatDate(to)}`;
}

export function changeText(entry: ChangedDrawerSalary): string {
  const now = formatMoney(entry.amountCents);
  const before = formatMoney(entry.confirmed.amountCents);
  const person = entry.confirmed.staffMemberName;
  if (entry.staffMemberId === null) {
    return entry.category
      ? `The drawer entry changed to ${now} for ${entry.category} after you confirmed ${before} as salary for ${person}.`
      : `The drawer entry is now ${now} and no longer an expense. You confirmed ${before} as salary for ${person}.`;
  }
  if (entry.staffMemberId !== entry.advance.staffMemberId) {
    return `The drawer entry changed to ${now} for ${entry.staffMemberName} after you confirmed ${before} for ${person}.`;
  }
  return `The drawer entry changed to ${now} after you confirmed ${before}.`;
}

export function nearbyText(entry: UnconfirmedDrawerSalary): string {
  const found = entry.nearbyAdvances
    .map(
      (advance) =>
        `${formatMoney(advance.amountCents)} on ${formatDate(advance.effectiveDate)}, “${advance.description}”`,
    )
    .join('; ');
  const count = entry.nearbyAdvances.length;
  return `${entry.staffMemberName} already has ${count === 1 ? 'an Advance' : `${count} Advances`} near this date: ${found}. Check that it is not the same money.`;
}
