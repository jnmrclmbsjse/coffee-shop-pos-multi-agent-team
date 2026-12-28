import { CREDENTIALS_CHANGED } from '@coffee-shop/shared';
import { fetchAnswer } from '../connection/fetch-answer';

const API_ORIGIN = import.meta.env.VITE_API_URL ?? 'http://localhost:3000';

export type SessionEnd = 'sessionEnded' | 'credentialsChanged';
type UnauthorizedHandler = (reason: SessionEnd) => void;

let unauthorizedHandler: UnauthorizedHandler | null = null;

export function setUnauthorizedHandler(
  handler: UnauthorizedHandler | null,
): void {
  unauthorizedHandler = handler;
}

async function sessionEnd(response: Response): Promise<SessionEnd> {
  try {
    const body = (await response.clone().json()) as { reason?: unknown } | null;
    return body?.reason === CREDENTIALS_CHANGED
      ? 'credentialsChanged'
      : 'sessionEnded';
  } catch {
    return 'sessionEnded';
  }
}

/**
 * `handleUnauthorized: false` is for requests where a 401 can also mean a
 * wrong password or PIN. A replaced one always means the session is over.
 *
 * `isRepeatSafe: true` is for a write without a save ID that gives the same
 * result when it is sent twice. Any other write without an ID waits for its
 * answer without a limit.
 */
export async function sessionFetch(
  path: string,
  init?: RequestInit,
  options: { handleUnauthorized?: boolean; isRepeatSafe?: boolean } = {},
): Promise<Response> {
  const response = await fetchAnswer(
    `${API_ORIGIN}${path}`,
    { ...init, credentials: 'include' },
    options.isRepeatSafe,
  );

  if (response.status === 401) {
    const reason = await sessionEnd(response);
    if (
      reason === 'credentialsChanged' ||
      options.handleUnauthorized !== false
    ) {
      unauthorizedHandler?.(reason);
    }
  }

  return response;
}

/** Asks for nothing but an answer, so the notice about the connection can go. */
export async function checkConnection(): Promise<void> {
  await fetchAnswer(`${API_ORIGIN}/health`, {}).catch(() => undefined);
}
