import type { ConfigService } from '@nestjs/config';
import { AuthAttemptThrottleService } from './auth-attempt-throttle.service';

const ACCOUNT = 'user:owner';
const SHOP = '203.0.113.9';

function throttle(values: Record<string, string> = {}) {
  return new AuthAttemptThrottleService({
    get: (name: string) => values[name],
  } as unknown as ConfigService);
}

function guess(
  service: AuthAttemptThrottleService,
  times: number,
  address: string | ((attempt: number) => string) = SHOP,
): Array<number | null> {
  return Array.from({ length: times }, (_, attempt) =>
    service.begin(
      ACCOUNT,
      typeof address === 'string' ? address : address(attempt),
    ),
  );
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
      const wait = guess(service, 6, SHOP).at(-1)!;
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
    for (let day = 0; day < 40; day += 1) {
      expect(guess(service, 4)).toEqual([null, null, null, null]);
      service.succeeded(ACCOUNT, SHOP);
    }
  });

  it('limits guesses spread over many addresses', () => {
    const service = throttle();
    const results = guess(service, 60, (attempt) => `198.51.100.${attempt}`);

    expect(results.filter((wait) => wait === null)).toHaveLength(50);
    expect(results.at(-1)).toBe(30);
  });

  it('lets the shop sign in while others guess from elsewhere', () => {
    const service = throttle();
    service.begin(ACCOUNT, SHOP);
    service.succeeded(ACCOUNT, SHOP);
    guess(service, 60, (attempt) => `198.51.100.${attempt}`);

    expect(guess(service, 1, '192.0.2.1')).toEqual([30]);
    expect(guess(service, 1, SHOP)).toEqual([null]);
  });

  it('still limits guesses from an address that has signed in before', () => {
    const service = throttle();
    service.begin(ACCOUNT, SHOP);
    service.succeeded(ACCOUNT, SHOP);

    expect(guess(service, 6).at(-1)).toBe(30);
  });

  it.each([
    ['2001:db8:1:2::1', '2001:db8:1:2:aaaa:bbbb:cccc:dddd'],
    ['2001:db8::1', '2001:0db8:0:0:9::9'],
  ])('counts %s and %s as one home connection', (first, second) => {
    const service = throttle();
    const results = guess(service, 6, (attempt) =>
      attempt % 2 === 0 ? first : second,
    );

    expect(results.at(-1)).toBe(30);
  });

  it('keeps separate IPv6 networks apart', () => {
    const service = throttle();
    guess(service, 5, '2001:db8:1:2::1');

    expect(guess(service, 1, '2001:db8:1:3::1')).toEqual([null]);
  });

  it('drops the least recently used counter when full', () => {
    const service = throttle({
      AUTH_THROTTLE_MAX_FAILURES: '2',
      AUTH_THROTTLE_MAX_BUCKETS: '4',
    });
    service.begin('user:a', SHOP);
    service.begin('user:b', SHOP);
    service.begin('user:a', SHOP);
    service.begin('user:c', SHOP);

    expect(service.begin('user:a', SHOP)).toBe(30);
    expect(service.begin('user:b', SHOP)).toBeNull();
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
