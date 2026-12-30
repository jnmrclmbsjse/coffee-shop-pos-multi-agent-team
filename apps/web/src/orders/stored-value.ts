import type { LineItem, UpdateOrderLineInput } from '@coffee-shop/shared';

/** What the "Edit item" window can change. */
export type LineChoices = Required<Omit<UpdateOrderLineInput, 'quantity'>>;

/** What an order that was just read says about a value that got no answer. */
export type StoredValue = 'saved' | 'unchanged' | 'changedElsewhere';

function isSame(one: unknown, other: unknown): boolean {
  const text = (value: unknown) =>
    JSON.stringify(Array.isArray(value) ? [...value].sort() : value);
  return text(one) === text(other);
}

/**
 * `known` has the value before the first try, and each value sent since. A
 * different one can still arrive, so then the value is sent again even when the
 * order has it already.
 *
 * Another till that puts back a known value cannot be told apart from no change.
 */
export function compareValue(
  stored: unknown,
  wanted: unknown,
  known: unknown[],
): StoredValue {
  const [, ...sent] = known;
  if (isSame(stored, wanted) && sent.every((value) => isSame(value, wanted))) {
    return 'saved';
  }
  return [wanted, ...known].some((value) => isSame(stored, value))
    ? 'unchanged'
    : 'changedElsewhere';
}

export function choicesOf(line: LineItem): LineChoices {
  const { preferences, preferenceNote, discountKind, freeUpsizeCount } = line;
  return {
    preferences,
    preferenceNote,
    discountKind,
    freeUpsizeCount,
    shotChange: line.shotChange ?? 0,
  };
}

const CHOICES = [
  'preferences',
  'preferenceNote',
  'discountKind',
  'freeUpsizeCount',
  'shotChange',
] as const;

/**
 * What to send: only what differs from the line as the window showed it, so
 * that a change from another till stays. A choice that an earlier try sent is
 * sent again, because that try can be stored.
 */
export function changedChoices(
  chosen: LineChoices,
  opened: LineChoices,
  tries: UpdateOrderLineInput[],
): UpdateOrderLineInput {
  return Object.fromEntries(
    CHOICES.filter(
      (choice) =>
        !isSame(chosen[choice], opened[choice]) ||
        tries.some((sent) => choice in sent),
    ).map((choice) => [choice, chosen[choice]]),
  );
}

export function compareLine(
  stored: LineItem,
  changes: UpdateOrderLineInput,
  opened: LineChoices,
  tries: UpdateOrderLineInput[],
): StoredValue {
  const now = choicesOf(stored);
  const results = CHOICES.filter((choice) => choice in changes).map((choice) =>
    compareValue(now[choice], changes[choice], [
      opened[choice],
      ...tries.filter((sent) => choice in sent).map((sent) => sent[choice]),
    ]),
  );
  if (results.includes('changedElsewhere')) return 'changedElsewhere';
  return results.includes('unchanged') ? 'unchanged' : 'saved';
}
