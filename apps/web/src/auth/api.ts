import type {
  AuthenticatedUser,
  LoginRequest,
  LoginResponse,
  StaffAuthenticatedUser,
  StaffPasswordLoginRequest,
  StaffPinLoginRequest,
} from '@coffee-shop/shared';
import { NoAnswerError } from '../connection/fetch-answer';
import { sessionFetch } from './session-fetch';

export class AuthenticationError extends Error {
  constructor(
    readonly status: number,
    readonly retryAfterSeconds: number | null = null,
  ) {
    super('Authentication request failed');
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await sessionFetch(path, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...init?.headers,
    },
  }, { handleUnauthorized: false, isRepeatSafe: true });

  if (!response.ok) {
    let retryAfterSeconds: number | null = null;
    try {
      const body = (await response.json()) as {
        retryAfterSeconds?: unknown;
      };
      if (
        typeof body.retryAfterSeconds === 'number' &&
        Number.isFinite(body.retryAfterSeconds)
      ) {
        retryAfterSeconds = Math.max(1, Math.ceil(body.retryAfterSeconds));
      }
    } catch {
      // A response body is optional. The UI owns its generic failure copy.
    }
    throw new AuthenticationError(response.status, retryAfterSeconds);
  }

  if (response.status === 204) {
    return undefined as T;
  }
  return (await response.json()) as T;
}

const UNSEEN_SIGN_IN_KEY = 'ucm.auth.unseen-sign-in.v1';

function setUnseenSignIn(isUnseen: boolean): void {
  try {
    if (isUnseen) window.localStorage.setItem(UNSEEN_SIGN_IN_KEY, '1');
    else window.localStorage.removeItem(UNSEEN_SIGN_IN_KEY);
  } catch {
    // Without storage, the next sign-in still replaces this one.
  }
}

function hasUnseenSignIn(): boolean {
  try {
    return window.localStorage.getItem(UNSEEN_SIGN_IN_KEY) !== null;
  } catch {
    return false;
  }
}

/**
 * The browser keeps the session as soon as a reply starts. When the rest does
 * not come, the page says that the sign-in failed, so that session must not open
 * the till later. `readSession` ends it.
 */
async function signIn<User>(path: string, credentials: object): Promise<User> {
  try {
    const { user } = await request<{ user: User }>(path, {
      method: 'POST',
      body: JSON.stringify(credentials),
    });
    setUnseenSignIn(false);
    return user;
  } catch (error) {
    const brokeOff =
      error instanceof SyntaxError ||
      (error instanceof NoAnswerError && error.wasAccepted);
    if (brokeOff) setUnseenSignIn(true);
    throw error;
  }
}

export async function logout(): Promise<void> {
  await request('/auth/logout', { method: 'POST' });
  setUnseenSignIn(false);
}

export function login(credentials: LoginRequest): Promise<AuthenticatedUser> {
  return signIn('/auth/login', credentials);
}

let endingUnseen: Promise<void> | null = null;

/** The start check can run twice at once, and one sign-out is enough. */
function endUnseenSignIn(): Promise<void> {
  endingUnseen ??= logout().finally(() => {
    endingUnseen = null;
  });
  return endingUnseen;
}

export async function readSession(): Promise<AuthenticatedUser | null> {
  if (hasUnseenSignIn()) {
    await endUnseenSignIn();
    return null;
  }
  try {
    const response = await request<LoginResponse>('/auth/session');
    return response.user;
  } catch (error) {
    if (error instanceof AuthenticationError && error.status === 401) {
      return null;
    }
    throw error;
  }
}

export function staffPasswordLogin(
  credentials: StaffPasswordLoginRequest,
): Promise<StaffAuthenticatedUser> {
  return signIn('/auth/staff/login', credentials);
}

export function staffPinLogin(
  credentials: StaffPinLoginRequest,
): Promise<StaffAuthenticatedUser> {
  return signIn('/auth/staff/pin', credentials);
}
