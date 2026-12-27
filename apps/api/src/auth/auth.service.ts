import { createHash, randomUUID } from 'node:crypto';
import {
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import {
  type AuthenticatedUser,
  type LoginResponse,
  Role,
  type StaffAuthenticatedUser,
  type StaffLoginResponse,
} from '@coffee-shop/shared';
import * as argon2 from 'argon2';
import { CashierSelectionService } from '../sales/cashier-selection.service';
import { UsersService } from '../users/users.service';
import {
  AuthAttemptThrottleService,
  type AttemptOrigin,
} from './auth-attempt-throttle.service';
import {
  INVALID_CREDENTIALS_MESSAGE,
  INVALID_CASHIER_PIN_MESSAGE,
  INVALID_STAFF_CREDENTIALS_MESSAGE,
  KNOWN_DEVICE_DAYS,
  THROTTLED_MESSAGE,
} from './auth.constants';
import type { AuthTokenPayload, SignInClient } from './auth.types';

const DUMMY_PASSWORD_HASH =
  '$argon2id$v=19$m=65536,p=4,t=3$JhMQSBwJoG57ZJAQym8M4w$6/N1/P+wObGqzGAF1x3CF2WqOkOnHj2TyptxKZMgAdU';
const DUMMY_PIN_HASH =
  '$argon2id$v=19$m=65536,p=4,t=3$WQAvow9WK1zaZ2KAjyd5Hg$qNiDlWcAQzybL0Ovv4oQdRQXsJGInrxk+AaC0MEkes4';
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** Keeps the cookie well under the 4 KB that browsers accept. */
const ACCOUNTS_PER_DEVICE = 20;

/** A browser and the accounts that have signed in on it, newest first. */
interface KnownDevice {
  id: string;
  accounts: Array<{ id: string; credentials: string }>;
}

interface Credentials {
  id: string;
  passwordHash: string;
  pinHash: string | null;
}

/**
 * Changes with the password or PIN, so replacing one also withdraws the limits
 * of browsers that used the old one. The hashes are salted, so this reveals
 * nothing about them.
 */
function credentialsMark(user: Credentials): string {
  return createHash('sha256')
    .update(`${user.passwordHash}|${user.pinHash ?? ''}`)
    .digest('base64url')
    .slice(0, 16);
}

export interface LoginResult<TResponse = LoginResponse> {
  response: TResponse;
  token: string;
  /** Marks this browser as one that has signed in to the account. */
  knownDeviceToken: string;
}

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private readonly usersService: UsersService,
    private readonly jwtService: JwtService,
    private readonly throttle: AuthAttemptThrottleService,
    private readonly cashierSelectionService: CashierSelectionService,
  ) {}

  async hashStaffCredentials(
    password: string,
    pin?: string,
  ): Promise<{ passwordHash: string; pinHash: string | null }> {
    const [passwordHash, pinHash] = await Promise.all([
      this.hashStaffPassword(password),
      pin === undefined
        ? Promise.resolve(null)
        : this.hashStaffPin(pin),
    ]);

    return { passwordHash, pinHash };
  }

  hashStaffPassword(password: string): Promise<string> {
    return this.hashStaffCredential(password);
  }

  /** A replaced password or PIN must work at once, also after a block. */
  forgetFailedAttempts(userId: string): void {
    this.throttle.forget(this.throttle.keyForUser(userId));
  }

  hashStaffPin(pin: string): Promise<string> {
    return this.hashStaffCredential(pin);
  }

  async login(
    username: string,
    password: string,
    client: SignInClient,
  ): Promise<LoginResult> {
    const user = await this.usersService.findByUsername(username);
    const throttleKey = user
      ? this.throttle.keyForUser(user.id)
      : this.throttle.keyForUnknown('password', username);

    const { device, origin } = await this.beginAttempt(
      throttleKey,
      client,
      user,
    );
    const passwordHash = user?.passwordHash ?? DUMMY_PASSWORD_HASH;
    const passwordMatches = await this.verify(passwordHash, password);

    if (
      !user ||
      !passwordMatches ||
      user.role !== Role.ADMIN ||
      !(await this.personIsActive(user))
    ) {
      this.logFailure('Administrator', user?.id, client.address);
      throw new UnauthorizedException(INVALID_CREDENTIALS_MESSAGE);
    }
    this.throttle.succeeded(throttleKey, origin);

    const authenticatedUser: AuthenticatedUser = {
      id: user.id,
      username: user.username,
      role: Role.ADMIN,
    };
    const payload: AuthTokenPayload = {
      sub: authenticatedUser.id,
      username: authenticatedUser.username,
      role: authenticatedUser.role,
    };

    return {
      response: { user: authenticatedUser },
      token: await this.jwtService.signAsync(payload),
      knownDeviceToken: await this.rememberDevice(device, user),
    };
  }

  async staffPasswordLogin(
    username: string,
    password: string,
    deviceId: string,
    client: SignInClient,
  ): Promise<LoginResult<StaffLoginResponse>> {
    const user = await this.usersService.findByUsername(username);
    const throttleKey = user
      ? this.throttle.keyForUser(user.id)
      : this.throttle.keyForUnknown('password', username);

    const { device, origin } = await this.beginAttempt(
      throttleKey,
      client,
      user,
    );
    const passwordHash = user?.passwordHash ?? DUMMY_PASSWORD_HASH;
    const passwordMatches = await this.verify(passwordHash, password);

    if (
      !user ||
      !passwordMatches ||
      user.role !== Role.STAFF ||
      !(await this.personIsActive(user))
    ) {
      this.logFailure('Staff', user?.id, client.address);
      throw new UnauthorizedException(INVALID_STAFF_CREDENTIALS_MESSAGE);
    }

    this.throttle.succeeded(throttleKey, origin);
    const result = await this.staffLoginResult(user, device);
    await this.appendDefaultCashier(deviceId, user.id);
    return result;
  }

  async staffPinLogin(
    staffId: string,
    pin: string,
    deviceId: string,
    client: SignInClient,
  ): Promise<LoginResult<StaffLoginResponse>> {
    const user = UUID_PATTERN.test(staffId)
      ? await this.usersService.findById(staffId)
      : null;
    const throttleKey = user
      ? this.throttle.keyForUser(user.id)
      : this.throttle.keyForUnknown('pin', staffId);

    const { device, origin } = await this.beginAttempt(
      throttleKey,
      client,
      user,
    );
    const pinHash = user?.pinHash ?? DUMMY_PIN_HASH;
    const pinMatches = await this.verify(pinHash, pin);

    if (
      !user ||
      !/^\d{4}$/.test(pin) ||
      !user.pinHash ||
      !pinMatches ||
      user.role !== Role.STAFF ||
      !(await this.personIsActive(user))
    ) {
      this.logFailure('Staff', user?.id, client.address);
      throw new UnauthorizedException(INVALID_STAFF_CREDENTIALS_MESSAGE);
    }

    this.throttle.succeeded(throttleKey, origin);
    const result = await this.staffLoginResult(user, device);
    await this.appendDefaultCashier(deviceId, user.id);
    return result;
  }

  async authorizeCashierPin(
    staffMemberId: string,
    pin: unknown,
    client: SignInClient,
  ): Promise<void> {
    const user = UUID_PATTERN.test(staffMemberId)
      ? await this.usersService.findByStaffMemberId(staffMemberId)
      : null;
    const suppliedPin = typeof pin === 'string' ? pin : '';
    const throttleKey = user
      ? this.throttle.keyForUser(user.id)
      : this.throttle.keyForUnknown('pin', staffMemberId);

    const { origin } = await this.beginAttempt(throttleKey, client, user);
    const pinHash = user?.pinHash ?? DUMMY_PIN_HASH;
    const pinMatches = await this.verify(pinHash, suppliedPin);

    if (
      !user ||
      !/^\d{4}$/.test(suppliedPin) ||
      !user.pinHash ||
      !pinMatches ||
      !(await this.personIsActive(user))
    ) {
      this.logFailure('Cashier', user?.id, client.address);
      throw new UnauthorizedException(INVALID_CASHIER_PIN_MESSAGE);
    }

    this.throttle.succeeded(throttleKey, origin);
  }

  /**
   * The JWT carries no roster linkage, so the session endpoint resolves it on
   * read. Only staff logins can be linked to a roster member.
   */
  async withLinkedStaffMember(
    user: AuthenticatedUser,
  ): Promise<AuthenticatedUser> {
    if (user.role !== Role.STAFF) {
      return { ...user, staffMemberId: null };
    }

    return {
      ...user,
      staffMemberId: await this.linkedStaffMemberId(user.id),
    };
  }

  private async linkedStaffMemberId(userId: string): Promise<string | null> {
    const member = await this.usersService.findLinkedStaffMember(userId);
    return member?.isActive ? member.id : null;
  }

  private async verify(hash: string, secret: string): Promise<boolean> {
    try {
      return await argon2.verify(hash, secret);
    } catch {
      return false;
    }
  }

  private hashStaffCredential(credential: string): Promise<string> {
    return argon2.hash(credential, { type: argon2.argon2id });
  }

  /** What was typed is left out: people type a password as the username. */
  private logFailure(
    kind: string,
    userId: string | undefined,
    address: string,
  ): void {
    this.logger.warn(
      `${kind} sign-in failed for ${userId ?? 'an unknown account'} from ${address}`,
    );
  }

  /** Asked only after the attempt is allowed and its password is correct. */
  private async personIsActive(user: {
    id: string;
    isActive: boolean;
  }): Promise<boolean> {
    if (!user.isActive) return false;
    const person = await this.usersService.findLinkedStaffMember(user.id);
    return person?.isActive !== false;
  }

  private async readKnownDevice(
    token: string | null,
  ): Promise<KnownDevice | null> {
    if (token === null) return null;
    try {
      const { device } = await this.jwtService.verifyAsync<{
        device?: KnownDevice;
      }>(token);
      return device ?? null;
    } catch {
      return null;
    }
  }

  private rememberDevice(
    device: KnownDevice | null,
    user: Credentials,
  ): Promise<string> {
    const others = device?.accounts.filter(({ id }) => id !== user.id) ?? [];
    const remembered: KnownDevice = {
      id: device?.id ?? randomUUID(),
      accounts: [
        { id: user.id, credentials: credentialsMark(user) },
        ...others,
      ].slice(0, ACCOUNTS_PER_DEVICE),
    };
    return this.jwtService.signAsync(
      { device: remembered },
      { expiresIn: `${KNOWN_DEVICE_DAYS}d` },
    );
  }

  private async beginAttempt(
    key: string,
    client: SignInClient,
    user: Credentials | null,
  ): Promise<{ device: KnownDevice | null; origin: AttemptOrigin }> {
    const device = await this.readKnownDevice(client.knownDeviceToken);
    const isKnown =
      user !== null &&
      device?.accounts.some(
        ({ id, credentials }) =>
          id === user.id && credentials === credentialsMark(user),
      );
    const origin = {
      address: client.address,
      knownDeviceId: isKnown ? device!.id : null,
    };
    const retryAfterSeconds = this.throttle.begin(key, origin);
    if (retryAfterSeconds === null) {
      return { device, origin };
    }

    throw new HttpException(
      {
        statusCode: HttpStatus.TOO_MANY_REQUESTS,
        message: THROTTLED_MESSAGE.replace(
          '{seconds}',
          String(retryAfterSeconds),
        ),
        error: 'Too Many Requests',
        retryAfterSeconds,
      },
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }

  private async staffLoginResult(
    user: Credentials & { username: string; displayName: string },
    device: KnownDevice | null,
  ): Promise<LoginResult<StaffLoginResponse>> {
    const authenticatedUser: StaffAuthenticatedUser = {
      id: user.id,
      username: user.username,
      displayName: user.displayName,
      role: Role.STAFF,
      staffMemberId: await this.linkedStaffMemberId(user.id),
    };
    const payload: AuthTokenPayload = {
      sub: authenticatedUser.id,
      username: authenticatedUser.username,
      displayName: authenticatedUser.displayName,
      role: authenticatedUser.role,
    };

    return {
      response: { user: authenticatedUser },
      token: await this.jwtService.signAsync(payload),
      knownDeviceToken: await this.rememberDevice(device, user),
    };
  }

  private async appendDefaultCashier(
    deviceId: string,
    userId: string,
  ): Promise<void> {
    try {
      const linkedMember = await this.usersService.findLinkedStaffMember(userId);
      const activeMember = linkedMember?.isActive ? linkedMember : null;

      await this.cashierSelectionService.appendSelection({
        deviceId,
        locationId: activeMember?.locationId ?? null,
        staffMemberId: activeMember?.id ?? null,
        selectedByUserId: userId,
      });
    } catch (error) {
      this.logger.error(
        `Failed to record the default cashier for staff user ${userId}`,
        error instanceof Error ? error.stack : undefined,
      );
    }
  }
}
