import type { AuthenticatedUser, Role } from '@coffee-shop/shared';
import { KNOWN_DEVICE_COOKIE_NAME } from './auth.constants';
import { readCookie } from './cookies';

export interface AuthTokenPayload {
  sub: string;
  username: string;
  role: Role;
  displayName?: string;
  /** Missing from tokens issued before 28 December 2026. */
  credentials?: string;
  iat?: number;
}

export interface AuthenticatedRequest {
  headers: {
    cookie?: string;
  };
  /** The visitor's address, worked out by Express from the trusted proxies. */
  ip?: string;
  user?: AuthenticatedUser;
}

/** Where a sign-in attempt comes from. */
export interface SignInClient {
  address: string;
  /** The signed marker of a browser that has signed in before. */
  knownDeviceToken: string | null;
}

export function clientOf(request: AuthenticatedRequest): SignInClient {
  return {
    address: request.ip ?? 'unknown',
    knownDeviceToken: readCookie(
      request.headers.cookie,
      KNOWN_DEVICE_COOKIE_NAME,
    ),
  };
}
