import { describe, expect, it } from 'vitest';
import { LinePreference, ServiceType } from '@coffee-shop/shared';
import {
  formatLinePreferences,
  formatOrderHistoryPaymentMethod,
  formatServiceType,
  formatTimestamp,
  parseOrderHistoryQuery,
} from './orderHistoryFormat';

describe('order history formatting', () => {
  it('parses supported URL state and rejects invalid values', () => {
    expect(
      parseOrderHistoryQuery(
        new URLSearchParams(
          'status=Completed&paymentMethod=Split&serviceType=TAKE_OUT&search=%20Ana%20&sort=total&direction=asc&page=3&pageSize=25',
        ),
      ),
    ).toEqual({
      status: 'Completed',
      paymentMethod: 'Split',
      serviceType: ServiceType.TAKE_OUT,
      search: 'Ana',
      sort: 'total',
      direction: 'asc',
      page: 3,
      pageSize: 25,
    });

    expect(
      parseOrderHistoryQuery(
        new URLSearchParams(
          'status=Unknown&serviceType=CURBSIDE&sort=bad&direction=sideways&page=0&pageSize=7',
        ),
      ),
    ).toEqual({
      sort: 'businessDay',
      direction: 'desc',
      page: 1,
      pageSize: 10,
    });
  });

  it.each([ServiceType.DINE_IN, ServiceType.TAKE_OUT])(
    'parses the supported %s service type',
    (serviceType) => {
      expect(
        parseOrderHistoryQuery(
          new URLSearchParams({ serviceType }),
        ).serviceType,
      ).toBe(serviceType);
    },
  );

  it.each([
    [1, '1 extra shot, Less ice, Hot cup'],
    [2, '2 extra shots, Less ice, Hot cup'],
    [-1, '1 less shot, Less ice, Hot cup'],
    [0, 'Less ice, Hot cup'],
    [undefined, 'Less ice, Hot cup'],
  ])('puts a shot change of %s first', (shotChange, text) => {
    expect(
      formatLinePreferences({
        preferences: [LinePreference.LESS_ICE],
        preferenceNote: 'Hot cup',
        quantity: 1,
        shotChange,
      }),
    ).toBe(text);
  });

  it('shows a shot change without anything else', () => {
    const line = { preferences: [], preferenceNote: null, quantity: 1 };
    expect(formatLinePreferences({ ...line, shotChange: 1 })).toBe('1 extra shot');
    expect(
      formatLinePreferences({ ...line, quantity: 2, shotChange: 1, servings: 1 }),
    ).toBe('1 extra shot each');
    expect(formatLinePreferences({ ...line, shotChange: 1, servings: 2 })).toBe(
      '1 extra shot for both',
    );
    expect(formatLinePreferences({ ...line, shotChange: 0 })).toBeNull();
  });

  it('uses approved payment, service, and timestamp labels', () => {
    expect(formatOrderHistoryPaymentMethod('Split')).toBe(
      'Split (Cash + Online)',
    );
    expect(formatOrderHistoryPaymentMethod(null)).toBe('—');
    expect(formatServiceType(ServiceType.DINE_IN)).toBe('Dine-in');
    expect(formatServiceType(ServiceType.TAKE_OUT)).toBe('Take-out');
    expect(formatTimestamp(null)).toBe('—');
    expect(formatTimestamp('2026-07-28T06:15:00.000Z')).toContain(
      'Jul 28, 2026',
    );
  });
});
