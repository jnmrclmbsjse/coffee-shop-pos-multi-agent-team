import { randomUUID } from 'node:crypto';
import { BadRequestException } from '@nestjs/common';
import { toStockParts, Role as SharedRole } from '@coffee-shop/shared';
import {
  LineDiscountKind,
  LinePreference,
  PaymentMethod,
  Role,
  ServiceType,
} from '@prisma/client';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import type { AuthService } from '../auth/auth.service';
import { PackagingReconciliationService } from '../inventory/packaging-reconciliation.service';
import { InventoryItemsService } from '../inventory/inventory-items.service';
import type { RestockService } from '../inventory/restock.service';
import { PrismaService } from '../prisma/prisma.service';
import { RecipesService } from '../recipes/recipes.service';
import { ReportingService } from '../reporting/reporting.service';
import { CashierSelectionService } from '../sales/cashier-selection.service';
import { SalesService } from '../sales/sales.service';
import { TradingDayService } from '../trading-day/trading-day.service';
import { UpdateOrderLineDto } from './orders.dto';
import { OrdersService } from './orders.service';

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = testDatabaseUrl ? describe : describe.skip;

const TODAY = '2097-04-02';
const TOMORROW = '2097-04-03';

describeWithDatabase('Coffee shots on an order, against Postgres', () => {
  const staffId = randomUUID();
  const userId = randomUUID();
  const categoryId = randomUUID();
  const stockCategoryId = randomUUID();
  const beansId = randomUUID();
  const powderId = randomUUID();
  let prisma: PrismaService;
  let orders: OrdersService;
  let items: InventoryItemsService;
  let reports: ReportingService;

  const openDay = (businessDate: string) =>
    prisma.tradingDay.create({
      data: {
        businessDate: new Date(businessDate),
        status: 'OPEN',
        openedByStaffMemberId: staffId,
        openingFloatCents: 0,
        openedAt: new Date(),
      },
    });
  const closeDays = () =>
    prisma.tradingDay.updateMany({
      where: { openedByStaffMemberId: staffId },
      data: { status: 'CLOSED' },
    });

  /** A drink with one size, whose recipe has 9 g of one item. */
  const addDrink = async (
    name: string,
    inventoryItemId: string,
    startsOn = TODAY,
    use: 'AMOUNT' | 'NOT_USED' = 'AMOUNT',
  ) => {
    const { id, variants } = await prisma.product.create({
      data: {
        sku: randomUUID(),
        name,
        categoryId,
        variants: { create: { name: '16oz', priceCents: 10_000, sortWeight: 1 } },
      },
      include: { variants: true },
    });
    const productVariantId = variants[0]!.id;
    await prisma.recipeSave.create({
      data: {
        clientGeneratedId: randomUUID(),
        productId: id,
        number: 1,
        startsOn: new Date(startsOn),
        savedByUserId: userId,
        versions: {
          create: {
            productVariantId,
            lines: {
              create: {
                inventoryItemId,
                use,
                ...(use === 'AMOUNT'
                  ? { amountParts: toStockParts(9), baseUnit: 'G' as const }
                  : {}),
              },
            },
          },
        },
      },
    });
    return productVariantId;
  };

  const line = (productVariantId: string) => ({
    productVariantId,
    quantity: 1,
    discountKind: LineDiscountKind.NONE,
    preferences: [] as LinePreference[],
    preferenceNote: null,
    freeUpsizeCount: 0,
  });
  const start = async (productVariantId: string) => {
    const clientGeneratedId = randomUUID();
    const order = await orders.create({
      ...line(productVariantId),
      clientGeneratedId,
      deviceId: 'shots',
      customerName: null,
      serviceType: ServiceType.DINE_IN,
    });
    return { id: clientGeneratedId, saleId: order.id, first: order.lines[0]! };
  };
  const pay = (id: string, amountCents: number) =>
    orders.complete(id, {
      payments: [{ method: PaymentMethod.ONLINE, amountCents }],
      cashTipCents: 0,
      changeOwedCents: 0,
    });
  const cancel = (id: string) =>
    orders.void(
      id,
      { clientGeneratedId: randomUUID(), deviceId: 'shots', voidReason: 'Mistake' },
      SharedRole.ADMIN,
    );
  const setShot = (grams: number | null) =>
    prisma.inventoryItem.update({
      where: { id: beansId },
      data: {
        baseUnit: 'G',
        shotParts: grams === null ? null : toStockParts(grams),
      },
    });

  beforeAll(async () => {
    prisma = new PrismaService({ datasources: { db: { url: testDatabaseUrl } } });
    await prisma.$connect();
    orders = new OrdersService(
      prisma,
      new SalesService(prisma, {} as AuthService, new CashierSelectionService(prisma)),
      new RecipesService(prisma),
    );
    items = new InventoryItemsService(prisma);
    const packaging = new PackagingReconciliationService(prisma);
    reports = new ReportingService(
      prisma,
      new TradingDayService(prisma, packaging),
      packaging,
      {} as RestockService,
    );
    await prisma.staffMember.create({
      data: { id: staffId, displayName: 'Maya' },
    });
    await prisma.user.create({
      data: {
        id: userId,
        username: `shots_${userId}`,
        displayName: 'Bruno',
        passwordHash: 'not used',
        role: Role.ADMIN,
      },
    });
    await prisma.category.create({
      data: { id: categoryId, name: `Shots ${categoryId}`, sortWeight: 999 },
    });
    await prisma.stockCategory.create({
      data: { id: stockCategoryId, name: `Shots ${stockCategoryId}`, sortWeight: 1 },
    });
    for (const [id, name] of [
      [beansId, 'Coffee beans'],
      [powderId, 'Matcha powder'],
    ] as const) {
      await prisma.inventoryItem.create({
        data: {
          id,
          sku: randomUUID(),
          name,
          categoryId: stockCategoryId,
          unit: 'bag',
          countMethod: 'LEVEL',
          baseUnit: 'G',
          fullSize: 1000,
          packName: 'bag',
          packSize: 1000,
        },
      });
    }
  });

  beforeEach(async () => {
    await setShot(4.5);
    await openDay(TODAY);
  });

  afterEach(async () => {
    const mine = { tradingDay: { openedByStaffMemberId: staffId } };
    await prisma.salePayment.deleteMany({ where: { sale: mine } });
    await prisma.saleLine.deleteMany({ where: { sale: mine } });
    await prisma.sale.deleteMany({ where: { ...mine, kind: 'VOID' } });
    await prisma.sale.deleteMany({ where: mine });
    await prisma.tradingDay.deleteMany({
      where: { openedByStaffMemberId: staffId },
    });
    const ofProduct = { product: { categoryId } };
    await prisma.recipeVersion.deleteMany({ where: { recipeSave: ofProduct } });
    await prisma.recipeSave.deleteMany({ where: ofProduct });
    await prisma.productVariant.deleteMany({ where: ofProduct });
    await prisma.product.deleteMany({ where: { categoryId } });
  });

  afterAll(async () => {
    await prisma.inventoryItem.deleteMany({ where: { categoryId: stockCategoryId } });
    await prisma.stockCategory.deleteMany({ where: { id: stockCategoryId } });
    await prisma.category.deleteMany({ where: { id: categoryId } });
    await prisma.user.deleteMany({ where: { id: userId } });
    await prisma.staffMember.deleteMany({ where: { id: staffId } });
    await prisma.$disconnect();
  });

  it('offers shots only for a drink with the beans in its recipe of that day', async () => {
    const latte = await addDrink('Latte', beansId);
    const matcha = await addDrink('Matcha', powderId);
    const later = await addDrink('Mocha', beansId, TOMORROW);
    const without = await addDrink('Milk', beansId, TODAY, 'NOT_USED');

    const { id, first } = await start(latte);
    expect(first).toMatchObject({ takesShots: true, shotChange: 0 });
    let order = await orders.addLine(id, line(matcha));
    order = await orders.addLine(id, line(later));
    order = await orders.addLine(id, line(without));
    expect(
      Object.fromEntries(
        order.lines.map((one) => [one.productNameSnapshot, one.takesShots]),
      ),
    ).toEqual({ Latte: true, Matcha: false, Mocha: false, Milk: false });

    await expect(
      orders.updateLine(
        id,
        order.lines.find((one) => one.productVariantId === matcha)!.id,
        { shotChange: 1 },
      ),
    ).rejects.toThrow(BadRequestException);
  });

  /** One more save of the drink. Each size gets the lines, in menu order. */
  const saveRecipe = async (
    productVariantId: string,
    number: number,
    startsOn: string,
    itemsOfSizes: { inventoryItemId: string; use: 'AMOUNT' | 'NOT_USED' }[],
  ) => {
    const { productId } = await prisma.productVariant.findUniqueOrThrow({
      where: { id: productVariantId },
    });
    const sizes = await prisma.productVariant.findMany({
      where: { productId },
      orderBy: { sortWeight: 'asc' },
    });
    await prisma.recipeSave.create({
      data: {
        clientGeneratedId: randomUUID(),
        productId,
        number,
        startsOn: new Date(startsOn),
        savedByUserId: userId,
        versions: {
          create: itemsOfSizes.map((used, index) => ({
            productVariantId: sizes[index]!.id,
            lines: {
              create: {
                ...used,
                ...(used.use === 'AMOUNT'
                  ? { amountParts: toStockParts(9), baseUnit: 'G' as const }
                  : {}),
              },
            },
          })),
        },
      },
    });
    return sizes.map(({ id }) => id);
  };

  it('looks at the size and at the newest recipe that had started', async () => {
    const beans = { inventoryItemId: beansId, use: 'AMOUNT' as const };
    const none = { inventoryItemId: beansId, use: 'NOT_USED' as const };
    const small = await addDrink('Latte', powderId, '2097-01-01');
    const { productId } = await prisma.productVariant.findUniqueOrThrow({
      where: { id: small },
    });
    await prisma.productVariant.create({
      data: { productId, name: '22oz', priceCents: 12_000, sortWeight: 2 },
    });
    await saveRecipe(small, 2, '2097-02-01', [none, none]);
    const [, large] = await saveRecipe(small, 3, '2097-03-01', [none, beans]);
    await saveRecipe(small, 4, TOMORROW, [beans, none]);

    const { id, first } = await start(small);
    expect(first.takesShots).toBe(false);
    const order = await orders.addLine(id, line(large!));
    expect(
      order.lines.find((one) => one.productVariantId === large)!.takesShots,
    ).toBe(true);
  });

  it('offers nothing for an item that is a cup of a drink', async () => {
    const latte = await addDrink('Latte', beansId);
    await prisma.productVariant.update({
      where: { id: latte },
      data: { cupInventoryItemId: beansId },
    });
    expect((await start(latte)).first.takesShots).toBe(false);
  });

  it('offers nothing while no item has a shot amount, and learns it with the next one', async () => {
    await setShot(null);
    const latte = await addDrink('Latte', beansId);
    const { id, first } = await start(latte);
    expect(first.takesShots).toBe(false);

    await setShot(4.5);
    const order = await orders.addLine(id, line(latte));
    expect(order.lines).toMatchObject([{ quantity: 2, takesShots: true }]);
  });

  it('saves a change without touching the price, and keeps the next plain drink apart', async () => {
    const latte = await addDrink('Latte', beansId);
    const { id, first } = await start(latte);
    let order = await orders.updateLine(id, first.id, { shotChange: 1 });
    expect(order.totalCents).toBe(10_000);

    order = await orders.addLine(id, line(latte));
    order = await orders.addLine(id, line(latte));
    expect(
      order.lines
        .map(({ quantity, shotChange }) => [shotChange, quantity])
        .sort(),
    ).toEqual([
      [0, 2],
      [1, 1],
    ]);
    // Another change of the line leaves the shots alone.
    order = await orders.updateLine(id, first.id, { quantity: 2 });
    expect(order.lines.find((one) => one.id === first.id)).toMatchObject({
      quantity: 2,
      shotChange: 1,
    });
  });

  it.each([-2, 3, 0.5, null, '1'])('refuses a change of %p', async (shotChange) => {
    const errors = await validate(
      plainToInstance(UpdateOrderLineDto, { shotChange }),
    );
    expect(errors.map(({ property }) => property)).toEqual(['shotChange']);
  });

  it('shows the shots in the order history, and counts them for the dates asked', async () => {
    const latte = await addDrink('Latte', beansId);
    const sell = async (shotChange: number, quantity = 1) => {
      const { id, saleId, first } = await start(latte);
      await orders.updateLine(id, first.id, { shotChange, quantity });
      await pay(id, 10_000 * quantity);
      return { id, saleId };
    };
    const { saleId } = await sell(1, 2);
    await sell(-1);
    await sell(2);
    await sell(0);
    const mistake = await sell(2);
    await cancel(mistake.id);

    expect((await reports.getOrderHistoryDetail(saleId)).lines).toMatchObject([
      { quantity: 2, shotChange: 1, servings: 1 },
    ]);
    const today = await reports.getReport(TODAY, TODAY);
    expect(today.shotChanges).toEqual([
      {
        productVariantId: latte,
        productName: 'Latte',
        size: '16oz',
        oneLess: 1,
        oneMore: 2,
        twoMore: 1,
        shots: 3,
      },
    ]);
    expect((await reports.getReport(TOMORROW, TOMORROW)).shotChanges).toEqual([]);
  });

  it('keeps a drink whose fewer and extra shots add up to nothing', async () => {
    const latte = await addDrink('Latte', beansId);
    for (const shotChange of [-1, 1]) {
      const { id, first } = await start(latte);
      await orders.updateLine(id, first.id, { shotChange });
      await pay(id, 10_000);
    }

    expect((await reports.getReport(TODAY, TODAY)).shotChanges).toMatchObject([
      { oneLess: 1, oneMore: 1, twoMore: 0, shots: 0 },
    ]);
  });

  it('takes a cancelled order off the day it was cancelled on', async () => {
    const latte = await addDrink('Latte', beansId);
    const { id, first } = await start(latte);
    await orders.updateLine(id, first.id, { shotChange: 2 });
    await pay(id, 10_000);
    await closeDays();
    await openDay(TOMORROW);
    expect((await cancel(id)).lines).toMatchObject([
      { quantity: -1, takesShots: true, shotChange: 2 },
    ]);

    const shots = async (from: string, to: string) =>
      (await reports.getReport(from, to)).shotChanges!.map((row) => row.shots);
    expect(await shots(TODAY, TODAY)).toEqual([2]);
    expect(await shots(TOMORROW, TOMORROW)).toEqual([-2]);
    expect(await shots(TODAY, TOMORROW)).toEqual([]);
  });

  it('has no report part before the owner enters a shot amount', async () => {
    await setShot(null);
    expect((await reports.getReport(TODAY, TODAY)).shotChanges).toBeNull();
  });

  describe('the shot amount of a stock item', () => {
    const problem = (work: Promise<unknown>) =>
      work.then(
        () => null,
        (error: BadRequestException) =>
          (error.getResponse() as { reason: string }).reason,
      );

    it('stays when a page does not send it, and goes with another unit', async () => {
      expect((await items.update(beansId, { name: 'Beans' })).shotParts).toBe(1080);
      expect((await items.update(beansId, { baseUnit: 'ML' as never })).shotParts).toBeNull();
      expect(
        (await items.update(beansId, { baseUnit: 'G' as never, shotParts: 480 })).shotParts,
      ).toBe(480);
      expect((await items.update(beansId, { shotParts: null })).shotParts).toBeNull();
    });

    it('is refused for a wrong number, and for an item in pieces', async () => {
      expect(await problem(items.update(beansId, { shotParts: 25 }))).toBe(
        'NOT_A_VALID_SHOT',
      );
      expect(await problem(items.update(beansId, { shotParts: 24_024 }))).toBe(
        'NOT_A_VALID_SHOT',
      );
      expect(
        await problem(
          items.update(beansId, { baseUnit: 'PIECE' as never, shotParts: 1080 }),
        ),
      ).toBe('SHOT_NEEDS_A_MEASURE');
    });

    it('is checked by the database too', async () => {
      const save = (data: object) =>
        prisma.inventoryItem.update({ where: { id: beansId }, data });
      await expect(save({ shotParts: 25 })).rejects.toThrow('shot_parts_check');
      await expect(save({ baseUnit: 'PIECE' })).rejects.toThrow('shot_parts_check');
      await expect(save({ baseUnit: null, fullSize: null, packSize: null, packName: null })).rejects.toThrow(
        'shot_parts_check',
      );
      const { first } = await start(await addDrink('Matcha', powderId));
      await expect(
        prisma.saleLine.update({ where: { id: first.id }, data: { shotChange: 1 } }),
      ).rejects.toThrow('shot_change_check');
    });
  });
});
