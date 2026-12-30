import { createHash } from 'node:crypto';
import { addMoney, cents } from '@coffee-shop/shared';
import type { OldExpenseWording } from '@coffee-shop/shared';
import { suggestExpenseCategory } from './expense-suggestions';

export interface OldExpense {
  id: string;
  category: string | null;
  description: string;
  amountCents: number;
  expenseCategoryId: string | null;
  tradingDay: { businessDate: Date };
}

const tidy = (text: string | null): string =>
  (text ?? '').normalize('NFC').trim().replace(/\s+/g, ' ');

/**
 * Names the words of an expense, whatever their capitals and spaces. A page
 * sends it back in place of the words, so a save stays small with long texts.
 */
export function wordingId({
  category,
  description,
}: Pick<OldExpense, 'category' | 'description'>): string {
  const words = [category, description].map((text) => tidy(text).toLowerCase());
  return createHash('sha256')
    .update(JSON.stringify(words))
    .digest('hex')
    .slice(0, 32);
}

/** Two spellings used equally often: the one that comes first wins. */
function mostUsed(expenses: readonly OldExpense[]): OldExpense {
  const uses = new Map<string, { expense: OldExpense; count: number }>();
  for (const expense of expenses) {
    const spelling = JSON.stringify([
      tidy(expense.category),
      tidy(expense.description),
    ]);
    const use = uses.get(spelling) ?? { expense, count: 0 };
    uses.set(spelling, { ...use, count: use.count + 1 });
  }
  return [...uses.values()].reduce((most, use) =>
    use.count > most.count ? use : most,
  ).expense;
}

export function groupByWording(
  expenses: readonly OldExpense[],
): Map<string, OldExpense[]> {
  const groups = new Map<string, OldExpense[]>();
  for (const expense of expenses) {
    const id = wordingId(expense);
    const group = groups.get(id);
    if (group) group.push(expense);
    else groups.set(id, [expense]);
  }
  return groups;
}

export function toWordings(
  expenses: readonly OldExpense[],
  categories: readonly { id: string; name: string }[],
  staffNames: readonly string[],
): OldExpenseWording[] {
  return [...groupByWording(expenses)]
    .map(([id, group]) => {
      const spelling = mostUsed(group);
      const category = tidy(spelling.category) || null;
      const description = tidy(spelling.description);
      const dates = group
        .map(({ tradingDay }) =>
          tradingDay.businessDate.toISOString().slice(0, 10),
        )
        .sort();
      const links = new Set(group.map((expense) => expense.expenseCategoryId));
      const isSorted = links.size === 1 && !links.has(null);
      links.delete(null);
      // What the owner chose for the others with these words, if that is one.
      const link = links.size === 1 ? [...links][0]! : null;
      return {
        id,
        category,
        description,
        entryCount: group.length,
        totalCents: addMoney(
          ...group.map(({ amountCents }) => cents(amountCents)),
        ),
        firstDate: dates[0]!,
        lastDate: dates.at(-1)!,
        savedCategoryId: isSorted ? link : null,
        suggestedCategoryId: isSorted
          ? null
          : (categories.find((one) => one.id === link)?.id ??
            suggestExpenseCategory(
              { category, description },
              categories,
              staffNames,
            )),
      };
    })
    .sort(
      (left, right) =>
        right.entryCount - left.entryCount ||
        right.totalCents - left.totalCents ||
        left.description.localeCompare(right.description) ||
        (left.id < right.id ? -1 : 1),
    );
}
