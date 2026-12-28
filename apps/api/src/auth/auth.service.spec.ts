import {
  HttpStatus,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Role } from '@coffee-shop/shared';
import type { User } from '@prisma/client';
import * as argon2 from 'argon2';
import type { UsersService } from '../users/users.service';
import type { CashierSelectionService } from '../sales/cashier-selection.service';
import {
  AuthAttemptThrottleService,
  type AttemptOrigin,
} from './auth-attempt-throttle.service';
import {
  INVALID_CASHIER_PIN_MESSAGE,
  INVALID_CREDENTIALS_MESSAGE,
  INVALID_STAFF_CREDENTIALS_MESSAGE,
} from './auth.constants';
import { AuthService } from './auth.service';
import { credentialsMark, pinMark } from './credentials-mark';

const TEST_PASSWORD_HASH =
  '$argon2id$v=19$m=65536,p=4,t=3$WQAvow9WK1zaZ2KAjyd5Hg$qNiDlWcAQzybL0Ovv4oQdRQXsJGInrxk+AaC0MEkes4';
const TEST_PIN_HASH =
  '$argon2id$v=19$m=65536,p=4,t=3$qKnxKUMIjDdFTj1/ffHR/Q$37KDerka6++cV5PwQtNLPdAxZGv2dslrII2hoVe2OEs';

const CLIENT = { address: '203.0.113.9', knownDeviceToken: null };
const ORIGIN = { address: '203.0.113.9', knownDeviceId: null };

function user(
  role: Role,
  overrides: Partial<User> = {},
): User {
  return {
    id: '09571f7f-3bc4-4211-b22f-1f165323f9de',
    username: role === Role.ADMIN ? 'admin' : 'staff',
    displayName: role === Role.ADMIN ? 'Administrator' : 'Casey Barista',
    passwordHash: TEST_PASSWORD_HASH,
    pinHash: role === Role.STAFF ? TEST_PIN_HASH : null,
    isActive: true,
    role,
    createdAt: new Date('2026-07-23T00:00:00Z'),
    updatedAt: new Date('2026-07-23T00:00:00Z'),
    ...overrides,
  };
}

function throttleMock(retryAfterSeconds: number | null = null) {
  return {
    keyForUser: jest.fn().mockReturnValue('user-key'),
    keyForUnknown: jest.fn().mockReturnValue('unknown-key'),
    begin: jest.fn().mockReturnValue(retryAfterSeconds),
    succeeded: jest.fn(),
  };
}

