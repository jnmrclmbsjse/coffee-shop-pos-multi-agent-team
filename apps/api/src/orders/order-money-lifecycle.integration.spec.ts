import { randomUUID } from 'node:crypto';
import {
  calculateCashRefund,
  cents,
  Role,
  type OrderTip,
} from '@coffee-shop/shared';
import {
  CountMethod,
  DayType,
  LineDiscountKind,
  PaymentMethod,
  ServiceType,
  TradingDayStatus,
} from '@prisma/client';
import type { AuthService } from '../auth/auth.service';
import { PackagingReconciliationService } from '../inventory/packaging-reconciliation.service';
import type { RestockService } from '../inventory/restock.service';
import { PrismaService } from '../prisma/prisma.service';
import { ReportingService } from '../reporting/reporting.service';
import { CashierSelectionService } from '../sales/cashier-selection.service';
import { SalesService } from '../sales/sales.service';
import { TradingDayService } from '../trading-day/trading-day.service';
import type { CompleteOrderDto } from './orders.dto';
import {
  CHANGE_NEEDS_OPEN_DAY_MESSAGE,
  CHANGE_RETURNED_WITH_VOID_MESSAGE,
  NO_OPEN_DAY_MESSAGE,
  OrdersService,
} from './orders.service';

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = testDatabaseUrl ? describe : describe.skip;

const FLOAT = 100_000;
const PRICE = 15_000;

/**
 * One order's money, followed from payment to the closing record and the
 * reports. Each test starts with its own open day and an empty till.
 */
