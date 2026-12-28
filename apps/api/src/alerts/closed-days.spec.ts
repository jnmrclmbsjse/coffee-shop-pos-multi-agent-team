import { cents } from '@coffee-shop/shared';
import { ClosedDays } from './closed-days';

describe('ClosedDays', () => {
  const row = (tradingDayId: string, status: string, varianceCents: number | null) => ({
    tradingDayId,
    status,
    date: '2026-12-26',
    varianceCents: varianceCents === null ? null : cents(varianceCents),
  });

  it('counts a day once after a second closing, and leaves out a reopened day', async () => {
    const getReport = jest.fn().mockResolvedValue({
      dailyReconciliation: [
        row('closed-twice', 'closed', -500),
        row('closed-twice', 'closed', -500),
        row('reopened', 'open', null),
      ],
    });
    const days = new ClosedDays({} as never, { getReport } as never);

    await expect(days.between('2026-12-20', '2026-12-26')).resolves.toEqual([
      { businessDate: '2026-12-26', varianceCents: -500 },
    ]);
  });
});
