import { BadRequestException } from '@nestjs/common';
import { GUARDS_METADATA, HTTP_CODE_METADATA } from '@nestjs/common/constants';
import { Role } from '@coffee-shop/shared';
import type { Response } from 'express';
import {
  AUTH_COOKIE_MAX_AGE_MS,
  AUTH_COOKIE_NAME,
  DEVICE_ID_REQUIRED_MESSAGE,
  KNOWN_DEVICE_COOKIE_NAME,
  PASSWORD_REQUIRED_MESSAGE,
  USERNAME_REQUIRED_MESSAGE,
} from './auth.constants';
import type { AuthenticatedRequest } from './auth.types';
import { AuthController } from './auth.controller';
import type { AuthService } from './auth.service';

const CLIENT = { address: '203.0.113.9', knownDeviceToken: null };
const request: AuthenticatedRequest = { headers: {}, ip: '203.0.113.9' };

describe('AuthController', () => {
  const login = jest.fn().mockResolvedValue({
    response: {
      user: {
        id: 'user-id',
        username: 'admin',
        role: 'ADMIN',
      },
    },
    token: 'signed-token',
    knownDeviceToken: 'device-token',
  });
  const staffPasswordLogin = jest.fn().mockResolvedValue({
    response: {
      user: {
        id: 'staff-id',
        username: 'staff',
        displayName: 'Casey Barista',
        role: Role.STAFF,
      },
    },
    token: 'staff-token',
    knownDeviceToken: 'device-token',
  });
  const staffPinLogin = jest.fn().mockResolvedValue({
    response: {
      user: {
        id: 'staff-id',
        username: 'staff',
        displayName: 'Casey Barista',
        role: Role.STAFF,
      },
    },
    token: 'staff-token',
    knownDeviceToken: 'device-token',
  });
  const withLinkedStaffMember = jest.fn(
    async (user: { role: Role }) => ({
      ...user,
      staffMemberId: user.role === Role.STAFF ? 'roster-id' : null,
    }),
  );
  const authService = {
    login,
    staffPasswordLogin,
    staffPinLogin,
    withLinkedStaffMember,
  } as unknown as AuthService;
  const cookie = jest.fn();
  const clearCookie = jest.fn();
  const response = { clearCookie, cookie } as unknown as Response;
  const controller = new AuthController(authService);

  beforeEach(() => {
    login.mockClear();
    staffPasswordLogin.mockClear();
    staffPinLogin.mockClear();
    cookie.mockClear();
    clearCookie.mockClear();
    delete process.env.AUTH_COOKIE_SECURE;
    delete process.env.AUTH_COOKIE_SAME_SITE;
  });

  it('returns the authenticated administrator from the verified session', async () => {
    await expect(
      controller.session({
        headers: {},
        user: {
          id: 'user-id',
          username: 'admin',
          role: Role.ADMIN,
        },
      }),
    ).resolves.toEqual({
      user: {
        id: 'user-id',
        username: 'admin',
        role: Role.ADMIN,
        staffMemberId: null,
      },
    });
  });

  it('returns an authenticated staff session with its roster link', async () => {
    await expect(
      controller.session({
        headers: {},
        user: {
          id: 'staff-id',
          username: 'staff',
          displayName: 'Casey Barista',
          role: Role.STAFF,
        },
      }),
    ).resolves.toEqual({
      user: {
        id: 'staff-id',
        username: 'staff',
        displayName: 'Casey Barista',
        role: Role.STAFF,
        staffMemberId: 'roster-id',
      },
    });
  });

  it('clears the session cookie and returns no content on logout', () => {
    const result = controller.logout(response);

    expect(result).toBeUndefined();
    expect(clearCookie).toHaveBeenCalledWith(AUTH_COOKIE_NAME, {
      httpOnly: true,
      secure: true,
      sameSite: 'lax',
      path: '/',
    });
    expect(
      Reflect.getMetadata(HTTP_CODE_METADATA, controller.logout),
    ).toBe(204);
    expect(
      Reflect.getMetadata(GUARDS_METADATA, controller.logout),
    ).toBeUndefined();
  });

  it('uses the same environment-derived attributes to set and clear the cookie', async () => {
    process.env.AUTH_COOKIE_SECURE = 'false';
    process.env.AUTH_COOKIE_SAME_SITE = 'none';

    await controller.login(
      { username: 'admin', password: 'password' },
      request,
      response,
    );
    controller.logout(response);

    expect(cookie).toHaveBeenCalledWith(AUTH_COOKIE_NAME, 'signed-token', {
      httpOnly: true,
      secure: true,
      sameSite: 'none',
      path: '/',
      maxAge: AUTH_COOKIE_MAX_AGE_MS,
    });
    expect(clearCookie).toHaveBeenCalledWith(AUTH_COOKIE_NAME, {
      httpOnly: true,
      secure: true,
      sameSite: 'none',
      path: '/',
    });
  });

  it('sets a persistent httpOnly secure cookie after login', async () => {
    const result = await controller.login(
      { username: ' admin ', password: ' exact password ' },
      request,
      response,
    );

    expect(login).toHaveBeenCalledWith(' admin ', ' exact password ', CLIENT);
    expect(cookie).toHaveBeenCalledWith(AUTH_COOKIE_NAME, 'signed-token', {
      httpOnly: true,
      secure: true,
      sameSite: 'lax',
      maxAge: AUTH_COOKIE_MAX_AGE_MS,
      path: '/',
    });
    expect(result).toEqual({
      user: {
        id: 'user-id',
        username: 'admin',
        role: 'ADMIN',
      },
    });
    expect(staffPasswordLogin).not.toHaveBeenCalled();
    expect(staffPinLogin).not.toHaveBeenCalled();
  });

  it.each([
    [
      'administrator',
      'signed-token',
      () =>
        controller.login(
          { username: 'admin', password: 'password' },
          request,
          response,
        ),
    ],
    [
      'staff password',
      'staff-token',
      () =>
        controller.staffPasswordLogin(
          { username: 'staff', password: 'password', deviceId: 'device-1' },
          request,
          response,
        ),
    ],
    [
      'staff PIN',
      'staff-token',
      () =>
        controller.staffPinLogin(
          { staffId: 'staff-id', pin: '1234', deviceId: 'device-1' },
          request,
          response,
        ),
    ],
  ])(
    'sets the session and known-device cookies after %s login',
    async (_method, token, signIn) => {
      await signIn();

      const shared = {
        httpOnly: true,
        secure: true,
        sameSite: 'lax',
        path: '/',
      };
      expect(cookie.mock.calls).toEqual([
        [AUTH_COOKIE_NAME, token, { ...shared, maxAge: AUTH_COOKIE_MAX_AGE_MS }],
        [
          KNOWN_DEVICE_COOKIE_NAME,
          'device-token',
          { ...shared, maxAge: 400 * 24 * 60 * 60 * 1000 },
        ],
      ]);
    },
  );

  it('keeps the known-device cookie on logout', () => {
    controller.logout(response);

    expect(clearCookie.mock.calls.map(([name]) => name)).toEqual([
      AUTH_COOKIE_NAME,
    ]);
  });

  it('passes the known-device cookie on to the service', async () => {
    await controller.login(
      { username: 'admin', password: 'password' },
      { ...request, headers: { cookie: `${KNOWN_DEVICE_COOKIE_NAME}=marker` } },
      response,
    );

    expect(login).toHaveBeenCalledWith('admin', 'password', {
      ...CLIENT,
      knownDeviceToken: 'marker',
    });
  });

  it.each([undefined, null, {}, { username: '   ', password: 'password' }])(
    'rejects a missing or all-space username',
    async (body) => {
      await expect(controller.login(body, request, response)).rejects.toEqual(
        new BadRequestException(USERNAME_REQUIRED_MESSAGE),
      );
      expect(login).not.toHaveBeenCalled();
    },
  );

  it.each([
    { username: 'admin' },
    { username: 'admin', password: '' },
  ])('rejects a missing password', async (body) => {
    await expect(controller.login(body, request, response)).rejects.toEqual(
      new BadRequestException(PASSWORD_REQUIRED_MESSAGE),
    );
    expect(login).not.toHaveBeenCalled();
  });

  it('does not trim password spaces', async () => {
    await controller.login({ username: 'admin', password: '   ' }, request, response);

    expect(login).toHaveBeenCalledWith('admin', '   ', CLIENT);
  });

  it('forces Secure when cross-site cookies are enabled', async () => {
    process.env.AUTH_COOKIE_SECURE = 'false';
    process.env.AUTH_COOKIE_SAME_SITE = 'none';

    await controller.login(
      { username: 'admin', password: 'password' },
      request,
      response,
    );

    expect(cookie).toHaveBeenCalledWith(
      AUTH_COOKIE_NAME,
      'signed-token',
      expect.objectContaining({
        secure: true,
        sameSite: 'none',
      }),
    );
  });

  it('sets the shared session cookie after staff password login', async () => {
    const result = await controller.staffPasswordLogin(
      {
        username: ' staff ',
        password: ' exact password ',
        deviceId: 'device-1',
      },
      request,
      response,
    );

    expect(staffPasswordLogin).toHaveBeenCalledWith(
      ' staff ',
      ' exact password ',
      'device-1',
      CLIENT,
    );
    expect(cookie).toHaveBeenCalledWith(AUTH_COOKIE_NAME, 'staff-token', {
      httpOnly: true,
      secure: true,
      sameSite: 'lax',
      maxAge: AUTH_COOKIE_MAX_AGE_MS,
      path: '/',
    });
    expect(result.user.role).toBe(Role.STAFF);
  });

  it('sets the shared session cookie after staff PIN login', async () => {
    const result = await controller.staffPinLogin(
      {
        staffId: 'staff-id',
        pin: '1234',
        deviceId: 'device-1',
      },
      request,
      response,
    );

    expect(staffPinLogin).toHaveBeenCalledWith(
      'staff-id',
      '1234',
      'device-1',
      CLIENT,
    );
    expect(cookie).toHaveBeenCalledWith(
      AUTH_COOKIE_NAME,
      'staff-token',
      expect.objectContaining({ httpOnly: true }),
    );
    expect(result.user.displayName).toBe('Casey Barista');
  });

  it.each([
    ['password', () => controller.staffPasswordLogin({}, request, response)],
    ['PIN', () => controller.staffPinLogin({}, request, response)],
  ])('requires a device identifier for staff %s login', async (_method, call) => {
    await expect(call()).rejects.toEqual(
      new BadRequestException(DEVICE_ID_REQUIRED_MESSAGE),
    );
    expect(staffPasswordLogin).not.toHaveBeenCalled();
    expect(staffPinLogin).not.toHaveBeenCalled();
  });

  it('passes missing staff credentials to the service for generic handling', async () => {
    await controller.staffPinLogin({ deviceId: 'device-1' }, request, response);

    expect(staffPinLogin).toHaveBeenCalledWith(
      '',
      '',
      'device-1',
      CLIENT,
    );
  });
});
