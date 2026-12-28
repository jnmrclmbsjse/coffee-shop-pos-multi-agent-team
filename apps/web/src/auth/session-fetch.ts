import { CREDENTIALS_CHANGED } from '@coffee-shop/shared';
import { fetchAnswer } from '../connection/fetch-answer';

const API_ORIGIN = import.meta.env.VITE_API_URL ?? 'http://localhost:3000';

export type SessionEnd = 'sessionEnded' | 'credentialsChanged';
type UnauthorizedHandler = (reason: SessionEnd) => void;

let unauthorizedHandler: UnauthorizedHandler | null = null;
let signIns = 0;

/** Call when somebody signs in. Older requests then say nothing about them. */
export function noteSignIn(): void {
  signIns += 1;
}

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
 *
 * `isSlow: true` is for a report, which can take longer than the usual limit.
 */
export async function sessionFetch(
  path: string,
  init?: RequestInit,
  options: {
    handleUnauthorized?: boolean;
    isRepeatSafe?: boolean;
    isSlow?: boolean;
  } = {},
): Promise<Response> {
  const signIn = signIns;
  const response = await fetchAnswer(
    `${API_ORIGIN}${path}`,
    { ...init, credentials: 'include' },
    {
      isRepeatSafe: options.isRepeatSafe,
      checkServer: options.isSlow ? askHealth : undefined,
    },
  );

  if (response.status === 401 && signIn === signIns) {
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

/** Asks for nothing but an answer. */
const askHealth = () => fetchAnswer(`${API_ORIGIN}/health`, {});

/** Lets the notice about the connection go when the server answers again. */
export async function checkConnection(): Promise<void> {
  await askHealth().catch(() => undefined);
}
