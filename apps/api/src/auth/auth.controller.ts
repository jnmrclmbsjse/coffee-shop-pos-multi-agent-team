import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { Role } from '@coffee-shop/shared';
import type {
  LoginRequest,
  LoginResponse,
  StaffLoginResponse,
  StaffPasswordLoginRequest,
  StaffPinLoginRequest,
} from '@coffee-shop/shared';
import type { CookieOptions, Response } from 'express';
import {
  AUTH_COOKIE_MAX_AGE_MS,
  AUTH_COOKIE_NAME,
  DEVICE_ID_REQUIRED_MESSAGE,
  KNOWN_DEVICE_COOKIE_NAME,
  KNOWN_DEVICE_DAYS,
  PASSWORD_REQUIRED_MESSAGE,
  USERNAME_REQUIRED_MESSAGE,
} from './auth.constants';
import { AuthService, type LoginResult } from './auth.service';
import { clientOf, type AuthenticatedRequest } from './auth.types';
import { JwtAuthGuard } from './jwt-auth.guard';
import { Roles } from './roles.decorator';
import { RolesGuard } from './roles.guard';

type SameSite = 'lax' | 'none' | 'strict';

function cookieSameSite(): SameSite {
  const configured = process.env.AUTH_COOKIE_SAME_SITE?.toLowerCase();
  if (configured === 'none' || configured === 'strict') {
    return configured;
  }

  return 'lax';
}

function cookieIsSecure(sameSite: SameSite): boolean {
  return (
    sameSite === 'none' ||
    process.env.AUTH_COOKIE_SECURE?.toLowerCase() !== 'false'
  );
}

function sessionCookieOptions(): CookieOptions {
  const sameSite = cookieSameSite();

  return {
    httpOnly: true,
    secure: cookieIsSecure(sameSite),
    sameSite,
    path: '/',
  };
}

@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Get('session')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.ADMIN, Role.STAFF)
  async session(
    @Req() request: AuthenticatedRequest,
  ): Promise<LoginResponse> {
    return {
      user: await this.authService.withLinkedStaffMember(request.user!),
    };
  }

  @Post('logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  logout(@Res({ passthrough: true }) response: Response): void {
    response.clearCookie(AUTH_COOKIE_NAME, sessionCookieOptions());
  }

  @Post('login')
  async login(
    @Body() body: Partial<LoginRequest> | null | undefined,
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) response: Response,
  ): Promise<LoginResponse> {
    if (typeof body?.username !== 'string' || body.username.trim().length === 0) {
      throw new BadRequestException(USERNAME_REQUIRED_MESSAGE);
    }
    if (typeof body.password !== 'string' || body.password.length === 0) {
      throw new BadRequestException(PASSWORD_REQUIRED_MESSAGE);
    }

    const result = await this.authService.login(
      body.username,
      body.password,
      clientOf(request),
    );
    this.setCookies(response, result);

    return result.response;
  }

  @Post('staff/login')
  async staffPasswordLogin(
    @Body() body: Partial<StaffPasswordLoginRequest> | null | undefined,
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) response: Response,
  ): Promise<StaffLoginResponse> {
    const deviceId = this.requireDeviceId(body?.deviceId);
    const result = await this.authService.staffPasswordLogin(
      typeof body?.username === 'string' ? body.username : '',
      typeof body?.password === 'string' ? body.password : '',
      deviceId,
      clientOf(request),
    );
    this.setCookies(response, result);
    return result.response;
  }

  @Post('staff/pin')
  async staffPinLogin(
    @Body() body: Partial<StaffPinLoginRequest> | null | undefined,
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) response: Response,
  ): Promise<StaffLoginResponse> {
    const deviceId = this.requireDeviceId(body?.deviceId);
    const result = await this.authService.staffPinLogin(
      typeof body?.staffId === 'string' ? body.staffId : '',
      typeof body?.pin === 'string' ? body.pin : '',
      deviceId,
      clientOf(request),
    );
    this.setCookies(response, result);
    return result.response;
  }

  private requireDeviceId(deviceId: unknown): string {
    if (typeof deviceId !== 'string' || deviceId.trim().length === 0) {
      throw new BadRequestException(DEVICE_ID_REQUIRED_MESSAGE);
    }

    return deviceId;
  }

  private setCookies(
    response: Response,
    { token, knownDeviceToken }: LoginResult<unknown>,
  ): void {
    response.cookie(AUTH_COOKIE_NAME, token, {
      ...sessionCookieOptions(),
      maxAge: AUTH_COOKIE_MAX_AGE_MS,
    });
    // Signing out leaves this one, so the till keeps its own attempt limit.
    response.cookie(KNOWN_DEVICE_COOKIE_NAME, knownDeviceToken, {
      ...sessionCookieOptions(),
      maxAge: KNOWN_DEVICE_DAYS * 24 * 60 * 60 * 1000,
    });
  }
}
