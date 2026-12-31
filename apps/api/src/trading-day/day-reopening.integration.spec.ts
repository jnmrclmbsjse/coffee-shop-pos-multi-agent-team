import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import {
  cents,
  DayType as SharedDayType,
  Role as SharedRole,
} from '@coffee-shop/shared';
import {
  CountMethod,
  DayType,
  LineDiscountKind,
  PaymentMethod,
  Role,
  ServiceType,
  TradingDayStatus,
} from '@prisma/client';
import type { AuthService } from '../auth/auth.service';
import { CompensationService } from '../compensation/compensation.service';
import { DrawerSalaryService } from '../drawer-salary/drawer-salary.service';
import { ClosingSuggestionsService } from '../inventory/closing-suggestions.service';
import { IngredientGuideService } from '../inventory/ingredient-guide.service';
import { ExpectedAmountsService } from '../inventory/expected-amounts.service';
import { PackagingReconciliationService } from '../inventory/packaging-reconciliation.service';
import type { RestockService } from '../inventory/restock.service';
import { StockCountsService } from '../inventory/stock-counts.service';
import { JournalService } from '../journal/journal.service';
import { OrdersService } from '../orders/orders.service';
import { PrismaService } from '../prisma/prisma.service';
import { ReportingService } from '../reporting/reporting.service';
import { CashierSelectionService } from '../sales/cashier-selection.service';
import { RecipesService } from '../recipes/recipes.service';
import { SalesService } from '../sales/sales.service';
import { DayReopeningService } from './day-reopening.service';
import { shopDate } from './shop-date';
import type { CloseBusinessDayDto } from './trading-day.dto';
import { TradingDayService } from './trading-day.service';

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = testDatabaseUrl ? describe : describe.skip;

const FLOAT = 100_000;
const PRICE = 15_000;
const MONDAY = '2097-03-04';
const TUESDAY = '2097-03-05';

