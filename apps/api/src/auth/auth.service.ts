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
import { canUseAccount, UsersService } from '../users/users.service';
import { AuthAttemptThrottleService } from './auth-attempt-throttle.service';
import {
  INVALID_CREDENTIALS_MESSAGE,
  INVALID_CASHIER_PIN_MESSAGE,
  INVALID_STAFF_CREDENTIALS_MESSAGE,
  THROTTLED_MESSAGE,
} from './auth.constants';
import type { AuthTokenPayload } from './auth.types';

const DUMMY_PASSWORD_HASH =
  '$argon2id$v=19$m=65536,p=4,t=3$JhMQSBwJoG57ZJAQym8M4w$6/N1/P+wObGqzGAF1x3CF2WqOkOnHj2TyptxKZMgAdU';
const DUMMY_PIN_HASH =
  '$argon2id$v=19$m=65536,p=4,t=3$WQAvow9WK1zaZ2KAjyd5Hg$qNiDlWcAQzybL0Ovv4oQdRQXsJGInrxk+AaC0MEkes4';
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export interface LoginResult<TResponse = LoginResponse> {
  response: TResponse;
  token: string;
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

  hashStaffPin(pin: string): Promise<string> {
    return this.hashStaffCredential(pin);
  }

  async login(
    username: string,
    password: string,
    address: string,
  ): Promise<LoginResult> {
    const user = await this.usersService.findByUsername(username);
    const throttleKey = user
      ? this.throttle.keyForUser(user.id)
      : this.throttle.keyForUnknown('password', username);

    this.beginAttempt(throttleKey, address);
    const passwordHash = user?.passwordHash ?? DUMMY_PASSWORD_HASH;
    const passwordMatches = await this.verify(passwordHash, password);

    if (
      !user ||
      !passwordMatches ||
      user.role !== Role.ADMIN ||
      !canUseAccount(user)
    ) {
      this.logFailure('Administrator', throttleKey, address);
      throw new UnauthorizedException(INVALID_CREDENTIALS_MESSAGE);
    }
    this.throttle.succeeded(throttleKey, address);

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
    };
  }

  async staffPasswordLogin(
    username: string,
    password: string,
    deviceId: string,
    address: string,
  ): Promise<LoginResult<StaffLoginResponse>> {
    const user = await this.usersService.findByUsername(username);
    const throttleKey = user
      ? this.throttle.keyForUser(user.id)
      : this.throttle.keyForUnknown('password', username);

    this.beginAttempt(throttleKey, address);
    const passwordHash = user?.passwordHash ?? DUMMY_PASSWORD_HASH;
    const passwordMatches = await this.verify(passwordHash, password);

    if (
      !user ||
      !passwordMatches ||
      user.role !== Role.STAFF ||
      !canUseAccount(user)
    ) {
      this.logFailure('Staff', throttleKey, address);
      throw new UnauthorizedException(INVALID_STAFF_CREDENTIALS_MESSAGE);
    }

    this.throttle.succeeded(throttleKey, address);
    const result = await this.staffLoginResult(user);
    await this.appendDefaultCashier(deviceId, user.id);
    return result;
  }

  async staffPinLogin(
    staffId: string,
    pin: string,
    deviceId: string,
    address: string,
  ): Promise<LoginResult<StaffLoginResponse>> {
    const user = UUID_PATTERN.test(staffId)
      ? await this.usersService.findById(staffId)
      : null;
    const throttleKey = user
      ? this.throttle.keyForUser(user.id)
      : this.throttle.keyForUnknown('pin', staffId);

    this.beginAttempt(throttleKey, address);
    const pinHash = user?.pinHash ?? DUMMY_PIN_HASH;
    const pinMatches = await this.verify(pinHash, pin);

    if (
      !user ||
      !/^\d{4}$/.test(pin) ||
      !user.pinHash ||
      !pinMatches ||
      user.role !== Role.STAFF ||
      !canUseAccount(user)
    ) {
      this.logFailure('Staff', throttleKey, address);
      throw new UnauthorizedException(INVALID_STAFF_CREDENTIALS_MESSAGE);
    }

    this.throttle.succeeded(throttleKey, address);
    const result = await this.staffLoginResult(user);
    await this.appendDefaultCashier(deviceId, user.id);
    return result;
  }

  async authorizeCashierPin(
    staffMemberId: string,
    pin: unknown,
    address: string,
  ): Promise<void> {
    const user = UUID_PATTERN.test(staffMemberId)
      ? await this.usersService.findByStaffMemberId(staffMemberId)
      : null;
    const suppliedPin = typeof pin === 'string' ? pin : '';
    const throttleKey = user
      ? this.throttle.keyForUser(user.id)
      : this.throttle.keyForUnknown('pin', staffMemberId);

    this.beginAttempt(throttleKey, address);
    const pinHash = user?.pinHash ?? DUMMY_PIN_HASH;
    const pinMatches = await this.verify(pinHash, suppliedPin);

    if (
      !user ||
      !/^\d{4}$/.test(suppliedPin) ||
      !user.pinHash ||
      !pinMatches ||
      !canUseAccount(user)
    ) {
      this.logFailure('Cashier', throttleKey, address);
      throw new UnauthorizedException(INVALID_CASHIER_PIN_MESSAGE);
    }

    this.throttle.succeeded(throttleKey, address);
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

  /** The key names a stored account or the text typed, never a password. */
  private logFailure(kind: string, throttleKey: string, address: string): void {
    this.logger.warn(
      `${kind} sign-in failed for ${JSON.stringify(throttleKey)} from ${address}`,
    );
  }

  private beginAttempt(key: string, address: string): void {
    const retryAfterSeconds = this.throttle.begin(key, address);
    if (retryAfterSeconds === null) {
      return;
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
    user: {
      id: string;
      username: string;
      displayName: string;
    },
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
