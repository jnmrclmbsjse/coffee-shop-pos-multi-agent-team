import type { ConfigService } from '@nestjs/config';
import {
  AuthAttemptThrottleService,
  type AttemptOrigin,
} from './auth-attempt-throttle.service';

const ACCOUNT = 'user:owner';
const SHOP = '203.0.113.9';
const TILL: AttemptOrigin = { address: SHOP, knownDeviceId: 'till' };

function stranger(address = SHOP): AttemptOrigin {
  return { address, knownDeviceId: null };
}

function throttle(values: Record<string, string> = {}) {
  return new AuthAttemptThrottleService({
    get: (name: string) => values[name],
  } as unknown as ConfigService);
}

function guess(
  service: AuthAttemptThrottleService,
  times: number,
  origin: AttemptOrigin | ((attempt: number) => AttemptOrigin) = stranger(),
): Array<number | null> {
  return Array.from({ length: times }, (_, attempt) =>
    service.begin(
      ACCOUNT,
      typeof origin === 'function' ? origin(attempt) : origin,
    ),
  );
}

/** Sixty guesses, each from another address: enough to block the account. */
function attackFromEverywhere(
  service: AuthAttemptThrottleService,
): Array<number | null> {
  return guess(service, 60, (attempt) => stranger(`198.51.100.${attempt}`));
}

describe('AuthAttemptThrottleService', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-07-24T00:00:00Z'));
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('refuses the sixth guess and says how long to wait', () => {
    const service = throttle();

    expect(guess(service, 6)).toEqual([null, null, null, null, null, 30]);

    jest.advanceTimersByTime(29_001);
    expect(guess(service, 1)).toEqual([1]);
    jest.advanceTimersByTime(999);
    expect(guess(service, 1)).toEqual([null]);
  });

  it('doubles each further wait, up to 15 minutes', () => {
    const service = throttle();
    const waits: number[] = [];

    for (let round = 0; round < 8; round += 1) {
      const wait = guess(service, 6).at(-1)!;
      waits.push(wait);
      jest.advanceTimersByTime(wait * 1000);
    }

    expect(waits).toEqual([30, 60, 120, 240, 480, 900, 900, 900]);
  });

  it('forgets old failures after an hour without a guess', () => {
    const service = throttle();
    guess(service, 5);
    jest.advanceTimersByTime(30_000 + 60 * 60 * 1000);

    expect(guess(service, 6).at(-1)).toBe(30);
  });

  it('starts again after a correct sign-in', () => {
    const service = throttle();
    guess(service, 4);
    service.succeeded(ACCOUNT, stranger());

    expect(guess(service, 4)).toEqual([null, null, null, null]);
  });

  it('never blocks a till where people mistype a few times before each sign-in', () => {
    const service = throttle();
    for (let signIn = 0; signIn < 40; signIn += 1) {
      expect(guess(service, 4, TILL)).toEqual([null, null, null, null]);
      service.succeeded(ACCOUNT, TILL);
    }
  });

  it('limits guesses spread over many addresses', () => {
    const service = throttle();
    const results = attackFromEverywhere(service);

    expect(results.filter((wait) => wait === null)).toHaveLength(50);
    expect(results.at(-1)).toBe(30);
  });

  it('lets a known device sign in while others guess from many addresses', () => {
    const service = throttle();
    attackFromEverywhere(service);

    expect(guess(service, 1, stranger('192.0.2.1'))).toEqual([30]);
    expect(guess(service, 1, TILL)).toEqual([null]);
  });

  it("lets a known device sign in while someone guesses from the shop's own address", () => {
    const service = throttle();

    expect(guess(service, 6).at(-1)).toBe(30);
    expect(guess(service, 1, TILL)).toEqual([null]);
  });

  it('still limits guesses made on a known device', () => {
    const service = throttle();

    expect(guess(service, 6, TILL)).toEqual([null, null, null, null, null, 30]);
    // Moving to another network does not give it a new allowance.
    expect(
      guess(service, 1, { ...TILL, address: '192.0.2.1' }),
    ).toEqual([30]);
    expect(guess(service, 1, { ...TILL, knownDeviceId: 'office' })).toEqual([
      null,
    ]);
  });

  it('does not let sign-ins on a known device make room for guesses elsewhere', () => {
    const service = throttle();
    guess(service, 49, (attempt) => stranger(`198.51.100.${attempt}`));
    for (let signIn = 0; signIn < 10; signIn += 1) {
      service.begin(ACCOUNT, TILL);
      service.succeeded(ACCOUNT, TILL);
    }

    expect(guess(service, 1, stranger('192.0.2.1'))).toEqual([null]);
    expect(guess(service, 1, stranger('192.0.2.2'))).toEqual([30]);
  });

  it('clears every block on one account when it is forgotten', () => {
    const service = throttle();
    attackFromEverywhere(service);
    guess(service, 5);
    guess(service, 5, TILL);
    for (let n = 0; n < 5; n += 1) service.begin('user:owner2', stranger());

    service.forget(ACCOUNT);

    expect(guess(service, 1)).toEqual([null]);
    expect(guess(service, 1, TILL)).toEqual([null]);
    expect(guess(service, 1, stranger('198.51.100.1'))).toEqual([null]);
    expect(service.begin('user:owner2', stranger())).toBe(30);
  });

  it.each([
    ['2001:db8:1:2::1', '2001:db8:1:2:aaaa:bbbb:cccc:dddd'],
    ['2001:db8::1', '2001:0db8:0:0:9::9'],
  ])('counts %s and %s as one home connection', (first, second) => {
    const service = throttle();
    const results = guess(service, 6, (attempt) =>
      stranger(attempt % 2 === 0 ? first : second),
    );

    expect(results.at(-1)).toBe(30);
  });

  it('keeps separate IPv6 networks apart', () => {
    const service = throttle();
    guess(service, 5, stranger('2001:db8:1:2::1'));

    expect(guess(service, 1, stranger('2001:db8:1:3::1'))).toEqual([null]);
  });

  it('drops the least recently used counter when full', () => {
    const service = throttle({
      AUTH_THROTTLE_MAX_FAILURES: '2',
      AUTH_THROTTLE_MAX_BUCKETS: '4',
    });
    service.begin('user:a', stranger());
    service.begin('user:b', stranger());
    service.begin('user:a', stranger());
    service.begin('user:c', stranger());

    expect(service.begin('user:a', stranger())).toBe(30);
    expect(service.begin('user:b', stranger())).toBeNull();
  });

  it('keeps a real account blocked when invented usernames fill the memory', () => {
    const service = throttle({ AUTH_THROTTLE_MAX_BUCKETS: '6' });
    guess(service, 5);
    for (let n = 0; n < 20; n += 1) {
      service.begin(
        service.keyForUnknown('password', `invented-${n}`),
        stranger(),
      );
    }

    expect(guess(service, 1)).toEqual([30]);
  });

  it('rejects invalid throttle configuration', () => {
    expect(() => throttle({ AUTH_THROTTLE_MAX_FAILURES: '0' })).toThrow(
      'AUTH_THROTTLE_MAX_FAILURES must be a positive integer',
    );
    expect(() => throttle({ AUTH_THROTTLE_MAX_BUCKETS: '0' })).toThrow(
      'AUTH_THROTTLE_MAX_BUCKETS must be a positive integer',
    );
  });
});
