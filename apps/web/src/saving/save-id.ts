import { useRef } from 'react';

/** For a save that got no answer. The next try sends the same id. */
export const NOT_CONFIRMED_MESSAGE =
  'We could not confirm that this was saved. Save again: it will not be saved twice.';

/**
 * One id per save. A retry sends the same id, so the server returns the first
 * record instead of saving a second one.
 */
export function useSaveId() {
  const ref = useRef<string | null>(null);
  return {
    /** The id of a save that may have reached the server. */
    pending: () => ref.current,
    current: () => (ref.current ??= globalThis.crypto.randomUUID()),
    renew: () => {
      ref.current = null;
    },
    restore: (id: string | null) => {
      ref.current = id;
    },
  };
}
