import { useRef } from 'react';
import { InventoryApiError } from './api';

export function errorMessages(error: unknown, fallback: string): string[] {
  // A server or gateway failure can arrive after the save went through.
  if (
    error instanceof InventoryApiError &&
    error.status < 500 &&
    error.messages.length > 0
  ) {
    return error.messages;
  }
  return [fallback];
}

/** An earlier try reached the server, but its reply never reached this page. */
export function isAlreadySaved(error: unknown): error is InventoryApiError {
  return (
    error instanceof InventoryApiError &&
    error.reason === 'ALREADY_SAVED_DIFFERENTLY'
  );
}

/** The server answered and saved nothing. Without an answer, it may have. */
export function isRefused(error: unknown): boolean {
  return error instanceof InventoryApiError && error.status < 500;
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
