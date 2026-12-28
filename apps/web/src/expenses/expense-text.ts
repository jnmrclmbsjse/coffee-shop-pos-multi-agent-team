import {
  atMostMoney,
  type CashMovement,
  largestCorrection,
} from '@coffee-shop/shared';

export const SIGN_IN_AGAIN = 'Not saved. Sign in again, then save.';

export const AMOUNT_ERROR =
  'Enter an amount above zero, without commas, such as 50 or 1500.25.';

/** `replacedCents` is the amount of the entry that a correction replaces. */
export function amountProblem(
  amountCents: number | null,
  { what = 'The amount', replacedCents = 0 } = {},
): string | undefined {
  if (amountCents === null || amountCents < 1) return AMOUNT_ERROR;
  const largest = largestCorrection(replacedCents);
  return amountCents > largest ? atMostMoney(what, largest) : undefined;
}

/** One line for a list: "Salary / Maya / Advance for Friday". */
export function expenseDetail({
  category,
  salaryStaffName,
  description,
}: Pick<CashMovement, 'category' | 'salaryStaffName' | 'description'>): string {
  return [category, salaryStaffName, description].filter(Boolean).join(' / ');
}
