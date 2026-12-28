import { resetJournal } from './journal';
import { isoShift, resetTradingDays, runPrisma, shopToday } from './reporting-seed';

export interface AlertsWorld {
  /** Closed days, newest first: yesterday and the two days before it. */
  days: [string, string, string];
  mayaId: string;
  rentId: string;
  chairId: string;
}

/**
 * Three closed days: yesterday ₱120 short, then ₱120 over, then ₱85 short. The
 * saved schedule has Maya and Bruno on yesterday, nobody has pay recorded, and
 * Rent and Chair have no deposit.
 */
export function seedAlertsWorld(): AlertsWorld {
  const today = shopToday();
  const days = [-1, -2, -3].map((shift) => isoShift(today, shift)) as [
    string,
    string,
    string,
  ];
  resetTradingDays();
  clearSchedulesAndPay();
  const { rentId, chairId } = resetJournal(days[2]);
  const mayaId = runPrisma(`
    const days = ${JSON.stringify(days)};
    const variances = [-12000, 12000, -8500];
    const date = (value) => new Date(value + 'T00:00:00.000Z');
    const maya = await prisma.staffMember.create({ data: { displayName: 'Maya' } });
    const bruno = await prisma.staffMember.create({ data: { displayName: 'Bruno' } });
    const admin = await prisma.user.findFirstOrThrow({ where: { role: 'ADMIN' } });

    for (const [index, day] of days.entries()) {
      const actual = 100000 + variances[index];
      const closedAt = new Date(day + 'T13:00:00.000Z');
      const tradingDay = await prisma.tradingDay.create({
        data: {
          businessDate: date(day),
          status: 'CLOSED',
          openedAt: new Date(day + 'T00:30:00.000Z'),
          closedAt,
          openingFloatCents: 100000,
          openedByStaffMemberId: maya.id,
          closedByStaffMemberId: maya.id,
        },
      });
      const count = await prisma.cashCount.create({
        data: {
          tradingDayId: tradingDay.id,
          countedCents: actual,
          countedAt: closedAt,
          countedByStaffMemberId: maya.id,
        },
      });
      await prisma.dayClosing.create({
        data: {
          tradingDayId: tradingDay.id,
          cashCountId: count.id,
          openingFloatCents: 100000,
          cashSalesCents: 0,
          onlineSalesCents: 0,
          cashTipsCents: 0,
          cashInCents: 0,
          cashOutCents: 0,
          cashExpensesCents: 0,
          outstandingChangeCents: 0,
          expectedCashCents: 100000,
          actualCashCents: actual,
          varianceCents: variances[index],
          closedByStaffMemberId: maya.id,
          closedByNameSnapshot: 'Maya',
          closedAt,
        },
      });
    }

    const weekStart = date(days[0]);
    weekStart.setUTCDate(weekStart.getUTCDate() - weekStart.getUTCDay());
    await prisma.scheduleWeek.create({
      data: {
        weekStartDate: weekStart,
        updatedByUserId: admin.id,
        shifts: {
          create: [maya, bruno].map((person) => ({
            shiftDate: date(days[0]),
            staffMemberId: person.id,
            startMinute: 480,
            endMinute: 960,
          })),
        },
      },
    });
    process.stdout.write(maya.id);
  `);
  return { days, mayaId, rentId, chairId };
}

/** Drawers that match, so only what a test leaves unrecorded can show. */
export function balanceDrawers(): void {
  runPrisma('await prisma.cashCount.updateMany({ data: { countedCents: 100000 } });');
}

/** Accounts for every closed day: pay for each person, a deposit in each ledger. */
export function recordEverything(world: AlertsWorld): void {
  runPrisma(`
    const { days, rentId, chairId } = ${JSON.stringify(world)};
    const admin = await prisma.user.findFirstOrThrow({ where: { role: 'ADMIN' } });
    const people = await prisma.staffMember.findMany({
      where: { displayName: { in: ['Maya', 'Bruno'] }, isActive: true },
    });
    const dates = days.map((day) => new Date(day + 'T00:00:00.000Z'));
    await prisma.staffCompensationEntry.createMany({
      data: people.flatMap((person) =>
        dates.map((workDate) => ({
          staffMemberId: person.id,
          workDate,
          salaryCents: 50000,
          commissionCents: 0,
          createdByUserId: admin.id,
          updatedByUserId: admin.id,
        })),
      ),
    });
    await prisma.journalDeposit.createMany({
      data: [rentId, chairId].flatMap((ledgerId) =>
        dates.map((businessDate) => ({
          ledgerId,
          businessDate,
          amountCents: 0,
          recordedByUserId: admin.id,
          updatedByUserId: admin.id,
        })),
      ),
    });
  `);
}

export function clearAlertsWorld(): void {
  resetTradingDays();
  clearSchedulesAndPay();
  runPrisma('await prisma.journalDeposit.deleteMany({});');
}

function clearSchedulesAndPay(): void {
  runPrisma(`
    await prisma.staffCompensationEntry.deleteMany({});
    await prisma.scheduleWeek.deleteMany({});
    await prisma.staffMember.updateMany({
      where: { displayName: { in: ['Maya', 'Bruno'] } },
      data: { isActive: false },
    });
  `);
}
