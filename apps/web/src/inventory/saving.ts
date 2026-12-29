import { useRef } from 'react';
import { InventoryApiError } from './api';

export { useSaveId } from '../saving/save-id';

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

/** Another business day is open than the one on this page. Nothing was saved. */
export function isOtherDayOpen(error: unknown): error is InventoryApiError {
  return (
    error instanceof InventoryApiError && error.reason === 'OTHER_DAY_OPEN'
  );
}

/** Another device was first, or a new count is not possible any more. */
export function isNewCountRefused(error: unknown): error is InventoryApiError {
  return (
    error instanceof InventoryApiError &&
    ['NEWER_COUNT_SAVED', 'LATER_DAY_OPENED', 'DAY_OPENED_AGAIN'].includes(
      error.reason ?? '',
    )
  );
}

/** The fields that an older server does not know. Empty for another error. */
export function unknownFields(error: unknown): string[] {
  if (!(error instanceof InventoryApiError) || error.status !== 400) return [];
  return error.messages.flatMap(
    (message) => /property (\S+) should not exist/.exec(message)?.[1] ?? [],
  );
}

/** This page is newer than the server, which does not know what it sent. */
export function isServerOlder(error: unknown): boolean {
  return unknownFields(error).length > 0;
}

/** Why the size of an item, or this page, is out of date. Null for others. */
export function outOfDateMessage(error: unknown): string | null {
  if (isServerOlder(error)) {
    return 'The system is being updated. What you typed is kept. Try again soon.';
  }
  return error instanceof InventoryApiError && error.reason === 'UNIT_CHANGED'
    ? `This was not saved. ${error.message}`
    : null;
}

/** The server answered and saved nothing. Without an answer, it may have. */
export function isRefused(error: unknown): boolean {
  return error instanceof InventoryApiError && error.status < 500;
}

/**
 * The open day that was on the screen when the person began an entry. The page
 * can load another day before the save, so this is the day that is sent. The
 * server then refuses it, and the person hears about the new day first.
 */
export function useTypedForDay(dayOnScreen: string | null) {
  const ref = useRef<string | null>(null);
  return {
    /** Call with the whole form after each change. An empty form has no day. */
    typed: (draft: object) => {
      // These always have a value.
      const hasText = Object.entries(draft).some(
        ([field, value]) => !['type', 'byPack'].includes(field) && value !== '',
      );
      ref.current = hasText ? (ref.current ?? dayOnScreen) : null;
    },
    current: () => (ref.current ??= dayOnScreen) ?? undefined,
    /** The person was told that this day is open, so the entry is now for it. */
    remember: (openBusinessDate: string | undefined) => {
      ref.current = openBusinessDate ?? null;
    },
    /** After a save. */
    forget: () => {
      ref.current = null;
    },
  };
}