/** A closed day opened again by an admin, against a real database. */
describeWithDatabase('Reopening a closed day', () => {
  const adminId = randomUUID();
  const secondAdminId = randomUUID();
  const staffUserId = randomUUID();
  const staffId = randomUUID();
  const categoryId = randomUUID();
  const productId = randomUUID();
  const variantId = randomUUID();
  const stockCategoryId = randomUUID();
  const cupId = randomUUID();
  const ledgerId = randomUUID();
  const expenseCategoryId = randomUUID();
  const salaryCategoryId = randomUUID();
  const deviceId = `reopen-${staffId}`;
  let prisma: PrismaService;
  let orders: OrdersService;
  let days: TradingDayService;
  let reopenings: DayReopeningService;
  let reports: ReportingService;
  let journal: JournalService;
  let compensation: CompensationService;
  let stockCounts: StockCountsService;
  let expectedAmounts: ExpectedAmountsService;
  let drawerSalaries: DrawerSalaryService;

  beforeAll(async () => {
    prisma = new PrismaService({
      datasources: { db: { url: testDatabaseUrl } },
    });
    await prisma.$connect();
    const packaging = new PackagingReconciliationService(prisma);
    orders = new OrdersService(
      prisma,
      new SalesService(
        prisma,
        {} as AuthService,
        new CashierSelectionService(prisma),
      ),
      new RecipesService(prisma),
    );
    days = new TradingDayService(prisma, packaging);
    reopenings = new DayReopeningService(prisma);
    reports = new ReportingService(
      prisma,
      days,
      packaging,
      {} as RestockService,
    );
    journal = new JournalService(prisma, reports);
    compensation = new CompensationService(prisma, reports);
    expectedAmounts = new ExpectedAmountsService(prisma, days, packaging);
    stockCounts = new StockCountsService(
      prisma,
      days,
      expectedAmounts,
      new ClosingSuggestionsService(
        prisma,
        days,
        new IngredientGuideService(prisma, new RecipesService(prisma)),
      ),
    );
    drawerSalaries = new DrawerSalaryService(prisma);

    await prisma.user.createMany({
      data: [
        { id: adminId, displayName: 'Ana Admin', role: Role.ADMIN },
        { id: secondAdminId, displayName: 'Ben Admin', role: Role.ADMIN },
        { id: staffUserId, displayName: 'Till Login', role: Role.STAFF },
      ].map((user) => ({
        ...user,
        username: `reopen-${user.id}`,
        passwordHash: 'integration-test-only',
      })),
    });
    await prisma.staffMember.create({
      data: { id: staffId, displayName: 'Reopen Test Staff' },
    });
    await prisma.category.create({
      data: { id: categoryId, name: `Reopen ${categoryId}`, sortWeight: 999 },
    });
    await prisma.stockCategory.create({
      data: { id: stockCategoryId, name: 'Reopen', sortWeight: 999 },
    });
    await prisma.inventoryItem.create({
      data: {
        id: cupId,
        sku: `CUP-${cupId}`,
        name: 'Reopen Test Cup',
        categoryId: stockCategoryId,
        unit: 'piece',
        countMethod: CountMethod.QUANTITY,
        reconciled: true,
      },
    });
    await prisma.product.create({
      data: {
        id: productId,
        sku: `REOPEN-${productId}`,
        name: 'Reopen Test Latte',
        categoryId,
      },
    });
    await prisma.productVariant.create({
      data: {
        id: variantId,
        productId,
        name: 'Regular',
        priceCents: PRICE,
        sortWeight: 1,
        cupInventoryItemId: cupId,
      },
    });
    await prisma.expenseCategory.create({
      data: {
        id: expenseCategoryId,
        name: `Milk ${expenseCategoryId.slice(0, 8)}`,
        sortWeight: 1_000,
      },
    });
    await prisma.expenseCategory.create({
      data: {
        id: salaryCategoryId,
        name: `Salary ${salaryCategoryId.slice(0, 8)}`,
        sortWeight: 1_001,
        needsStaffName: true,
      },
    });
    await prisma.journalLedger.create({
      data: {
        id: ledgerId,
        name: `Reopen ${ledgerId}`,
        startDate: new Date('2097-03-01T00:00:00.000Z'),
        startingBalanceCents: 0,
        suggestionKind: 'NONE',
      },
    });
  });

  afterEach(async () => {
    const opened = await prisma.tradingDay.findMany({
      where: { openedByStaffMemberId: staffId },
      select: { id: true },
    });
    const inDays = { tradingDayId: { in: opened.map((day) => day.id) } };
    await prisma.$transaction(async (transaction) => {
      // Reopenings refuse deletion, so this turns the triggers off for this
      // clean-up only.
      await transaction.$executeRaw`SET LOCAL session_replication_role = 'replica'`;
      await transaction.dayReopening.deleteMany({ where: inDays });
      await transaction.$executeRaw`SET LOCAL session_replication_role = 'origin'`;
      await transaction.dayClosingLine.deleteMany({
        where: { dayClosing: inDays },
      });
      await transaction.dayClosing.deleteMany({ where: inDays });
    });
    await prisma.salePayment.deleteMany({ where: { sale: inDays } });
    await prisma.saleLine.deleteMany({ where: { sale: inDays } });
    await prisma.sale.deleteMany({
      where: { ...inDays, correctsSaleId: { not: null } },
    });
    await prisma.sale.deleteMany({ where: inDays });
    await prisma.cashCount.deleteMany({ where: inDays });
    await prisma.staffCompensationAdjustment.deleteMany({
      where: { staffMemberId: staffId },
    });
    await prisma.cashMovement.deleteMany({
      where: { ...inDays, amendsCashMovementId: { not: null } },
    });
    await prisma.cashMovement.deleteMany({ where: inDays });
    await prisma.shownExpectedAmount.deleteMany({ where: inDays });
    await prisma.tradingDay.deleteMany({
      where: { openedByStaffMemberId: staffId },
    });
    const counted = { submittedByStaffMemberId: staffId };
    await prisma.stockCountLine.deleteMany({ where: { stockCount: counted } });
    await prisma.stockCount.deleteMany({
      where: { ...counted, correctsStockCountId: { not: null } },
    });
    await prisma.stockCount.deleteMany({ where: counted });
    await prisma.journalDeposit.deleteMany({ where: { ledgerId } });
    await prisma.staffCompensationEntry.deleteMany({
      where: { staffMemberId: staffId },
    });
  });

  afterAll(async () => {
    if (!prisma) return;
    await prisma.journalLedger.delete({ where: { id: ledgerId } });
    await prisma.expenseCategory.deleteMany({
      where: { id: { in: [expenseCategoryId, salaryCategoryId] } },
    });
    await prisma.productVariant.delete({ where: { id: variantId } });
    await prisma.product.delete({ where: { id: productId } });
    await prisma.inventoryItem.delete({ where: { id: cupId } });
    await prisma.stockCategory.delete({ where: { id: stockCategoryId } });
    await prisma.category.delete({ where: { id: categoryId } });
    await prisma.staffMember.delete({ where: { id: staffId } });
    await prisma.user.deleteMany({
      where: { id: { in: [adminId, secondAdminId, staffUserId] } },
    });
    await prisma.$disconnect();
  });

  async function openDay(businessDate: string): Promise<string> {
    const day = await prisma.tradingDay.create({
      data: {
        businessDate: new Date(`${businessDate}T00:00:00.000Z`),
        status: TradingDayStatus.OPEN,
        dayType: DayType.NORMAL,
        openedAt: new Date(),
        openingFloatCents: FLOAT,
        openedByStaffMemberId: staffId,
      },
    });
    return day.id;
  }

  async function parkedOrder(): Promise<string> {
    const clientGeneratedId = randomUUID();
    await orders.create({
      clientGeneratedId,
      deviceId,
      productVariantId: variantId,
      quantity: 1,
      discountKind: LineDiscountKind.NONE,
      preferences: [],
      preferenceNote: null,
      freeUpsizeCount: 0,
      customerName: null,
      serviceType: ServiceType.DINE_IN,
    });
    return clientGeneratedId;
  }

  async function paidOrder(changeOwedCents = 0): Promise<string> {
    const id = await parkedOrder();
    await orders.complete(id, {
      payments: [{ method: PaymentMethod.CASH, amountCents: PRICE }],
      cashReceivedCents: 20_000,
      cashTipCents: 0,
      changeOwedCents,
      completionId: randomUUID(),
    } as Parameters<OrdersService['complete']>[1]);
    return id;
  }

  const expense = (amountCents: number) =>
    days.recordCashMovement({
      clientGeneratedId: randomUUID(),
      kind: 'EXPENSE',
      amountCents,
      description: 'Milk',
      expenseCategoryId,
    } as unknown as Parameters<TradingDayService['recordCashMovement']>[0]);

  /** Names the open day and its reopening, as a current screen does. */
  const close = async (
    actualCashCents: number,
    extra: Partial<CloseBusinessDayDto> = {},
  ) => {
    const { businessDate, reopeningId } = await days.getClosingSummary();
    return days.close({
      clientGeneratedId: randomUUID(),
      actualCashCents: cents(actualCashCents),
      closedByStaffMemberId: staffId,
      varianceReason: null,
      businessDate,
      reopeningId,
      ...extra,
    });
  };

  const reopen = (
    dayId: string,
    { id = randomUUID(), reason = 'Missed expense', userId = adminId } = {},
  ) => reopenings.reopen(dayId, { clientGeneratedId: id, reason }, userId);

  const refusal = async (attempt: Promise<unknown>) => {
    const error = await attempt.then(
      () => null,
      (reason: unknown) => reason,
    );
    expect(error).toBeInstanceOf(ConflictException);
    return (error as ConflictException).getResponse();
  };

  const reportDay = async (date: string) =>
    (await reports.getReport(date, date)).dailyReconciliation;

  const closedDay = async (date = MONDAY) => {
    const dayId = await openDay(date);
    await close(FLOAT);
    return dayId;
  };

  it('is refused for a till login and for a reason nobody can read', async () => {
    const dayId = await closedDay();
    await expect(reopen(dayId, { userId: staffUserId })).rejects.toThrow(
      ForbiddenException,
    );
    for (const reason of [
      '',
      '   ',
      '\u200b\u200b',
      'Missed\u0000 expense',
      'Missed \u202eexpense',
      'x'.repeat(256),
    ]) {
      await expect(reopen(dayId, { reason })).rejects.toThrow(
        BadRequestException,
      );
    }
    expect(await days.findCurrentOpenDay()).toBeNull();
    expect(await prisma.dayReopening.count()).toBe(0);
  });

  it('records the day, the person, the reason and the time, and shows them on the open day', async () => {
    const dayId = await closedDay();
    const before = Date.now();
    const record = await reopen(dayId, { reason: '  Missed expense  ' });
    expect(record).toEqual(
      expect.objectContaining({
        tradingDayId: dayId,
        businessDate: MONDAY,
        reopenedByUserId: adminId,
        reopenedByName: 'Ana Admin',
        reason: 'Missed expense',
      }),
    );
    expect(Date.parse(record.reopenedAt)).toBeGreaterThanOrEqual(before);

    // The record keeps the name as it was at the time.
    await prisma.user.update({
      where: { id: adminId },
      data: { displayName: 'New Name' },
    });
    try {
      expect(await days.getCurrentOpenDay()).toEqual(
        expect.objectContaining({
          isOpen: true,
          businessDate: MONDAY,
          reopening: {
            id: record.id,
            reopenedByName: 'Ana Admin',
            reason: 'Missed expense',
            reopenedAt: record.reopenedAt,
          },
        }),
      );
    } finally {
      await prisma.user.update({
        where: { id: adminId },
        data: { displayName: 'Ana Admin' },
      });
    }
  });

  it('shows no reopening on a day that was never closed', async () => {
    await openDay(MONDAY);
    expect((await days.getCurrentOpenDay()).reopening).toBeNull();
  });

  it('is refused while another day is open, and names that day', async () => {
    const monday = await closedDay();
    const tuesday = await openDay(TUESDAY);
    expect(await refusal(reopen(monday))).toEqual({
      code: 'OTHER_DAY_OPEN',
      message:
        'Close 5 Mar 2097 first. Only one day can be open at a time.',
      openBusinessDate: TUESDAY,
    });
    expect(await refusal(reopen(tuesday))).toEqual({
      code: 'DAY_ALREADY_OPEN',
      message: '5 Mar 2097 is already open.',
    });
    expect((await days.findCurrentOpenDay())!.id).toBe(tuesday);
  });

  it('lets only one of two admins reopen, on the same day and on different days', async () => {
    const monday = await closedDay();
    const tuesday = await closedDay(TUESDAY);
    for (let round = 0; round < 5; round += 1) {
      for (const second of [monday, tuesday]) {
        const results = await Promise.allSettled([
          reopen(monday),
          reopen(second, { userId: secondAdminId }),
        ]);
        expect(results.map((result) => result.status).sort()).toEqual([
          'fulfilled',
          'rejected',
        ]);
        const lost = results.find((result) => result.status === 'rejected');
        const error = (lost as PromiseRejectedResult).reason as unknown;
        expect(error).toBeInstanceOf(ConflictException);
        expect((error as ConflictException).getResponse()).toHaveProperty(
          'code',
          second === monday ? 'DAY_ALREADY_OPEN' : 'OTHER_DAY_OPEN',
        );
        await close(FLOAT);
      }
    }
  }, 30_000);

  it('never leaves two days open when a new day is opened at the same moment', async () => {
    const monday = await closedDay();
    for (let round = 0; round < 5; round += 1) {
      const results = await Promise.allSettled([
        reopen(monday),
        days.open({
          businessDate: shopDate(new Date()),
          dayType: SharedDayType.NORMAL,
          openingFloatCents: cents(FLOAT),
          openedByStaffMemberId: staffId,
        }),
      ]);
      expect(results.map((result) => result.status).sort()).toEqual([
        'fulfilled',
        'rejected',
      ]);
      const lost = results.find((result) => result.status === 'rejected');
      expect((lost as PromiseRejectedResult).reason).toBeInstanceOf(
        ConflictException,
      );
      if (results[0]!.status === 'fulfilled') {
        await close(FLOAT);
      } else {
        await prisma.tradingDay.deleteMany({
          where: {
            openedByStaffMemberId: staffId,
            status: TradingDayStatus.OPEN,
          },
        });
      }
    }
  }, 30_000);

  it('returns the first result for a repeated request, also after the day is closed again', async () => {
    const monday = await closedDay();
    const tuesday = await closedDay(TUESDAY);
    const id = randomUUID();
    const [first, repeated] = await Promise.all([
      reopen(monday, { id }),
      reopen(monday, { id }),
    ]);
    expect(repeated).toEqual(first);

    await close(FLOAT);
    expect(await reopen(monday, { id, reason: 'Another reason' })).toEqual(
      first,
    );
    expect(await days.findCurrentOpenDay()).toBeNull();
    await expect(reopen(tuesday, { id })).rejects.toThrow(
      'This request id was already used to reopen another day.',
    );
  });

  it('closes again with new totals and keeps the first closing as it was', async () => {
    const dayId = await openDay(MONDAY);
    await paidOrder();
    const first = await close(FLOAT + PRICE - 50_000, {
      varianceReason: 'Looking for a receipt',
    });
    const [before] = await reportDay(MONDAY);
    expect(before).toEqual(
      expect.objectContaining({
        status: 'closed',
        cashExpensesCents: 0,
        varianceCents: -50_000,
        varianceReason: 'Looking for a receipt',
      }),
    );
    expect((await days.getLatestClosing()).closing!.id).toBe(first.id);

    const reopening = await reopen(dayId);
    expect(await reportDay(MONDAY)).toEqual([
      expect.objectContaining({
        status: 'open',
        actualCashCents: null,
        varianceCents: null,
        varianceReason: null,
      }),
    ]);
    expect((await days.getLatestClosing()).closing?.tradingDayId).not.toBe(
      dayId,
    );

    await expense(50_000);
    const second = await close(FLOAT + PRICE - 50_000);
    expect(second).toEqual(
      expect.objectContaining({
        cashExpensesCents: 50_000,
        expectedCashCents: FLOAT + PRICE - 50_000,
        varianceCents: 0,
        varianceReason: null,
      }),
    );
    expect(await reportDay(MONDAY)).toEqual([
      expect.objectContaining({
        status: 'closed',
        cashSalesCents: PRICE,
        cashExpensesCents: 50_000,
        actualCashCents: FLOAT + PRICE - 50_000,
        varianceCents: 0,
        varianceReason: null,
      }),
    ]);
    expect((await days.getLatestClosing()).closing!.id).toBe(second.id);

    const history = await reopenings.closingHistory(dayId);
    expect(history).toEqual(
      expect.objectContaining({
        tradingDayId: dayId,
        businessDate: MONDAY,
        status: 'CLOSED',
      }),
    );
    expect(history.closings).toEqual([
      { ...first, lines: expect.any(Array), closingNumber: 1, reopening },
      { ...second, lines: expect.any(Array), closingNumber: 2, reopening: null },
    ]);
  });

  it('can be reopened more than once, one record for each time', async () => {
    const dayId = await closedDay();
    await reopen(dayId);
    await close(FLOAT);
    await reopen(dayId, { reason: 'Second time', userId: secondAdminId });
    expect((await days.getCurrentOpenDay()).reopening).toEqual(
      expect.objectContaining({
        reopenedByName: 'Ben Admin',
        reason: 'Second time',
      }),
    );
    await close(FLOAT);
    expect(
      (await reopenings.closingHistory(dayId)).closings.map((closing) => [
        closing.closingNumber,
        closing.reopening?.reason ?? null,
      ]),
    ).toEqual([
      [1, 'Missed expense'],
      [2, 'Second time'],
      [3, null],
    ]);
    expect(await reportDay(MONDAY)).toHaveLength(1);
  });

  it('shows in every report how often a day was reopened', async () => {
    const dayId = await openDay(MONDAY);
    await paidOrder();
    await close(FLOAT + PRICE - 50_000, { varianceReason: 'Cash is short' });
    const timesReopened = async () => {
      const report = await reports.getReport(MONDAY, MONDAY);
      const [header, row] = reports.toCsv(report).trim().split('\r\n');
      expect(header!.endsWith(',Variance reason,Times reopened')).toBe(true);
      return [
        report.dailyReconciliation[0]!.timesReopened,
        Number(row!.split(',').at(-1)),
        (await reports.getDashboard()).summary!.timesReopened,
      ];
    };
    expect(await timesReopened()).toEqual([0, 0, 0]);

    await reopen(dayId);
    expect(await timesReopened()).toEqual([1, 1, 1]);
    await expense(50_000);
    await close(FLOAT + PRICE - 50_000);
    expect((await reportDay(MONDAY))[0]!.varianceCents).toBe(0);
    expect(await timesReopened()).toEqual([1, 1, 1]);

    await reopen(dayId);
    await close(FLOAT + PRICE - 50_000);
    expect(await timesReopened()).toEqual([2, 2, 2]);

    await openDay(TUESDAY);
    await close(FLOAT);
    expect((await reportDay(MONDAY))[0]!.timesReopened).toBe(2);
    expect((await reportDay(TUESDAY))[0]!.timesReopened).toBe(0);
  });

  it('is not closed by a screen that does not say which day it shows', async () => {
    const dayId = await openDay(MONDAY);
    await close(FLOAT, { businessDate: undefined });
    await reopen(dayId);
    for (const businessDate of [undefined, null]) {
      expect(await refusal(close(FLOAT, { businessDate }))).toEqual({
        code: 'OTHER_DAY_OPEN',
        message:
          'The open day is now 4 Mar 2097. Open this page again before you close it.',
        openBusinessDate: MONDAY,
      });
    }
    expect((await days.findCurrentOpenDay())!.id).toBe(dayId);
    await close(FLOAT);
  });

  it('is not closed by a screen from before the reopening, also when nothing else changed', async () => {
    const dayId = await openDay(MONDAY);
    const seen = async () => {
      const summary = await days.getClosingSummary();
      return {
        businessDate: summary.businessDate,
        expectedCashCents: summary.expectedCashCents,
        reopeningId: summary.reopeningId,
      };
    };
    const refused = {
      code: 'OTHER_DAY_OPEN',
      message:
        '4 Mar 2097 was closed and opened again. Open this page again before you close it.',
      openBusinessDate: MONDAY,
    };

    const tillBeforeClosing = await seen();
    expect(tillBeforeClosing.reopeningId).toBeNull();
    await close(FLOAT);
    const first = await reopen(dayId);
    expect(await refusal(close(FLOAT - 10_000, tillBeforeClosing))).toEqual(
      refused,
    );
    expect(await refusal(close(FLOAT, { reopeningId: undefined }))).toEqual(
      refused,
    );

    const tillAfterReopening = await seen();
    expect(tillAfterReopening.reopeningId).toBe(first.id);
    await close(FLOAT, {
      ...tillAfterReopening,
      reopeningId: first.id.toUpperCase(),
    });
    await reopen(dayId);
    expect(await refusal(close(FLOAT, tillAfterReopening))).toEqual(refused);
    expect(
      (await reopenings.closingHistory(dayId)).closings.map(
        (closing) => closing.actualCashCents,
      ),
    ).toEqual([FLOAT, FLOAT]);
  });

  it('does not count change again that was handed over before the first closing', async () => {
    const dayId = await openDay(MONDAY);
    await orders.settleChange(await paidOrder(5_000));
    await close(FLOAT + PRICE);
    await reopen(dayId);

    const outstanding = async () => [
      (await days.getClosingSummary()).outstandingChangeCents,
      (await reportDay(MONDAY))[0]!.outstandingChangeCents,
    ];
    expect(await outstanding()).toEqual([0, 0]);
    expect((await close(FLOAT + PRICE)).varianceCents).toBe(0);
    expect((await reportDay(MONDAY))[0]).toEqual(
      expect.objectContaining({ outstandingChangeCents: 0, varianceCents: 0 }),
    );
  });

  it('refuses every change to a reopening and to the closing it set aside', async () => {
    const dayId = await openDay(MONDAY);
    const first = await close(FLOAT);
    const { cashCountId } = await prisma.dayClosing.findUniqueOrThrow({
      where: { id: first.id },
    });
    const line = {
      inventoryItemId: cupId,
      itemNameSnapshot: 'Reopen Test Cup',
      expectedQty: 1,
    };
    const { id } = await reopen(dayId);
    const second = await close(FLOAT);
    const added = await prisma.dayClosingLine.findFirst({
      where: { dayClosingId: second.id },
    });
    expect(added).not.toBeNull();
    for (const attempt of [
      prisma.dayClosingLine.create({
        data: { ...line, dayClosingId: first.id },
      }),
      prisma.dayClosingLine.update({
        where: { id: added!.id },
        data: { dayClosingId: first.id },
      }),
      prisma.$executeRaw`TRUNCATE "day_closing_lines"`,
      prisma.$executeRaw`TRUNCATE "day_closings" CASCADE`,
      prisma.$executeRaw`TRUNCATE "cash_counts" CASCADE`,
      prisma.cashCount.update({
        where: { id: cashCountId },
        data: { countedCents: 1 },
      }),
      prisma.cashCount.delete({ where: { id: cashCountId } }),
      prisma.dayReopening.update({ where: { id }, data: { reason: 'Other' } }),
      prisma.dayReopening.delete({ where: { id } }),
      prisma.$executeRaw`TRUNCATE "day_reopenings" CASCADE`,
      prisma.dayClosing.update({
        where: { id: first.id },
        data: { actualCashCents: 1 },
      }),
      prisma.dayClosingLine.deleteMany({ where: { dayClosingId: first.id } }),
    ]) {
      await expect(attempt).rejects.toThrow(/cannot be changed or deleted/);
    }
  });

  it('works as an open day and runs every closing rule again', async () => {
    const dayId = await openDay(MONDAY);
    const earlier = await paidOrder();
    await close(FLOAT + PRICE);
    await reopen(dayId);

    await orders.void(
      earlier,
      { clientGeneratedId: randomUUID(), deviceId, voidReason: 'Mistake' },
      SharedRole.STAFF,
    );
    await paidOrder();
    const parked = await parkedOrder();
    expect(await refusal(close(FLOAT + PRICE))).toHaveProperty(
      'code',
      'PARKED_ORDERS',
    );
    await orders.removeParked(parked, {
      clientGeneratedId: randomUUID(),
      deviceId,
      voidReason: 'Customer left',
    });
    expect(
      await refusal(close(FLOAT + PRICE, { expectedCashCents: cents(FLOAT) })),
    ).toHaveProperty('code', 'EXPECTED_CASH_CHANGED');
    expect(
      await refusal(close(FLOAT + PRICE, { businessDate: TUESDAY })),
    ).toEqual({
      code: 'OTHER_DAY_OPEN',
      message:
        'The open day is now 4 Mar 2097. Open this page again before you close it.',
      openBusinessDate: MONDAY,
    });

    const closing = await close(FLOAT + PRICE, {
      expectedCashCents: cents(FLOAT + PRICE),
      businessDate: MONDAY,
    });
    expect(closing.varianceCents).toBe(0);
  });

  it('is not closed again by a late retry of its first closing', async () => {
    const dayId = await openDay(MONDAY);
    const clientGeneratedId = randomUUID();
    const first = await close(FLOAT, { clientGeneratedId });
    await reopen(dayId);
    expect(await close(FLOAT, { clientGeneratedId })).toEqual(first);
    expect((await days.findCurrentOpenDay())!.id).toBe(dayId);
  });

  it('uses a corrected closing count when it closes again', async () => {
    const dayId = await openDay(MONDAY);
    const count = (
      phase: 'open' | 'close',
      quantity: number,
      correctsStockCountId?: string,
    ) =>
      stockCounts.submit({
        clientGeneratedId: randomUUID(),
        phase,
        submittedByStaffMemberId: staffId,
        correctsStockCountId,
        lines: [{ inventoryItemId: cupId, quantity }],
      } as Parameters<StockCountsService['submit']>[0]);
    const cup = (closing: { lines: Array<{ inventoryItemId: string }> }) =>
      closing.lines.find((line) => line.inventoryItemId === cupId);
    await count('open', 50);
    await paidOrder();
    const closingCount = await count('close', 40);
    const first = await close(FLOAT + PRICE);
    // Staff get the difference alone (ADR 0035).
    const difference = { expectedQty: null, actualQty: null, varianceQty: -9 };
    expect(cup(first)).toMatchObject(difference);
    // A repeat of the request does not show the numbers either.
    expect(
      cup(await close(FLOAT + PRICE, { clientGeneratedId: first.id })),
    ).toMatchObject(difference);

    await reopen(dayId);
    expect((await stockCounts.closingSheet()).submittedCount?.id).toBe(
      closingCount.id,
    );
    await count('close', 49, closingCount.id);
    const second = await close(FLOAT + PRICE);
    expect(cup(second)).toMatchObject({ actualQty: null, varianceQty: 0 });
    const { closings } = await reopenings.closingHistory(dayId);
    expect(cup(closings[0]!)).toMatchObject({
      expectedQty: 49,
      actualQty: 40,
      varianceQty: -9,
    });
    expect(cup(closings[1]!)).toMatchObject({ expectedQty: 49, actualQty: 49 });
  });

  it('keeps change that a later day paid in the drawer of the reopened day', async () => {
    const monday = await openDay(MONDAY);
    const order = await paidOrder(5_000);
    await close(FLOAT + 20_000);
    await openDay(TUESDAY);
    await orders.settleChange(order);
    await close(FLOAT - 5_000);

    // Tuesday recorded the 50 pesos as cash out, so Monday must not lose it too.
    await reopen(monday);
    const sameDay = await paidOrder(3_000);
    await orders.settleChange(sameDay);
    expect((await days.getClosingSummary()).outstandingChangeCents).toBe(5_000);
    expect((await reportDay(MONDAY))[0]!.outstandingChangeCents).toBe(5_000);

    const again = await close(FLOAT + 20_000 + PRICE);
    expect(again.varianceCents).toBe(0);
    expect((await reportDay(MONDAY))[0]).toEqual(
      expect.objectContaining({
        outstandingChangeCents: 5_000,
        varianceCents: 0,
      }),
    );
  });

  it('keeps that change also when the order is voided on the reopened day', async () => {
    const monday = await openDay(MONDAY);
    const order = await paidOrder(5_000);
    await close(FLOAT + 20_000);
    await openDay(TUESDAY);
    await orders.settleChange(order);
    await close(FLOAT - 5_000);
    await reopen(monday);

    // The void gives back 150. The 50 that Tuesday paid is still in the drawer.
    await orders.void(
      order,
      { clientGeneratedId: randomUUID(), deviceId, voidReason: 'Mistake' },
      SharedRole.STAFF,
    );
    expect((await days.getClosingSummary()).expectedCashCents).toBe(
      FLOAT + 5_000,
    );
    expect((await reportDay(MONDAY))[0]!.expectedCashCents).toBe(FLOAT + 5_000);
    expect((await close(FLOAT + 5_000)).varianceCents).toBe(0);
    expect((await reportDay(MONDAY))[0]!.varianceCents).toBe(0);
  });

  it('is no closed day for the journal, and leaves saved deposits and pay alone', async () => {
    const dayId = await openDay(MONDAY);
    await paidOrder();
    await close(FLOAT + PRICE);
    const businessDate = new Date(`${MONDAY}T00:00:00.000Z`);
    const deposit = await prisma.journalDeposit.create({
      data: {
        ledgerId,
        businessDate,
        amountCents: 1_500,
        recordedByUserId: adminId,
        updatedByUserId: adminId,
      },
    });
    const pay = await prisma.staffCompensationEntry.create({
      data: {
        staffMemberId: staffId,
        workDate: businessDate,
        salaryCents: 50_000,
        commissionCents: 100,
        createdByUserId: adminId,
        updatedByUserId: adminId,
      },
    });

    await reopen(dayId);
    await paidOrder();
    expect(await reports.getClosedDailyGross(MONDAY, MONDAY)).toEqual([]);
    await expect(
      journal.updateDeposit(
        deposit.id,
        { businessDate: MONDAY, amountCents: cents(3_000), note: null },
        adminId,
      ),
    ).rejects.toThrow('businessDate must identify a closed business day');
    expect(
      (await compensation.getDailyGrossSuggestion(MONDAY)).grossSalesCents,
    ).toBe(2 * PRICE);

    await close(FLOAT + 2 * PRICE);
    expect(await reports.getClosedDailyGross(MONDAY, MONDAY)).toEqual([
      { businessDate: MONDAY, grossSalesCents: 2 * PRICE },
    ]);
    expect(
      await prisma.journalDeposit.findUnique({ where: { id: deposit.id } }),
    ).toEqual(deposit);
    expect(
      await prisma.staffCompensationEntry.findUnique({ where: { id: pay.id } }),
    ).toEqual(pay);
    expect(
      (await reopenings.closingHistory(dayId)).savedFromThisDay,
    ).toEqual({ journalDeposits: 1, payEntries: 1 });
  });

  describe('what staff save in a day', () => {
    const movement = (values: Record<string, unknown>) =>
      ({
        clientGeneratedId: randomUUID(),
        recordedByStaffMemberId: staffId,
        ...values,
      }) as unknown as Parameters<TradingDayService['recordCashMovement']>[0];
    const salary = (amountCents: number) =>
      movement({
        kind: 'EXPENSE',
        amountCents,
        expenseCategoryId: salaryCategoryId,
        salaryStaffMemberId: staffId,
      });
    const swapSent = (amountCents: number) =>
      movement({ kind: 'CASH_IN', purpose: 'GCASH_SENT', amountCents });
    const swapReceived = (amountCents: number) =>
      movement({ kind: 'CASH_OUT', purpose: 'GCASH_RECEIVED', amountCents });
    const showExpected = () =>
      expectedAmounts.show({
        phase: 'close',
        businessDate: MONDAY,
        lines: [{ inventoryItemId: cupId, quantity: 40, storageQuarters: 0 }],
      });
    const countWithReason = (values: Record<string, unknown> = {}) =>
      stockCounts.submit({
        clientGeneratedId: randomUUID(),
        businessDate: MONDAY,
        phase: 'close',
        submittedByStaffMemberId: staffId,
        lines: [
          {
            inventoryItemId: cupId,
            quantity: 40,
            storageQuarters: 0,
            gapReason: 'DAMAGED',
          },
        ],
        ...values,
      } as unknown as Parameters<StockCountsService['submit']>[0]);
    const openingCount = () =>
      countWithReason({
        phase: 'open',
        lines: [{ inventoryItemId: cupId, quantity: 50, storageQuarters: 0 }],
      });

    it('is refused once the day is closed, on every route', async () => {
      const dayId = await openDay(MONDAY);
      await openingCount();
      const paid = await days.recordCashMovement(salary(30_000));
      const sent = await days.recordCashMovement(swapSent(20_000));
      await close(FLOAT - 10_000);
      const before = await prisma.cashMovement.count({
        where: { tradingDayId: dayId },
      });

      const attempts: Record<string, () => Promise<unknown>> = {
        salary: () => days.recordCashMovement(salary(10_000)),
        'GCash sent': () => days.recordCashMovement(swapSent(10_000)),
        'GCash received': () => days.recordCashMovement(swapReceived(10_000)),
        'corrected salary': () =>
          days.amendCashMovement(paid.id, salary(10_000)),
        'corrected swap': () =>
          days.amendCashMovement(sent.id, swapSent(10_000)),
        'expected number': showExpected,
        'gap reason': countWithReason,
      };
      for (const [route, attempt] of Object.entries(attempts)) {
        const error = await attempt().then(
          () => `${route} was saved`,
          (reason: unknown) => reason,
        );
        expect([route, error]).toEqual([route, expect.any(ConflictException)]);
      }
      expect(
        await prisma.cashMovement.count({ where: { tradingDayId: dayId } }),
      ).toBe(before);
      expect(
        await prisma.shownExpectedAmount.count({
          where: { tradingDayId: dayId },
        }),
      ).toBe(0);
    });

    it('is saved in a reopened day, and counts in its expected cash and its reports', async () => {
      const dayId = await openDay(MONDAY);
      await openingCount();
      const paid = await days.recordCashMovement(salary(30_000));
      const sent = await days.recordCashMovement(swapSent(20_000));
      await close(FLOAT - 10_000);
      await reopen(dayId);

      await days.amendCashMovement(paid.id, salary(35_000));
      await days.amendCashMovement(sent.id, swapSent(25_000));
      await days.recordCashMovement(salary(5_000));
      await days.recordCashMovement(swapReceived(8_000));
      const expectedCashCents = FLOAT - 35_000 + 25_000 - 5_000 - 8_000;
      expect(await days.getClosingSummary()).toMatchObject({
        cashInCents: 25_000,
        cashOutCents: 8_000,
        cashExpensesCents: 40_000,
        expectedCashCents,
      });

      await showExpected();
      expect(
        await prisma.shownExpectedAmount.count({
          where: { tradingDayId: dayId },
        }),
      ).toBe(1);
      const saved = await countWithReason();
      const line = await prisma.stockCountLine.findFirstOrThrow({
        where: { stockCountId: saved.id, inventoryItemId: cupId },
      });
      expect(line.gapReason).toBe('DAMAGED');

      const closed = await close(expectedCashCents, {
        expectedCashCents: cents(expectedCashCents),
      });
      expect(closed).toMatchObject({ expectedCashCents, varianceCents: 0 });
      expect(await reportDay(MONDAY)).toEqual([
        expect.objectContaining({
          cashInCents: 25_000,
          cashOutCents: 8_000,
          cashExpensesCents: 40_000,
          expectedCashCents,
          varianceCents: 0,
        }),
      ]);
    });

    it('goes only into the day on the screen', async () => {
      const monday = await openDay(MONDAY);
      const lostReply = { ...swapSent(20_000), businessDate: MONDAY };
      const stored = await days.recordCashMovement(lostReply);
      await close(FLOAT + 20_000);
      const tuesday = await openDay(TUESDAY);

      const entries = [salary(5_000), swapReceived(8_000)];
      for (const entry of entries) {
        expect(
          await refusal(
            days.recordCashMovement({ ...entry, businessDate: MONDAY }),
          ),
        ).toEqual({
          code: 'OTHER_DAY_OPEN',
          message:
            'The open day is now 5 Mar 2097. Check that it is the right day before you record this entry.',
          openBusinessDate: TUESDAY,
        });
      }
      const inDay = (tradingDayId: string) =>
        prisma.cashMovement.count({ where: { tradingDayId } });
      expect([await inDay(monday), await inDay(tuesday)]).toEqual([1, 0]);

      // A repeat gets the entry of its first try, whichever day is open now.
      expect(await days.recordCashMovement(lostReply)).toEqual(stored);
      expect([await inDay(monday), await inDay(tuesday)]).toEqual([1, 0]);

      await days.recordCashMovement({ ...entries[0]!, businessDate: TUESDAY });
      // A page from before the field sends no day.
      await days.recordCashMovement(entries[1]!);
      expect([await inDay(monday), await inDay(tuesday)]).toEqual([1, 2]);
    });

    it('does not show an expected number for a day that is just being closed', async () => {
      const dayId = await openDay(MONDAY);
      await openingCount();
      let locked!: () => void;
      const isLocked = new Promise<void>((resolve) => {
        locked = resolve;
      });
      const closing = prisma.$transaction(async (transaction) => {
        await transaction.tradingDay.update({
          where: { id: dayId },
          data: {
            status: TradingDayStatus.CLOSED,
            closedAt: new Date(),
            closedByStaffMemberId: staffId,
          },
        });
        locked();
        await new Promise((resolve) => setTimeout(resolve, 500));
      });
      await isLocked;
      const [shown] = await Promise.allSettled([showExpected(), closing]);
      expect(shown).toMatchObject({
        status: 'rejected',
        reason: expect.any(ConflictException),
      });
      expect(
        await prisma.shownExpectedAmount.count({
          where: { tradingDayId: dayId },
        }),
      ).toBe(0);
    });

    it('can become pay while the day is closed and while it is open again', async () => {
      const dayId = await openDay(MONDAY);
      const first = await days.recordCashMovement(salary(30_000));
      const second = await days.recordCashMovement(salary(20_000));
      await close(FLOAT - 50_000);
      const confirm = (entryId: string) =>
        drawerSalaries.confirm(
          entryId,
          { clientGeneratedId: randomUUID() },
          adminId,
        );
      expect(await confirm(first.id)).toMatchObject({ amountCents: 30_000 });

      await reopen(dayId);
      expect(await confirm(second.id)).toMatchObject({ amountCents: 20_000 });
      // Pay is a record of its own: it changes nothing in the drawer.
      expect((await days.getClosingSummary()).expectedCashCents).toBe(
        FLOAT - 50_000,
      );
    });
  });
});
