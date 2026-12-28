import { cents, type MoneyCents } from '@coffee-shop/shared';
import { JournalApiError } from './api';

export type CurrencyResult =
  | { cents: MoneyCents; error?: never }
  | { cents?: never; error: string };

export function currencyToCents(
  value: string,
  label: string,
  options: { allowZero: boolean; allowNegative?: boolean },
): CurrencyResult {
  const trimmed = value.trim();
  if (!trimmed) return { error: `Enter a ${label.toLowerCase()}.` };
  if (!/^-?\d+(?:\.\d{0,2})?$/.test(trimmed)) {
    return { error: `${label} must be a valid amount with up to 2 decimal places.` };
  }

  const negative = trimmed.startsWith('-');
  const unsigned = negative ? trimmed.slice(1) : trimmed;
  const [pesos = '0', centavos = ''] = unsigned.split('.');
  const amount = Number(pesos) * 100 + Number(centavos.padEnd(2, '0'));
  const signedAmount = negative ? -amount : amount;

  if (!Number.isSafeInteger(signedAmount)) {
    return { error: `${label} is too large.` };
  }
  if (!options.allowNegative && signedAmount < 0) {
    return { error: `${label} cannot be negative.` };
  }
  if (!options.allowZero && signedAmount === 0) {
    return { error: `${label} must be greater than ₱0.00.` };
  }
  return { cents: cents(signedAmount) };
}

export function amountForInput(amountCents: number): string {
  const sign = amountCents < 0 ? '-' : '';
  const absolute = Math.abs(amountCents);
  return `${sign}${Math.trunc(absolute / 100)}.${String(absolute % 100).padStart(2, '0')}`;
}

export const MAX_RENT_PERCENT_BASIS_POINTS = 10_000;

export type BasisPointsResult =
  | { basisPoints: number; error?: never }
  | { basisPoints?: never; error: string };

/**
 * Convert a typed percentage to the basis points the API takes. The conversion
 * happens at the edge on purpose: a float percent is never held in state and
 * never sent (ADR 0001 §1, ADR 0018 §4).
 */
export function percentToBasisPoints(value: string): BasisPointsResult {
  const trimmed = value.trim();
  if (!trimmed) return { error: 'Enter a rent percentage.' };
  if (!/^\d+(?:\.\d{0,2})?$/.test(trimmed)) {
    return {
      error:
        'Rent percentage must be a number with up to 2 decimal places, and cannot be negative.',
    };
  }

  const [whole = '0', fraction = ''] = trimmed.split('.');
  const basisPoints = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  if (!Number.isSafeInteger(basisPoints)) {
    return { error: 'Rent percentage is too large.' };
  }
  if (basisPoints > MAX_RENT_PERCENT_BASIS_POINTS) {
    return { error: 'Rent percentage cannot be more than 100%.' };
  }
  return { basisPoints };
}

/** Render basis points back into a percentage for the settings field. */
export function basisPointsForInput(basisPoints: number): string {
  const whole = Math.trunc(basisPoints / 100);
  const fraction = String(Math.abs(basisPoints) % 100).padStart(2, '0');
  return fraction === '00'
    ? String(whole)
    : `${whole}.${fraction.replace(/0$/, '')}`;
}

export function formatPercent(basisPoints: number): string {
  return `${basisPointsForInput(basisPoints)}%`;
}

/** The server's answer when it saved nothing. Without one, it may have. */
export function refusalOf(error: unknown): JournalApiError | null {
  return error instanceof JournalApiError && error.status < 500 ? error : null;
}

/**
 * What to say after a save of one entry failed. `isRetry`: an earlier try of
 * the same new withdrawal got no answer, so that one can still be saved.
 */
export function entryProblem(
  error: unknown,
  {
    kind,
    isEdit,
    isRetry,
  }: { kind: 'deposit' | 'withdrawal'; isEdit: boolean; isRetry: boolean },
): { title: string; text: string } {
  const refusal = refusalOf(error);
  if (refusal?.reason === 'ALREADY_SAVED_DIFFERENTLY') {
    return {
      title: 'Your first try was saved',
      text: 'It has the values you entered then. Your later changes were not saved. Close this window and edit it in the list.',
    };
  }

  const label = kind === 'deposit' ? 'Deposit' : 'Withdrawal';
  const words = refusal?.messages.join(' ') ?? '';
  // A 409 comes from the look at the earlier try. Any other refusal can come
  // before the server looks for it.
  if (refusal && (!isRetry || refusal.status === 409)) {
    return { title: `${label} not saved`, text: words };
  }
  const advice =
    kind === 'withdrawal' && !isEdit
      ? 'You can save it again in this window: it will not be recorded twice. If you close the window, check the list before you record it again.'
      : 'Close this window and check the list before you save again.';
  return {
    title: `${label} not confirmed`,
    text: `${words} We could not confirm that this ${isEdit ? 'change' : kind} was saved. ${advice}`.trim(),
  };
}
