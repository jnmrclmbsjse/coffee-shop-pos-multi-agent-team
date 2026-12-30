import { CountMethod, type CountSheetItem } from '@coffee-shop/shared';

export interface CountGroup {
  categoryId: string;
  categoryName: string;
  items: CountSheetItem[];
  /** The rest of a category that started in the first column. */
  isRest?: boolean;
}

/** About the height of an item at the counter and in storage together. */
function room(item: CountSheetItem): number {
  if (item.countMethod === CountMethod.LEVEL) return 185;
  if (item.openOneMeasured) return 265;
  return item.reconciled ? 178 : 134;
}
const HEADING_ROOM = 72;
/** A list this short keeps each category in one piece. */
const SHORT_LIST = 4;
/** One column may have this part of the room before a category is split. */
const LARGEST_PART = 0.62;

/**
 * Two columns of about the same height, each read from top to bottom. The
 * place of an item depends on the sheet only: it is the same in both steps, and
 * nothing that staff type or open moves an item to the other column.
 */
export function toCountColumns(
  groups: CountGroup[],
): [CountGroup[], CountGroup[]] {
  const items = groups.flatMap((group) => group.items);
  const roomOf = (part: CountGroup[]) =>
    part.reduce(
      (sum, group) =>
        group.items.reduce((rows, item) => rows + room(item), sum) +
        HEADING_ROOM,
      0,
    );
  const cutAt = (count: number): [CountGroup[], CountGroup[]] => {
    const first: CountGroup[] = [];
    const second: CountGroup[] = [];
    let left = count;
    for (const group of groups) {
      const taken = Math.max(0, Math.min(left, group.items.length));
      left -= taken;
      if (taken > 0) first.push({ ...group, items: group.items.slice(0, taken) });
      if (taken < group.items.length) {
        second.push({
          ...group,
          items: group.items.slice(taken),
          isRest: taken > 0,
        });
      }
    }
    return [first, second];
  };
  const higher = ([first, second]: [CountGroup[], CountGroup[]]) =>
    Math.max(roomOf(first), roomOf(second));
  const best = (cuts: [CountGroup[], CountGroup[]][]) =>
    cuts.reduce((one, other) => (higher(other) < higher(one) ? other : one));

  const all = items.map((_, index) => cutAt(index + 1));
  if (all.length === 0) return [[], []];
  const whole = best(all.filter(([, second]) => !second[0]?.isRest));
  if (
    items.length <= SHORT_LIST ||
    higher(whole) <= LARGEST_PART * roomOf(groups)
  ) {
    return whole;
  }
  return best([whole, ...all]);
}
