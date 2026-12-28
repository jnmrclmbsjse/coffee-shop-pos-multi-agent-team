import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { cents } from '@coffee-shop/shared';
import type {
  CreateExpenseCategoryInput,
  ExpenseCategory,
  ExpenseReadyAmount,
  ManagedExpenseCategory,
  UpdateExpenseCategoryInput,
} from '@coffee-shop/shared';
import { Prisma } from '@prisma/client';
import {
  savedEntryRemoved,
  saveRequestOnce,
} from '../client-requests/client-requests';
import { PrismaService } from '../prisma/prisma.service';
import { requireMoneyAtMost } from '../request-fields';

const withAmounts = {
  readyAmounts: { orderBy: { sortWeight: 'asc' } },
} satisfies Prisma.ExpenseCategoryInclude;

type CategoryRecord = Prisma.ExpenseCategoryGetPayload<{
  include: typeof withAmounts;
}>;

const inOrder = [
  { sortWeight: 'asc' },
  { name: 'asc' },
] satisfies Prisma.ExpenseCategoryOrderByWithRelationInput[];

@Injectable()
export class ExpenseCategoriesService {
  constructor(private readonly prisma: PrismaService) {}

  async listVisible(): Promise<ExpenseCategory[]> {
    const categories = await this.prisma.expenseCategory.findMany({
      where: { isHidden: false },
      include: withAmounts,
      orderBy: inOrder,
    });
    return categories.map(toButton);
  }

  async listAll(): Promise<ManagedExpenseCategory[]> {
    const categories = await this.prisma.expenseCategory.findMany({
      include: withAmounts,
      orderBy: inOrder,
    });
    return categories.map(toManaged);
  }

  create(input: CreateExpenseCategoryInput): Promise<ManagedExpenseCategory> {
    const readyAmounts = input.readyAmounts.map(({ label, amountCents }) => ({
      label,
      amountCents,
    }));
    return saveRequestOnce(
      this.prisma,
      {
        id: input.clientGeneratedId,
        operation: 'expense-category.create',
        content: { name: input.name, readyAmounts },
      },
      async (id) => {
        const saved = await this.prisma.expenseCategory.findUnique({
          where: { id },
          include: withAmounts,
        });
        if (saved === null) throw savedEntryRemoved();
        return toManaged(saved);
      },
      (remember) =>
        this.refusingUsedNames(() =>
          this.prisma.$transaction(async (transaction) => {
            requireReadyAmounts(readyAmounts);
            const { _max } = await transaction.expenseCategory.aggregate({
              _max: { sortWeight: true },
            });
            const created = await transaction.expenseCategory.create({
              data: {
                name: input.name,
                sortWeight: (_max.sortWeight ?? 0) + 1,
                readyAmounts: { create: toRows(readyAmounts) },
              },
              include: withAmounts,
            });
            await Promise.all(remember(transaction, created.id));
            return toManaged(created);
          }),
        ),
    );
  }

  async update(
    id: string,
    input: UpdateExpenseCategoryInput,
  ): Promise<ManagedExpenseCategory> {
    requireReadyAmounts(input.readyAmounts ?? []);
    return this.refusingUsedNames(() =>
      this.prisma.$transaction(async (transaction) => {
        // Locks the row, so two saves cannot mix their ready amounts. Prisma
        // updates nothing without a value, and only the amounts may be sent.
        const { count } = await transaction.expenseCategory.updateMany({
          where: { id },
          data: {
            name: input.name,
            isHidden: input.isHidden,
            updatedAt: new Date(),
          },
        });
        if (count === 0) {
          throw new NotFoundException('Expense category was not found');
        }
        if (input.readyAmounts) {
          await transaction.expenseReadyAmount.deleteMany({
            where: { expenseCategoryId: id },
          });
          await transaction.expenseReadyAmount.createMany({
            data: toRows(input.readyAmounts).map((row) => ({
              ...row,
              expenseCategoryId: id,
            })),
          });
        }
        return toManaged(
          await transaction.expenseCategory.findUniqueOrThrow({
            where: { id },
            include: withAmounts,
          }),
        );
      }),
    );
  }

  async order(ids: string[]): Promise<ManagedExpenseCategory[]> {
    await this.prisma.$transaction(async (transaction) => {
      const saved = await transaction.expenseCategory.findMany({
        select: { id: true },
      });
      if (
        saved.length !== ids.length ||
        saved.some(({ id }) => !ids.includes(id))
      ) {
        throw new ConflictException({
          message:
            'Not saved. The list of buttons changed since you opened it. Open it again.',
          reason: 'EXPENSE_CATEGORIES_CHANGED',
        });
      }
      // One row order for every request, so two saves cannot wait for each other.
      for (const { id } of [...saved].sort((a, b) => (a.id < b.id ? -1 : 1))) {
        await transaction.expenseCategory.update({
          where: { id },
          data: { sortWeight: ids.indexOf(id) + 1 },
        });
      }
    });
    return this.listAll();
  }

  /** A used request ID also fails here, but `saveOnce` then finds that save. */
  private async refusingUsedNames<T>(save: () => Promise<T>): Promise<T> {
    try {
      return await save();
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException({
          message:
            'Not saved. Another button has this name. It can be a hidden one.',
          reason: 'EXPENSE_CATEGORY_NAME_TAKEN',
        });
      }
      throw error;
    }
  }
}

function requireReadyAmounts(readyAmounts: ExpenseReadyAmount[]): void {
  for (const { amountCents } of readyAmounts) {
    requireMoneyAtMost('A ready amount', amountCents);
  }
}

function toRows(readyAmounts: ExpenseReadyAmount[]) {
  return readyAmounts.map(({ label, amountCents }, index) => ({
    label,
    amountCents,
    sortWeight: index + 1,
  }));
}

function toButton(category: CategoryRecord): ExpenseCategory {
  return {
    id: category.id,
    name: category.name,
    needsStaffName: category.needsStaffName,
    needsDescription: category.needsDescription,
    readyAmounts: category.readyAmounts.map(({ label, amountCents }) => ({
      label,
      amountCents: cents(amountCents),
    })),
  };
}

function toManaged(category: CategoryRecord): ManagedExpenseCategory {
  return { ...toButton(category), isHidden: category.isHidden };
}
