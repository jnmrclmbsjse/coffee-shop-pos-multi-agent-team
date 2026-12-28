import { useEffect, useState } from 'react';

type Page = 'cash' | 'order';
export type UnconfirmedKind = 'entry' | 'correction' | 'order';

const PAGES: Page[] = ['cash', 'order'];
const KINDS: UnconfirmedKind[] = ['entry', 'correction', 'order'];
const keyOf = (page: Page) => `ucm.unconfirmed-save.v1.${page}`;

/** A browser can refuse the storage. Then only the reminder is lost. */
function withStorage<T>(action: (storage: Storage) => T): T | null {
  try {
    return action(window.sessionStorage);
  } catch {
    return null;
  }
}

function readMark(page: Page): UnconfirmedKind | null {
  const stored = withStorage((storage) => storage.getItem(keyOf(page)));
  return KINDS.find((kind) => kind === stored) ?? null;
}

/** After a sign-out that staff confirmed. */
export function clearUnconfirmedMarks() {
  for (const page of PAGES) {
    withStorage((storage) => storage.removeItem(keyOf(page)));
  }
}

/**
 * Remembers in this tab that a save has no answer, because Safari can reload
 * or close a page without asking. `left` is what an earlier visit left. The
 * mark has no amounts or names.
 */
export function useUnconfirmedMark(page: Page, kind: UnconfirmedKind | null) {
  const [left, setLeft] = useState(() => readMark(page));
  const mark = kind ?? left;
  useEffect(() => {
    withStorage((storage) =>
      mark
        ? storage.setItem(keyOf(page), mark)
        : storage.removeItem(keyOf(page)),
    );
  }, [page, mark]);
  return { left, dismissLeft: () => setLeft(null) };
}
