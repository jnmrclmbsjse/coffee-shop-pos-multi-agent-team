import { randomUUID } from 'node:crypto';
import { ConflictException, ForbiddenException } from '@nestjs/common';
import { Role } from '@coffee-shop/shared';
import {
  DayType,
  LineDiscountKind,
  OrderStatus,
  PaymentMethod,
  ServiceType,
  TradingDayStatus,
} from '@prisma/client';
import type { AuthService } from '../auth/auth.service';
import { PrismaService } from '../prisma/prisma.service';
import { CashierSelectionService } from '../sales/cashier-selection.service';
import { RecipesService } from '../recipes/recipes.service';
import { SalesService } from '../sales/sales.service';
import type {
  CompleteOrderDto,
  CreateOrderDto,
  VoidOrderDto,
} from './orders.dto';
import {
  NO_OPEN_DAY_MESSAGE,
  ORDER_ALREADY_PAID_MESSAGE,
  ORDER_FROZEN_MESSAGE,
  OrdersService,
  STAFF_VOID_OPEN_DAY_ONLY_MESSAGE,
  VOID_REQUEST_ID_IN_USE_MESSAGE,
} from './orders.service';

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = testDatabaseUrl ? describe : describe.skip;

describeWithDatabase('Order capture against Postgres', () => {
  const locationId = randomUUID();
  const openerId = randomUUID();
  const tradingDayId = randomUUID();
  const categoryId = randomUUID();
  const productId = randomUUID();
  const variantId = randomUUID();
  const clientGeneratedId = randomUUID();
  const removedOrderClientGeneratedId = randomUUID();
  const replacementOrderClientGeneratedId = randomUUID();
  const decrementedOrderClientGeneratedId = randomUUID();
  const voidClientGeneratedId = randomUUID();
  const secondTillOrderClientGeneratedId = randomUUID();
  const simultaneousOrderClientGeneratedId = randomUUID();
  const earlierTradingDayId = randomUUID();
  const earlierOrderClientGeneratedId = randomUUID();
  const refusedStaffVoidClientGeneratedId = randomUUID();
  const adminVoidClientGeneratedId = randomUUID();
  const unvoidedOrderClientGeneratedId = randomUUID();
  let prisma: PrismaService;
  let service: OrdersService;

  const createInput: CreateOrderDto = {
    clientGeneratedId,
    deviceId: `orders-test-${clientGeneratedId}`,
    productVariantId: variantId,
    quantity: 1,
    discountKind: LineDiscountKind.SENIOR,
    preferences: [],
    preferenceNote: null,
    freeUpsizeCount: 1,
    customerName: null,
    serviceType: ServiceType.DINE_IN,
  };

  beforeAll(async () => {
    prisma = new PrismaService({
      datasources: { db: { url: testDatabaseUrl } },
    });
    await prisma.$connect();
    service = new OrdersService(
      prisma,
      new SalesService(
        prisma,
        {} as AuthService,
        new CashierSelectionService(prisma),
      ),
      new RecipesService(prisma),
    );

    await prisma.location.create({
      data: { id: locationId, name: `Orders test ${locationId}` },
    });
    await prisma.staffMember.create({
      data: {
        id: openerId,
        locationId,
        displayName: 'Orders Test Opener',
      },
    });
    await prisma.category.create({
      data: {
        id: categoryId,
        name: `Eligible ${categoryId}`,
        sortWeight: 999,
        freeUpsizeEligible: true,
      },
    });
    await prisma.product.create({
      data: {
        id: productId,
        sku: `ORDERS-${productId}`,
        name: 'Test Coffee',
        categoryId,
      },
    });
    await prisma.productVariant.create({
      data: {
        id: variantId,
        productId,
        name: 'Regular',
        priceCents: 15_000,
        sortWeight: 1,
      },
    });
  });

  afterAll(async () => {
    if (!prisma) return;
    const sales = await prisma.sale.findMany({
      where: {
        clientGeneratedId: {
          in: [
            clientGeneratedId,
            removedOrderClientGeneratedId,
            replacementOrderClientGeneratedId,
            decrementedOrderClientGeneratedId,
            voidClientGeneratedId,
            secondTillOrderClientGeneratedId,
            simultaneousOrderClientGeneratedId,
            earlierOrderClientGeneratedId,
            refusedStaffVoidClientGeneratedId,
            adminVoidClientGeneratedId,
            unvoidedOrderClientGeneratedId,
          ],
        },
      },
      select: { id: true },
    });
    const saleIds = sales.map(({ id }) => id);
    await prisma.salePayment.deleteMany({ where: { saleId: { in: saleIds } } });
    await prisma.saleLine.deleteMany({ where: { saleId: { in: saleIds } } });
    await prisma.sale.deleteMany({ where: { id: { in: saleIds } } });
    await prisma.productVariant.delete({ where: { id: variantId } });
    await prisma.product.delete({ where: { id: productId } });
    await prisma.category.delete({ where: { id: categoryId } });
    await prisma.tradingDay.deleteMany({
      where: { id: { in: [tradingDayId, earlierTradingDayId] } },
    });
    await prisma.staffMember.delete({ where: { id: openerId } });
    await prisma.location.delete({ where: { id: locationId } });
    await prisma.$disconnect();
  });

  it('rejects first-line capture when no business day is open', async () => {
    await expect(service.create(createInput)).rejects.toThrow(
      NO_OPEN_DAY_MESSAGE,
    );
    await expect(
      prisma.sale.findUnique({ where: { clientGeneratedId } }),
    ).resolves.toBeNull();

    await prisma.tradingDay.create({
      data: {
        id: tradingDayId,
        locationId,
        businessDate: new Date('2099-08-02T00:00:00.000Z'),
        status: TradingDayStatus.OPEN,
        dayType: DayType.NORMAL,
        openedAt: new Date('2099-08-02T00:00:00.000Z'),
        openingFloatCents: 5_000,
        openedByStaffMemberId: openerId,
      },
    });
  });

  it('creates on the first line, snapshots a NULL cashier, and replays unchanged', async () => {
    const first = await service.create(createInput);
    const replay = await service.create(createInput);

    expect(first).toEqual(
      expect.objectContaining({
        id: replay.id,
        dayOrderNumber: replay.dayOrderNumber,
        status: OrderStatus.PARKED,
        cashierStaffMemberId: null,
        cashierNameSnapshot: null,
        subtotalCents: 15_000,
        freeUpsizeCents: 3_000,
        discountCents: 2_400,
        totalCents: 9_600,
      }),
    );
    expect(replay.lines).toHaveLength(1);
    await expect(
      prisma.sale.count({ where: { tradingDayId } }),
    ).resolves.toBe(1);
  });

  it('lists and resumes the parked order for the open day', async () => {
    await expect(service.listParked()).resolves.toEqual([
      expect.objectContaining({ clientGeneratedId }),
    ]);
    await expect(service.get(clientGeneratedId)).resolves.toEqual(
      expect.objectContaining({ clientGeneratedId, customerName: null }),
    );
  });

  it('removes the final line and its parked order, then safely recreates it under the same client ID', async () => {
    const discardedOrder = await service.create({
      ...createInput,
      clientGeneratedId: removedOrderClientGeneratedId,
    });
    const discarded = await service.removeLine(
      removedOrderClientGeneratedId,
      discardedOrder.lines[0]!.id,
    );

    expect(discarded).toBeNull();
    await expect(
      prisma.sale.findUnique({
        where: { clientGeneratedId: removedOrderClientGeneratedId },
      }),
    ).resolves.toBeNull();
    await expect(service.listParked()).resolves.not.toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          clientGeneratedId: removedOrderClientGeneratedId,
        }),
      ]),
    );

    const replacementOrder = await service.create({
      ...createInput,
      clientGeneratedId: replacementOrderClientGeneratedId,
    });
    const recreated = await service.create({
      ...createInput,
      clientGeneratedId: removedOrderClientGeneratedId,
    });
    const replay = await service.create({
      ...createInput,
      clientGeneratedId: removedOrderClientGeneratedId,
    });

    expect(recreated.id).not.toBe(discardedOrder.id);
    expect(recreated.dayOrderNumber).toBe(replacementOrder.dayOrderNumber + 1);
    expect(replay).toEqual(
      expect.objectContaining({
        id: recreated.id,
        dayOrderNumber: recreated.dayOrderNumber,
      }),
    );
    await expect(
      prisma.sale.count({
        where: { clientGeneratedId: removedOrderClientGeneratedId },
      }),
    ).resolves.toBe(1);
  });

  it('decrements the final unit and discards the parked order', async () => {
    const order = await service.create({
      ...createInput,
      clientGeneratedId: decrementedOrderClientGeneratedId,
    });

    await expect(
      service.decrementLine(
        decrementedOrderClientGeneratedId,
        order.lines[0]!.id,
      ),
    ).resolves.toBeNull();
    await expect(
      prisma.sale.findUnique({
        where: { clientGeneratedId: decrementedOrderClientGeneratedId },
      }),
    ).resolves.toBeNull();
  });

  it('completes without a cashier, replays without another payment, and freezes mutations', async () => {
    const settlement: CompleteOrderDto = {
      payments: [
        { method: PaymentMethod.CASH, amountCents: 9_600 },
      ],
      cashReceivedCents: 10_000,
      cashTipCents: 100,
      changeOwedCents: 400,
    };
    const completed = await service.complete(clientGeneratedId, settlement);
    const replay = await service.complete(clientGeneratedId, settlement);

    expect(completed.status).toBe(OrderStatus.COMPLETED);
    expect(completed.cashierStaffMemberId).toBeNull();
    expect(replay.id).toBe(completed.id);
    expect(replay.completedAt).toEqual(completed.completedAt);
    await expect(
      prisma.salePayment.count({ where: { saleId: completed.id } }),
    ).resolves.toBe(1);
    await expect(
      service.update(clientGeneratedId, {
        serviceType: ServiceType.TAKE_OUT,
      }),
    ).rejects.toThrow(ORDER_FROZEN_MESSAGE);
    await expect(
      service.removeLine(clientGeneratedId, completed.lines[0]!.id),
    ).rejects.toThrow(ORDER_FROZEN_MESSAGE);
    await expect(
      service.decrementLine(clientGeneratedId, completed.lines[0]!.id),
    ).rejects.toThrow(ORDER_FROZEN_MESSAGE);
    await expect(
      prisma.saleLine.count({ where: { saleId: completed.id } }),
    ).resolves.toBe(1);
  });

  it('refuses a second payment that differs from the recorded one', async () => {
    await expect(
      service.complete(clientGeneratedId, {
        payments: [{ method: PaymentMethod.ONLINE, amountCents: 9_600 }],
        cashTipCents: 0,
        changeOwedCents: 0,
      }),
    ).rejects.toThrow(ORDER_ALREADY_PAID_MESSAGE);
    await expect(
      prisma.salePayment.findMany({
        where: { sale: { clientGeneratedId } },
        select: { method: true, amountCents: true },
      }),
    ).resolves.toEqual([{ method: PaymentMethod.CASH, amountCents: 9_600 }]);
  });

  it('refuses an identical payment from another till but replays the same attempt', async () => {
    const completionId = randomUUID();
    const orderId = secondTillOrderClientGeneratedId;
    const created = await service.create({ ...createInput, clientGeneratedId: orderId });
    const settlement: CompleteOrderDto = {
      payments: [
        { method: PaymentMethod.CASH, amountCents: created.totalCents },
      ],
      cashTipCents: 0,
      changeOwedCents: 0,
      completionId,
    };
    const completed = await service.complete(orderId, settlement);
    const replay = await service.complete(orderId, settlement);
    expect(replay.completedAt).toEqual(completed.completedAt);

    await expect(
      service.complete(orderId, { ...settlement, completionId: randomUUID() }),
    ).rejects.toThrow(ORDER_ALREADY_PAID_MESSAGE);
    // A page still open from before completion ids existed sends none.
    await expect(
      service.complete(orderId, { ...settlement, completionId: undefined }),
    ).rejects.toThrow(ORDER_ALREADY_PAID_MESSAGE);
    await expect(
      service.complete(orderId, { ...settlement, cashTipCents: 500 }),
    ).rejects.toThrow(ORDER_ALREADY_PAID_MESSAGE);
    await expect(
      prisma.salePayment.count({ where: { saleId: completed.id } }),
    ).resolves.toBe(1);
  });

  it('records one payment when several tills charge an order at once', async () => {
    const orderId = simultaneousOrderClientGeneratedId;
    const created = await service.create({ ...createInput, clientGeneratedId: orderId });
    const attempts = await Promise.allSettled(
      Array.from({ length: 4 }, () =>
        service.complete(orderId, {
          payments: [
            { method: PaymentMethod.CASH, amountCents: created.totalCents },
          ],
          cashTipCents: 0,
          changeOwedCents: 0,
          completionId: randomUUID(),
        }),
      ),
    );

    expect(attempts.filter(({ status }) => status === 'fulfilled')).toHaveLength(1);
    await expect(
      prisma.salePayment.count({ where: { saleId: created.id } }),
    ).resolves.toBe(1);
  });

  it('settles change through the narrow completed-row exception without changing the amount owed', async () => {
    const settled = await service.settleChange(clientGeneratedId);
    const replay = await service.settleChange(clientGeneratedId);

    expect(settled.changeOwedCents).toBe(400);
    expect(settled.changeSettledAt).not.toBeNull();
    expect(replay.changeSettledAt).toEqual(settled.changeSettledAt);
  });

  it('voids through a correcting row with negative payments and NULL cashier attribution', async () => {
    const input: VoidOrderDto = {
      clientGeneratedId: voidClientGeneratedId,
      deviceId: createInput.deviceId,
      voidReason: '  Incorrect item  ',
    };
    // The order belongs to the open day, so staff may void it.
    const correction = await service.void(clientGeneratedId, input, Role.STAFF);
    const replay = await service.void(clientGeneratedId, input, Role.STAFF);

    expect(correction).toEqual(
      expect.objectContaining({
        id: replay.id,
        correctsSaleId: expect.any(String),
        totalCents: -9_600,
        voidReason: 'Incorrect item',
        cashierStaffMemberId: null,
      }),
    );
    expect(correction.payments).toEqual([
      expect.objectContaining({ amountCents: -9_600 }),
    ]);
    await expect(
      service.void(
        clientGeneratedId,
        { ...input, clientGeneratedId: randomUUID() },
        Role.STAFF,
      ),
    ).rejects.toThrow(ConflictException);
  });

  it('refuses a staff void of an earlier day\'s order but lets an administrator void it onto the open day', async () => {
    await prisma.tradingDay.create({
      data: {
        id: earlierTradingDayId,
        locationId,
        businessDate: new Date('2099-08-01T00:00:00.000Z'),
        status: TradingDayStatus.CLOSED,
        dayType: DayType.NORMAL,
        openedAt: new Date('2099-08-01T00:00:00.000Z'),
        closedAt: new Date('2099-08-01T12:00:00.000Z'),
        openingFloatCents: 5_000,
        openedByStaffMemberId: openerId,
        closedByStaffMemberId: openerId,
      },
    });
    const earlier = await prisma.sale.create({
      data: {
        clientGeneratedId: earlierOrderClientGeneratedId,
        locationId,
        tradingDayId: earlierTradingDayId,
        dayOrderNumber: 1,
        status: OrderStatus.COMPLETED,
        serviceType: ServiceType.TAKE_OUT,
        subtotalCents: 15_000,
        taxCents: 0,
        totalCents: 15_000,
        completedAt: new Date('2099-08-01T03:00:00.000Z'),
        payments: {
          create: [{ method: PaymentMethod.CASH, amountCents: 15_000 }],
        },
      },
    });
    const voidInput = (id: string): VoidOrderDto => ({
      clientGeneratedId: id,
      deviceId: createInput.deviceId,
      voidReason: 'Charged twice',
    });

    await expect(
      service.void(
        earlierOrderClientGeneratedId,
        voidInput(refusedStaffVoidClientGeneratedId),
        Role.STAFF,
      ),
    ).rejects.toThrow(
      new ForbiddenException(STAFF_VOID_OPEN_DAY_ONLY_MESSAGE),
    );
    await expect(
      prisma.sale.count({ where: { correctsSaleId: earlier.id } }),
    ).resolves.toBe(0);

    const correction = await service.void(
      earlierOrderClientGeneratedId,
      voidInput(adminVoidClientGeneratedId),
      Role.ADMIN,
    );
    expect(correction).toEqual(
      expect.objectContaining({
        correctsSaleId: earlier.id,
        tradingDayId,
        totalCents: -15_000,
        voidReason: 'Charged twice',
      }),
    );

    // A replay of the admin's void is honoured even for staff, because the
    // replay is recognised before the open-day rule is applied.
    await expect(
      service.void(
        earlierOrderClientGeneratedId,
        voidInput(adminVoidClientGeneratedId),
        Role.STAFF,
      ),
    ).resolves.toEqual(expect.objectContaining({ id: correction.id }));
  });

  it('refuses a void request ID that already belongs to a record other than this order\'s void', async () => {
    const unvoided = await prisma.sale.create({
      data: {
        clientGeneratedId: unvoidedOrderClientGeneratedId,
        locationId,
        tradingDayId: earlierTradingDayId,
        dayOrderNumber: 2,
        status: OrderStatus.COMPLETED,
        serviceType: ServiceType.TAKE_OUT,
        subtotalCents: 15_000,
        taxCents: 0,
        totalCents: 15_000,
        completedAt: new Date('2099-08-01T04:00:00.000Z'),
        payments: {
          create: [{ method: PaymentMethod.CASH, amountCents: 15_000 }],
        },
      },
    });
    const voidUnvoided = (voidClientGeneratedId: string) =>
      service.void(
        unvoidedOrderClientGeneratedId,
        {
          clientGeneratedId: voidClientGeneratedId,
          deviceId: createInput.deviceId,
          voidReason: 'Wrong order',
        },
        Role.ADMIN,
      );
    const salesBefore = await prisma.sale.count();

    // (a) the original order's own ID
    await expect(voidUnvoided(unvoidedOrderClientGeneratedId)).rejects.toThrow(
      new ConflictException(VOID_REQUEST_ID_IN_USE_MESSAGE),
    );
    // (b) the ID of a void that corrects a different order
    await expect(voidUnvoided(adminVoidClientGeneratedId)).rejects.toThrow(
      new ConflictException(VOID_REQUEST_ID_IN_USE_MESSAGE),
    );

    await expect(
      prisma.sale.count({ where: { correctsSaleId: unvoided.id } }),
    ).resolves.toBe(0);
    await expect(prisma.sale.count()).resolves.toBe(salesBefore);
  });
});
