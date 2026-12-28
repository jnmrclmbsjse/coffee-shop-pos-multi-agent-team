import { useEffect, useState } from 'react';

type Subject = 'cash' | 'order' | 'payment';
export type UnconfirmedKind = 'entry' | 'correction' | 'order' | 'payment';

export interface UnconfirmedMark {
  kind: UnconfirmedKind;
  /** When the day of the save was opened. Null when that is not known. */
  openedAt: string | null;
}

const SUBJECTS: Subject[] = ['payment', 'order', 'cash'];
const KINDS: UnconfirmedKind[] = ['entry', 'correction', 'order', 'payment'];
const keyOf = (subject: Subject) => `ucm.unconfirmed-save.v1.${subject}`;

/** A browser can refuse the storage. Then only the reminder is lost. */
function withStorage<T>(action: (storage: Storage) => T): T | null {
  try {
    return action(window.sessionStorage);
  } catch {
    return null;
  }
}

function readMark(subject: Subject): UnconfirmedMark | null {
  const stored = withStorage((storage) => storage.getItem(keyOf(subject)));
  const [storedKind, openedAt] = stored?.split(' ') ?? [];
  const kind = KINDS.find((known) => known === storedKind);
  return kind ? { kind, openedAt: openedAt || null } : null;
}

const NOT_SAVED: Record<UnconfirmedKind, string> = {
  entry: 'A cash entry may not be saved.',
  correction: 'A correction may not be saved.',
  order: 'A change to an order may not be saved.',
  payment: 'A payment may already be saved.',
};

/** What to ask before a sign-out, because it removes the reminders. */
export function signOutQuestion(): string | null {
  const marks = SUBJECTS.map(readMark).filter((mark) => mark !== null);
  if (marks.length === 0) return null;
  const facts = marks.map(({ kind }) => NOT_SAVED[kind]).join(' ');
  return `${facts} The reminder goes away when you sign out, so check this first or tell the owner. Sign out?`;
}

/** After a sign-out that staff confirmed. */
export function clearUnconfirmedMarks() {
  for (const subject of SUBJECTS) {
    withStorage((storage) => storage.removeItem(keyOf(subject)));
  }
}

/**
 * Remembers in this tab that a save has no answer, because Safari can reload
 * or close a page without asking. `left` is what an earlier visit left. The
 * mark has the kind and the day, and no amounts or names.
 */
export function useUnconfirmedMark(
  subject: Subject,
  kind: UnconfirmedKind | null,
  openedAt: string | null,
) {
  const [left, setLeft] = useState(() => readMark(subject));
  const mark = kind ? { kind, openedAt } : left;
  const text = mark && `${mark.kind} ${mark.openedAt ?? ''}`.trim();
  useEffect(() => {
    withStorage((storage) =>
      text
        ? storage.setItem(keyOf(subject), text)
        : storage.removeItem(keyOf(subject)),
    );
  }, [subject, text]);
  return { left, dismissLeft: () => setLeft(null) };
}
