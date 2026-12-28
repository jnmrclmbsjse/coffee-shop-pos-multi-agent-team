import { randomUUID } from 'node:crypto';
import { CashMovementKind, cents, DayType, Role } from '@coffee-shop/shared';
import {
  LineDiscountKind,
  PaymentMethod,
  Prisma,
  TradingDayStatus,
} from '@prisma/client';
import type { AuthService } from '../auth/auth.service';
import { PackagingReconciliationService } from '../inventory/packaging-reconciliation.service';
import type { CompleteOrderDto } from '../orders/orders.dto';
import {
  CHANGE_NEEDS_OPEN_DAY_MESSAGE,
  OrdersService,
} from '../orders/orders.service';
import { PrismaService } from '../prisma/prisma.service';
import { shopDate } from '../reporting/reporting.service';
import { CashierSelectionService } from '../sales/cashier-selection.service';
import { SalesService } from '../sales/sales.service';
import { TradingDayService } from './trading-day.service';

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = testDatabaseUrl ? describe : describe.skip;

// Many saves in a row, on a database that can be busy.
jest.setTimeout(60_000);

const PRICE = 15_000;
const COFFEE = 12_000;
const CHANGE = 5_000;
/** A race can be won by luck, so the ones without a fixed loser run often. */
const ROUNDS = 8;

