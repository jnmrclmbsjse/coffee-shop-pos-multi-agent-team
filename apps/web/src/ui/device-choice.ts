/**
 * A choice that belongs to this device, not to an account. The first of
 * `choices` is the default, also for a damaged value or blocked storage.
 */
export function deviceChoice<T extends string>(
  key: string,
  choices: readonly [T, ...T[]],
) {
  /** Used only when the browser refuses to store. Gone when the page closes. */
  let notStored: T | null = null;

  return {
    read(): T {
      if (notStored !== null) return notStored;
      try {
        const stored = window.localStorage.getItem(key);
        return choices.find((choice) => choice === stored) ?? choices[0];
      } catch {
        return choices[0];
      }
    },
    remember(choice: T) {
      try {
        window.localStorage.setItem(key, choice);
        notStored = null;
      } catch {
        notStored = choice;
      }
    },
  };
}
