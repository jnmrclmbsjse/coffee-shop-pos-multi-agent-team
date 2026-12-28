import {
  CanActivate,
  ExecutionContext,
  HttpStatus,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { CREDENTIALS_CHANGED, Role } from '@coffee-shop/shared';
import { UsersService } from '../users/users.service';
import {
  AUTH_COOKIE_NAME,
  CREDENTIALS_CHANGED_MESSAGE,
} from './auth.constants';
import type { AuthenticatedRequest, AuthTokenPayload } from './auth.types';
import { readCookie } from './cookies';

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
    const state = await this.usersService.sessionState(payload);
    if (state === 'credentialsChanged') {
      throw new UnauthorizedException({
        statusCode: HttpStatus.UNAUTHORIZED,
        message: CREDENTIALS_CHANGED_MESSAGE,
        error: 'Unauthorized',
        reason: CREDENTIALS_CHANGED,
      });
    }
    if (state !== 'allowed') {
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
