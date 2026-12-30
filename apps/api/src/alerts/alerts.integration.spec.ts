import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import {
  cents,
  type RestockStatusResult,
  weekStartFor,
} from '@coffee-shop/shared';
import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import {
  CountMethod,
  Role,
  StockCountPhase,
  TradingDayStatus,
} from '@prisma/client';
import * as argon2 from 'argon2';
import { AppModule } from '../app.module';
import { CompensationService } from '../compensation/compensation.service';
import { configureApp } from '../configure-app';
import { StockGapsService } from '../inventory/stock-gaps.service';
import { JournalService } from '../journal/journal.service';
import { PrismaService } from '../prisma/prisma.service';
import { ReportingService, shopDate } from '../reporting/reporting.service';
import { SchedulingService } from '../scheduling/scheduling.service';
import { AlertsService } from './alerts.service';

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = testDatabaseUrl ? describe : describe.skip;

const PASSWORD = 'correct horse battery staple';
const ROUTES = ['cash', 'cups', 'payday', 'salary', 'journal'];

/**
 * The fixture days sit in March 2031, after every other row, so the last closed
 * day is always one of them. 2 March 2031 is a Sunday.
 */
describeWithDatabase('Owner alerts against Postgres', () => {
  const tag = randomUUID().slice(0, 8);
  const adminId = randomUUID();
  const staffUserId = randomUUID();
  const mayaId = randomUUID();
  const brunoId = randomUUID();
  const rentId = randomUUID();
  const chairId = randomUUID();
  const manualId = randomUUID();
  const ledgerIds: string[] = [rentId, chairId, manualId];
  const dayIds: string[] = [];
  const originalEnvironment = { ...process.env };
  const noon = new Date('2031-03-15T04:00:00.000Z');
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let alerts: AlertsService;
  let url: string;

  const date = (value: string) => new Date(`${value}T00:00:00.000Z`);

  async function closedDay(businessDate: string, varianceCents: number) {
    const id = randomUUID();
    dayIds.push(id);
    await prisma.tradingDay.create({
      data: {
        id,
        businessDate: date(businessDate),
        status: TradingDayStatus.CLOSED,
        openedAt: new Date(`${businessDate}T00:30:00.000Z`),
        closedAt: new Date(`${businessDate}T13:00:00.000Z`),
        openingFloatCents: 10_000,
        openedByStaffMemberId: mayaId,
        closedByStaffMemberId: mayaId,
      },
    });
    const count = await prisma.cashCount.create({
      data: {
        tradingDayId: id,
        countedCents: 10_000 + varianceCents,
        countedByStaffMemberId: mayaId,
      },
    });
    await prisma.dayClosing.create({
      data: {
        tradingDayId: id,
        cashCountId: count.id,
        openingFloatCents: 10_000,
        cashSalesCents: 0,
        onlineSalesCents: 0,
        cashTipsCents: 0,
        cashInCents: 0,
        cashOutCents: 0,
        cashExpensesCents: 0,
        outstandingChangeCents: 0,
        expectedCashCents: 10_000,
        actualCashCents: 10_000 + varianceCents,
        varianceCents,
        closedByStaffMemberId: mayaId,
        closedByNameSnapshot: 'Maya',
        closedAt: new Date(`${businessDate}T13:00:00.000Z`),
      },
    });
    return id;
  }

  /** What reopening a day leaves behind: the day is open, its closing stays. */
  async function reopen(id: string) {
    await prisma.tradingDay.update({
      where: { id },
      data: {
        status: TradingDayStatus.OPEN,
        closedAt: null,
        closedByStaffMemberId: null,
      },
    });
  }

  async function removeCount(id: string) {
    await prisma.dayClosing.deleteMany({ where: { tradingDayId: id } });
    await prisma.cashCount.deleteMany({ where: { tradingDayId: id } });
  }

  async function removeDays() {
    await prisma.dayClosing.deleteMany({
      where: { tradingDayId: { in: dayIds } },
    });
    await prisma.cashCount.deleteMany({
      where: { tradingDayId: { in: dayIds } },
    });
    await prisma.tradingDay.deleteMany({ where: { id: { in: dayIds } } });
    dayIds.length = 0;
  }

  async function recordPay(workDate: string, ...staffMemberIds: string[]) {
    for (const staffMemberId of staffMemberIds) {
      await app.get(CompensationService).create(
        { staffMemberId, workDate, salaryCents: cents(50_000), commissionCents: cents(0) },
        adminId,
      );
    }
  }

  async function planWeek(
    weekStart: string,
    shifts: { shiftDate: string; staffMemberId: string }[],
  ) {
    await prisma.scheduleWeek.create({
      data: {
        weekStartDate: date(weekStart),
        updatedByUserId: adminId,
        shifts: {
          create: shifts.map((shift) => ({
            shiftDate: date(shift.shiftDate),
            staffMemberId: shift.staffMemberId,
            startMinute: 480,
            endMinute: 960,
          })),
        },
      },
    });
  }

  async function signIn(username: string, path: string): Promise<string> {
    const response = await fetch(`${url}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username,
        password: PASSWORD,
        deviceId: `alerts-${tag}`,
      }),
    });
    expect(response.ok).toBe(true);
    return response.headers
      .getSetCookie()
      .map((cookie) => cookie.split(';')[0]!)
      .join('; ');
  }

  async function statuses(cookie: string): Promise<Record<string, number>> {
    const entries = await Promise.all(
      ROUTES.map(async (route) => {
        const response = await fetch(`${url}/alerts/${route}`, {
          headers: { cookie },
        });
        return [route, response.status] as const;
      }),
    );
    return Object.fromEntries(entries);
  }

  beforeAll(async () => {
    process.env.JWT_SECRET = 'test-jwt-secret-with-at-least-32-characters';
    prisma = new PrismaService({
      datasources: { db: { url: testDatabaseUrl } },
    });
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PrismaService)
      .useValue(prisma)
      .compile();
    app = moduleRef.createNestApplication<NestExpressApplication>({
      logger: false,
    });
    configureApp(app);
    await app.listen(0, '127.0.0.1');
    url = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
    alerts = app.get(AlertsService);

    const passwordHash = await argon2.hash(PASSWORD);
    await prisma.user.createMany({
      data: [
        {
          id: adminId,
          username: `alerts_owner_${tag}`,
          displayName: 'Alerts owner',
          passwordHash,
          role: Role.ADMIN,
        },
        {
          id: staffUserId,
          username: `alerts_staff_${tag}`,
          displayName: 'Alerts staff',
          passwordHash,
          role: Role.STAFF,
        },
      ],
    });
    await prisma.staffMember.createMany({
      data: [
        { id: mayaId, displayName: `Maya ${tag}`, userId: staffUserId },
        { id: brunoId, displayName: `Bruno ${tag}` },
      ],
    });
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    await removeDays();
    await prisma.staffCompensationEntry.deleteMany({
      where: { staffMemberId: { in: [mayaId, brunoId] } },
    });
    await prisma.scheduleWeek.deleteMany({
      where: { updatedByUserId: adminId },
    });
    await prisma.journalDeposit.deleteMany({
      where: { ledgerId: { in: ledgerIds } },
    });
    await prisma.journalWithdrawal.deleteMany({
      where: { ledgerId: { in: ledgerIds } },
    });
    await prisma.journalLedger.deleteMany({ where: { id: { in: ledgerIds } } });
  });

  afterAll(async () => {
    await prisma.cashierSelection.deleteMany({
      where: { selectedByUserId: staffUserId },
    });
    await prisma.staffMember.deleteMany({
      where: { id: { in: [mayaId, brunoId] } },
    });
    await prisma.user.deleteMany({
      where: { id: { in: [adminId, staffUserId] } },
    });
    await app.close();
    process.env = originalEnvironment;
  });

  describe('cash', () => {
    it('shows the same differences as the Reports page, short apart from over', async () => {
      await closedDay('2031-03-06', -99_900);
      await closedDay('2031-03-07', -8_500);
      await closedDay('2031-03-10', 12_000);
      await closedDay('2031-03-13', -12_000);

      const alert = await alerts.getCash();

      expect(alert).toEqual({
        lastClosedDay: { businessDate: '2031-03-13', varianceCents: -12_000 },
        recentDays: {
          from: '2031-03-07',
          to: '2031-03-13',
          shortCents: 20_500,
          overCents: 12_000,
          uncountedDates: [],
        },
      });
      const page = await app
        .get(ReportingService)
        .getReport('2031-03-07', '2031-03-13');
      const differences = page.dailyReconciliation.map(
        (day) => day.varianceCents!,
      );
      expect(differences[0]).toBe(alert.lastClosedDay!.varianceCents);
      expect(differences.reduce((sum, value) => sum + value, 0)).toBe(
        alert.recentDays!.overCents - alert.recentDays!.shortCents,
      );
    });

    it('leaves out a reopened day until it is closed again, then uses the new count', async () => {
      await closedDay('2031-03-12', 1_000);
      const reopened = await closedDay('2031-03-13', -12_000);
      await reopen(reopened);

      await expect(alerts.getCash()).resolves.toMatchObject({
        lastClosedDay: { businessDate: '2031-03-12', varianceCents: 1_000 },
        recentDays: { shortCents: 0, overCents: 1_000 },
      });

      await prisma.cashCount.create({
        data: {
          tradingDayId: reopened,
          countedCents: 9_500,
          countedAt: new Date(Date.now() + 1_000),
          countedByStaffMemberId: mayaId,
        },
      });
      await prisma.tradingDay.update({
        where: { id: reopened },
        data: {
          status: TradingDayStatus.CLOSED,
          closedAt: new Date('2031-03-14T02:00:00.000Z'),
          closedByStaffMemberId: mayaId,
        },
      });

      await expect(alerts.getCash()).resolves.toMatchObject({
        lastClosedDay: { businessDate: '2031-03-13', varianceCents: -500 },
        recentDays: { shortCents: 500, overCents: 1_000 },
      });
    });

    it('shows days without a cash count beside the days that have one', async () => {
      await closedDay('2031-03-11', -8_500);
      await removeCount(await closedDay('2031-03-12', 0));

      await expect(alerts.getCash()).resolves.toEqual({
        lastClosedDay: { businessDate: '2031-03-12', varianceCents: null },
        recentDays: {
          from: '2031-03-06',
          to: '2031-03-12',
          shortCents: 8_500,
          overCents: 0,
          uncountedDates: ['2031-03-12'],
        },
      });
    });
  });

  describe('cups', () => {
    const cupId = randomUUID();
    const categoryId = randomUUID();
    const businessDate = date('2031-03-13');

    beforeEach(async () => {
      await prisma.stockCategory.create({
        data: { id: categoryId, name: `Cups ${tag}`, sortWeight: 1 },
      });
      await prisma.inventoryItem.create({
        data: {
          id: cupId,
          sku: `ALERT-${tag}`,
          name: `Cup ${tag}`,
          categoryId,
          unit: 'pcs',
          countMethod: CountMethod.QUANTITY,
          reconciled: true,
          createdAt: date('2031-03-01'),
        },
      });
    });

    afterEach(async () => {
      await prisma.dayClosingLine.deleteMany({
        where: { inventoryItemId: cupId },
      });
      await prisma.stockCountLine.deleteMany({
        where: { inventoryItemId: cupId },
      });
      await prisma.stockCount.deleteMany({
        where: { submittedByStaffMemberId: mayaId },
      });
      await prisma.inventoryItem.delete({ where: { id: cupId } });
      await prisma.stockCategory.delete({ where: { id: categoryId } });
    });

    /** Close Day saves one line for each cup it compares, counted or not. */
    const closeWithCup = async (day: string) => {
      const tradingDayId = await closedDay(day, 0);
      const closing = await prisma.dayClosing.findFirstOrThrow({
        where: { tradingDayId },
      });
      await prisma.dayClosing.update({
        where: { id: closing.id },
        data: {
          lines: {
            create: { inventoryItemId: cupId, itemNameSnapshot: 'Cup' },
          },
        },
      });
      return closing;
    };

    const count = (
      phase: StockCountPhase,
      time: string,
      quantity: number,
      expectedQuantity?: number,
    ) =>
      prisma.stockCount.create({
        data: {
          clientGeneratedId: randomUUID(),
          businessDate,
          phase,
          submittedByStaffMemberId: mayaId,
          submittedByNameSnapshot: 'Maya',
          recordedAt: new Date(`2031-03-13T${time}:00.000Z`),
          cutOffAt: new Date(`2031-03-13T${time}:00.000Z`),
          lines: {
            create: {
              inventoryItemId: cupId,
              quantity,
              storageQuarters: 40,
              expectedQuantity,
            },
          },
        },
      });
    const ofCup = async () =>
      (await alerts.getCups()).days.flatMap((day) =>
        day.items
          .filter(({ itemName }) => itemName === `Cup ${tag}`)
          .map(({ phase, gapQty }) => [day.businessDate, phase, gapQty]),
      );

    it('shows the gap of the daily inventory report', async () => {
      await closeWithCup('2031-03-13');
      await count(StockCountPhase.OPEN, '01:00', 20);
      await count(StockCountPhase.CLOSE, '12:00', 16, 30);

      await expect(ofCup()).resolves.toEqual([['2031-03-13', 'close', -4]]);
      const report = await app.get(StockGapsService).getForDate('2031-03-13');
      const closing = report.counts.find(({ phase }) => phase === 'close');
      expect(
        closing?.rows.find((row) => row.inventoryItemId === cupId)?.gapQty,
      ).toBe(-4);
    });

    it('says that a later change explains a gap at the count', async () => {
      const { id } = await closeWithCup('2031-03-13');
      await count(StockCountPhase.OPEN, '01:00', 20);
      await count(StockCountPhase.CLOSE, '12:00', 19, 30);
      await expect(ofCup()).resolves.toEqual([['2031-03-13', 'close', -1]]);

      // What the closing after the sale saves.
      await prisma.dayClosingLine.updateMany({
        where: { dayClosingId: id },
        data: { expectedQty: 29, actualQty: 29, varianceQty: 0 },
      });
      await expect(ofCup()).resolves.toEqual([]);
      expect(
        (await alerts.getCups()).days.flatMap(({ explained }) => explained),
      ).toEqual([
        {
          itemName: `Cup ${tag}`,
          size: null,
          phase: 'close',
          atCount: { gapQty: -1, isEarlierCount: false },
          // No entry of the day gives 29.
          change: null,
        },
      ]);
      const report = await app.get(StockGapsService).getForDate('2031-03-13');
      expect(
        report.counts
          .find(({ phase }) => phase === 'close')
          ?.rows.find((row) => row.inventoryItemId === cupId),
      ).toMatchObject({ gapQty: -1, laterExpectedQty: 29 });
    });

    it('says when a closed day has no count of cups', async () => {
      await closeWithCup('2031-03-13');

      await expect(alerts.getCups()).resolves.toEqual({
        days: [
          {
            businessDate: '2031-03-13',
            uncounted: 'DAY',
            withoutNumber: 0,
            items: [],
          },
        ],
      });
    });

    it('goes by the newest closing of a day that was opened and closed again', async () => {
      const { id, cashCountId, closingNumber, ...first } =
        await closeWithCup('2031-03-13');
      const reopeningId = randomUUID();
      await prisma.dayReopening.create({
        data: {
          id: reopeningId,
          tradingDayId: first.tradingDayId,
          dayClosingId: id,
          reopenedByUserId: adminId,
          reopenedByNameSnapshot: 'Owner',
          reason: 'This item is not a cup',
          reopenedAt: new Date('2031-03-13T14:00:00.000Z'),
        },
      });
      try {
        const cash = await prisma.cashCount.create({
          data: {
            tradingDayId: first.tradingDayId,
            countedCents: first.actualCashCents,
            countedByStaffMemberId: mayaId,
          },
        });
        await prisma.dayClosing.create({
          data: {
            ...first,
            cashCountId: cash.id,
            closingNumber: closingNumber + 1,
            closedAt: new Date('2031-03-13T15:00:00.000Z'),
          },
        });
        expect(cashCountId).not.toBe(cash.id);
        await expect(alerts.getCups()).resolves.toEqual({ days: [] });
      } finally {
        // A reopening refuses deletion, so its triggers are off for this alone.
        await prisma.$transaction(async (transaction) => {
          await transaction.$executeRaw`SET LOCAL session_replication_role = 'replica'`;
          await transaction.dayReopening.delete({ where: { id: reopeningId } });
        });
      }
    });

    it('leaves out the days before an old item became a cup to compare', async () => {
      await closedDay('2031-03-12', 0);
      await closedDay('2031-03-13', 0);
      await expect(alerts.getCups()).resolves.toEqual({ days: [] });

      // Counted like any other item then, and nobody was shown a gap.
      await count(StockCountPhase.OPEN, '01:00', 20);
      await count(StockCountPhase.CLOSE, '12:00', 16);
      await expect(alerts.getCups()).resolves.toEqual({ days: [] });
    });

    it('still asks for the cups of a day after all of them were replaced', async () => {
      await closeWithCup('2031-03-13');
      const newCupId = randomUUID();
      const retire = (id: string) =>
        prisma.inventoryItem.update({ where: { id }, data: { active: false } });
      await retire(cupId);
      await prisma.inventoryItem.create({
        data: {
          id: newCupId,
          sku: `ALERT-NEW-${tag}`,
          name: `New cup ${tag}`,
          categoryId,
          unit: 'pcs',
          countMethod: CountMethod.QUANTITY,
          reconciled: true,
          createdAt: date('2031-03-14'),
        },
      });
      try {
        await expect(alerts.getCups()).resolves.toMatchObject({
          days: [{ businessDate: '2031-03-13', uncounted: 'DAY' }],
        });
        await retire(newCupId);
        await expect(alerts.getCups()).resolves.toEqual({ days: [] });
      } finally {
        await prisma.inventoryItem.delete({ where: { id: newCupId } });
      }
    });

    it('gives last night\'s cups to the owner on the Buy list only', async () => {
      await closedDay('2031-03-13', 0);
      await count(StockCountPhase.CLOSE, '12:00', 16);
      const owner = await signIn(`alerts_owner_${tag}`, '/auth/login');
      const staff = await signIn(`alerts_staff_${tag}`, '/auth/staff/login');
      const read = (cookie: string, path: string) =>
        fetch(`${url}/inventory/${path}`, { headers: { cookie } });
      const cupOn = async (cookie: string, path: string) =>
        ((await (await read(cookie, path)).json()) as RestockStatusResult).rows
          .find((row) => row.inventoryItemId === cupId);

      await expect(cupOn(owner, 'buy-list')).resolves.toMatchObject({
        totalQuantity: 26,
      });
      expect((await read(staff, 'buy-list')).status).toBe(403);
      for (const cookie of [owner, staff]) {
        await expect(cupOn(cookie, 'restock')).resolves.toMatchObject({
          totalQuantity: null,
          reason: 'COUNT_FIRST',
        });
      }
    });
  });

  describe('payday', () => {
    it.each([
      ['2031-03-16T15:59:59.000Z', null],
      ['2031-03-16T16:00:00.000Z', { date: '2031-03-20', daysAway: 3 }],
      ['2031-03-20T15:59:59.000Z', { date: '2031-03-20', daysAway: 0 }],
      ['2031-03-20T16:00:00.000Z', null],
    ])('follows the shop clock around midnight, at %s', (now, payday) => {
      expect(alerts.getPayday(new Date(now))).toEqual({ payday });
    });
  });

  describe('salary', () => {
    it('lists closed days without a record on the Compensation page', async () => {
      await closedDay('2031-02-27', 0);
      await closedDay('2031-02-28', 0);
      await closedDay('2031-03-13', 0);
      await closedDay('2031-03-14', 0);
      await closedDay('2031-03-15', 0);
      await recordPay('2031-03-13', mayaId);

      const { days } = await alerts.getSalary(noon);

      expect(days).toEqual([
        { businessDate: '2031-02-28', staff: [] },
        { businessDate: '2031-03-14', staff: [] },
        { businessDate: '2031-03-15', staff: [] },
      ]);
      const page = await app
        .get(CompensationService)
        .list({ from: '2031-02-28', to: '2031-03-15' });
      expect(page.map((entry) => entry.workDate)).toEqual(['2031-03-13']);
    });

    it('names the people the Schedule page shows, in a repeated week too', async () => {
      await planWeek('2031-03-02', [
        { shiftDate: '2031-03-06', staffMemberId: mayaId },
        { shiftDate: '2031-03-06', staffMemberId: brunoId },
      ]);
      await closedDay('2031-03-06', 0);
      await closedDay('2031-03-13', 0);
      await recordPay('2031-03-06', mayaId);
      await recordPay('2031-03-13', brunoId);

      await expect(alerts.getSalary(noon)).resolves.toEqual({
        days: [
          { businessDate: '2031-03-06', staff: [{ displayName: `Bruno ${tag}`, isActive: true }] },
          { businessDate: '2031-03-13', staff: [{ displayName: `Maya ${tag}`, isActive: true }] },
        ],
      });
      const week = await app.get(SchedulingService).getWeek('2031-03-09');
      expect(week.source).toBe('COPIED');
      expect(week.days[4]!.shifts.map((shift) => shift.displayName)).toEqual([
        `Bruno ${tag}`,
        `Maya ${tag}`,
      ]);
    });

    describe('for a person who is no longer active', () => {
      const bruno = { displayName: `Bruno ${tag}`, isActive: false };

      afterEach(async () => {
        await prisma.staffMember.update({
          where: { id: brunoId },
          data: { isActive: true },
        });
      });

      it.each([
        ['a past week', '2031-03-02', '2031-03-06', noon],
        // In a saved week, the Schedule page also keeps them up to today.
        ['the current week', undefined, undefined, new Date()],
      ])('still names them in %s', async (_name, week, day, now) => {
        const today = shopDate(now);
        const businessDate = day ?? today;
        await planWeek(week ?? weekStartFor(today), [
          { shiftDate: businessDate, staffMemberId: brunoId },
          { shiftDate: businessDate, staffMemberId: mayaId },
        ]);
        await closedDay(businessDate, 0);
        await recordPay(businessDate, mayaId);
        await prisma.staffMember.update({
          where: { id: brunoId },
          data: { isActive: false },
        });

        const { days } = await alerts.getSalary(now);

        expect(days).toEqual([{ businessDate, staff: [bruno] }]);
      });

      it('leaves them out of a repeated week, as the Schedule page does', async () => {
        await planWeek('2031-03-02', [
          { shiftDate: '2031-03-06', staffMemberId: brunoId },
        ]);
        await prisma.staffMember.update({
          where: { id: brunoId },
          data: { isActive: false },
        });
        await closedDay('2031-03-13', 0);
        await recordPay('2031-03-13', mayaId);

        await expect(alerts.getSalary(noon)).resolves.toEqual({ days: [] });
      });
    });

    it('leaves out a reopened day', async () => {
      await reopen(await closedDay('2031-03-14', 0));

      await expect(alerts.getSalary(noon)).resolves.toEqual({ days: [] });
    });

    it('takes today from the shop clock just after midnight', async () => {
      await closedDay('2031-02-28', 0);

      await expect(
        alerts.getSalary(new Date('2031-03-15T15:59:59.000Z')),
      ).resolves.toEqual({
        days: [{ businessDate: '2031-02-28', staff: [] }],
      });
      await expect(
        alerts.getSalary(new Date('2031-03-15T16:00:00.000Z')),
      ).resolves.toEqual({ days: [] });
    });
  });

  describe('journal', () => {
    // The Journal page reads up to the real date, so these days are in the past.
    const days = ['2019-05-03', '2019-05-04', '2019-05-06'];
    const today = new Date('2019-05-10T04:00:00.000Z');

    beforeEach(async () => {
      await prisma.journalLedger.createMany({
        data: [
          {
            id: rentId,
            name: `Rent ${tag}`,
            startDate: date('2019-05-01'),
            suggestionKind: 'RENT_PERCENT_OF_ROUNDED_GROSS',
          },
          {
            id: chairId,
            name: `Chair ${tag}`,
            startDate: date('2019-05-04'),
            suggestionKind: 'CHAIR_FLAT_ABOVE_THRESHOLD',
          },
          {
            id: manualId,
            name: `Savings ${tag}`,
            startDate: date('2019-05-01'),
            suggestionKind: 'NONE',
          },
        ],
      });
      for (const day of days) await closedDay(day, 0);
    });

    const ours = async (now = today) =>
      (await alerts.getJournal(now)).ledgers.filter((ledger) =>
        ledgerIds.includes(ledger.ledgerId),
      );

    async function expectSameAsPage(
      alert: Awaited<ReturnType<typeof ours>>,
    ): Promise<void> {
      for (const ledger of alert) {
        const page = await app
          .get(JournalService)
          .getMissingDays(ledger.ledgerId);
        expect(
          page.filter((day) => day.businessDate <= '2019-05-10'),
        ).toHaveLength(ledger.daysNotRecorded);
      }
    }

    it('counts the days the Journal page lists', async () => {
      const alert = await ours();

      expect(alert).toEqual([
        { ledgerId: chairId, name: `Chair ${tag}`, daysNotRecorded: 2 },
        { ledgerId: rentId, name: `Rent ${tag}`, daysNotRecorded: 3 },
      ]);
      await expectSameAsPage(alert);
    });

    it('includes a ledger without a rule once it has a deposit', async () => {
      await app.get(JournalService).createDeposit(
        manualId,
        { businessDate: '2019-05-03', amountCents: 5_000 } as never,
        adminId,
      );

      const alert = await ours();

      expect(alert).toContainEqual({
        ledgerId: manualId,
        name: `Savings ${tag}`,
        daysNotRecorded: 2,
      });
      await expectSameAsPage(alert);
    });

    it('stays quiet for withdrawals only, unless the ledger has a rule', async () => {
      for (const ledgerId of [manualId, rentId]) {
        await app.get(JournalService).createWithdrawal(
          ledgerId,
          { withdrawnOn: '2019-05-04', amountCents: 5_000 } as never,
          adminId,
        );
      }

      expect((await ours()).map((ledger) => ledger.ledgerId)).toEqual([
        chairId,
        rentId,
      ]);
    });

    it('stays quiet at one day, and a zero deposit counts as recorded', async () => {
      await app.get(JournalService).createDeposit(
        chairId,
        { businessDate: '2019-05-04', amountCents: 0 } as never,
        adminId,
      );

      expect((await ours()).map((ledger) => ledger.ledgerId)).toEqual([rentId]);
    });

    it('leaves out a reopened day', async () => {
      await reopen(dayIds.at(-1)!);

      expect(await ours()).toEqual([
        { ledgerId: rentId, name: `Rent ${tag}`, daysNotRecorded: 2 },
      ]);
    });

    it('takes today from the shop clock just after midnight', async () => {
      const count = async (now: string) =>
        (await ours(new Date(now))).find(
          (ledger) => ledger.ledgerId === rentId,
        )?.daysNotRecorded;

      expect(await count('2019-05-05T15:59:59.000Z')).toBe(2);
      expect(await count('2019-05-05T16:00:00.000Z')).toBe(3);
    });
  });

  it('Alerts_OneSourceFails_ReportsOnlyThatRow', async () => {
    const cookie = await signIn(`alerts_owner_${tag}`, '/auth/login');
    jest
      .spyOn(app.get(CompensationService), 'list')
      .mockRejectedValue(new Error('Pay records cannot be read'));

    await expect(statuses(cookie)).resolves.toEqual({
      cash: 200,
      cups: 200,
      payday: 200,
      salary: 500,
      journal: 200,
    });
  });

  it('Access_StaffRole_IsRefusedOnEveryOwnerRoute', async () => {
    const cookie = await signIn(`alerts_staff_${tag}`, '/auth/staff/login');

    await expect(statuses(cookie)).resolves.toEqual({
      cash: 403,
      cups: 403,
      payday: 403,
      salary: 403,
      journal: 403,
    });
    await expect(statuses('')).resolves.toEqual({
      cash: 401,
      cups: 401,
      payday: 401,
      salary: 401,
      journal: 401,
    });
  });
});
