import type { AuthenticatedUser, Role } from '@coffee-shop/shared';

export interface AuthTokenPayload {
  sub: string;
  username: string;
  role: Role;
  displayName?: string;
}

export interface AuthenticatedRequest {
  headers: {
    cookie?: string;
  };
  /** The visitor's address, worked out by Express from the trusted proxies. */
  ip?: string;
  user?: AuthenticatedUser;
}

export function addressOf(request: AuthenticatedRequest): string {
  return request.ip ?? 'unknown';
}