describe('AuthService', () => {
  const signAsync = jest.fn().mockResolvedValue('signed-token');
  const jwtService = { signAsync } as unknown as JwtService;
  const appendSelection = jest.fn().mockResolvedValue(undefined);
  const cashierSelectionService = {
    appendSelection,
  } as unknown as CashierSelectionService;

  beforeEach(() => {
    signAsync.mockClear();
    appendSelection.mockReset().mockResolvedValue(undefined);
  });

  it('hashes staff passwords and optional PINs with argon2id', async () => {
    const service = new AuthService(
      {} as UsersService,
      jwtService,
      throttleMock() as unknown as AuthAttemptThrottleService,
      cashierSelectionService,
    );

    const hashes = await service.hashStaffCredentials(
      ' Exact Password ',
      '4826',
    );

    expect(hashes.passwordHash).toMatch(/^\$argon2id\$/);
    expect(hashes.pinHash).toMatch(/^\$argon2id\$/);
    await expect(
      argon2.verify(hashes.passwordHash, ' Exact Password '),
    ).resolves.toBe(true);
    await expect(argon2.verify(hashes.pinHash!, '4826')).resolves.toBe(true);
    await expect(
      service.hashStaffCredentials('password'),
    ).resolves.toMatchObject({ pinHash: null });
  });

  it('uses rotated hashes across password sign-in, PIN sign-in, and cashier confirmation', async () => {
    const foundUser = user(Role.STAFF);
    const linkedMember = {
      id: '9e55c455-879c-4ea8-8365-433e0e2cf4a3',
      isActive: true,
      locationId: null,
    };
    const usersService = {
      findByUsername: jest.fn().mockImplementation(() => foundUser),
      findById: jest.fn().mockImplementation(() => foundUser),
      findByStaffMemberId: jest.fn().mockImplementation(() => foundUser),
      findLinkedStaffMember: jest.fn().mockResolvedValue(linkedMember),
    } as unknown as UsersService;
    const service = new AuthService(
      usersService,
      jwtService,
      throttleMock() as unknown as AuthAttemptThrottleService,
      cashierSelectionService,
    );

    foundUser.passwordHash = await service.hashStaffPassword('new password');
    foundUser.pinHash = await service.hashStaffPin('4826');

    await expect(
      service.staffPasswordLogin('staff', ' Exact Pass ', 'device-1', CLIENT),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(
      service.staffPasswordLogin('staff', 'new password', 'device-1', CLIENT),
    ).resolves.toMatchObject({ response: { user: { id: foundUser.id } } });
    await expect(
      service.staffPinLogin(foundUser.id, '1234', 'device-1', CLIENT),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(
      service.staffPinLogin(foundUser.id, '4826', 'device-1', CLIENT),
    ).resolves.toMatchObject({ response: { user: { id: foundUser.id } } });
    await expect(
      service.authorizeCashierPin(linkedMember.id, '1234', CLIENT),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(
      service.authorizeCashierPin(linkedMember.id, '4826', CLIENT),
    ).resolves.toBe(pinMark(foundUser.pinHash));
  });

  it('authenticates an administrator and signs a cookie-safe token payload', async () => {
    const usersService = {
      findLinkedStaffMember: jest.fn().mockResolvedValue(null),
      findByUsername: jest.fn().mockResolvedValue(user(Role.ADMIN)),
    } as unknown as UsersService;
    const service = new AuthService(
      usersService,
      jwtService,
      throttleMock() as unknown as AuthAttemptThrottleService,
      cashierSelectionService,
    );

    const result = await service.login('  ADMIN ', ' Exact Pass ', CLIENT);

    expect(usersService.findByUsername).toHaveBeenCalledWith('  ADMIN ');
    expect(signAsync).toHaveBeenCalledWith({
      sub: '09571f7f-3bc4-4211-b22f-1f165323f9de',
      username: 'admin',
      role: Role.ADMIN,
      credentials: credentialsMark(user(Role.ADMIN)),
    });
    expect(result.response.user.role).toBe(Role.ADMIN);
    expect(appendSelection).not.toHaveBeenCalled();
  });

  it('puts nothing in a token that reveals a stored hash', async () => {
    const usersService = {
      findByUsername: jest.fn().mockResolvedValue(user(Role.STAFF)),
      findLinkedStaffMember: jest.fn().mockResolvedValue(null),
    } as unknown as UsersService;
    const service = new AuthService(
      usersService,
      jwtService,
      throttleMock() as unknown as AuthAttemptThrottleService,
      cashierSelectionService,
    );

    await service.staffPasswordLogin('staff', ' Exact Pass ', 'device-1', CLIENT);

    const signed = JSON.stringify(signAsync.mock.calls);
    for (const hash of [TEST_PASSWORD_HASH, TEST_PIN_HASH]) {
      const [salt, digest] = hash.split('$').slice(-2);
      expect(signed).not.toContain(salt);
      expect(signed).not.toContain(digest);
    }
  });

  it.each([
    ['an unknown username', null, ' Exact Pass '],
    ['a wrong password', user(Role.ADMIN), 'exact pass'],
    ['a staff account', user(Role.STAFF), ' Exact Pass '],
    [
      'a deactivated administrator',
      user(Role.ADMIN, { isActive: false }),
      ' Exact Pass ',
    ],
  ])(
    'returns the generic admin failure for %s',
    async (_case, foundUser, password) => {
      const usersService = {
        findLinkedStaffMember: jest.fn().mockResolvedValue(null),
        findByUsername: jest.fn().mockResolvedValue(foundUser),
      } as unknown as UsersService;
      const service = new AuthService(
        usersService,
        jwtService,
        throttleMock() as unknown as AuthAttemptThrottleService,
        cashierSelectionService,
      );

      await expect(service.login('username', password, CLIENT)).rejects.toEqual(
        new UnauthorizedException(INVALID_CREDENTIALS_MESSAGE),
      );
      expect(signAsync).not.toHaveBeenCalled();
    },
  );

  it('authenticates active staff with username and password', async () => {
    const foundUser = user(Role.STAFF);
    const usersService = {
      findByUsername: jest.fn().mockResolvedValue(foundUser),
      findLinkedStaffMember: jest.fn().mockResolvedValue({
        id: '9e55c455-879c-4ea8-8365-433e0e2cf4a3',
        isActive: true,
        locationId: '56fe72cc-5c03-466c-bd87-7c5d2d732bbe',
      }),
    } as unknown as UsersService;
    const throttle = throttleMock();
    const service = new AuthService(
      usersService,
      jwtService,
      throttle as unknown as AuthAttemptThrottleService,
      cashierSelectionService,
    );

    const result = await service.staffPasswordLogin(
      'staff',
      ' Exact Pass ',
      'device-1',
      CLIENT,
    );

    expect(throttle.keyForUser).toHaveBeenCalledWith(foundUser.id);
    expect(throttle.succeeded).toHaveBeenCalledWith('user-key', ORIGIN);
    expect(signAsync).toHaveBeenCalledWith({
      sub: foundUser.id,
      username: 'staff',
      displayName: 'Casey Barista',
      role: Role.STAFF,
      credentials: credentialsMark(foundUser),
    });
    expect(result).toEqual({
      response: {
        user: {
          id: foundUser.id,
          username: 'staff',
          displayName: 'Casey Barista',
          role: Role.STAFF,
          staffMemberId: '9e55c455-879c-4ea8-8365-433e0e2cf4a3',
        },
      },
      token: 'signed-token',
      knownDeviceToken: 'signed-token',
    });
    expect(appendSelection).toHaveBeenCalledWith({
      deviceId: 'device-1',
      locationId: '56fe72cc-5c03-466c-bd87-7c5d2d732bbe',
      staffMemberId: '9e55c455-879c-4ea8-8365-433e0e2cf4a3',
      selectedByUserId: foundUser.id,
      pinMark: pinMark(foundUser.pinHash),
    });
  });

  it('appends an explicit clear when password sign-in has no roster link', async () => {
    const foundUser = user(Role.STAFF);
    const usersService = {
      findByUsername: jest.fn().mockResolvedValue(foundUser),
      findLinkedStaffMember: jest.fn().mockResolvedValue(null),
    } as unknown as UsersService;
    const service = new AuthService(
      usersService,
      jwtService,
      throttleMock() as unknown as AuthAttemptThrottleService,
      cashierSelectionService,
    );

    await service.staffPasswordLogin('staff', ' Exact Pass ', 'device-1', CLIENT);

    expect(appendSelection).toHaveBeenCalledWith({
      deviceId: 'device-1',
      locationId: null,
      staffMemberId: null,
      selectedByUserId: foundUser.id,
      pinMark: null,
    });
  });

  it('returns the staff session when the default selection write fails', async () => {
    const foundUser = user(Role.STAFF);
    const usersService = {
      findByUsername: jest.fn().mockResolvedValue(foundUser),
      findLinkedStaffMember: jest.fn().mockResolvedValue(null),
    } as unknown as UsersService;
    appendSelection.mockRejectedValueOnce(new Error('database unavailable'));
    const logError = jest.spyOn(Logger.prototype, 'error').mockImplementation();
    const service = new AuthService(
      usersService,
      jwtService,
      throttleMock() as unknown as AuthAttemptThrottleService,
      cashierSelectionService,
    );

    await expect(
      service.staffPasswordLogin('staff', ' Exact Pass ', 'device-1', CLIENT),
    ).resolves.toMatchObject({
      response: { user: { id: foundUser.id } },
      token: 'signed-token',
    });
    expect(logError).toHaveBeenCalledWith(
      `Failed to record the default cashier for staff user ${foundUser.id}`,
      expect.stringContaining('database unavailable'),
    );
    logError.mockRestore();
  });

  it.each([
    ['unknown', null, ' Exact Pass '],
    ['wrong password', user(Role.STAFF), 'wrong'],
    ['administrator', user(Role.ADMIN), ' Exact Pass '],
    ['deactivated staff', user(Role.STAFF, { isActive: false }), ' Exact Pass '],
  ])(
    'returns one generic staff-password failure for %s',
    async (_case, foundUser, password) => {
      const usersService = {
        findLinkedStaffMember: jest.fn().mockResolvedValue(null),
        findByUsername: jest.fn().mockResolvedValue(foundUser),
      } as unknown as UsersService;
      const throttle = throttleMock();
      const service = new AuthService(
        usersService,
        jwtService,
        throttle as unknown as AuthAttemptThrottleService,
        cashierSelectionService,
      );

      await expect(
        service.staffPasswordLogin('staff', password, 'device-1', CLIENT),
      ).rejects.toEqual(
        new UnauthorizedException(INVALID_STAFF_CREDENTIALS_MESSAGE),
      );
      expect(throttle.succeeded).not.toHaveBeenCalled();
      expect(signAsync).not.toHaveBeenCalled();
    },
  );

  it('authenticates active staff with their identifier and four-digit PIN', async () => {
    const foundUser = user(Role.STAFF);
    const usersService = {
      findById: jest.fn().mockResolvedValue(foundUser),
      findLinkedStaffMember: jest.fn().mockResolvedValue({
        id: '9e55c455-879c-4ea8-8365-433e0e2cf4a3',
        isActive: true,
        locationId: '56fe72cc-5c03-466c-bd87-7c5d2d732bbe',
      }),
    } as unknown as UsersService;
    const throttle = throttleMock();
    const service = new AuthService(
      usersService,
      jwtService,
      throttle as unknown as AuthAttemptThrottleService,
      cashierSelectionService,
    );

    const result = await service.staffPinLogin(
      foundUser.id,
      '1234',
      'device-1',
      CLIENT,
    );

    expect(throttle.succeeded).toHaveBeenCalledWith('user-key', ORIGIN);
    expect(result.response.user).toEqual({
      id: foundUser.id,
      username: 'staff',
      displayName: 'Casey Barista',
      role: Role.STAFF,
      staffMemberId: '9e55c455-879c-4ea8-8365-433e0e2cf4a3',
    });
    expect(appendSelection).toHaveBeenCalledWith({
      deviceId: 'device-1',
      locationId: '56fe72cc-5c03-466c-bd87-7c5d2d732bbe',
      staffMemberId: '9e55c455-879c-4ea8-8365-433e0e2cf4a3',
      selectedByUserId: foundUser.id,
      pinMark: pinMark(foundUser.pinHash),
    });
  });

  it.each([
    [
      'password',
      INVALID_STAFF_CREDENTIALS_MESSAGE,
      (service: AuthService) =>
        service.staffPasswordLogin('staff', ' Exact Pass ', 'device-1', CLIENT),
    ],
    [
      'PIN',
      INVALID_STAFF_CREDENTIALS_MESSAGE,
      (service: AuthService) =>
        service.staffPinLogin(user(Role.STAFF).id, '1234', 'device-1', CLIENT),
    ],
    [
      'cashier PIN',
      INVALID_CASHIER_PIN_MESSAGE,
      (service: AuthService) =>
        service.authorizeCashierPin(
          '9e55c455-879c-4ea8-8365-433e0e2cf4a3',
          '1234',
          CLIENT,
        ),
    ],
  ])(
    'refuses a correct %s when the linked person is inactive',
    async (_method, message, attempt) => {
      const usersService = {
        findByUsername: jest.fn().mockResolvedValue(user(Role.STAFF)),
        findById: jest.fn().mockResolvedValue(user(Role.STAFF)),
        findByStaffMemberId: jest.fn().mockResolvedValue(user(Role.STAFF)),
        findLinkedStaffMember: jest.fn().mockResolvedValue({
          id: '9e55c455-879c-4ea8-8365-433e0e2cf4a3',
          isActive: false,
          locationId: null,
        }),
      } as unknown as UsersService;
      const throttle = throttleMock();
      const service = new AuthService(
        usersService,
        jwtService,
        throttle as unknown as AuthAttemptThrottleService,
        cashierSelectionService,
      );

      await expect(attempt(service)).rejects.toEqual(
        new UnauthorizedException(message),
      );
      expect(throttle.succeeded).not.toHaveBeenCalled();
      expect(signAsync).not.toHaveBeenCalled();
      expect(appendSelection).not.toHaveBeenCalled();
    },
  );

  it('stops trusting every known device once the PIN is replaced', async () => {
    const foundUser = user(Role.STAFF);
    const usersService = {
      findById: jest.fn().mockImplementation(() => foundUser),
      findLinkedStaffMember: jest.fn().mockResolvedValue(null),
    } as unknown as UsersService;
    const throttle = throttleMock();
    const service = new AuthService(
      usersService,
      new JwtService({ secret: 'a-secret-only-for-this-test' }),
      throttle as unknown as AuthAttemptThrottleService,
      cashierSelectionService,
    );
    const signIn = (pin: string, knownDeviceToken: string | null) =>
      service.staffPinLogin(foundUser.id, pin, 'device-1', {
        ...CLIENT,
        knownDeviceToken,
      });
    const deviceOfLastAttempt = () =>
      (throttle.begin.mock.lastCall as [string, AttemptOrigin])[1].knownDeviceId;

    const markers: string[] = [];
    for (let n = 0; n < 3; n += 1) {
      markers.push((await signIn('1234', null)).knownDeviceToken);
    }
    await signIn('1234', markers[0]!);
    expect(deviceOfLastAttempt()).not.toBeNull();

    foundUser.pinHash = await service.hashStaffPin('4826');
    for (const marker of markers) {
      await signIn('0000', marker).catch(() => undefined);
      expect(deviceOfLastAttempt()).toBeNull();
    }

    // Signing in with the new PIN makes the browser known again.
    const renewed = (await signIn('4826', markers[0]!)).knownDeviceToken;
    await signIn('4826', renewed);
    expect(deviceOfLastAttempt()).not.toBeNull();
  });

  it('never writes what was typed as a username or staff ID to the log', async () => {
    const typed = 'MyRealPassword1\nSign-in failed for owner';
    const usersService = {
      findByUsername: jest.fn().mockResolvedValue(null),
      findById: jest.fn().mockResolvedValue(null),
      findByStaffMemberId: jest.fn().mockResolvedValue(null),
    } as unknown as UsersService;
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    const service = new AuthService(
      usersService,
      jwtService,
      new AuthAttemptThrottleService({
        get: () => undefined,
      } as unknown as ConfigService),
      cashierSelectionService,
    );

    // Six of each, so the message about a block is written too.
    for (let attempt = 0; attempt < 6; attempt += 1) {
      await service.login(typed, 'x', CLIENT).catch(() => undefined);
      await service
        .staffPasswordLogin(typed, 'x', 'device-1', CLIENT)
        .catch(() => undefined);
      await service
        .staffPinLogin(typed, '1234', 'device-1', CLIENT)
        .catch(() => undefined);
      await service
        .authorizeCashierPin(typed, '1234', CLIENT)
        .catch(() => undefined);
    }

    const written = warn.mock.calls.flat().join('|');
    warn.mockRestore();
    expect(written).toContain('sign-in failed for an unknown account');
    expect(written).toContain('Sign-in limit reached');
    expect(written.toLowerCase()).not.toContain('myrealpassword1');
    expect(written).not.toContain('\n');
  });

  it.each([
    ['unknown staff', null, '1234'],
    ['incomplete PIN', user(Role.STAFF), '123'],
    ['incorrect PIN', user(Role.STAFF), '9999'],
    ['unassigned PIN', user(Role.STAFF, { pinHash: null }), '1234'],
    ['administrator', user(Role.ADMIN, { pinHash: TEST_PIN_HASH }), '1234'],
    ['deactivated staff', user(Role.STAFF, { isActive: false }), '1234'],
  ])('returns one generic PIN failure for %s', async (_case, foundUser, pin) => {
    const usersService = {
      findLinkedStaffMember: jest.fn().mockResolvedValue(null),
      findById: jest.fn().mockResolvedValue(foundUser),
    } as unknown as UsersService;
    const throttle = throttleMock();
    const service = new AuthService(
      usersService,
      jwtService,
      throttle as unknown as AuthAttemptThrottleService,
      cashierSelectionService,
    );

    await expect(
      service.staffPinLogin('staff-id', pin, 'device-1', CLIENT),
    ).rejects.toEqual(
      new UnauthorizedException(INVALID_STAFF_CREDENTIALS_MESSAGE),
    );
    expect(throttle.succeeded).not.toHaveBeenCalled();
    expect(signAsync).not.toHaveBeenCalled();
  });

  it('returns a generic retry time while the staff identity is throttled', async () => {
    const usersService = {
      findLinkedStaffMember: jest.fn().mockResolvedValue(null),
      findByUsername: jest.fn().mockResolvedValue(user(Role.STAFF)),
    } as unknown as UsersService;
    const throttle = throttleMock(12);
    const service = new AuthService(
      usersService,
      jwtService,
      throttle as unknown as AuthAttemptThrottleService,
      cashierSelectionService,
    );

    const attempt = service.staffPasswordLogin(
      'staff',
      ' Exact Pass ',
      'device-1',
      CLIENT,
    );

    await expect(attempt).rejects.toMatchObject({
      status: HttpStatus.TOO_MANY_REQUESTS,
      response: {
        retryAfterSeconds: 12,
      },
    });
    expect(signAsync).not.toHaveBeenCalled();
  });

  it('does not run Argon2 verification for throttled authentication attempts', async () => {
    const foundUser = user(Role.STAFF);
    const usersService = {
      findLinkedStaffMember: jest.fn().mockResolvedValue(null),
      findByUsername: jest.fn().mockResolvedValue(foundUser),
      findById: jest.fn().mockResolvedValue(foundUser),
      findByStaffMemberId: jest.fn().mockResolvedValue(foundUser),
    } as unknown as UsersService;
    const throttle = throttleMock(12);
    const service = new AuthService(
      usersService,
      jwtService,
      throttle as unknown as AuthAttemptThrottleService,
      cashierSelectionService,
    );
    const verify = jest.spyOn(
      service as unknown as {
        verify(hash: string, secret: string): Promise<boolean>;
      },
      'verify',
    );

    await expect(
      service.staffPasswordLogin('staff', ' Exact Pass ', 'device-1', CLIENT),
    ).rejects.toMatchObject({ status: HttpStatus.TOO_MANY_REQUESTS });
    await expect(
      service.staffPinLogin(foundUser.id, '1234', 'device-1', CLIENT),
    ).rejects.toMatchObject({ status: HttpStatus.TOO_MANY_REQUESTS });
    await expect(
      service.authorizeCashierPin(
        '9e55c455-879c-4ea8-8365-433e0e2cf4a3',
        '1234',
        CLIENT,
      ),
    ).rejects.toMatchObject({ status: HttpStatus.TOO_MANY_REQUESTS });

    expect(verify).not.toHaveBeenCalled();
    verify.mockRestore();
  });

  it('counts password and PIN failures in one limit per account and address', async () => {
    const foundUser = user(Role.STAFF);
    const usersService = {
      findLinkedStaffMember: jest.fn().mockResolvedValue(null),
      findByUsername: jest.fn().mockResolvedValue(foundUser),
      findById: jest.fn().mockResolvedValue(foundUser),
    } as unknown as UsersService;
    const config = {
      get: jest.fn((name: string) =>
        name === 'AUTH_THROTTLE_MAX_FAILURES' ? '2' : undefined,
      ),
    } as unknown as ConfigService;
    const service = new AuthService(
      usersService,
      jwtService,
      new AuthAttemptThrottleService(config),
      cashierSelectionService,
    );

    await expect(
      service.staffPasswordLogin('staff', 'wrong', 'device-1', CLIENT),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(
      service.staffPinLogin(foundUser.id, '9999', 'device-1', CLIENT),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(
      service.staffPasswordLogin('staff', ' Exact Pass ', 'device-1', CLIENT),
    ).rejects.toMatchObject({
      status: HttpStatus.TOO_MANY_REQUESTS,
    });
  });

  it('authorizes a cashier PIN without minting or rotating a session', async () => {
    const foundUser = user(Role.STAFF);
    const usersService = {
      findLinkedStaffMember: jest.fn().mockResolvedValue(null),
      findByStaffMemberId: jest.fn().mockResolvedValue(foundUser),
    } as unknown as UsersService;
    const throttle = throttleMock();
    const service = new AuthService(
      usersService,
      jwtService,
      throttle as unknown as AuthAttemptThrottleService,
      cashierSelectionService,
    );

    await expect(
      service.authorizeCashierPin(
        '9e55c455-879c-4ea8-8365-433e0e2cf4a3',
        '1234',
        CLIENT,
      ),
    ).resolves.toBe(pinMark(TEST_PIN_HASH));
    expect(throttle.succeeded).toHaveBeenCalledWith('user-key', ORIGIN);
    expect(signAsync).not.toHaveBeenCalled();
  });

  it.each([
    ['wrong PIN', user(Role.STAFF), '9999'],
    ['short PIN', user(Role.STAFF), '123'],
    ['long PIN', user(Role.STAFF), '12345'],
    ['non-numeric PIN', user(Role.STAFF), '12ab'],
    ['non-string PIN', user(Role.STAFF), 1234],
    ['unlinked member', null, '1234'],
    ['account without PIN', user(Role.STAFF, { pinHash: null }), '1234'],
    ['deactivated account', user(Role.STAFF, { isActive: false }), '1234'],
  ])(
    'returns the identical cashier authorization failure for %s',
    async (_case, foundUser, pin) => {
      const usersService = {
        findLinkedStaffMember: jest.fn().mockResolvedValue(null),
        findByStaffMemberId: jest.fn().mockResolvedValue(foundUser),
      } as unknown as UsersService;
      const throttle = throttleMock();
      const service = new AuthService(
        usersService,
        jwtService,
        throttle as unknown as AuthAttemptThrottleService,
        cashierSelectionService,
      );

      await expect(
        service.authorizeCashierPin(
          '9e55c455-879c-4ea8-8365-433e0e2cf4a3',
          pin,
          CLIENT,
        ),
      ).rejects.toEqual(
        new UnauthorizedException(INVALID_CASHIER_PIN_MESSAGE),
      );
      expect(throttle.succeeded).not.toHaveBeenCalled();
      expect(signAsync).not.toHaveBeenCalled();
    },
  );

  it('refuses cashier authorization with the shared throttle policy', async () => {
    const usersService = {
      findLinkedStaffMember: jest.fn().mockResolvedValue(null),
      findByStaffMemberId: jest.fn().mockResolvedValue(user(Role.STAFF)),
    } as unknown as UsersService;
    const throttle = throttleMock(9);
    const service = new AuthService(
      usersService,
      jwtService,
      throttle as unknown as AuthAttemptThrottleService,
      cashierSelectionService,
    );

    await expect(
      service.authorizeCashierPin(
        '9e55c455-879c-4ea8-8365-433e0e2cf4a3',
        '1234',
        CLIENT,
      ),
    ).rejects.toMatchObject({
      status: HttpStatus.TOO_MANY_REQUESTS,
      response: { retryAfterSeconds: 9 },
    });
    expect(signAsync).not.toHaveBeenCalled();
  });
});
