import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Role } from '@coffee-shop/shared';
import { UsersService } from '../users/users.service';
import { AUTH_COOKIE_NAME } from './auth.constants';
import type { AuthenticatedRequest, AuthTokenPayload } from './auth.types';

function readCookie(cookieHeader: string | undefined, name: string): string | null {
  if (!cookieHeader) {
    return null;
  }

  for (const part of cookieHeader.split(';')) {
    const separator = part.indexOf('=');
    if (separator === -1) {
      continue;
    }

    const key = part.slice(0, separator).trim();
    if (key === name) {
      try {
        return decodeURIComponent(part.slice(separator + 1).trim());
      } catch {
        return null;
      }
    }
  }

  return null;
}

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly jwtService: JwtService,
    private readonly usersService: UsersService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context
      .switchToHttp()
      .getRequest<AuthenticatedRequest>();
    const token = readCookie(request.headers.cookie, AUTH_COOKIE_NAME);

    if (!token) {
      throw new UnauthorizedException();
    }

    let payload: AuthTokenPayload;
    try {
      payload = await this.jwtService.verifyAsync<AuthTokenPayload>(token);
    } catch {
      throw new UnauthorizedException();
    }
    if (
      !payload.sub ||
      !payload.username ||
      (payload.role !== Role.ADMIN && payload.role !== Role.STAFF)
    ) {
      throw new UnauthorizedException();
    }
    // A database error here must stay an error: answering "not signed in"
    // would throw every till back to the sign-in page.
    if (!(await this.usersService.sessionIsAllowed(payload.sub, payload.role))) {
      throw new UnauthorizedException();
    }

    request.user = {
      id: payload.sub,
      username: payload.username,
      role: payload.role,
      ...(payload.displayName ? { displayName: payload.displayName } : {}),
    };
    return true;
  }
}
