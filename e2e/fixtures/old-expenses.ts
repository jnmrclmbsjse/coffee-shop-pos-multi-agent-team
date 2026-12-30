import { randomUUID } from 'node:crypto';
import { runPrisma } from './reporting-seed';

/** An expense as the app saved it before the expense buttons (ADR 0040). */
export interface OldExpenseSeed {
  description: string;
  /** What staff typed. */
  category?: string;
  amountCents: number;
}

export interface OldExpensesFixture {
  date: string;
  dayId: string;
  staffMemberId: string;
}

/** One closed day that has only these expenses. */
export function seedOldExpenses(
  run: string,
  date: string,
  expenses: readonly OldExpenseSeed[],
): OldExpensesFixture {
  const fixture = { date, dayId: randomUUID(), staffMemberId: randomUUID() };
  runPrisma(`
    const { date, dayId, staffMemberId } = ${JSON.stringify(fixture)};
    const midnight = new Date(date + 'T00:00:00.000Z');
    await prisma.staffMember.create({
      data: { id: staffMemberId, displayName: ${JSON.stringify(`Ana ${run}`)} },
    });
    await prisma.tradingDay.create({
      data: {
        id: dayId,
        businessDate: midnight,
        status: 'CLOSED',
        openedAt: midnight,
        closedAt: midnight,
        openingFloatCents: 0,
        openedByStaffMemberId: staffMemberId,
        closedByStaffMemberId: staffMemberId,
      },
    });
    await prisma.cashMovement.createMany({
      data: ${JSON.stringify(expenses)}.map((expense) => ({
        ...expense,
        kind: 'EXPENSE',
        tradingDayId: dayId,
        recordedAt: midnight,
      })),
    });
  `);
  return fixture;
}

export function removeOldExpenses({
  dayId,
  staffMemberId,
}: OldExpensesFixture): void {
  runPrisma(`
    const { dayId, staffMemberId } = ${JSON.stringify({ dayId, staffMemberId })};
    await prisma.cashMovement.deleteMany({ where: { tradingDayId: dayId } });
    await prisma.tradingDay.deleteMany({ where: { id: dayId } });
    await prisma.staffMember.deleteMany({ where: { id: staffMemberId } });
  `);
}
