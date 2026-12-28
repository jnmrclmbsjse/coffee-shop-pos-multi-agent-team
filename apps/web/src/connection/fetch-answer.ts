import { noteRequest, noteWaitingSave } from './connection-state';

export const NO_ANSWER_MS = 10_000;

/** No whole reply came. A save may have reached the server. */
export class NoAnswerError extends Error {
  constructor(
    /** The server accepted the request, but its reply broke off. */
    readonly wasAccepted: boolean,
    /** The person has waited for the whole limit. */
    readonly isTimeout = false,
  ) {
    super('The server did not answer in full.');
    this.name = 'NoAnswerError';
  }
}

/**
 * True when the person has already waited for the whole limit. Then show the
 * message at once: another request by itself can take as long again.
 */
export function hasWaitedEnough(error: unknown): boolean {
  return error instanceof NoAnswerError && error.isTimeout;
}

const SAVE_IDS = ['clientGeneratedId', 'requestId', 'completionId'];

/** The server saves a request with one of these once, also when it is repeated. */
function hasSaveId(body: RequestInit['body']): boolean {
  if (typeof body !== 'string') return false;
  try {
    const input = JSON.parse(body) as Record<string, unknown> | null;
    return SAVE_IDS.some((name) => typeof input?.[name] === 'string');
  } catch {
    return false;
  }
}

/** Reads the reply to its end, because it can stop half way. */
async function readWhole(response: Response): Promise<Response> {
  const body = await response.arrayBuffer();
  const { status, statusText, headers } = response;
  const hasNoBody = [204, 205, 304].includes(status);
  return new Response(hasNoBody ? null : body, { status, statusText, headers });
}

/**
 * `fetch` with a limit on the wait for the whole reply.
 *
 * A save that a repeat could double keeps waiting, and the person is told so.
 * Any write does that unless its body has a save ID, or `isRepeatSafe` says that
 * sending it twice gives the same result.
 */
export async function fetchAnswer(
  url: string,
  init: RequestInit,
  isRepeatSafe = false,
): Promise<Response> {
  const isRead = (init.method ?? 'GET') === 'GET';
  const canGiveUp = isRead || isRepeatSafe || hasSaveId(init.body);
  const abort = new AbortController();
  const noteEnd = noteRequest();
  let wasAccepted = false;
  let endWaiting: (() => void) | undefined;
  let timer: number | undefined;

  const limit = new Promise<never>((_, giveUp) => {
    timer = window.setTimeout(() => {
      if (canGiveUp) {
        giveUp(new NoAnswerError(wasAccepted, true));
        abort.abort();
      } else {
        endWaiting = noteWaitingSave();
      }
    }, NO_ANSWER_MS);
  });
  const read = async () => {
    const response = await fetch(
      url,
      canGiveUp ? { ...init, signal: abort.signal } : init,
    );
    wasAccepted = response.ok;
    return readWhole(response);
  };

  try {
    const response = await Promise.race([read(), limit]);
    noteEnd(true);
    return response;
  } catch (error) {
    noteEnd(false);
    if (error instanceof NoAnswerError || !wasAccepted) throw error;
    throw new NoAnswerError(true);
  } finally {
    window.clearTimeout(timer);
    endWaiting?.();
  }
}
