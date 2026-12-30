import { randomUUID } from 'node:crypto';
import { Role } from '@coffee-shop/shared';
import {
  DayType,
  LineDiscountKind,
  PaymentMethod,
  Prisma,
  TradingDayStatus,
} from '@prisma/client';
import type { AuthService } from '../auth/auth.service';
import { PrismaService } from '../prisma/prisma.service';
import { CashierSelectionService } from '../sales/cashier-selection.service';
import { RecipesService } from '../recipes/recipes.service';
import { SalesService } from '../sales/sales.service';
import type { AddOrderLineDto } from './orders.dto';
import { type OrderRecord, OrdersService } from './orders.service';

// Many steps in a row, on a database that can be busy.
jest.setTimeout(60_000);

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = testDatabaseUrl ? describe : describe.skip;

const { NONE, PWD, SENIOR } = LineDiscountKind;
/** 20% of this is 2,468.6, so each discounted cup rounds up on its own. */
const REGULAR = 12_343;
const LARGE = 15_502;
const COOKIE = 4_999;

/** Orders as they are stored, with the amounts worked out by hand. */
describeWithDatabase('Order totals and what may be sold', () => {
  const staffId = randomUUID();
  const drinksId = randomUUID();
  const snacksId = randomUUID();
  const drinkId = randomUUID();
  const snackId = randomUUID();
  const regularId = randomUUID();
  const largeId = randomUUID();
  const cookieId = randomUUID();
  const deviceId = `totals-${staffId}`;
  let prisma: PrismaService;
  let orders: OrdersService;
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
    await prisma.staffMember.create({
      data: { id: staffId, displayName: 'Totals Staff' },
    });
    await prisma.category.createMany({
      data: [
        {
          id: drinksId,
          name: `Totals drinks ${drinksId}`,
          sortWeight: 998,
          freeUpsizeEligible: true,
        },
        {
          id: snacksId,
          name: `Totals snacks ${snacksId}`,
          sortWeight: 999,
          freeUpsizeEligible: false,
        },
      ],
    });
    await prisma.product.createMany({
      data: [
        {
          id: drinkId,
          sku: `TOTALS-${drinkId}`,
          name: 'Totals Latte',
          categoryId: drinksId,
        },
        {
          id: snackId,
          sku: `TOTALS-${snackId}`,
          name: 'Totals Cookie',
          categoryId: snacksId,
        },
      ],
    });
    await prisma.productVariant.createMany({
      data: [
        {
          id: regularId,
          productId: drinkId,
          name: 'Regular',
          priceCents: REGULAR,
          sortWeight: 1,
        },
        {
          id: largeId,
          productId: drinkId,
          name: 'Large',
          priceCents: LARGE,
          sortWeight: 2,
        },
        {
          id: cookieId,
          productId: snackId,
          name: 'Piece',
          priceCents: COOKIE,
          sortWeight: 1,
        },
      ],
    });
  });

  beforeEach(() => openDay('2096-01-01'));

  afterEach(async () => {
    const inDays = { tradingDayId: { in: dayIds } };
    await prisma.salePayment.deleteMany({ where: { sale: inDays } });
    await prisma.saleLine.deleteMany({ where: { sale: inDays } });
    await prisma.sale.deleteMany({
      where: { ...inDays, correctsSaleId: { not: null } },
    });
    await prisma.sale.deleteMany({ where: inDays });
    await prisma.tradingDay.deleteMany({ where: { id: { in: dayIds } } });
    dayIds = [];
  });

  afterAll(async () => {
    if (!prisma) return;
    const products = { in: [drinkId, snackId] };
    await prisma.productVariant.deleteMany({ where: { productId: products } });
    await prisma.product.deleteMany({ where: { id: products } });
    await prisma.category.deleteMany({
      where: { id: { in: [drinksId, snacksId] } },
    });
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
        openingFloatCents: 0,
        openedByStaffMemberId: staffId,
      },
    });
    dayIds.push(day.id);
  }

  const line = (
    productVariantId: string,
    quantity = 1,
    discountKind: LineDiscountKind = NONE,
    freeUpsizeCount = 0,
  ): AddOrderLineDto => ({
    productVariantId,
    quantity,
    discountKind,
    freeUpsizeCount,
    preferences: [],
  });

  const start = (first: AddOrderLineDto): Promise<OrderRecord> =>
    orders.create({
      ...first,
      clientGeneratedId: randomUUID(),
      deviceId,
      serviceType: 'DINE_IN',
    });

  const pay = (order: OrderRecord, amountCents: number) =>
    orders.complete(order.clientGeneratedId, {
      payments: [{ method: PaymentMethod.CASH, amountCents }],
      cashTipCents: 0,
      changeOwedCents: 0,
    });

  const money = (order: OrderRecord | null) =>
    order && {
      subtotal: order.subtotalCents,
      discount: order.discountCents,
      freeUpsize: order.freeUpsizeCents,
      total: order.totalCents,
    };

  /** Size, quantity and amount due of each line, in a fixed order. */
  const lines = (order: OrderRecord) =>
    order.lines
      .map((row) => [
        row.variantNameSnapshot,
        row.discountKind,
        row.quantity,
        row.lineTotalCents,
      ])
      .sort((left, right) => String(left).localeCompare(String(right)));

  it('adds up every line, each rounded on its own', async () => {
    const { clientGeneratedId: id } = await start(line(regularId, 2));
    await orders.addLine(id, line(regularId, 1, SENIOR));
    await orders.addLine(id, line(regularId, 1, PWD));
    await orders.addLine(id, line(largeId, 2, SENIOR, 1));
    await orders.addLine(id, line(largeId, 1, PWD, 1));
    const order = await orders.addLine(id, line(cookieId, 3));

    expect(lines(order)).toEqual([
      ['Large', PWD, 1, 10_002],
      ['Large', SENIOR, 2, 22_403],
      ['Piece', NONE, 3, 14_997],
      ['Regular', NONE, 2, 24_686],
      ['Regular', PWD, 1, 9_874],
      ['Regular', SENIOR, 1, 9_874],
    ]);
    expect(money(order)).toEqual({
      subtotal: 110_875,
      discount: 2_469 + 2_469 + 5_601 + 2_500,
      freeUpsize: 6_000,
      total: 91_836,
    });
    await expect(pay(order, 91_835)).rejects.toThrow('must equal the amount due');
    expect((await pay(order, 91_836)).status).toBe('COMPLETED');
  });

  it('works out the amounts again after each edit of a line', async () => {
    const created = await start(line(largeId));
    const id = created.clientGeneratedId;
    const lineId = created.lines[0]!.id;
    await orders.addLine(id, line(cookieId));
    const edit = async (change: Parameters<OrdersService['updateLine']>[2]) =>
      money(await orders.updateLine(id, lineId, change));

    expect(await edit({ quantity: 3 })).toEqual({
      subtotal: 46_506 + COOKIE,
      discount: 0,
      freeUpsize: 0,
      total: 46_506 + COOKIE,
    });
    expect(await edit({ discountKind: PWD })).toEqual({
      subtotal: 46_506 + COOKIE,
      discount: 9_301,
      freeUpsize: 0,
      total: 37_205 + COOKIE,
    });
    expect(await edit({ freeUpsizeCount: 2 })).toEqual({
      subtotal: 46_506 + COOKIE,
      discount: 8_101,
      freeUpsize: 6_000,
      total: 32_405 + COOKIE,
    });
    await expect(edit({ quantity: 1 })).rejects.toThrow('freeUpsizeCount');
    expect(await edit({ discountKind: NONE })).toEqual({
      subtotal: 46_506 + COOKIE,
      discount: 0,
      freeUpsize: 6_000,
      total: 40_506 + COOKIE,
    });
  });

  it('takes the discount and the free upsize away with a removed line', async () => {
    const { clientGeneratedId: id } = await start(line(regularId, 1, SENIOR));
    const both = await orders.addLine(id, line(largeId, 2, SENIOR, 1));
    const large = both.lines.find((row) => row.productVariantId === largeId)!;

    expect(money(await orders.removeLine(id, large.id))).toEqual({
      subtotal: REGULAR,
      discount: 2_469,
      freeUpsize: 0,
      total: 9_874,
    });
  });

  it('joins an added item only to a plain line of the same size', async () => {
    const created = await start(line(regularId));
    const id = created.clientGeneratedId;
    await orders.addLine(id, line(regularId, 3));
    expect(lines(await orders.addLine(id, line(largeId)))).toEqual([
      ['Large', NONE, 1, LARGE],
      ['Regular', NONE, 4, 4 * REGULAR],
    ]);

    await orders.updateLine(id, created.lines[0]!.id, { discountKind: SENIOR });
    expect(lines(await orders.addLine(id, line(regularId, 2)))).toEqual([
      ['Large', NONE, 1, LARGE],
      ['Regular', NONE, 2, 2 * REGULAR],
      ['Regular', SENIOR, 4, 39_498],
    ]);
  });

  it('gives a free upsize only in a category that allows it', async () => {
    const { clientGeneratedId: id } = await start(line(largeId, 1, NONE, 1));
    await expect(
      orders.addLine(id, line(cookieId, 2, NONE, 1)),
    ).rejects.toThrow('not eligible for a free upsize');
    expect(money(await orders.get(id))).toEqual({
      subtotal: LARGE,
      discount: 0,
      freeUpsize: 3_000,
      total: LARGE - 3_000,
    });
  });

  it('refuses to change a line through another order', async () => {
    const mine = await start(line(regularId));
    const other = await start(line(largeId));
    const mineId = mine.clientGeneratedId;
    const otherLineId = other.lines[0]!.id;

    for (const attempt of [
      () => orders.updateLine(mineId, otherLineId, { quantity: 5 }),
      () => orders.incrementLine(mineId, otherLineId),
      () => orders.decrementLine(mineId, otherLineId),
      () => orders.removeLine(mineId, otherLineId),
    ]) {
      await expect(attempt()).rejects.toThrow('Order line not found');
    }
    expect(lines(await orders.get(other.clientGeneratedId))).toEqual([
      ['Large', NONE, 1, LARGE],
    ]);
  });

  it('keeps the price an item was added for when the menu price changes', async () => {
    const created = await start(line(regularId));
    const id = created.clientGeneratedId;
    await prisma.productVariant.update({
      where: { id: regularId },
      data: { priceCents: 20_000 },
    });
    try {
      const more = await orders.incrementLine(id, created.lines[0]!.id);
      expect(more.totalCents).toBe(2 * REGULAR);
      expect((await start(line(regularId))).totalCents).toBe(20_000);
    } finally {
      await prisma.productVariant.update({
        where: { id: regularId },
        data: { priceCents: REGULAR },
      });
    }
  });

  it('numbers the orders of each day from one', async () => {
    const first = await start(line(regularId));
    const second = await start(line(regularId));
    expect([first.dayOrderNumber, second.dayOrderNumber]).toEqual([1, 2]);

    await prisma.sale.updateMany({
      where: { tradingDayId: { in: dayIds } },
      data: { status: 'COMPLETED' },
    });
    await prisma.tradingDay.updateMany({
      where: { id: { in: dayIds } },
      data: { status: TradingDayStatus.CLOSED, closedAt: new Date() },
    });
    await openDay('2096-01-02');
    expect((await start(line(regularId))).dayOrderNumber).toBe(1);
  });

  it('records a void as the exact opposite of every amount', async () => {
    const order = await start(line(largeId, 2, SENIOR, 1));
    await pay(order, 22_403);
    const reversal = await orders.void(
      order.clientGeneratedId,
      { clientGeneratedId: randomUUID(), deviceId, voidReason: 'Mistake' },
      Role.STAFF,
    );

    expect(money(reversal)).toEqual({
      subtotal: -31_004,
      discount: -5_601,
      freeUpsize: -3_000,
      total: -22_403,
    });
    expect(reversal.lines).toEqual([
      expect.objectContaining({
        quantity: -2,
        freeUpsizeCount: -1,
        lineGrossCents: -31_004,
        discountCents: -5_601,
        freeUpsizeCents: -3_000,
        lineTotalCents: -22_403,
      }),
    ]);
    expect(reversal.payments).toEqual([
      expect.objectContaining({ method: 'CASH', amountCents: -22_403 }),
    ]);
  });

  describe('an item that was on sale when the screen loaded', () => {
    const variant = (data: Prisma.ProductVariantUpdateInput) =>
      prisma.productVariant.update({ where: { id: regularId }, data });
    const product = (data: Prisma.ProductUpdateInput) =>
      prisma.product.update({ where: { id: drinkId }, data });

    afterEach(async () => {
      await variant({ active: true });
      await product({ active: true, available: true });
    });

    it.each([
      ['its size is taken off the menu', () => variant({ active: false })],
      ['its product is taken off the menu', () => product({ active: false })],
      ['its product is sold out', () => product({ available: false })],
    ])('is refused once %s', async (_reason, change) => {
      const order = await start(line(cookieId));
      await change();

      await expect(start(line(regularId))).rejects.toThrow(
        'Product size is not available for sale',
      );
      await expect(
        orders.addLine(order.clientGeneratedId, line(regularId)),
      ).rejects.toThrow('Product size is not available for sale');
      expect(lines(await orders.get(order.clientGeneratedId))).toEqual([
        ['Piece', NONE, 1, COOKIE],
      ]);
      expect(
        await prisma.sale.count({ where: { tradingDayId: { in: dayIds } } }),
      ).toBe(1);
    });

    it('leaves the other sizes of the product on sale', async () => {
      await variant({ active: false });
      expect((await start(line(largeId))).totalCents).toBe(LARGE);
    });
  });
});
