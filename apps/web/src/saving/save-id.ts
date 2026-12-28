import { useRef } from 'react';
import type { CashMovement } from '@coffee-shop/shared';

/** The message below says why the page is locked. Only one is shown at a time. */
export const NOT_CONFIRMED_ID = 'save-not-confirmed';

/**
 * For a cash or expense save that got no answer. The next try sends the same
 * id. `button` is the button that the person can see.
 */
export function notConfirmedMessage(button: string): string {
  return `We could not confirm that this was saved. Tap ${button} again: it will not be saved twice. Until then, you cannot change the type or amend another entry.`;
}

/** What the list of the open day says about an entry. */
export interface EntryLookup {
  /** False when the list did not load, so it says nothing. */
  isLoaded: boolean;
  entry: CashMovement | undefined;
}

/** A `ref` for the message of a failed save. Buttons right below it show too. */
export function bringIntoView(message: HTMLElement | null) {
  const next = message?.nextElementSibling;
  const target = next?.matches('.pos-actions, .expense-actions') ? next : message;
  target?.scrollIntoView?.({ block: 'center' });
}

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
