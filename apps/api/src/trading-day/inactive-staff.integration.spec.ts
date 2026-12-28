import { randomUUID } from 'node:crypto';
import { CashMovementKind, cents, DayType } from '@coffee-shop/shared';
import { TradingDayStatus } from '@prisma/client';
import { PackagingReconciliationService } from '../inventory/packaging-reconciliation.service';
import { PrismaService } from '../prisma/prisma.service';
import { shopDate } from '../reporting/reporting.service';
import { TradingDayService } from './trading-day.service';

// Many steps in a row, on a database that can be busy.
jest.setTimeout(60_000);

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = testDatabaseUrl ? describe : describe.skip;

describeWithDatabase('Day records signed by someone who left the shop', () => {
  const activeId = randomUUID();
  const inactiveId = randomUUID();
  const staffIds = { in: [activeId, inactiveId] };
  const today = shopDate(new Date());
  let prisma: PrismaService;
  let days: TradingDayService;

  beforeAll(async () => {
    prisma = new PrismaService({
      datasources: { db: { url: testDatabaseUrl } },
    });
    await prisma.$connect();
    days = new TradingDayService(
      prisma,
      new PackagingReconciliationService(prisma),
    );
    await prisma.staffMember.createMany({
      data: [
        { id: activeId, displayName: 'Still Here' },
        { id: inactiveId, displayName: 'Left The Shop', isActive: false },
      ],
    });
  });

  afterEach(async () => {
    const mine = { tradingDay: { openedByStaffMemberId: staffIds } };
    await prisma.dayClosing.deleteMany({ where: mine });
    await prisma.cashCount.deleteMany({ where: mine });
    await prisma.cashMovement.deleteMany({
      where: { ...mine, amendsCashMovementId: { not: null } },
    });
    await prisma.cashMovement.deleteMany({ where: mine });
    await prisma.tradingDay.deleteMany({
      where: { openedByStaffMemberId: staffIds },
    });
  });

  afterAll(async () => {
    if (!prisma) return;
    await prisma.staffMember.deleteMany({ where: { id: staffIds } });
    await prisma.$disconnect();
  });

  const open = (openedByStaffMemberId: string) =>
    days.open({
      businessDate: today,
      dayType: DayType.NORMAL,
      openingFloatCents: cents(1_000),
      openedByStaffMemberId,
    });

  const close = (closedByStaffMemberId: string) =>
    days.close({
      clientGeneratedId: randomUUID(),
      actualCashCents: cents(1_000),
      closedByStaffMemberId,
    });

  const cashIn = (recordedByStaffMemberId: string) => ({
    clientGeneratedId: randomUUID(),
    kind: CashMovementKind.CASH_IN,
    amountCents: cents(500),
    description: 'Coins',
    recordedByStaffMemberId,
  });

  it('refuses to open a day in their name', async () => {
    await expect(open(inactiveId)).rejects.toThrow(
      'openedByStaffMemberId must reference an active staff member',
    );
    expect(await days.findCurrentOpenDay()).toBeNull();
    expect((await open(activeId)).openedByDisplayName).toBe('Still Here');
  });

  it('refuses to close a day in their name and leaves it open', async () => {
    await open(activeId);
    await expect(close(inactiveId)).rejects.toThrow(
      'closedByStaffMemberId must reference an active staff member',
    );
    expect(await days.findCurrentOpenDay()).toEqual(
      expect.objectContaining({ status: TradingDayStatus.OPEN }),
    );
    expect(
      await prisma.cashCount.count({
        where: { countedByStaffMemberId: inactiveId },
      }),
    ).toBe(0);
    expect((await close(activeId)).closedByNameSnapshot).toBe('Still Here');
  });

  it('refuses to correct a cash entry in their name', async () => {
    await open(activeId);
    const { id } = await days.recordCashMovement(cashIn(activeId));
    await expect(days.amendCashMovement(id, cashIn(inactiveId))).rejects.toThrow(
      'recordedByStaffMemberId must reference an active staff member',
    );
    expect((await days.getCashMovements()).movements).toEqual([
      expect.objectContaining({ id, supersededByCashMovementId: null }),
    ]);
  });
});
