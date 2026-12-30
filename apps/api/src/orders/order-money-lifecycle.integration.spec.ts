import { randomUUID } from 'node:crypto';
import { BadRequestException, ConflictException } from '@nestjs/common';
import {
  cents,
  DayType as SharedDayType,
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
import { RecipesService } from '../recipes/recipes.service';
import { SalesService } from '../sales/sales.service';
import { TradingDayService } from '../trading-day/trading-day.service';
import type { CompleteOrderDto } from './orders.dto';
import {
  CHANGE_NEEDS_OPEN_DAY_MESSAGE,
  CHANGE_RETURNED_WITH_VOID_MESSAGE,
  NO_OPEN_DAY_MESSAGE,
  ORDER_REMOVED_MESSAGE,
  OrdersService,
  ORDER_ALREADY_VOIDED_MESSAGE,
  PAID_ORDER_NOT_REMOVABLE_MESSAGE,
} from './orders.service';

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = testDatabaseUrl ? describe : describe.skip;

const FLOAT = 100_000;
const PRICE = 15_000;
// These tests repeat a race several times, which takes long on a busy machine.
const MANY_ROUNDS_TIMEOUT_MS = 30_000;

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
      new RecipesService(prisma),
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

  async function takeOrder(
    quantity = 1,
    clientGeneratedId: string = randomUUID(),
  ): Promise<string> {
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

  const removeOrder = (id: string, clientGeneratedId: string = randomUUID()) =>
    orders.removeParked(id, {
      clientGeneratedId,
      deviceId,
      voidReason: 'Customer left',
    });

  const close = (actualCashCents: number, expectedCashCents?: number) =>
    days.close({
      clientGeneratedId: randomUUID(),
      expectedCashCents:
        expectedCashCents === undefined ? undefined : cents(expectedCashCents),
      actualCashCents: cents(actualCashCents),
      closedByStaffMemberId: staffId,
      varianceReason: null,
    });

  /** The orders a refused closing asks staff to pay or remove. */
  const parkedRefusal = async (refusal: unknown): Promise<number[]> => {
    expect(refusal).toBeInstanceOf(ConflictException);
    const body = (refusal as ConflictException).getResponse() as {
      code: string;
      parkedOrders: Array<{ dayOrderNumber: number }>;
    };
    expect(body.code).toBe('PARKED_ORDERS');
    return body.parkedOrders.map(({ dayOrderNumber }) => dayOrderNumber);
  };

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
    const HAND_BACK = PRICE + 2_000 + 5_000;

    expect((await voidOrder(id)).cashBack!.totalCents).toBe(HAND_BACK);

    // The drawer goes down by exactly what the cashier is told to hand back.
    expect((await days.getClosingSummary()).expectedCashCents).toBe(
      expectedCashCents! - HAND_BACK,
    );

    // The same on a later day, where the owed change is recorded as cash out.
    const later = await paidOrder({
      cashTipCents: 2_000,
      changeOwedCents: 5_000,
    });
    await close(FLOAT + HAND_BACK);
    await openDay('2098-03-05');
    const correction = await voidOrder(later, Role.ADMIN);
    expect(correction.cashBack!.totalCents).toBe(HAND_BACK);
    expect((await days.getClosingSummary()).expectedCashCents).toBe(
      FLOAT - HAND_BACK,
    );
  });

  describe('the cash to hand back with a void', () => {
    const onlineOnly = {
      payments: [{ method: PaymentMethod.ONLINE, amountCents: 15_000 }],
      cashReceivedCents: null,
    };
    const split = {
      payments: [
        { method: PaymentMethod.CASH, amountCents: 10_000 },
        { method: PaymentMethod.ONLINE, amountCents: 5_000 },
      ],
      cashReceivedCents: 10_000,
    };

    /** The same amount for the void, a repeat, the till and the owner. */
    async function voidAndRead(id: string) {
      const input = {
        clientGeneratedId: randomUUID(),
        deviceId,
        voidReason: 'Mistake',
      };
      const { cashBack } = await orders.void(id, input, Role.STAFF);
      expect((await orders.void(id, input, Role.STAFF)).cashBack).toEqual(cashBack);
      expect(await cashBackInHistory(id)).toEqual([cashBack, cashBack]);
      return cashBack!;
    }

    async function cashBackInHistory(clientGeneratedId: string) {
      const { id, tradingDayId } = await prisma.sale.findUniqueOrThrow({
        where: { clientGeneratedId },
      });
      const ledger = await reports.getStaffOrderLedger(tradingDayId, {});
      return [
        ledger.orders.find((order) => order.id === id)!.cashBack,
        (await reports.getOrderHistoryDetail(id)).cashBack,
      ];
    }

    // Worked out by hand. The float is 100_000 and the order costs 15_000.
    it.each([
      // name, payment, drawer before the void, payment + tip + change = back
      ['Cash_WithoutChange', {}, 115_000, [15_000, 0, 0, 15_000]],
      ['Cash_WithChangeOwed', { changeOwedCents: 5_000 }, 120_000, [15_000, 0, 5_000, 20_000]],
      ['Cash_WithATip', { cashTipCents: 2_000 }, 117_000, [15_000, 2_000, 0, 17_000]],
      ['Cash_WithATipAndChangeOwed', { cashTipCents: 2_000, changeOwedCents: 5_000 }, 122_000, [15_000, 2_000, 5_000, 22_000]],
      ['Online_WithoutATip', onlineOnly, 100_000, [0, 0, 0, 0]],
      ['Online_WithACashTip', { ...onlineOnly, cashTipCents: 2_000 }, 102_000, [0, 2_000, 0, 2_000]],
      ['Split_WithACashTip', { ...split, cashTipCents: 2_000 }, 112_000, [10_000, 2_000, 0, 12_000]],
    ] as const)('%s_LeavesTheFloatInTheDrawer', async (_name, paid, drawer, back) => {
      await openDay('2098-04-01');
      const id = await paidOrder(paid as Partial<CompleteOrderDto>);
      expect((await days.getClosingSummary()).expectedCashCents).toBe(drawer);

      const cashBack = await voidAndRead(id);

      expect(cashBack).toEqual({
        cashPaymentCents: back[0],
        cashTipCents: back[1],
        owedChangeCents: back[2],
        totalCents: back[3],
      });
      expect(drawer - cashBack.totalCents!).toBe(100_000);
      expect((await days.getClosingSummary()).expectedCashCents).toBe(100_000);
      expect((await close(100_000)).varianceCents).toBe(0);
    });

    it('ChangePaidOutBefore_IsNotHandedBackAgain', async () => {
      await openDay('2098-04-02');
      const id = await paidOrder({ changeOwedCents: 5_000 });
      expect((await days.getClosingSummary()).expectedCashCents).toBe(120_000);
      await orders.settleChange(id);
      // The customer has the 5_000, so 115_000 is left.
      expect((await days.getClosingSummary()).expectedCashCents).toBe(115_000);

      expect(await voidAndRead(id)).toEqual({
        cashPaymentCents: 15_000,
        cashTipCents: 0,
        owedChangeCents: 0,
        totalCents: 15_000,
      });
      expect((await days.getClosingSummary()).expectedCashCents).toBe(100_000);
    });

    it('ChangePaidOutAtTheSameMoment_LeavesTheDrawerOnce', async () => {
      await openDay('2098-04-03');
      for (let round = 0; round < 10; round += 1) {
        const id = await paidOrder({ changeOwedCents: 5_000 });
        const [settled, voided] = await Promise.allSettled([
          orders.settleChange(id),
          voidOrder(id),
        ]);
        if (voided.status === 'rejected') throw voided.reason;
        const { cashBack } = voided.value;
        const paidOut = settled.status === 'fulfilled' ? 5_000 : 0;
        // 20_000 came in. All of it goes out again, the 5_000 only once.
        expect(cashBack!.owedChangeCents).toBe(5_000 - paidOut);
        expect(paidOut + cashBack!.totalCents!).toBe(20_000);
        expect(await cashBackInHistory(id)).toEqual([cashBack, cashBack]);
        expect((await days.getClosingSummary()).expectedCashCents).toBe(100_000);
      }
    }, MANY_ROUNDS_TIMEOUT_MS);

    it('OldVoid_WithoutTheStoredFigure_HasNoTotalWhenChangeWasOwed', async () => {
      await openDay('2098-04-04');
      const forget = async (id: string) => {
        const { id: correctionId } = await voidOrder(id);
        await prisma.sale.update({
          where: { id: correctionId },
          data: { changeReturnedCents: null },
        });
      };
      const owed = await paidOrder({ changeOwedCents: 5_000 });
      await forget(owed);
      const unknown = {
        cashPaymentCents: 15_000,
        cashTipCents: 0,
        owedChangeCents: null,
        totalCents: null,
      };
      expect(await cashBackInHistory(owed)).toEqual([unknown, unknown]);

      const plain = await paidOrder();
      await forget(plain);
      const known = { ...unknown, owedChangeCents: 0, totalCents: 15_000 };
      expect(await cashBackInHistory(plain)).toEqual([known, known]);
    });

    it('OrderThatIsNotVoidOrWasNeverPaid_HasNoCashBack', async () => {
      await openDay('2098-04-05');
      const paid = await paidOrder({ changeOwedCents: 5_000 });
      const removed = await takeOrder();
      await removeOrder(removed);
      expect(await cashBackInHistory(paid)).toEqual([null, null]);
      expect(await cashBackInHistory(removed)).toEqual([null, null]);
    });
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
    // Closing now refuses this, but days closed before the rule can hold one.
    await prisma.tradingDay.update({
      where: { id: dayIds[0]! },
      data: { status: TradingDayStatus.CLOSED, closedAt: new Date() },
    });

    const attempts: Array<() => Promise<unknown>> = [
      () => orders.complete(id, payment()),
      () => orders.update(id, { customerName: 'Late' }),
      () => orders.updateLine(id, lineId, { quantity: 2 }),
      () => orders.incrementLine(id, lineId),
      () => orders.decrementLine(id, lineId),
      () => orders.removeLine(id, lineId),
      () => removeOrder(id),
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

  it('closes only when every order is paid, however payments and closing overlap', async () => {
    for (let round = 0; round < 8; round += 1) {
      await openDay(`2098-02-${String(round + 1).padStart(2, '0')}`);
      const ids = [await takeOrder(), await takeOrder(), await takeOrder()];
      const [closing] = await Promise.allSettled([
        close(FLOAT),
        ...ids.map((id) => orders.complete(id, payment())),
      ]);
      if (closing.status === 'rejected') {
        expect(await parkedRefusal(closing.reason)).not.toEqual([]);
        expect(await orders.listParked()).toEqual([]);
        expect((await close(FLOAT)).cashSalesCents).toBe(3 * PRICE);
      } else {
        expect(closing.value.cashSalesCents).toBe(3 * PRICE);
      }
    }
  }, MANY_ROUNDS_TIMEOUT_MS);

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
        {} as RecipesService,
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

  it('removes an unpaid order and keeps it in the history with its reason', async () => {
    await openDay('2098-03-01');
    const id = await takeOrder(2);
    const removal = await removeOrder(id);
    expect(removal).toEqual(
      expect.objectContaining({
        kind: 'VOID',
        totalCents: 0,
        voidReason: 'Customer left',
        lines: [],
        payments: [],
      }),
    );

    expect(await orders.listParked()).toEqual([]);
    expect(await days.getClosingSummary()).toEqual(
      expect.objectContaining({ grossSalesCents: 0, expectedCashCents: FLOAT }),
    );
    const report = await reports.getReport('2098-03-01', '2098-03-01');
    expect(JSON.stringify(report)).not.toContain(productId);
    const { orders: ledger } = await reports.getStaffOrderLedger(dayIds[0]!, {});
    expect(ledger).toEqual([
      expect.objectContaining({
        clientGeneratedId: id,
        dayOrderNumber: 1,
        status: 'Void',
        paymentMethod: null,
        totalCents: 2 * PRICE,
        voidReason: 'Customer left',
        lines: [expect.objectContaining({ quantity: 2 })],
      }),
    ]);
  });

  it('refuses to pay, change or resume an order after it was removed', async () => {
    await openDay('2098-03-02');
    const id = await takeOrder();
    const lineId = (await orders.get(id)).lines[0]!.id;
    const requestId = randomUUID();
    const first = await removeOrder(id, requestId);
    expect((await removeOrder(id, requestId)).id).toBe(first.id);

    for (const attempt of [
      () => orders.complete(id, payment()),
      () => orders.update(id, { customerName: 'Late' }),
      () => orders.incrementLine(id, lineId),
      () => orders.removeLine(id, lineId),
      () => orders.get(id),
      () => removeOrder(id),
      // The first answer to this order got lost, so its till sends it again.
      () => takeOrder(1, id),
    ]) {
      await expect(attempt()).rejects.toThrow(ORDER_REMOVED_MESSAGE);
    }
    expect((await days.getClosingSummary()).grossSalesCents).toBe(0);
  });

  it('never removes an order that was paid', async () => {
    await openDay('2098-03-03');
    const id = await paidOrder();
    await expect(removeOrder(id)).rejects.toThrow(
      PAID_ORDER_NOT_REMOVABLE_MESSAGE,
    );
    expect((await days.getClosingSummary()).cashSalesCents).toBe(PRICE);

    // Its money already went back, so nobody may be told to void it again.
    await voidOrder(id);
    await expect(removeOrder(id)).rejects.toThrow(ORDER_ALREADY_VOIDED_MESSAGE);
  });

  it('gives every removal and new order its own number when tills act at once', async () => {
    await openDay('2098-03-20');
    for (let round = 0; round < 5; round += 1) {
      const parked = [await takeOrder(), await takeOrder(), await takeOrder()];
      const results = await Promise.allSettled([
        ...parked.map((id) => removeOrder(id)),
        takeOrder(),
      ]);
      expect(results.map((result) => result.status)).toEqual(
        results.map(() => 'fulfilled'),
      );
    }
    const numbers = (
      await prisma.sale.findMany({
        where: { tradingDayId: dayIds[0]! },
        orderBy: { dayOrderNumber: 'asc' },
      })
    ).map((order) => order.dayOrderNumber);
    expect(numbers).toEqual(numbers.map((_, index) => index + 1));
  }, MANY_ROUNDS_TIMEOUT_MS);

  it('says in the history who removed or voided an order, and when', async () => {
    await openDay('2098-03-21');
    const removed = await takeOrder();
    const voided = await paidOrder();
    const paid = await paidOrder();
    const removal = await removeOrder(removed);
    const correction = await voidOrder(voided);
    // The name the till stored, as when a cashier was selected on it.
    await prisma.sale.updateMany({
      where: { id: { in: [removal.id, correction.id] } },
      data: { cashierNameSnapshot: 'Money Test Staff' },
    });
    const expected = new Map([
      [
        removed,
        {
          voidedAt: removal.recordedAt.toISOString(),
          voidedByName: 'Money Test Staff',
          removedUnpaid: true,
        },
      ],
      [
        voided,
        {
          voidedAt: correction.recordedAt.toISOString(),
          voidedByName: 'Money Test Staff',
          removedUnpaid: false,
        },
      ],
      [paid, { voidedAt: null, voidedByName: null, removedUnpaid: false }],
    ]);

    const { orders: ledger } = await reports.getStaffOrderLedger(dayIds[0]!, {});
    const { items } = await reports.getOrderHistory({ pageSize: 50 });
    for (const [clientGeneratedId, record] of expected) {
      const card = ledger.find(
        (order) => order.clientGeneratedId === clientGeneratedId,
      )!;
      expect(card).toMatchObject(record);
      expect(await reports.getOrderHistoryDetail(card.id)).toMatchObject(record);
      expect(items.find((item) => item.id === card.id)).toMatchObject(record);
    }
  });

  it('either pays or removes an order when two tills act at once', async () => {
    await openDay('2098-03-04');
    let paid = 0;
    for (let round = 0; round < 8; round += 1) {
      const id = await takeOrder();
      const [payResult, removeResult] = await Promise.allSettled([
        orders.complete(id, payment()),
        removeOrder(id),
      ]);
      expect([payResult.status, removeResult.status].sort()).toEqual([
        'fulfilled',
        'rejected',
      ]);
      if (payResult.status === 'fulfilled') paid += 1;
    }
    expect((await days.getClosingSummary()).cashSalesCents).toBe(paid * PRICE);
    expect(await orders.listParked()).toEqual([]);
  }, MANY_ROUNDS_TIMEOUT_MS);

  it('refuses to close while orders are unpaid and says which ones', async () => {
    await openDay('2098-03-05');
    const paidLater = await takeOrder();
    await paidOrder();
    const removedLater = await takeOrder(2);
    await orders.update(removedLater, { customerName: 'Ana' });

    const refusal = await close(FLOAT + PRICE).catch((error: unknown) => error);
    expect(refusal).toBeInstanceOf(ConflictException);
    expect((refusal as ConflictException).getResponse()).toEqual({
      code: 'PARKED_ORDERS',
      message:
        'Pay or remove these unpaid orders before you close the day: #1 (Walk-in), #3 (Ana). Then open this page again.',
      parkedOrders: [
        expect.objectContaining({
          clientGeneratedId: paidLater,
          dayOrderNumber: 1,
          customerName: null,
          totalCents: PRICE,
        }),
        expect.objectContaining({
          clientGeneratedId: removedLater,
          dayOrderNumber: 3,
          customerName: 'Ana',
          totalCents: 2 * PRICE,
        }),
      ],
    });
    expect((await days.getCurrentOpenDay()).isOpen).toBe(true);
    expect(
      await prisma.cashCount.count({ where: { tradingDayId: dayIds[0]! } }),
    ).toBe(0);

    await orders.complete(paidLater, payment());
    await expect(close(FLOAT + 2 * PRICE)).rejects.toThrow('#3 (Ana)');
    await removeOrder(removedLater);
    expect((await close(FLOAT + 2 * PRICE)).varianceCents).toBe(0);
  });

  it('never closes a day around an order another till is parking', async () => {
    for (let round = 0; round < 8; round += 1) {
      await openDay(`2098-04-${String(round + 1).padStart(2, '0')}`);
      const [closing, parking] = await Promise.allSettled([
        close(FLOAT),
        takeOrder(),
      ]);
      expect([closing.status, parking.status].sort()).toEqual([
        'fulfilled',
        'rejected',
      ]);
      if (closing.status === 'rejected') {
        expect(await parkedRefusal(closing.reason)).toEqual([1]);
        await removeOrder((parking as PromiseFulfilledResult<string>).value);
        await close(FLOAT);
      } else {
        expect((parking as PromiseRejectedResult).reason.message).toBe(
          NO_OPEN_DAY_MESSAGE,
        );
      }
    }
  }, MANY_ROUNDS_TIMEOUT_MS);

  it('waits for an order being parked before it decides', async () => {
    await openDay('2098-03-06');
    let closing: Promise<unknown> | undefined;

    await prisma.$transaction(async (transaction) => {
      // The other till holds the day and has not committed its order yet.
      const inProgress = new OrdersService(
        {
          sale: transaction.sale,
          $transaction: (work: (tx: typeof transaction) => unknown) =>
            work(transaction),
        } as unknown as PrismaService,
        { activeCashier: async () => null } as unknown as SalesService,
        { takesShots: async () => false } as unknown as RecipesService,
      );
      await inProgress.create({
        clientGeneratedId: randomUUID(),
        deviceId,
        productVariantId: variantId,
        quantity: 1,
        discountKind: LineDiscountKind.NONE,
        preferences: [],
        freeUpsizeCount: 0,
        serviceType: ServiceType.DINE_IN,
      });
      closing = close(FLOAT).catch((error: unknown) => error);
      await new Promise((resolve) => setTimeout(resolve, 300));
    });

    expect(await parkedRefusal(await closing!)).toEqual([1]);
  });

  it('refuses to close on an expected figure that changed, and returns the new one', async () => {
    await openDay('2098-03-07');
    const seen = (await days.getClosingSummary()).expectedCashCents!;
    await paidOrder();

    const refusal = await close(FLOAT, seen).catch((error: unknown) => error);
    expect(refusal).toBeInstanceOf(ConflictException);
    expect((refusal as ConflictException).getResponse()).toEqual({
      code: 'EXPECTED_CASH_CHANGED',
      message:
        'Expected cash changed after you opened this screen. Check the new figure, then close again.',
      expectedCashCents: FLOAT + PRICE,
    });
    expect((await days.getCurrentOpenDay()).isOpen).toBe(true);

    const closing = await close(FLOAT + PRICE, FLOAT + PRICE);
    expect(closing.expectedCashCents).toBe(FLOAT + PRICE);
  });

  it('still closes for a till that does not send the figure it saw', async () => {
    await openDay('2098-03-08');
    await paidOrder();
    expect((await close(FLOAT)).varianceCents).toBe(-PRICE);
  });

  describe('the date a day opens for', () => {
    // Only the clock is fixed; the database driver still needs real timers.
    const at = (now: string) =>
      jest.useFakeTimers({
        now: new Date(now),
        doNotFake: [
          'hrtime',
          'nextTick',
          'performance',
          'queueMicrotask',
          'setImmediate',
          'clearImmediate',
          'setInterval',
          'clearInterval',
          'setTimeout',
          'clearTimeout',
        ],
      });
    afterEach(() => jest.useRealTimers());

    async function openThroughService(businessDate?: string): Promise<string> {
      const opened = await days.open({
        businessDate,
        dayType: SharedDayType.NORMAL,
        openingFloatCents: cents(FLOAT),
        openedByStaffMemberId: staffId,
      });
      dayIds.push((await days.findCurrentOpenDay())!.id);
      return opened.businessDate!;
    }

    it('is today in the shop time zone when none is given', async () => {
      // 00:30 on 2 May in Manila is still 1 May in UTC.
      at('2098-05-01T16:30:00.000Z');
      expect(await openThroughService()).toBe('2098-05-02');
    });

    it('is never in the future', async () => {
      at('2098-05-01T15:30:00.000Z'); // 23:30 on 1 May in Manila
      for (const future of ['2098-05-02', '2100-05-01']) {
        const refusal = await openThroughService(future).catch(
          (error: unknown) => error,
        );
        expect(refusal).toBeInstanceOf(BadRequestException);
        expect((refusal as BadRequestException).getResponse()).toEqual({
          code: 'BUSINESS_DATE_OUT_OF_RANGE',
          message:
            'Choose a business date from 24 Apr 2098 to today, 1 May 2098.',
          earliestDate: '2098-04-24',
          latestDate: '2098-05-01',
        });
      }
      expect(await days.findCurrentOpenDay()).toBeNull();
    });

    it('can be a day missed in the last week, and no earlier', async () => {
      at('2098-05-10T02:00:00.000Z');
      await expect(openThroughService('2098-05-02')).rejects.toThrow(
        'Choose a business date from 3 May 2098',
      );
      expect(await openThroughService('2098-05-03')).toBe('2098-05-03');
    });

    it('does not stop a day that ran past midnight from closing', async () => {
      at('2098-05-20T13:00:00.000Z');
      await openThroughService('2098-05-20');
      at('2098-05-20T18:00:00.000Z'); // 02:00 on 21 May in Manila
      await paidOrder();
      expect((await close(FLOAT + PRICE)).varianceCents).toBe(0);
      expect(await openThroughService()).toBe('2098-05-21');
    });
  });
});
