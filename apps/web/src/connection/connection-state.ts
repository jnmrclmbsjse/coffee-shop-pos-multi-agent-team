import { useSyncExternalStore } from 'react';

export type ConnectionNotice = 'noConnection' | 'saveIsWaiting' | null;

let noAnswer = false;
let waitingSaves = 0;
let answers = 0;
const listeners = new Set<() => void>();

function changed() {
  for (const listener of listeners) listener();
}

function setNoAnswer(value: boolean) {
  if (noAnswer === value) return;
  noAnswer = value;
  changed();
}

/** Call when a request starts, and call what it returns when it ends. */
export function noteRequest(): (isAnswered: boolean) => void {
  const answersBefore = answers;
  return (isAnswered) => {
    if (isAnswered) {
      answers += 1;
      setNoAnswer(false);
    } else if (answers === answersBefore) {
      setNoAnswer(true);
    }
    // Else another request got its answer meanwhile, so there is a connection.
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
