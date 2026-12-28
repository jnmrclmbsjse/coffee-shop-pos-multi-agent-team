import { BadRequestException } from '@nestjs/common';
import { CashMovementKind } from '@coffee-shop/shared';
import type { CreateCashMovementInput } from '@coffee-shop/shared';
import type { CashMovement, Prisma } from '@prisma/client';

type ExpenseDetails = Pick<
  CashMovement,
  | 'expenseCategoryId'
  | 'expenseCategoryNameSnapshot'
  | 'salaryStaffMemberId'
  | 'salaryStaffNameSnapshot'
>;

const NO_DETAILS: ExpenseDetails = {
  expenseCategoryId: null,
  expenseCategoryNameSnapshot: null,
  salaryStaffMemberId: null,
  salaryStaffNameSnapshot: null,
};

function refuse(reason: string, message: string): never {
  throw new BadRequestException({ message, reason });
}

/**
 * The button and the person of a cash movement that is about to be saved, or a
 * refusal when the button's rules are not met.
 *
 * Run it only for a new save. A repeat of an earlier save must be answered
 * first, also when that entry has no category or its button was hidden since.
 *
 * `corrected` is the entry being corrected. What it already has stays usable: a
 * hidden button, a person who left, and both names as they were saved.
 */
export async function resolveExpenseDetails(
  transaction: Pick<
    Prisma.TransactionClient,
    'expenseCategory' | 'staffMember'
  >,
  input: Omit<CreateCashMovementInput, 'clientGeneratedId'>,
  corrected: ExpenseDetails | null,
): Promise<ExpenseDetails> {
  if (input.kind !== CashMovementKind.EXPENSE) return NO_DETAILS;
  if (!input.expenseCategoryId) {
    // Only a page from before ADR 0032 sends no button. It shows this text
    // beside its category field, because the text has "category" in it. The
    // status must stay 400: that page reads a 409 as "the day was closed".
    refuse(
      'EXPENSE_CATEGORY_REQUIRED',
      'Not saved. This page is out of date. Reload the page, then choose a category for this expense.',
    );
  }

  const category = await transaction.expenseCategory.findUnique({
    where: { id: input.expenseCategoryId },
  });
  if (category === null) {
    refuse(
      'EXPENSE_CATEGORY_NOT_AVAILABLE',
      'Not saved. This expense category does not exist. Choose another one.',
    );
  }
  const keepsCategory = corrected?.expenseCategoryId === category.id;
  if (category.isHidden && !keepsCategory) {
    refuse(
      'EXPENSE_CATEGORY_NOT_AVAILABLE',
      `Not saved. The category "${category.name}" is hidden. Choose another one.`,
    );
  }
  if (category.needsDescription && !input.description?.trim()) {
    refuse(
      'EXPENSE_DESCRIPTION_REQUIRED',
      `Not saved. Write what "${category.name}" was for.`,
    );
  }

  const details: ExpenseDetails = {
    ...NO_DETAILS,
    expenseCategoryId: category.id,
    expenseCategoryNameSnapshot: keepsCategory
      ? corrected.expenseCategoryNameSnapshot
      : category.name,
  };
  const personId = input.salaryStaffMemberId?.toLowerCase() ?? null;
  if (!category.needsStaffName) {
    if (personId !== null) {
      refuse(
        'EXPENSE_STAFF_NOT_ALLOWED',
        `Not saved. "${category.name}" does not take a staff name.`,
      );
    }
    return details;
  }
  if (personId === null) {
    refuse(
      'EXPENSE_STAFF_REQUIRED',
      `Not saved. Choose who took the money for "${category.name}".`,
    );
  }
  if (corrected?.salaryStaffMemberId === personId) {
    return {
      ...details,
      salaryStaffMemberId: personId,
      salaryStaffNameSnapshot: corrected.salaryStaffNameSnapshot,
    };
  }
  const person = await transaction.staffMember.findFirst({
    where: { id: personId, isActive: true },
    select: { displayName: true },
  });
  if (person === null) {
    refuse(
      'EXPENSE_STAFF_NOT_AVAILABLE',
      'Not saved. This staff member is no longer active. Choose another person.',
    );
  }
  return {
    ...details,
    salaryStaffMemberId: personId,
    salaryStaffNameSnapshot: person.displayName,
  };
}
