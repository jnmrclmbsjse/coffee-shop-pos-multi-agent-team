import { useSyncExternalStore } from 'react';

export type ConnectionNotice = 'noConnection' | 'saveIsWaiting' | null;

let noAnswer = false;
let waitingSaves = 0;
let requests = 0;
/** The last request that began before the connection came back. */
let lastBeforeReturn = 0;
/** The answered request that started last. */
let answered = { request: 0, at: 0 };
/** How long an answer shows that there is a connection. */
const ANSWER_COUNTS_MS = 5_000;
const listeners = new Set<() => void>();

function changed() {
  for (const listener of listeners) listener();
}

function setNoAnswer(value: boolean) {
  if (noAnswer === value) return;
  noAnswer = value;
  if (!value) lastBeforeReturn = requests;
  changed();
}

/** Call when a request starts, and call what it returns when it ends. */
export function noteRequest(): (isAnswered: boolean) => void {
  const request = ++requests;
  return (isAnswered) => {
    if (isAnswered) {
      if (request > answered.request) answered = { request, at: Date.now() };
      setNoAnswer(false);
      return;
    }
    // It began while there was no connection, and there is one now.
    if (request <= lastBeforeReturn) return;
    // One request can fail late, while the ones after it are answered.
    const othersAreAnswered =
      answered.request > request && Date.now() - answered.at < ANSWER_COUNTS_MS;
    if (!othersAreAnswered) setNoAnswer(true);
  };
}

/** Call what it returns when the save has its answer. */
export function noteWaitingSave(): () => void {
  waitingSaves += 1;
  changed();
  return () => {
    waitingSaves -= 1;
    changed();
  };
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** A waiting save comes first, because it says what not to do. */
function currentNotice(): ConnectionNotice {
  if (waitingSaves > 0) return 'saveIsWaiting';
  return noAnswer ? 'noConnection' : null;
}

/** Changes only when the connection does, not at each request. */
export function useConnectionNotice(): ConnectionNotice {
  return useSyncExternalStore(subscribe, currentNotice);
}