describeWithDatabase('Order money from payment to closing', () => {
  const staffId = randomUUID();
  const categoryId = randomUUID();
  const productId = randomUUID();
  const variantId = randomUUID();
  const stockCategoryId = randomUUID();
  const cupId = randomUUID();
  const deviceId = `money-${staffId}`;
  let prisma: PrismaService;
  let orders: OrdersService;
  let days: TradingDayService;
  let reports: ReportingService;
  let dayIds: string[] = [];

  beforeAll(async () => {
    prisma = new PrismaService({
      datasources: { db: { url: testDatabaseUrl } },
    });
    await prisma.$connect();
    orders = new OrdersService(
      prisma,
      new SalesService(
        prisma,
        {} as AuthService,
        new CashierSelectionService(prisma),
      ),
    );
    days = new TradingDayService(
      prisma,
      new PackagingReconciliationService(prisma),
    );
    reports = new ReportingService(
      prisma,
      days,
      new PackagingReconciliationService(prisma),
      {} as RestockService,
    );

    await prisma.staffMember.create({
      data: { id: staffId, displayName: 'Money Test Staff' },
    });
    await prisma.category.create({
      data: { id: categoryId, name: `Money ${categoryId}`, sortWeight: 999 },
    });
    await prisma.stockCategory.create({
      data: { id: stockCategoryId, name: 'Money', sortWeight: 999 },
    });
    await prisma.inventoryItem.create({
      data: {
        id: cupId,
        sku: `CUP-${cupId}`,
        name: 'Money Test Cup',
        categoryId: stockCategoryId,
        unit: 'piece',
        countMethod: CountMethod.QUANTITY,
      },
    });
    await prisma.product.create({
      data: {
        id: productId,
        sku: `MONEY-${productId}`,
        name: 'Shared Pitcher',
        categoryId,
        packagingServings: 3,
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
  });

  afterEach(async () => {
    const inDays = { tradingDayId: { in: dayIds } };
    await prisma.salePayment.deleteMany({ where: { sale: inDays } });
    await prisma.saleLine.deleteMany({ where: { sale: inDays } });
    await prisma.sale.deleteMany({
      where: { ...inDays, correctsSaleId: { not: null } },
    });
    await prisma.sale.deleteMany({ where: inDays });
    await prisma.dayClosingLine.deleteMany({ where: { dayClosing: inDays } });
    await prisma.dayClosing.deleteMany({ where: inDays });
    await prisma.cashCount.deleteMany({ where: inDays });
    await prisma.cashMovement.deleteMany({ where: inDays });
    await prisma.tradingDay.deleteMany({ where: { id: { in: dayIds } } });
    dayIds = [];
  });

  afterAll(async () => {
    if (!prisma) return;
    await prisma.productVariant.delete({ where: { id: variantId } });
    await prisma.product.delete({ where: { id: productId } });
    await prisma.inventoryItem.delete({ where: { id: cupId } });
    await prisma.stockCategory.delete({ where: { id: stockCategoryId } });
    await prisma.category.delete({ where: { id: categoryId } });
    await prisma.staffMember.delete({ where: { id: staffId } });
    await prisma.$disconnect();
  });

  async function openDay(businessDate: string): Promise<void> {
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
    dayIds.push(day.id);
  }

  async function takeOrder(quantity = 1): Promise<string> {
    const clientGeneratedId = randomUUID();
    await orders.create({
      clientGeneratedId,
      deviceId,
      productVariantId: variantId,
      quantity,
      discountKind: LineDiscountKind.NONE,
      preferences: [],
      preferenceNote: null,
      freeUpsizeCount: 0,
      customerName: null,
      serviceType: ServiceType.DINE_IN,
    });
    return clientGeneratedId;
  }

  const payment = (
    overrides: Partial<CompleteOrderDto> = {},
  ): CompleteOrderDto => ({
    payments: [{ method: PaymentMethod.CASH, amountCents: PRICE }],
    cashReceivedCents: 20_000,
    cashTipCents: 0,
    changeOwedCents: 0,
    completionId: randomUUID(),
    ...overrides,
  });

  async function paidOrder(
    overrides: Partial<CompleteOrderDto> = {},
  ): Promise<string> {
    const id = await takeOrder();
    await orders.complete(id, payment(overrides));
    return id;
  }

  const voidOrder = (id: string, role = Role.STAFF) =>
    orders.void(
      id,
      { clientGeneratedId: randomUUID(), deviceId, voidReason: 'Mistake' },
      role,
    );

  const close = (actualCashCents: number) =>
    days.close({
      clientGeneratedId: randomUUID(),
      actualCashCents: cents(actualCashCents),
      closedByStaffMemberId: staffId,
      varianceReason: null,
    });

  const reportDay = async (date: string) =>
    (await reports.getReport(date, date)).dailyReconciliation[0]!;

  async function tipInHistory(clientGeneratedId: string) {
    const { id, tradingDayId } = await prisma.sale.findUniqueOrThrow({
      where: { clientGeneratedId },
    });
    const detail = await reports.getOrderHistoryDetail(id);
    const ledger = await reports.getStaffOrderLedger(tradingDayId!, {});
    const tip = ({ tipCents, tipReturnedCents }: OrderTip) => ({
      tipCents,
      tipReturnedCents,
    });
    return {
      detail: tip(detail),
      ledger: tip(ledger.orders.find((order) => order.id === id)!),
    };
  }

  it('returns the till, sales and product figures to zero when an order is voided', async () => {
    await openDay('2098-01-01');
    const id = await paidOrder();
    expect((await days.getClosingSummary()).expectedCashCents).toBe(
      FLOAT + PRICE,
    );

    await voidOrder(id);

    expect(await days.getClosingSummary()).toEqual(
      expect.objectContaining({
        cashSalesCents: 0,
        grossSalesCents: 0,
        outstandingChangeCents: 0,
        expectedCashCents: FLOAT,
      }),
    );
    const closing = await close(FLOAT);
    expect(closing.varianceCents).toBe(0);
    const report = await reports.getReport('2098-01-01', '2098-01-01');
    expect(report.dailyReconciliation[0]).toEqual(
      expect.objectContaining({ grossSalesCents: 0, varianceCents: 0 }),
    );
    expect(JSON.stringify(report)).not.toContain(productId);
  });

  it('does not expect owed change to stay in the drawer after a void', async () => {
    await openDay('2098-01-02');
    const id = await paidOrder({ changeOwedCents: 5_000 });
    expect((await days.getClosingSummary()).expectedCashCents).toBe(
      FLOAT + 20_000,
    );

    await voidOrder(id);

    expect(await days.getClosingSummary()).toEqual(
      expect.objectContaining({
        outstandingChangeCents: 0,
        cashOutCents: 0,
        expectedCashCents: FLOAT,
      }),
    );
    expect((await reportDay('2098-01-02')).expectedCashCents).toBe(FLOAT);
  });

  it('gives the cash tip back with the refund on the same day', async () => {
    await openDay('2098-03-01');
    const id = await paidOrder({ cashTipCents: 2_000 });
    expect((await days.getClosingSummary()).expectedCashCents).toBe(
      FLOAT + PRICE + 2_000,
    );

    const correction = await voidOrder(id);

    expect(correction.cashTipCents).toBe(-2_000);
    expect(await days.getClosingSummary()).toEqual(
      expect.objectContaining({ cashTipsCents: 0, expectedCashCents: FLOAT }),
    );
    expect((await close(FLOAT)).varianceCents).toBe(0);
    expect(await reportDay('2098-03-01')).toEqual(
      expect.objectContaining({
        tipsCents: 0,
        expectedCashCents: FLOAT,
        varianceCents: 0,
      }),
    );
    expect(await tipInHistory(id)).toEqual({
      detail: { tipCents: 2_000, tipReturnedCents: 2_000 },
      ledger: { tipCents: 2_000, tipReturnedCents: 2_000 },
    });
  });

  it('takes a tip returned on a later day out of that day and leaves the closed day alone', async () => {
    await openDay('2098-03-02');
    const id = await paidOrder({ cashTipCents: 2_000 });
    const closed = await close(FLOAT + PRICE + 2_000);
    const reportBefore = await reportDay('2098-03-02');

    await openDay('2098-03-03');
    await voidOrder(id, Role.ADMIN);

    expect(await days.getClosingSummary()).toEqual(
      expect.objectContaining({
        cashSalesCents: -PRICE,
        cashTipsCents: -2_000,
        expectedCashCents: FLOAT - PRICE - 2_000,
      }),
    );
    expect(await close(FLOAT - PRICE - 2_000)).toEqual(
      expect.objectContaining({ cashTipsCents: -2_000, varianceCents: 0 }),
    );
    expect(await reportDay('2098-03-03')).toEqual(
      expect.objectContaining({
        tipsCents: -2_000,
        expectedCashCents: FLOAT - PRICE - 2_000,
        varianceCents: 0,
      }),
    );
    expect(await reportDay('2098-03-02')).toEqual(reportBefore);
    expect(closed.cashTipsCents).toBe(2_000);
  });

  it('gives back the payment, the tip and the owed change together', async () => {
    await openDay('2098-03-04');
    const id = await paidOrder({ cashTipCents: 2_000, changeOwedCents: 5_000 });
    const { expectedCashCents } = await days.getClosingSummary();
    const refund = calculateCashRefund({
      cashPaymentCents: cents(PRICE),
      cashTipCents: cents(2_000),
      changeOwedCents: cents(5_000),
      changeSettled: false,
    });
    expect(refund.totalCents).toBe(PRICE + 2_000 + 5_000);

    await voidOrder(id);

    // The drawer goes down by exactly what the cashier is told to hand back.
    expect((await days.getClosingSummary()).expectedCashCents).toBe(
      expectedCashCents! - refund.totalCents,
    );

    // The same on a later day, where the owed change is recorded as cash out.
    const later = await paidOrder({
      cashTipCents: 2_000,
      changeOwedCents: 5_000,
    });
    await close(FLOAT + refund.totalCents);
    await openDay('2098-03-05');
    await voidOrder(later, Role.ADMIN);
    expect((await days.getClosingSummary()).expectedCashCents).toBe(
      FLOAT - refund.totalCents,
    );
  });

  it('gives back the cash tip of an order that was paid online', async () => {
    await openDay('2098-03-06');
    const id = await paidOrder({
      payments: [{ method: PaymentMethod.ONLINE, amountCents: PRICE }],
      cashReceivedCents: null,
      cashTipCents: 2_000,
    });

    await voidOrder(id);

    expect(await days.getClosingSummary()).toEqual(
      expect.objectContaining({
        onlineSalesCents: 0,
        cashTipsCents: 0,
        expectedCashCents: FLOAT,
      }),
    );
  });

  it('keeps the figures of a void recorded before tips were given back', async () => {
    await openDay('2098-03-07');
    const id = await paidOrder({ cashTipCents: 2_000 });
    const correction = await voidOrder(id);
    // What the earlier version stored: the tip stayed in the drawer.
    await prisma.sale.update({
      where: { id: correction.id },
      data: { cashTipCents: 0 },
    });

    expect(await days.getClosingSummary()).toEqual(
      expect.objectContaining({
        cashTipsCents: 2_000,
        expectedCashCents: FLOAT + 2_000,
      }),
    );
    expect((await reportDay('2098-03-07')).tipsCents).toBe(2_000);
    expect(await tipInHistory(id)).toEqual({
      detail: { tipCents: 2_000, tipReturnedCents: 0 },
      ledger: { tipCents: 2_000, tipReturnedCents: 0 },
    });
  });

  it('shows no returned tip on an order that is not void', async () => {
    await openDay('2098-03-08');
    const id = await paidOrder({ cashTipCents: 2_000 });
    expect((await tipInHistory(id)).ledger).toEqual({
      tipCents: 2_000,
      tipReturnedCents: null,
    });
  });

  it('leaves out owed change on orders voided before voids settled it', async () => {
    await openDay('2098-01-03');
    const id = await paidOrder({ changeOwedCents: 5_000 });
    await voidOrder(id);
    await prisma.sale.update({
      where: { clientGeneratedId: id },
      data: { changeSettledAt: null },
    });

    expect((await days.getClosingSummary()).expectedCashCents).toBe(FLOAT);
    expect((await reportDay('2098-01-03')).expectedCashCents).toBe(FLOAT);
  });

  it('takes change paid on a later day out of that day and leaves the closed day alone', async () => {
    await openDay('2098-01-04');
    const id = await paidOrder({ changeOwedCents: 5_000 });
    expect((await close(FLOAT + 20_000)).varianceCents).toBe(0);

    await openDay('2098-01-05');
    await Promise.all([orders.settleChange(id), orders.settleChange(id)]);

    expect(await days.getClosingSummary()).toEqual(
      expect.objectContaining({
        cashOutCents: 5_000,
        outstandingChangeCents: 0,
        expectedCashCents: FLOAT - 5_000,
      }),
    );
    expect((await days.getCashMovements()).movements).toEqual([
      expect.objectContaining({
        amountCents: 5_000,
        description: 'Owed change paid for order #1 from 2098-01-04',
      }),
    ]);
    expect((await close(FLOAT - 5_000)).varianceCents).toBe(0);
    expect(await reportDay('2098-01-04')).toEqual(
      expect.objectContaining({
        outstandingChangeCents: 5_000,
        varianceCents: 0,
      }),
    );
    expect((await reportDay('2098-01-05')).varianceCents).toBe(0);
  });

  it('refuses to hand over change that a void already returned', async () => {
    await openDay('2098-01-17');
    const id = await paidOrder({ changeOwedCents: 5_000 });
    await voidOrder(id);
    await expect(orders.settleChange(id)).rejects.toThrow(
      CHANGE_RETURNED_WITH_VOID_MESSAGE,
    );

    // Voided before voids settled the change, then tapped on a later day.
    await prisma.sale.update({
      where: { clientGeneratedId: id },
      data: { changeSettledAt: null },
    });
    await close(FLOAT);
    await openDay('2098-01-18');
    await expect(orders.settleChange(id)).rejects.toThrow(
      CHANGE_RETURNED_WITH_VOID_MESSAGE,
    );
    expect((await days.getClosingSummary()).expectedCashCents).toBe(FLOAT);
  });

  it('counts cups by the servings each line was sold with', async () => {
    await openDay('2098-01-19');
    await paidOrder();
    const id = await takeOrder();
    await prisma.product.update({
      where: { id: productId },
      data: { packagingServings: 1 },
    });
    try {
      await orders.addLine(id, {
        productVariantId: variantId,
        quantity: 1,
        discountKind: LineDiscountKind.SENIOR,
        preferences: [],
        freeUpsizeCount: 0,
      });
      await orders.complete(
        id,
        payment({
          payments: [{ method: PaymentMethod.CASH, amountCents: 27_000 }],
          cashReceivedCents: null,
        }),
      );
      await voidOrder(id);
    } finally {
      await prisma.product.update({
        where: { id: productId },
        data: { packagingServings: 3 },
      });
    }

    const { topProducts } = await reports.getReport('2098-01-19', '2098-01-19');
    expect(topProducts.find((row) => row.productId === productId)?.cupsSold).toBe(
      3,
    );
  });

  it('pays same-day change without recording cash out', async () => {
    await openDay('2098-01-06');
    const id = await paidOrder({ changeOwedCents: 5_000 });
    await orders.settleChange(id);

    expect(await days.getClosingSummary()).toEqual(
      expect.objectContaining({
        cashOutCents: 0,
        outstandingChangeCents: 0,
        expectedCashCents: FLOAT + PRICE,
      }),
    );
  });

  it('refuses to pay owed change while no day is open', async () => {
    await openDay('2098-01-07');
    const id = await paidOrder({ changeOwedCents: 5_000 });
    await close(FLOAT + 20_000);

    await expect(orders.settleChange(id)).rejects.toThrow(
      CHANGE_NEEDS_OPEN_DAY_MESSAGE,
    );
    expect(
      (await prisma.sale.findUniqueOrThrow({ where: { clientGeneratedId: id } }))
        .changeSettledAt,
    ).toBeNull();
  });

  it('refunds the sale and its owed change from the day an administrator voids it', async () => {
    await openDay('2098-01-08');
    const id = await paidOrder({ changeOwedCents: 5_000 });
    await close(FLOAT + 20_000);
    await openDay('2098-01-09');

    await voidOrder(id, Role.ADMIN);

    expect((await days.getClosingSummary()).expectedCashCents).toBe(
      FLOAT - 20_000,
    );
    expect((await reportDay('2098-01-08')).varianceCents).toBe(0);
  });

  it('leaves voided and parked orders out of the order count and the cups sold', async () => {
    await openDay('2098-01-10');
    const kept = await takeOrder(2);
    await orders.complete(
      kept,
      payment({
        payments: [{ method: PaymentMethod.CASH, amountCents: 2 * PRICE }],
        cashReceivedCents: null,
      }),
    );
    await takeOrder(5); // parked, so it counts nowhere
    const voided = await paidOrder();
    const correction = await voidOrder(voided);
    expect(correction.lines[0]!.packagingServingsSnapshot).toBe(3);

    const product = async () =>
      (await reports.getReport('2098-01-10', '2098-01-10')).topProducts.find(
        (row) => row.productId === productId,
      );
    expect(await product()).toEqual(
      expect.objectContaining({ quantitySold: 2, cupsSold: 6 }),
    );
    // A void stored before the servings were copied still nets out.
    await prisma.saleLine.updateMany({
      where: { saleId: correction.id },
      data: { packagingServingsSnapshot: 1 },
    });
    expect((await product())?.cupsSold).toBe(6);

    const { summary } = await reports.getDashboard();
    expect(summary).toEqual(
      expect.objectContaining({
        orderCount: 1,
        averageOrderValueCents: 2 * PRICE,
      }),
    );
  });

  it('refuses every change to an unpaid order once its day has closed', async () => {
    await openDay('2098-01-11');
    const id = await takeOrder();
    const lineId = (await orders.get(id)).lines[0]!.id;
    await close(FLOAT);

    const attempts: Array<() => Promise<unknown>> = [
      () => orders.complete(id, payment()),
      () => orders.update(id, { customerName: 'Late' }),
      () => orders.updateLine(id, lineId, { quantity: 2 }),
      () => orders.incrementLine(id, lineId),
      () => orders.decrementLine(id, lineId),
      () => orders.removeLine(id, lineId),
      () => voidOrder(id),
    ];
    for (const attempt of attempts.slice(0, -1)) {
      await expect(attempt()).rejects.toThrow(NO_OPEN_DAY_MESSAGE);
    }
    await expect(attempts.at(-1)!()).rejects.toThrow(
      'Only a completed order can be voided',
    );
    const stored = await orders.get(id);
    expect(stored).toEqual(
      expect.objectContaining({ status: 'PARKED', totalCents: PRICE }),
    );
    expect(stored.payments).toEqual([]);
  });

  it('counts a payment in the closing record or refuses it, never neither', async () => {
    for (let round = 0; round < 8; round += 1) {
      await openDay(`2098-02-${String(round + 1).padStart(2, '0')}`);
      const ids = [await takeOrder(), await takeOrder(), await takeOrder()];
      const [closing, ...payments] = await Promise.all([
        close(FLOAT),
        ...ids.map((id) =>
          orders.complete(id, payment()).then(
            () => true,
            () => false,
          ),
        ),
      ]);
      expect(closing.cashSalesCents).toBe(
        payments.filter(Boolean).length * PRICE,
      );
    }
  });

  it('waits for a payment in progress before it reads the closing figures', async () => {
    await openDay('2098-01-12');
    const id = await takeOrder();
    let closing: ReturnType<typeof close> | undefined;

    await prisma.$transaction(async (transaction) => {
      // The payment has started and holds its day, but has not committed.
      const inProgress = new OrdersService(
        {
          $transaction: (work: (tx: typeof transaction) => unknown) =>
            work(transaction),
        } as unknown as PrismaService,
        {} as SalesService,
      );
      await inProgress.complete(id, payment());
      closing = close(FLOAT + PRICE);
      await new Promise((resolve) => setTimeout(resolve, 300));
    });

    expect((await closing!).cashSalesCents).toBe(PRICE);
  });

  it('refuses a product that is hidden or marked sold out', async () => {
    await openDay('2098-01-13');
    const id = await takeOrder();
    for (const change of [
      { data: { available: false }, undo: { available: true } },
      { data: { active: false }, undo: { active: true } },
    ]) {
      await prisma.product.update({
        where: { id: productId },
        data: change.data,
      });
      try {
        await expect(takeOrder()).rejects.toThrow('not available for sale');
        await expect(
          orders.addLine(id, {
            productVariantId: variantId,
            quantity: 1,
            discountKind: LineDiscountKind.NONE,
            preferences: [],
            freeUpsizeCount: 0,
          }),
        ).rejects.toThrow('not available for sale');
      } finally {
        await prisma.product.update({
          where: { id: productId },
          data: change.undo,
        });
      }
    }
  });

  it('stores totals that match every line after each kind of edit', async () => {
    await openDay('2098-01-14');
    const id = await takeOrder(2);
    const discounted = await orders.addLine(id, {
      productVariantId: variantId,
      quantity: 1,
      discountKind: LineDiscountKind.SENIOR,
      preferences: [],
      freeUpsizeCount: 0,
    });
    expect(discounted.subtotalCents).toBe(3 * PRICE);
    expect(discounted.discountCents).toBe(3_000);
    expect(discounted.totalCents).toBe(3 * PRICE - 3_000);

    const plain = discounted.lines.find(
      ({ discountKind }) => discountKind === LineDiscountKind.NONE,
    )!;
    expect((await orders.incrementLine(id, plain.id)).totalCents).toBe(
      4 * PRICE - 3_000,
    );
    expect((await orders.decrementLine(id, plain.id))?.totalCents).toBe(
      3 * PRICE - 3_000,
    );
    expect((await orders.removeLine(id, plain.id))?.totalCents).toBe(
      PRICE - 3_000,
    );
  });

  it('keeps each day\'s cash to that day', async () => {
    await openDay('2098-01-15');
    await paidOrder({ cashTipCents: 700, changeOwedCents: 5_000 });
    await days.recordCashMovement({
      clientGeneratedId: randomUUID(),
      kind: 'CASH_IN',
      amountCents: 900,
      description: 'Extra coins',
    } as unknown as Parameters<TradingDayService['recordCashMovement']>[0]);
    await close(FLOAT + 20_000 + 700 + 900);

    await openDay('2098-01-16');
    expect(await days.getClosingSummary()).toEqual(
      expect.objectContaining({
        cashSalesCents: 0,
        cashTipsCents: 0,
        cashInCents: 0,
        outstandingChangeCents: 0,
        expectedCashCents: FLOAT,
      }),
    );
  });
});
