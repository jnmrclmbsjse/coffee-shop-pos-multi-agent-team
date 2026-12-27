import { isIPv6 } from 'node:net';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

interface AttemptBucket {
  failures: number;
  /** How many times in a row this bucket has been blocked. */
  blocks: number;
  blockedUntil: number | null;
  expiresAt: number;
}

const FORGET_AFTER_MS = 60 * 60 * 1000;
const MAX_COOLDOWN_MS = 15 * 60 * 1000;
/** Allowance across all addresses, as a multiple of the per-address one. */
const ACCOUNT_WIDE_FACTOR = 10;
const TRUSTED_ADDRESSES_PER_ACCOUNT = 20;

function positiveInteger(
  config: ConfigService,
  name: string,
  fallback: number,
): number {
  const configured = config.get<string>(name);
  if (configured === undefined) {
    return fallback;
  }

  const value = Number(configured);
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(`${name} must be a positive integer`);
  }

  return value;
}

/** One IPv6 customer holds a whole /64, so count that as a single address. */
function networkOf(address: string): string {
  if (!isIPv6(address) || address.startsWith('::ffff:')) return address;
  const [head = '', tail] = address.split('::');
  const groups = head === '' ? [] : head.split(':');
  const tailLength =
    tail === undefined || tail === '' ? 0 : tail.split(':').length;
  if (tail !== undefined) {
    while (groups.length + tailLength < 8) groups.push('0');
  }
  return `${groups
    .slice(0, 4)
    .map((group) => group.replace(/^0+(?=.)/, ''))
    .join(':')}::/64`;
}

/**
 * Limits guesses at one account, both from one address and from all addresses
 * together. Each further block lasts twice as long, up to 15 minutes.
 *
 * The account-wide limit does not apply to an address that has already signed in
 * to the account, so guessing from elsewhere cannot lock the shop out. State is
 * in memory: one API process serves the shop.
 */
@Injectable()
export class AuthAttemptThrottleService {
  private readonly logger = new Logger(AuthAttemptThrottleService.name);
  private readonly buckets = new Map<string, AttemptBucket>();
  private readonly trustedAddresses = new Map<string, Set<string>>();
  private readonly maxFailures: number;
  private readonly cooldownMs: number;
  private readonly maxBuckets: number;

  constructor(config: ConfigService) {
    this.maxFailures = positiveInteger(
      config,
      'AUTH_THROTTLE_MAX_FAILURES',
      5,
    );
    this.cooldownMs =
      positiveInteger(config, 'AUTH_THROTTLE_COOLDOWN_SECONDS', 30) * 1000;
    this.maxBuckets = positiveInteger(
      config,
      'AUTH_THROTTLE_MAX_BUCKETS',
      10_000,
    );
  }

  keyForUser(userId: string): string {
    return `user:${userId}`;
  }

  keyForUnknown(method: 'password' | 'pin', identifier: string): string {
    return `${method}:${identifier.trim().toLocaleLowerCase('en-US').slice(0, 64)}`;
  }

  /**
   * Counts an attempt before its password is checked, so attempts sent at the
   * same time cannot all slip under the limit. Returns the seconds to wait when
   * the attempt is refused, otherwise null. Call `succeeded` if it was correct.
   */
  begin(accountKey: string, address: string): number | null {
    this.evictExpiredBuckets();
    const network = networkOf(address);
    const allowances: Array<[key: string, maxFailures: number]> = [
      [this.addressKey(accountKey, network), this.maxFailures],
    ];
    if (!this.trustedAddresses.get(accountKey)?.has(network)) {
      allowances.push([accountKey, this.maxFailures * ACCOUNT_WIDE_FACTOR]);
    }

    const waits = allowances.map(([key]) => this.retryAfterSeconds(key));
    const wait = Math.max(0, ...waits.map((seconds) => seconds ?? 0));
    if (wait > 0) return wait;

    for (const [key, maxFailures] of allowances) {
      this.count(key, maxFailures);
    }
    return null;
  }

  succeeded(accountKey: string, address: string): void {
    const network = networkOf(address);
    this.buckets.delete(this.addressKey(accountKey, network));
    const accountWide = this.buckets.get(accountKey);
    if (accountWide && accountWide.failures > 0) accountWide.failures -= 1;

    const trusted = this.trustedAddresses.get(accountKey) ?? new Set<string>();
    trusted.delete(network);
    trusted.add(network);
    if (trusted.size > TRUSTED_ADDRESSES_PER_ACCOUNT) {
      trusted.delete(trusted.values().next().value!);
    }
    this.trustedAddresses.set(accountKey, trusted);
  }

  private addressKey(accountKey: string, network: string): string {
    return `${accountKey}|from:${network}`;
  }

  private retryAfterSeconds(key: string): number | null {
    const blockedUntil = this.buckets.get(key)?.blockedUntil ?? null;
    if (blockedUntil === null || blockedUntil <= Date.now()) return null;
    return Math.ceil((blockedUntil - Date.now()) / 1000);
  }

  private count(key: string, maxFailures: number): void {
    const now = Date.now();
    const bucket = this.buckets.get(key) ?? {
      failures: 0,
      blocks: 0,
      blockedUntil: null,
      expiresAt: 0,
    };
    bucket.failures += 1;
    bucket.expiresAt = now + FORGET_AFTER_MS;
    if (bucket.failures >= maxFailures) {
      const cooldownMs = Math.max(
        this.cooldownMs,
        Math.min(this.cooldownMs * 2 ** bucket.blocks, MAX_COOLDOWN_MS),
      );
      bucket.failures = 0;
      bucket.blocks += 1;
      bucket.blockedUntil = now + cooldownMs;
      bucket.expiresAt = bucket.blockedUntil + FORGET_AFTER_MS;
      this.logger.warn(
        `Sign-in blocked for ${cooldownMs / 1000}s after ${maxFailures} failures: ${key}`,
      );
    }

    // Re-inserting keeps the map ordered by last use for eviction.
    this.buckets.delete(key);
    this.makeRoomForBucket();
    this.buckets.set(key, bucket);
  }

  private evictExpiredBuckets(): void {
    const now = Date.now();
    for (const [key, bucket] of this.buckets) {
      if (bucket.expiresAt <= now) {
        this.buckets.delete(key);
      }
    }
  }

  private makeRoomForBucket(): void {
    while (this.buckets.size >= this.maxBuckets) {
      const oldestKey = this.buckets.keys().next().value as string | undefined;
      if (oldestKey === undefined) return;
      this.buckets.delete(oldestKey);
    }
  }
}
