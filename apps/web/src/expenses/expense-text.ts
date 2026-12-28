import type { CashMovement } from '@coffee-shop/shared';

const MAX_AMOUNT_CENTS = 2_147_483_647;

export const SIGN_IN_AGAIN = 'Not saved. Sign in again, then save.';

export const AMOUNT_ERROR =
  'Enter an amount above zero, without commas, such as 50 or 1500.25.';

export function isSavableAmount(amountCents: number | null): boolean {
  return (
    amountCents !== null && amountCents >= 1 && amountCents <= MAX_AMOUNT_CENTS
  );
}

/** One line for a list: "Salary / Maya / Advance for Friday". */
export function expenseDetail({
  category,
  salaryStaffName,
  description,
}: Pick<CashMovement, 'category' | 'salaryStaffName' | 'description'>): string {
  return [category, salaryStaffName, description].filter(Boolean).join(' / ');
}
