import { BadRequestException } from '@nestjs/common';
import {
  CashMovementKind,
  CashMovementPurpose,
  type CreateCashMovementInput,
} from '@coffee-shop/shared';

const KIND_OF_SWAP = {
  [CashMovementPurpose.GCASH_SENT]: CashMovementKind.CASH_IN,
  [CashMovementPurpose.GCASH_RECEIVED]: CashMovementKind.CASH_OUT,
};

export function isSwap(
  purpose: CashMovementPurpose | null | undefined,
): purpose is keyof typeof KIND_OF_SWAP {
  return purpose != null && purpose !== CashMovementPurpose.ORDINARY;
}

/** The database has the same rule, as `cash_movements_purpose_check`. */
export function assertPurposeFitsKind({
  kind,
  purpose,
}: Pick<CreateCashMovementInput, 'kind' | 'purpose'>): void {
  if (!isSwap(purpose) || KIND_OF_SWAP[purpose] === kind) return;
  throw new BadRequestException({
    message:
      kind === CashMovementKind.EXPENSE
        ? 'Not saved. An expense cannot be a GCash swap.'
        : 'Not saved. GCash sent adds cash to the drawer, and GCash received takes cash from it.',
    reason: 'GCASH_PURPOSE_NOT_ALLOWED',
  });
}

/**
 * The purpose of a correction. Only a page from before the swaps sends none. It
 * shows a swap as ordinary cash in or out, so it cannot know what it would lose.
 */
export function purposeOfCorrection(
  input: Pick<CreateCashMovementInput, 'kind' | 'purpose'>,
  corrected: { kind: string; purpose: string },
): CashMovementPurpose {
  if (input.purpose) return input.purpose;
  const purpose = corrected.purpose as CashMovementPurpose;
  if (!isSwap(purpose) || input.kind === CashMovementKind.EXPENSE) {
    return CashMovementPurpose.ORDINARY;
  }
  if (KIND_OF_SWAP[purpose] === input.kind) return purpose;
  // The status must stay 400: that page reads a 409 as "the day was closed".
  throw new BadRequestException({
    message:
      'Not saved. This page is out of date. Reload the page, then correct this GCash swap again.',
    reason: 'GCASH_PURPOSE_REQUIRED',
  });
}