/** Two or more people press a button at the same moment. */
describeWithDatabase('Money actions at the same moment', () => {
  const staffId = randomUUID();
  const categoryId = randomUUID();
  const productId = randomUUID();
  const largeId = randomUUID();
  const coffeeId = randomUUID();
  const deviceId = `races-${staffId}`;
  let prisma: PrismaService;
  let orders: OrdersService;
  let days: TradingDayService;
  let round = 0;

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
    await prisma.staffMember.create({
      data: { id: staffId, displayName: 'Race Staff' },
    });
    await prisma.category.create({
      data: { id: categoryId, name: `Races ${categoryId}`, sortWeight: 999 },
    });
    await prisma.product.create({
      data: {
        id: productId,
        sku: `RACES-${productId}`,
        name: 'Race Coffee',
        categoryId,
        variants: {
          create: [
            { id: largeId, name: 'Large', priceCents: PRICE, sortWeight: 1 },
            { id: coffeeId, name: 'Regular', priceCents: COFFEE, sortWeight: 2 },
          ],
        },
      },
    });
  });

  afterEach(async () => {
    const mine = { tradingDay: { openedByStaffMemberId: staffId } };
    await prisma.salePayment.deleteMany({ where: { sale: mine } });
    await prisma.saleLine.deleteMany({ where: { sale: mine } });
    await prisma.sale.deleteMany({
      where: { ...mine, correctsSaleId: { not: null } },
    });
    await prisma.sale.deleteMany({ where: mine });
    await prisma.dayClosing.deleteMany({ where: mine });
    await prisma.cashCount.deleteMany({ where: mine });
    await prisma.cashMovement.deleteMany({
      where: { ...mine, amendsCashMovementId: { not: null } },
    });
    await prisma.cashMovement.deleteMany({ where: mine });
    await prisma.tradingDay.deleteMany({
      where: { openedByStaffMemberId: staffId },
    });
  });

  afterAll(async () => {
    if (!prisma) return;
    await prisma.productVariant.deleteMany({ where: { productId } });
    await prisma.product.delete({ where: { id: productId } });
    await prisma.category.delete({ where: { id: categoryId } });
    await prisma.staffMember.delete({ where: { id: staffId } });
    await prisma.$disconnect();
  });

  /** Each call takes the next date, so that several days fit in one test. */
  async function openDay(): Promise<void> {
    round += 1;
    await prisma.tradingDay.create({
      data: {
        businessDate: new Date(Date.UTC(2096, 5, round)),
        status: TradingDayStatus.OPEN,
        openedAt: new Date(),
        openingFloatCents: 0,
        openedByStaffMemberId: staffId,
      },
    });
  }

  const item = (productVariantId = largeId, quantity = 1) => ({
    productVariantId,
    quantity,
    discountKind: LineDiscountKind.NONE,
    freeUpsizeCount: 0,
    preferences: [],
  });

  const start = () =>
    orders.create({
      ...item(),
      clientGeneratedId: randomUUID(),
      deviceId,
      serviceType: 'DINE_IN',
    });

  const pay = (id: string, extra: Partial<CompleteOrderDto> = {}) =>
    orders.complete(id, {
      payments: [{ method: PaymentMethod.CASH, amountCents: PRICE }],
      cashTipCents: 0,
      changeOwedCents: 0,
      completionId: randomUUID(),
      ...extra,
    });

  const paidOrder = async (extra: Partial<CompleteOrderDto> = {}) =>
    pay((await start()).clientGeneratedId, extra);

  const voidOrder = (id: string, role = Role.STAFF) =>
    orders.void(
      id,
      { clientGeneratedId: randomUUID(), deviceId, voidReason: 'Mistake' },
      role,
    );

  const closeInput = (actualCashCents: number) => ({
    clientGeneratedId: randomUUID(),
    actualCashCents: cents(actualCashCents),
    closedByStaffMemberId: staffId,
  });

  const close = (actualCashCents: number) =>
    days.close(closeInput(actualCashCents));

  /** A paid order that still owes its customer change. */
  const orderOwingChange = () =>
    paidOrder({
      cashReceivedCents: PRICE + CHANGE,
      changeOwedCents: CHANGE,
    });

  const movement = (kind: CashMovementKind, amountCents: number) => ({
    clientGeneratedId: randomUUID(),
    kind,
    amountCents: cents(amountCents),
    description: 'Race',
  });

  /** The day service as one request sees it, inside its own transaction. */
  const daysWithin = (transaction: Prisma.TransactionClient) => {
    const client = new Proxy(transaction, {
      get: (target, key) =>
        key === '$transaction'
          ? (work: (inner: typeof transaction) => unknown) => work(transaction)
          : (Reflect.get(target, key) as unknown),
    }) as unknown as PrismaService;
    return new TradingDayService(
      client,
      new PackagingReconciliationService(client),
    );
  };

  /** Long enough for actions that just started to reach the lock they need. */
  const letOthersStart = () =>
    new Promise((resolve) => setTimeout(resolve, 300));

  /** Waits until another action is held up by a lock, for at most 3 seconds. */
  async function untilOneWaitsForALock(): Promise<void> {
    const giveUpAt = Date.now() + 3_000;
    while (Date.now() < giveUpAt) {
      const [{ waiting }] = await prisma.$queryRaw<[{ waiting: bigint }]>`
        SELECT count(*) AS waiting FROM pg_stat_activity
        WHERE datname = current_database() AND wait_event_type = 'Lock'`;
      if (waiting > 0n) return;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  }

  /** Starts the actions after the day is marked closed, before that is saved. */
  async function closeWhile(
    tradingDayId: string,
    actions: () => Promise<unknown>[],
  ): Promise<PromiseSettledResult<unknown>[]> {
    let results: Promise<PromiseSettledResult<unknown>[]> | undefined;
    await prisma.$transaction(async (transaction) => {
      await transaction.tradingDay.update({
        where: { id: tradingDayId },
        data: { status: TradingDayStatus.CLOSED, closedAt: new Date() },
      });
      results = Promise.allSettled(actions());
      await letOthersStart();
    });
    return results!;
  }

  /** True for each action that was accepted, in the order they were given. */
  const accepted = async (actions: Promise<unknown>[]) =>
    (await Promise.allSettled(actions)).map(
      ({ status }) => status === 'fulfilled',
    );

  const messages = (results: PromiseSettledResult<unknown>[]) =>
    results.flatMap((result) =>
      result.status === 'rejected' ? [(result.reason as Error).message] : [],
    );

  it('gives every new order its own number', async () => {
    await openDay();
    const created = await Promise.all(Array.from({ length: 6 }, start));
    expect(created.map((order) => order.dayOrderNumber).sort()).toEqual([
      1, 2, 3, 4, 5, 6,
    ]);
  });

  it('gives voids and new orders their own numbers too', async () => {
    await openDay();
    const paid = [await paidOrder(), await paidOrder(), await paidOrder()];
    const rows = await Promise.all([
      ...paid.map((order) => voidOrder(order.clientGeneratedId)),
      start(),
      start(),
      start(),
    ]);
    expect(rows.map((order) => order.dayOrderNumber).sort()).toEqual([
      4, 5, 6, 7, 8, 9,
    ]);
  });

  it('counts every tap on the same line', async () => {
    await openDay();
    const { clientGeneratedId: id, lines } = await start();
    await Promise.all(
      Array.from({ length: 6 }, () => orders.incrementLine(id, lines[0]!.id)),
    );
    const order = await orders.get(id);
    expect(order.lines.map((line) => line.quantity)).toEqual([7]);
    expect(order.totalCents).toBe(7 * PRICE);
  });

  it('adds up items that two tills add to one order', async () => {
    await openDay();
    const { clientGeneratedId: id } = await start();
    await Promise.all([
      orders.addLine(id, item(coffeeId, 2)),
      orders.addLine(id, item(coffeeId, 3)),
      orders.addLine(id, item(largeId, 1)),
    ]);
    const order = await orders.get(id);
    expect(order.lines.map((line) => line.quantity).sort()).toEqual([2, 5]);
    expect(order.totalCents).toBe(2 * PRICE + 5 * COFFEE);
  });

  it('never leaves a paid order with a total that differs from its payment', async () => {
    await openDay();
    for (let attempt = 0; attempt < ROUNDS; attempt += 1) {
      const { clientGeneratedId: id, lines } = await start();
      const [paid, edited] = await accepted([
        pay(id),
        orders.incrementLine(id, lines[0]!.id),
      ]);
      const order = await orders.get(id);
      // Whoever comes second is refused.
      expect([paid, edited]).toEqual(
        order.status === 'COMPLETED' ? [true, false] : [false, true],
      );
      expect(order.payments.map((payment) => payment.amountCents)).toEqual(
        paid ? [order.totalCents] : [],
      );
    }
  });

  it('refunds an order once when two people void it', async () => {
    await openDay();
    const { clientGeneratedId: id } = await paidOrder();
    const results = await Promise.allSettled([
      voidOrder(id),
      voidOrder(id),
      voidOrder(id),
    ]);

    expect(messages(results)).toEqual([
      'Order has already been voided',
      'Order has already been voided',
    ]);
    expect((await days.getClosingSummary()).cashSalesCents).toBe(0);
  });

  it('hands owed change over once when it is paid and voided on a later day', async () => {
    for (let attempt = 0; attempt < ROUNDS; attempt += 1) {
      await openDay();
      const { clientGeneratedId: id } = await orderOwingChange();
      await close(PRICE + CHANGE);
      await openDay();
      await accepted([orders.settleChange(id), voidOrder(id, Role.ADMIN)]);

      const summary = await days.getClosingSummary();
      expect(summary.cashOutCents).toBe(CHANGE);
      expect(summary.expectedCashCents).toBe(-PRICE - CHANGE);
      await close(0);
    }
  });

  it('hands owed change over once when two people press the button', async () => {
    await openDay();
    const { clientGeneratedId: id } = await orderOwingChange();
    await close(PRICE + CHANGE);
    await openDay();
    await Promise.all([
      orders.settleChange(id),
      orders.settleChange(id),
      orders.settleChange(id),
    ]);
    expect((await days.getClosingSummary()).cashOutCents).toBe(CHANGE);
  });

  it('takes nothing more for a day whose closing is in progress', async () => {
    await openDay();
    const paid = await paidOrder();
    const owing = await orderOwingChange();
    const entry = await days.recordCashMovement(
      movement(CashMovementKind.CASH_IN, 900),
    );
    const attempts = await closeWhile(entry.tradingDayId, () => [
      start(),
      voidOrder(paid.clientGeneratedId),
      orders.settleChange(owing.clientGeneratedId),
      days.recordCashMovement(movement(CashMovementKind.CASH_IN, 100)),
      days.amendCashMovement(entry.id, movement(CashMovementKind.CASH_IN, 700)),
    ]);

    expect(
      attempts.map((attempt) =>
        attempt.status === 'rejected'
          ? (attempt.reason as Error).message
          : 'accepted',
      ),
    ).toEqual([
      'No business day is open',
      'No business day is open',
      CHANGE_NEEDS_OPEN_DAY_MESSAGE,
      'No business day is open',
      'Cash movement belongs to a closed business day',
    ]);
    const mine = { tradingDayId: entry.tradingDayId };
    expect(await prisma.sale.count({ where: mine })).toBe(2);
    expect(await prisma.cashMovement.count({ where: mine })).toBe(1);
    expect(
      (await orders.get(owing.clientGeneratedId)).changeSettledAt,
    ).toBeNull();
  });

  it('opens one day when several people open it', async () => {
    const open = () =>
      days.open({
        businessDate: shopDate(new Date()),
        dayType: DayType.NORMAL,
        openingFloatCents: cents(1_000),
        openedByStaffMemberId: staffId,
      });
    const refusals = messages(
      await Promise.allSettled([open(), open(), open()]),
    );

    expect(refusals).toHaveLength(2);
    // It depends on how far the first one was when the others looked.
    expect([
      'A business day is already open',
      'A business day already exists for this business date',
    ]).toEqual(expect.arrayContaining(refusals));
    expect(
      await prisma.tradingDay.count({
        where: { openedByStaffMemberId: staffId },
      }),
    ).toBe(1);
  });

  it('closes a day once when several people close it', async () => {
    await openDay();
    await paidOrder();
    const results = await Promise.allSettled([
      close(PRICE),
      close(PRICE - 100),
      close(PRICE - 200),
    ]);

    const mine = { tradingDay: { openedByStaffMemberId: staffId } };
    const [closing, ...more] = await prisma.dayClosing.findMany({
      where: mine,
    });
    expect(more).toEqual([]);
    expect(await prisma.cashCount.count({ where: mine })).toBe(1);
    // Everyone gets that closing, or came after it and finds no open day.
    for (const result of results) {
      if (result.status === 'fulfilled') {
        expect(result.value).toEqual(
          expect.objectContaining({
            id: closing!.id,
            actualCashCents: closing!.actualCashCents,
          }),
        );
      } else {
        expect(messages([result])).toEqual(['No business day is open']);
      }
    }
    expect(results.map(({ status }) => status)).toContain('fulfilled');
  });

  it('answers a second closing with the one in progress', async () => {
    await openDay();
    await paidOrder();
    let first: Awaited<ReturnType<typeof close>> | undefined;
    let second: ReturnType<typeof close> | undefined;
    await prisma.$transaction(async (transaction) => {
      first = await daysWithin(transaction).close(closeInput(PRICE));
      second = close(PRICE - 100);
      await untilOneWaitsForALock();
    });

    expect(await second).toEqual(first);
    expect(first!.actualCashCents).toBe(PRICE);
  });

  it('counts a cash entry in the closing record or refuses it', async () => {
    for (let attempt = 0; attempt < ROUNDS; attempt += 1) {
      await openDay();
      const closing = close(0);
      const [cashIn, cashOut, expense] = await accepted([
        days.recordCashMovement(movement(CashMovementKind.CASH_IN, 900)),
        days.recordCashMovement(movement(CashMovementKind.CASH_OUT, 300)),
        days.recordCashMovement(movement(CashMovementKind.EXPENSE, 50)),
      ]);
      expect(await closing).toEqual(
        expect.objectContaining({
          cashInCents: cashIn ? 900 : 0,
          cashOutCents: cashOut ? 300 : 0,
          cashExpensesCents: expense ? 50 : 0,
        }),
      );
    }
  });

  it('waits for a cash entry in progress before it reads the closing figures', async () => {
    await openDay();
    const { tradingDayId, id } = await days.recordCashMovement(
      movement(CashMovementKind.CASH_IN, 900),
    );
    let closing: ReturnType<typeof close> | undefined;

    await prisma.$transaction(async (transaction) => {
      // A correction has started and holds its day, but has not committed.
      await daysWithin(transaction).amendCashMovement(
        id,
        movement(CashMovementKind.CASH_IN, 700),
      );
      closing = close(0);
      await letOthersStart();
    });

    expect(await closing).toEqual(
      expect.objectContaining({ tradingDayId, cashInCents: 700 }),
    );
  });
});
