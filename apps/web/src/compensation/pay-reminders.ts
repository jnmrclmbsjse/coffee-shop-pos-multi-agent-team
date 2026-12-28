import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { isRefusal } from '../saving/save-failure';

export interface PayReminder {
  /** One window. Its tries are one reminder. */
  id: string;
  what: 'adjustment' | 'daily record';
  /** The days that the entry can be on. */
  days: string[];
  /** An earlier try has no clear answer. */
  isInDoubt: boolean;
}

const KEY = 'ucm.unconfirmed-pay.v1';

/**
 * Saves that wait for their answer on this load of the app. After a reload
 * nobody waits for them, so their reminder shows.
 */
const waiting = new Set<string>();
/** Windows that are open. They say it themselves. */
const open = new Set<string>();
const listeners = new Set<() => void>();

/** A browser can refuse the storage. Then only the reminder is lost. */
function stored(): string {
  try {
    return window.sessionStorage.getItem(KEY) ?? '[]';
  } catch {
    return '[]';
  }
}

function read(text = stored()): PayReminder[] {
  try {
    return JSON.parse(text) as PayReminder[];
  } catch {
    return [];
  }
}

function tell() {
  for (const listener of listeners) listener();
}

function write(reminders: PayReminder[]) {
  try {
    window.sessionStorage.setItem(KEY, JSON.stringify(reminders));
  } catch {
    // See `stored`.
  }
  tell();
}

/**
 * Before a pay entry is sent. A reload can end the page before the answer, so
 * this tab remembers the kind and the days, and no names or amounts.
 */
function saveStarted(
  id: string,
  what: PayReminder['what'],
  days: string[],
) {
  const all = read();
  const earlier = all.find((one) => one.id === id);
  waiting.add(id);
  write([
    ...all.filter((one) => one !== earlier),
    {
      id,
      what,
      days: [...new Set([...(earlier?.days ?? []), ...days])],
      isInDoubt: earlier?.isInDoubt ?? false,
    },
  ]);
}

/** After its answer. `error` is undefined when it was saved. */
function saveEnded(id: string, error?: unknown) {
  waiting.delete(id);
  const all = read();
  const own = all.find((one) => one.id === id);
  const others = all.filter((one) => one !== own);
  // A 409 comes from the look at the earlier try. Any other refusal says
  // nothing about that one.
  const isClear =
    error === undefined ||
    (isRefusal(error) && (error.status === 409 || !own?.isInDoubt));
  write(isClear || !own ? others : [...others, { ...own, isInDoubt: true }]);
}

/** For one window. Its answer can come after the window closed. */
export function usePaySaveReminder(what: PayReminder['what']) {
  const [id] = useState(() => globalThis.crypto.randomUUID());
  useEffect(() => {
    open.add(id);
    tell();
    return () => {
      open.delete(id);
      tell();
    };
  }, [id]);
  return {
    started: (days: string[]) => saveStarted(id, what, days),
    ended: (error?: unknown) => saveEnded(id, error),
  };
}

export function dismissPayReminder(id: string) {
  write(read().filter((one) => one.id !== id));
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

export function usePayReminders(): PayReminder[] {
  const text = useSyncExternalStore(subscribe, () =>
    JSON.stringify(read().filter(({ id }) => !waiting.has(id) && !open.has(id))),
  );
  return useMemo(() => read(text), [text]);
}
