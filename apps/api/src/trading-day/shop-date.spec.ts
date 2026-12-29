import { readableDate } from './shop-date';

describe('readableDate', () => {
  it('writes every month with three letters, as the screens do', () => {
    expect(
      Array.from({ length: 12 }, (_, month) =>
        readableDate(`2026-${String(month + 1).padStart(2, '0')}-05`),
      ),
    ).toEqual(
      'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'
        .split(' ')
        .map((month) => `5 ${month} 2026`),
    );
  });
});
