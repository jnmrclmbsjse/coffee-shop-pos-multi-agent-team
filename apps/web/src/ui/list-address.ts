import type { SortState } from './DataTable';

/** A choice in the page address. An unknown one counts as no choice. */
export function choiceOf<T extends string>(
  params: URLSearchParams,
  name: string,
  choices: readonly T[],
): T | undefined {
  const asked = params.get(name);
  return choices.find((choice) => choice === asked);
}

/** The order of a list, from `?sort=` and `?direction=`. The first key is the default. */
export function sortOf<Key extends string>(
  params: URLSearchParams,
  keys: readonly [Key, ...Key[]],
): SortState<Key> {
  return {
    key: choiceOf(params, 'sort', keys) ?? keys[0],
    direction: choiceOf(params, 'direction', ['desc']) ?? 'asc',
  };
}

/** For `useAddress`: the same order, without what is the default anyway. */
export function sortForAddress<Key extends string>(
  { key, direction }: SortState<Key>,
  keys: readonly [Key, ...Key[]],
) {
  return {
    sort: key === keys[0] ? undefined : key,
    direction: direction === 'asc' ? undefined : direction,
  };
}
