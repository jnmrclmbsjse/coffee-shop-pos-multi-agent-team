import { BadRequestException, Injectable } from '@nestjs/common';
import type {
  OldExpenseList,
  SortOldExpensesInput,
} from '@coffee-shop/shared';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { groupByWording, toWordings } from './old-expense-wordings';

/** Only the newest version of an entry counts in a report. */
const NEWEST_EXPENSE = {
  kind: 'EXPENSE',
  amendedBy: { is: null },
} satisfies Prisma.CashMovementWhereInput;

export const WITHOUT_CATEGORY = {
  ...NEWEST_EXPENSE,
  expenseCategoryId: null,
} satisfies Prisma.CashMovementWhereInput;

/** Without a category, or with one that was added here. Never a button entry. */
const OLD_EXPENSE = {
  ...NEWEST_EXPENSE,
  OR: [{ expenseCategoryId: null }, { categoryAddedAt: { not: null } }],
} satisfies Prisma.CashMovementWhereInput;

/** Gives old expenses a category (ADR 0040). It changes nothing else of them. */
@Injectable()
export class OldExpensesService {
  constructor(private readonly prisma: PrismaService) {}

  async list(): Promise<OldExpenseList> {
    const [expenses, categories, staff] = await Promise.all([
      this.findOldExpenses(this.prisma),
      this.prisma.expenseCategory.findMany({
        orderBy: [{ sortWeight: 'asc' }, { name: 'asc' }],
      }),
      this.prisma.staffMember.findMany({ select: { displayName: true } }),
    ]);
    return {
      categories: categories.map(({ id, name, isHidden, needsStaffName }) => ({
        id,
        name,
        isHidden,
        needsStaffName,
      })),
      wordings: toWordings(
        expenses,
        categories.filter(({ isHidden }) => !isHidden),
        staff.map(({ displayName }) => displayName),
      ),
    };
  }

  /**
   * The last save wins. A wording that is gone is left out: its entry was
   * corrected since, and the fresh list no longer has it.
   */
  async sort(
    { choices }: SortOldExpensesInput,
    userId: string,
  ): Promise<OldExpenseList> {
    const chosen = new Map(
      choices.map(({ wordingId, expenseCategoryId }) => [
        wordingId,
        expenseCategoryId.toLowerCase(),
      ]),
    );
    await this.prisma.$transaction(async (transaction) => {
      const names = await this.findChosenNames(transaction, chosen.values());
      // One order for every save, so two saves cannot wait for each other. Not
      // "FOR UPDATE", which would also hold up a correction by staff.
      await transaction.$queryRaw(
        Prisma.sql`SELECT "id" FROM "cash_movements"
          WHERE "kind" = 'EXPENSE'
            AND ("expense_category_id" IS NULL OR "category_added_at" IS NOT NULL)
          ORDER BY "id"
          FOR NO KEY UPDATE`,
      );
      const groups = groupByWording(await this.findOldExpenses(transaction));
      const idsOf = new Map<string, string[]>();
      for (const [wordingId, categoryId] of chosen) {
        const ids = (groups.get(wordingId) ?? [])
          // The same choice again must not change who sorted it, and when.
          .filter((expense) => expense.expenseCategoryId !== categoryId)
          .map(({ id }) => id);
        idsOf.set(categoryId, [...(idsOf.get(categoryId) ?? []), ...ids]);
      }
      const categoryAddedAt = new Date();
      for (const [expenseCategoryId, ids] of idsOf) {
        if (ids.length === 0) continue;
        await transaction.cashMovement.updateMany({
          where: { ...OLD_EXPENSE, id: { in: ids } },
          data: {
            expenseCategoryId,
            expenseCategoryNameSnapshot: names.get(expenseCategoryId)!,
            categoryAddedAt,
            categoryAddedByUserId: userId,
          },
        });
      }
    });
    return this.list();
  }

  private findOldExpenses(transaction: Prisma.TransactionClient) {
    return transaction.cashMovement.findMany({
      where: OLD_EXPENSE,
      select: {
        id: true,
        category: true,
        description: true,
        amountCents: true,
        expenseCategoryId: true,
        tradingDay: { select: { businessDate: true } },
      },
      orderBy: [{ recordedAt: 'desc' }, { id: 'asc' }],
    });
  }

  private async findChosenNames(
    transaction: Prisma.TransactionClient,
    categoryIds: Iterable<string>,
  ): Promise<Map<string, string>> {
    const ids = [...new Set(categoryIds)];
    const categories = await transaction.expenseCategory.findMany({
      where: { id: { in: ids } },
    });
    const refuse = (message: string) => {
      throw new BadRequestException({
        message,
        reason: 'EXPENSE_CATEGORY_NOT_AVAILABLE',
      });
    };
    if (categories.length < ids.length) {
      refuse(
        'One of the categories does not exist any more. Choose another one.',
      );
    }
    const hidden = categories.find(({ isHidden }) => isHidden);
    if (hidden) {
      refuse(`The category "${hidden.name}" is hidden. Choose another one.`);
    }
    return new Map(categories.map(({ id, name }) => [id, name]));
  }
}
