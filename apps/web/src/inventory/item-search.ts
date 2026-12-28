import type { SearchOption } from '../ui/SearchSelect';
import { itemLabel } from './delivery-words';

/** An item of the owner's list or of a count sheet. */
export interface NamedItem {
  id: string;
  name: string;
  size: string | null;
  unit?: string;
  category?: { name: string };
  categoryName?: string;
}

export const NOT_AN_ITEM = 'Choose an item from the list.';

/** What the list says when it is empty. */
export const emptyListWords = (items: readonly unknown[]) =>
  items.length === 0 ? 'There are no items yet.' : 'No item matches.';

/** By name, then by size: the same order for staff and the owner. */
export const byLabel = (a: NamedItem, b: NamedItem) =>
  itemLabel(a).localeCompare(itemLabel(b));

const categoryOf = (item: NamedItem) =>
  item.category?.name ?? item.categoryName;

const cache = new WeakMap<readonly NamedItem[], Map<string, string>>();

/**
 * The name and size. Only where those are the same for two items, also the
 * category, then the unit. Items with the same of all four look the same.
 */
export function labelIn(items: readonly NamedItem[], item: NamedItem): string {
  let labels = cache.get(items);
  if (!labels) {
    const count = new Map<string, number>();
    const add = (words: string) => count.set(words, (count.get(words) ?? 0) + 1);
    const withCategory = (one: NamedItem) =>
      [itemLabel(one), categoryOf(one)].join('\n');
    for (const one of items) {
      add(itemLabel(one));
      add(withCategory(one));
    }
    labels = new Map(
      items.map((one) => {
        const label = itemLabel(one);
        if (count.get(label) === 1) return [one.id, label];
        const isSameCategory = count.get(withCategory(one))! > 1;
        const more = [categoryOf(one), isSameCategory && one.unit]
          .filter(Boolean)
          .join(', ');
        return [one.id, more ? `${label} (${more})` : label];
      }),
    );
    cache.set(items, labels);
  }
  return labels.get(item.id) ?? itemLabel(item);
}

export function itemOptions<Item extends NamedItem>(
  items: readonly Item[],
  labelOf: (item: Item) => string = (item) => labelIn(items, item),
): SearchOption[] {
  return items.map((item) => {
    const label = labelOf(item);
    const unit = item.unit && label.endsWith(`, ${item.unit})`) && item.unit;
    return {
      id: item.id,
      label,
      name: item.name,
      detail: [item.size, categoryOf(item), unit].filter(Boolean).join(' · '),
    };
  });
}
