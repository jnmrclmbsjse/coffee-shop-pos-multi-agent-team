import { CountMethod, type CountSheetItem } from '@coffee-shop/shared';
import { describe, expect, it } from 'vitest';
import { toCountColumns, type CountGroup } from './count-columns';

const group = (
  categoryName: string,
  count: number,
  item: Partial<CountSheetItem> = {},
): CountGroup => ({
  categoryId: categoryName,
  categoryName,
  items: Array.from(
    { length: count },
    (_, index) =>
      ({
        id: `${categoryName}${index + 1}`,
        countMethod: CountMethod.QUANTITY,
        reconciled: false,
        ...item,
      }) as CountSheetItem,
  ),
});
const names = (column: CountGroup[]) => column.map((part) => part.categoryName);
const ids = (columns: CountGroup[][]) =>
  columns.flat().flatMap((part) => part.items.map(({ id }) => id));

describe('toCountColumns', () => {
  it('keeps each category in one piece when the columns are about equal', () => {
    const [first, second] = toCountColumns([
      group('Ice', 2, { countMethod: CountMethod.LEVEL }),
      group('Cups', 3, { reconciled: true }),
      group('Lids', 2, { reconciled: true }),
      group('Dairy', 4),
      group('Others', 5),
    ]);
    expect(names(first)).toEqual(['Ice', 'Cups', 'Lids']);
    expect(names(second)).toEqual(['Dairy', 'Others']);
  });

  it('splits a category that would leave one column empty', () => {
    const [first, second] = toCountColumns([group('Stock', 16)]);
    expect([first[0]!.items.length, second[0]!.items.length]).toEqual([8, 8]);
    expect([Boolean(first[0]!.isRest), second[0]!.isRest]).toEqual([false, true]);
  });

  it('never changes the order, and loses no item', () => {
    for (const groups of [
      [],
      [group('A', 1)],
      [group('A', 1), group('B', 9), group('C', 2)],
      [group('A', 12), group('B', 1)],
    ]) {
      expect(ids(toCountColumns(groups))).toEqual(ids([groups]));
    }
  });

  it('leaves a short list as it is', () => {
    expect(toCountColumns([group('A', 3)])[1]).toEqual([]);
  });
});
