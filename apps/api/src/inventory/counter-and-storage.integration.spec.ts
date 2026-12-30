import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { MovementType, StockLevel } from '@coffee-shop/shared';
import type {
  MoneyCents,
  PackagingReconciliationRow,
  SubmitStockCountLineInput,
} from '@coffee-shop/shared';
import {
  CountMethod,
  DayType,
  LineDiscountKind,
  OrderStatus,
  SaleKind,
  ServiceType,
  TradingDayStatus,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import {
  TradingDayService,
  type OpenTradingDay,
} from '../trading-day/trading-day.service';
import type {
  CreateStockMovementDto,
  SubmitStockCountDto,
} from './inventory.dto';
import { ClosingSuggestionsService } from './closing-suggestions.service';
import { IngredientGuideService } from './ingredient-guide.service';
import { RecipesService } from '../recipes/recipes.service';
import { ExpectedAmountsService } from './expected-amounts.service';
import { PackagingReconciliationService } from './packaging-reconciliation.service';
import { RestockService } from './restock.service';
import { StockCountsService } from './stock-counts.service';
import { StockMovementsService } from './stock-movements.service';

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = testDatabaseUrl ? describe : describe.skip;

/** Whole pieces in storage, as the quarters that are saved. */
const pieces = (quantity: number) => quantity * 4;

describeWithDatabase('Counter and storage against Postgres', () => {
  const staffId = randomUUID();
  const categoryId = randomUUID();
  const productCategoryId = randomUUID();
  const productId = randomUUID();
  const variantId = randomUUID();
  const cupId = randomUUID();
  const lidId = randomUUID();
  const milkId = randomUUID();
  const extraIds = Array.from({ length: 57 }, () => randomUUID());
  let prisma: PrismaService;
  let counts: StockCountsService;
  let movements: StockMovementsService;
  let reconciliation: PackagingReconciliationService;
  let locationId: string;
  const locationIds: string[] = [];
  let openDay: OpenTradingDay | null;
  let orderNumber = 0;

  /** A time on 1 June 2098 plus `day` days. */
  const at = (day: number, time: string) => {
    const [hours, minutes] = time.split(':').map(Number);
    return new Date(Date.UTC(2098, 5, 1 + day, hours, minutes));
  };

  const startDay = async (day: number) => {
    openDay = {
      id: randomUUID(),
      locationId,
      businessDate: at(day, '00:00'),
      dayType: DayType.NORMAL,
      openingFloatCents: 0,
      openedAt: at(day, '07:00'),
      openedByStaffMember: { displayName: 'Maya' },
    };
    // One day can be open at a time.
    await prisma.tradingDay.updateMany({
      where: { locationId },
      data: { status: TradingDayStatus.CLOSED },
    });
    await prisma.tradingDay.create({
      data: {
        id: openDay.id,
        locationId,
        businessDate: openDay.businessDate,
        dayType: DayType.NORMAL,
        status: TradingDayStatus.OPEN,
        openingFloatCents: 0,
        openedAt: openDay.openedAt,
        openedByStaffMemberId: staffId,
      },
    });
    return openDay;
  };

  const countInput = (
    phase: 'open' | 'close',
    lines: SubmitStockCountLineInput[],
    correctsStockCountId?: string,
  ) =>
    ({
      clientGeneratedId: randomUUID(),
      phase,
      submittedByStaffMemberId: staffId,
      lines,
      correctsStockCountId,
    }) as SubmitStockCountDto;

  /** Saves a count through the service, then gives it the wanted time. */
  const countAt = async (
    time: Date,
    phase: 'open' | 'close',
    lines: SubmitStockCountLineInput[],
  ) => {
    const saved = await counts.submit(countInput(phase, lines));
    await prisma.stockCount.update({
      where: { id: saved.id },
      data: { recordedAt: time, cutOffAt: time },
    });
    return saved;
  };
  const cups = (quantity?: number, storage?: number) => [
    {
      inventoryItemId: cupId,
      quantity,
      storageQuarters: storage === undefined ? undefined : pieces(storage),
    },
  ];

  const moveAt = async (
    time: Date,
    type: MovementType,
    quantity: number,
    corrects?: string,
  ) => {
    const input = {
      clientGeneratedId: randomUUID(),
      inventoryItemId: cupId,
      type,
      quantity,
      recordedByStaffMemberId: staffId,
      reason: type === MovementType.WASTAGE ? 'Dropped' : 'Supplier',
    } as CreateStockMovementDto;
    const saved = corrects
      ? await movements.correct(corrects, input)
      : await movements.create(input);
    await prisma.stockMovement.update({
      where: { id: saved.id },
      data: { recordedAt: time },
    });
    return saved;
  };

  const saleAt = async (
    time: Date | null,
    quantity: number,
    voids?: string,
  ) => {
    const lineTotalCents = quantity * 10_000;
    const { id } = await prisma.sale.create({
      data: {
        clientGeneratedId: randomUUID(),
        tradingDayId: openDay!.id,
        locationId,
        cashierStaffMemberId: staffId,
        kind: voids ? SaleKind.VOID : SaleKind.PURCHASE,
        status: time === null ? OrderStatus.PARKED : OrderStatus.COMPLETED,
        completedAt: time,
        correctsSaleId: voids,
        dayOrderNumber: (orderNumber += 1),
        serviceType: ServiceType.DINE_IN,
        taxCents: 0,
        subtotalCents: lineTotalCents,
        totalCents: lineTotalCents,
        lines: {
          create: {
            productVariantId: variantId,
            productNameSnapshot: 'Latte',
            variantNameSnapshot: 'Regular',
            unitPriceCents: 10_000,
            quantity,
            lineGrossCents: lineTotalCents,
            discountKind: LineDiscountKind.NONE,
            freeUpsizeEligible: false,
            lineTotalCents,
          },
        },
      },
    });
    return id;
  };

  const cupRow = (rows: PackagingReconciliationRow[]) =>
    rows.find((row) => row.inventoryItemId === cupId)!;
  const cupFigures = async (day = openDay!) =>
    cupRow(await reconciliation.getForTradingDay(day));

  /** Saves a closing record, as Close Day does. */
  const closeAt = async (day: OpenTradingDay, time: Date) => {
    const row = await cupFigures(day);
    const cashCount = await prisma.cashCount.create({
      data: {
        tradingDayId: day.id,
        countedByStaffMemberId: staffId,
        countedAt: time,
        countedCents: 0,
      },
    });
    await prisma.dayClosing.create({
      data: {
        tradingDayId: day.id,
        cashCountId: cashCount.id,
        openingFloatCents: 0,
        cashSalesCents: 0,
        onlineSalesCents: 0,
        cashTipsCents: 0,
        cashInCents: 0,
        cashOutCents: 0,
        cashExpensesCents: 0,
        outstandingChangeCents: 0,
        expectedCashCents: 0,
        actualCashCents: 0,
        varianceCents: 0,
        closedByStaffMemberId: staffId,
        closedByNameSnapshot: 'Maya',
        closedAt: time,
        lines: {
          create: {
            inventoryItemId: cupId,
            itemNameSnapshot: 'Cup',
            expectedQty: row.expectedQty,
            actualQty: row.actualQty,
            varianceQty: row.varianceQty,
          },
        },
      },
    });
    await prisma.tradingDay.update({
      where: { id: day.id },
      data: { status: TradingDayStatus.CLOSED },
    });
    openDay = null;
  };
  const reopen = async (day: OpenTradingDay) => {
    await prisma.tradingDay.updateMany({
      where: { locationId },
      data: { status: TradingDayStatus.CLOSED },
    });
    await prisma.tradingDay.update({
      where: { id: day.id },
      data: { status: TradingDayStatus.OPEN },
    });
    openDay = day;
  };

  beforeAll(async () => {
    prisma = new PrismaService({
      datasources: { db: { url: testDatabaseUrl } },
    });
    await prisma.$connect();
    const tradingDay = {
      findCurrentOpenDay: () => Promise.resolve(openDay),
      toResponse: () => ({}),
    } as unknown as TradingDayService;
    counts = new StockCountsService(
      prisma,
      tradingDay,
      new ExpectedAmountsService(
        prisma,
        tradingDay,
        new PackagingReconciliationService(prisma),
      ),
      new ClosingSuggestionsService(
        prisma,
        tradingDay,
        new IngredientGuideService(prisma, new RecipesService(prisma)),
      ),
    );
    movements = new StockMovementsService(prisma, tradingDay);
    reconciliation = new PackagingReconciliationService(prisma);

    await prisma.staffMember.create({
      data: { id: staffId, displayName: 'Maya', isActive: true },
    });
    await prisma.stockCategory.create({
      data: { id: categoryId, name: `Places ${categoryId}`, sortWeight: 1 },
    });
    const item = (id: string, name: string, countMethod: CountMethod) => ({
      id,
      sku: `TEST-${id}`,
      name,
      categoryId,
      unit: 'pcs',
      countMethod,
      critical: true,
      reconciled: countMethod === CountMethod.QUANTITY,
    });
    await prisma.inventoryItem.createMany({
      data: [
        item(cupId, 'Cup', CountMethod.QUANTITY),
        item(lidId, 'Lid', CountMethod.QUANTITY),
        item(milkId, 'Milk', CountMethod.LEVEL),
        ...extraIds.map((id, index) =>
          item(id, `Extra ${index}`, CountMethod.QUANTITY),
        ),
      ],
    });
    await prisma.category.create({
      data: {
        id: productCategoryId,
        name: `Places ${productCategoryId}`,
        sortWeight: 999,
      },
    });
    await prisma.product.create({
      data: {
        id: productId,
        sku: `PLACES-${productId}`,
        name: 'Latte',
        categoryId: productCategoryId,
      },
    });
    await prisma.productVariant.create({
      data: {
        id: variantId,
        productId,
        name: 'Regular',
        priceCents: 10_000,
        sortWeight: 1,
        cupInventoryItemId: cupId,
      },
    });
  });

  beforeEach(async () => {
    locationId = randomUUID();
    locationIds.push(locationId);
    await prisma.location.create({
      data: { id: locationId, name: `Places ${locationId}` },
    });
  });

  afterAll(async () => {
    const here = { locationId: { in: locationIds } };
    const inDays = { tradingDay: here };
    await prisma.saleLine.deleteMany({ where: { sale: inDays } });
    await prisma.sale.deleteMany({
      where: { ...inDays, correctsSaleId: { not: null } },
    });
    await prisma.sale.deleteMany({ where: inDays });
    await prisma.dayClosingLine.deleteMany({ where: { dayClosing: inDays } });
    await prisma.dayClosing.deleteMany({ where: inDays });
    await prisma.cashCount.deleteMany({ where: inDays });
    for (const newest of await prisma.stockMovement.findMany({
      where: { ...here, correctsStockMovementId: { not: null } },
      orderBy: { recordedAt: 'desc' },
    })) {
      await prisma.stockMovement.delete({ where: { id: newest.id } });
    }
    await prisma.stockMovement.deleteMany({ where: here });
    await prisma.stockCountLine.deleteMany({ where: { stockCount: here } });
    for (;;) {
      const { count } = await prisma.stockCount.deleteMany({
        where: { ...here, corrections: { none: {} } },
      });
      if (count === 0) break;
    }
    await prisma.tradingDay.deleteMany({ where: here });
    await prisma.productVariant.deleteMany({ where: { productId } });
    await prisma.product.delete({ where: { id: productId } });
    await prisma.category.delete({ where: { id: productCategoryId } });
    await prisma.inventoryItem.deleteMany({ where: { categoryId } });
    await prisma.stockCategory.delete({ where: { id: categoryId } });
    await prisma.staffMember.delete({ where: { id: staffId } });
    await prisma.location.deleteMany({ where: { id: { in: locationIds } } });
    await prisma.$disconnect();
  });

  describe('saving a count', () => {
    it('keeps the counter, the storage and their total', async () => {
      await startDay(0);
      const saved = await counts.submit(
        countInput('close', [
          ...cups(35, 50),
          { inventoryItemId: milkId, level: StockLevel.HALF, storageQuarters: 11 },
        ]),
      );

      expect(saved.lines).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            inventoryItemId: cupId,
            quantity: 35,
            storageQuarters: 200,
            totalQuantity: 85,
          }),
          // No item sizes yet, so half a pack and 2¾ packs have no total.
          expect.objectContaining({
            inventoryItemId: milkId,
            level: StockLevel.HALF,
            storageQuarters: 11,
            totalQuantity: null,
          }),
        ]),
      );
      expect((await counts.closingSheet()).submittedCount?.lines).toEqual(
        saved.lines,
      );
    });

    it('accepts only one of the two places, and never makes it a total', async () => {
      await startDay(0);
      const saved = await counts.submit(
        countInput('close', [
          ...cups(undefined, 50),
          { inventoryItemId: lidId, quantity: 20 },
        ]),
      );

      expect(
        Object.fromEntries(
          saved.lines.map((line) => [line.inventoryItemId, line]),
        ),
      ).toMatchObject({
        [cupId]: { quantity: null, storageQuarters: 200, totalQuantity: null },
        [lidId]: { quantity: 20, storageQuarters: null, totalQuantity: null },
      });
    });

    it('counts zero in storage as counted', async () => {
      await startDay(0);
      const saved = await counts.submit(countInput('close', cups(20, 0)));
      expect(saved.lines[0]).toMatchObject({
        storageQuarters: 0,
        totalQuantity: 20,
      });
    });

    it.each([
      ['less than zero', { inventoryItemId: cupId, quantity: 1, storageQuarters: -4 }],
      ['part of a piece', { inventoryItemId: cupId, quantity: 1, storageQuarters: 2 }],
      ['nothing at all', { inventoryItemId: cupId }],
    ])('refuses a storage amount of %s', async (_label, line) => {
      await startDay(0);
      await expect(
        counts.submit(countInput('close', [line])),
      ).rejects.toMatchObject({ status: 400 });
    });

    it.each([
      ['a negative storage amount', { quantity: 1, storageQuarters: -4 }],
      ['part of a counted piece', { quantity: 1, storageQuarters: 2 }],
      ['a line with no answer', {}],
      ['a number and a level', { quantity: 1, level: StockLevel.HALF }],
    ])('is refused by the database itself for %s', async (_label, values) => {
      await startDay(0);
      const { id } = await counts.submit(countInput('close', cups(1, 1)));
      await expect(
        prisma.stockCountLine.create({
          data: { stockCountId: id, inventoryItemId: lidId, ...values } as never,
        }),
      ).rejects.toThrow(/stock_count_lines_(storage_quarters|value)_check/);
    });

    it('answers a late retry with the first count and its first time', async () => {
      await startDay(0);
      const input = countInput('close', cups(20, 0));
      const first = await counts.submit(input);
      const retry = await counts.submit(input);

      expect(retry).toEqual(first);
      expect(retry.cutOffAt).toBe(first.cutOffAt);
    });

    it.each([
      ['another storage amount', cups(20, 1)],
      ['no storage amount', cups(20)],
    ])('refuses a retry with %s', async (_label, lines) => {
      await startDay(0);
      const input = countInput('close', cups(20, 0));
      await counts.submit(input);

      await expect(counts.submit({ ...input, lines } as never)).rejects.toMatchObject({
        status: 409,
        response: { reason: 'ALREADY_SAVED_DIFFERENTLY' },
      });
    });

    it('offers the newest storage answer, also from an earlier day', async () => {
      await startDay(0);
      await countAt(at(0, '20:00'), 'close', cups(20, 100));
      await startDay(1);
      await countAt(at(1, '08:00'), 'open', cups(18));

      const sheet = await counts.closingSheet();
      expect(sheet.items.find(({ id }) => id === cupId)).toMatchObject({
        lastStorageQuarters: 400,
        lastStorageDate: at(0, '20:00').toISOString().slice(0, 10),
      });
      expect(sheet.items.find(({ id }) => id === lidId)).toMatchObject({
        lastStorageQuarters: null,
        lastStorageDate: null,
      });
    });
  });

  describe('correcting a count', () => {
    it('changes one item and keeps both places of the other 59', async () => {
      await startDay(0);
      const itemIds = [cupId, lidId, milkId, ...extraIds];
      const original = await counts.submit(
        countInput(
          'close',
          itemIds.map((inventoryItemId, index) =>
            inventoryItemId === milkId
              ? { inventoryItemId, level: StockLevel.FULL, storageQuarters: 3 }
              : { inventoryItemId, quantity: index, storageQuarters: pieces(index) },
          ),
        ),
      );
      const corrected = await counts.submit(
        countInput('close', cups(7, 9), original.id),
      );

      const answers = (saved: typeof original) =>
        new Map(
          saved.lines.map((line) => [
            line.inventoryItemId,
            [line.quantity, line.level, line.storageQuarters],
          ]),
        );
      expect(answers(corrected)).toEqual(
        answers(original).set(cupId, [7, null, 36]),
      );
      expect(corrected.lines).toHaveLength(60);
    });

    it('corrects the storage alone and the counter alone', async () => {
      await startDay(0);
      const original = await counts.submit(
        countInput('close', [{ ...cups(20, 100)[0]!, notes: '2 cracked' }]),
      );
      const storage = await counts.submit(
        countInput('close', cups(undefined, 90), original.id),
      );
      expect(storage.lines).toEqual([
        expect.objectContaining({
          quantity: 20,
          storageQuarters: 360,
          totalQuantity: 110,
          notes: '2 cracked',
        }),
      ]);
      const counter = await counts.submit(
        countInput('close', cups(19), storage.id),
      );
      expect(counter.lines).toEqual([
        expect.objectContaining({
          quantity: 19,
          storageQuarters: 360,
          totalQuantity: 109,
        }),
      ]);
    });

    it('keeps the time of the first count', async () => {
      await startDay(0);
      const original = await countAt(at(0, '20:00'), 'close', cups(20, 0));
      const correction = await counts.submit(
        countInput('close', cups(19), original.id),
      );
      const second = await counts.submit(
        countInput('close', cups(18), correction.id),
      );

      expect(correction.cutOffAt).toBe(at(0, '20:00').toISOString());
      expect(second.cutOffAt).toBe(at(0, '20:00').toISOString());
    });
  });

  describe('expected and actual', () => {
    it('shows no gap after a refill from storage', async () => {
      await startDay(0);
      await countAt(at(0, '08:00'), 'open', cups(10, 100));
      await saleAt(at(0, '12:00'), 25);
      await countAt(at(0, '20:00'), 'close', cups(35, 50));

      expect(await cupFigures()).toMatchObject({
        basis: 'COUNTER_AND_STORAGE',
        openingCount: { counterQty: 10, storageQty: 100, totalQty: 110 },
        closingCount: { counterQty: 35, storageQty: 50, totalQty: 85 },
        startingPoint: { qty: 110, phase: 'open', businessDate: '2098-06-01' },
        soldQty: 25,
        expectedQty: 85,
        actualQty: 85,
        varianceQty: 0,
      });
    });

    it('adds deliveries and takes off wastage and sales', async () => {
      await startDay(0);
      await countAt(at(0, '08:00'), 'open', cups(20, 100));
      await moveAt(at(0, '10:00'), MovementType.DELIVERY, 50);
      await moveAt(at(0, '11:00'), MovementType.WASTAGE, 3);
      await saleAt(at(0, '12:00'), 40);
      await saleAt(null, 5);
      await countAt(at(0, '20:00'), 'close', cups(30, 95));

      expect(await cupFigures()).toMatchObject({
        expectedQty: 127,
        actualQty: 125,
        varianceQty: -2,
      });
    });

    it('gives a sale after the closing count to the next day', async () => {
      const first = await startDay(0);
      await countAt(at(0, '08:00'), 'open', cups(20, 100));
      await saleAt(at(0, '12:00'), 20);
      await countAt(at(0, '20:00'), 'close', cups(20, 80));
      await saleAt(at(0, '20:10'), 2);
      await moveAt(at(0, '20:15'), MovementType.DELIVERY, 50);
      expect(await cupFigures()).toMatchObject({ soldQty: 20, varianceQty: 0 });

      // No opening count the next morning, so it starts from the closing count.
      await startDay(1);
      await saleAt(at(1, '09:00'), 5);
      await countAt(at(1, '20:00'), 'close', cups(43, 100));

      expect(await cupFigures()).toMatchObject({
        openingCount: null,
        startingPoint: { qty: 100, phase: 'close', businessDate: '2098-06-01' },
        soldQty: 7,
        deliveriesQty: 50,
        expectedQty: 143,
        varianceQty: 0,
      });
      expect(await cupFigures(first)).toMatchObject({ varianceQty: 0 });
    });

    it("starts from this morning's opening, not from last night", async () => {
      await startDay(0);
      await countAt(at(0, '20:00'), 'close', cups(20, 80));
      await startDay(1);
      await countAt(at(1, '08:00'), 'open', cups(18, 80));
      await saleAt(at(1, '09:00'), 10);

      // No closing count yet: everything of the day so far.
      expect(await cupFigures()).toMatchObject({
        startingPoint: { qty: 98, phase: 'open', businessDate: '2098-06-02' },
        expectedQty: 88,
        actualQty: null,
        varianceQty: null,
      });
    });

    it('counts a parked order at the time it was completed', async () => {
      await startDay(0);
      await countAt(at(0, '08:00'), 'open', cups(20, 100));
      const order = await saleAt(null, 3);
      await countAt(at(0, '20:00'), 'close', cups(20, 100));
      await prisma.sale.update({
        where: { id: order },
        data: { status: OrderStatus.COMPLETED, completedAt: at(0, '20:10') },
      });

      expect(await cupFigures()).toMatchObject({ soldQty: 0, varianceQty: 0 });
    });

    it('keeps the closing as the newest count when the opening is corrected later', async () => {
      await startDay(0);
      const opening = await countAt(at(0, '08:00'), 'open', cups(20, 100));
      await countAt(at(0, '20:00'), 'close', cups(15, 100));
      await counts.submit(countInput('open', cups(19), opening.id));
      expect(await cupFigures()).toMatchObject({
        startingPoint: { qty: 119, phase: 'open' },
        varianceQty: -4,
      });

      await startDay(1);
      expect(await cupFigures()).toMatchObject({
        startingPoint: { qty: 115, phase: 'close', businessDate: '2098-06-01' },
      });
    });

    it('uses the time of the first entry for a corrected delivery', async () => {
      await startDay(0);
      await countAt(at(0, '08:00'), 'open', cups(20, 100));
      const delivery = await moveAt(at(0, '10:00'), MovementType.DELIVERY, 50);
      await countAt(at(0, '20:00'), 'close', cups(20, 140));
      await moveAt(at(0, '20:30'), MovementType.DELIVERY, 40, delivery.id);

      expect(await cupFigures()).toMatchObject({
        deliveriesQty: 40,
        expectedQty: 160,
        varianceQty: 0,
      });
    });

    it('starts from the last full count when the opening is half counted', async () => {
      await startDay(0);
      await countAt(at(0, '20:00'), 'close', cups(20, 100));
      await startDay(1);
      await countAt(at(1, '08:00'), 'open', cups(18));
      await saleAt(at(1, '09:00'), 10);
      await countAt(at(1, '20:00'), 'close', cups(15, 95));

      expect(await cupFigures()).toMatchObject({
        openingCount: { counterQty: 18, storageQty: null, totalQty: null },
        openingQty: null,
        startingPoint: { qty: 120, phase: 'close', businessDate: '2098-06-01' },
        expectedQty: 110,
        varianceQty: 0,
      });
    });

    it('has no total and no gap when the closing is half counted', async () => {
      await startDay(0);
      await countAt(at(0, '08:00'), 'open', cups(20, 100));
      await countAt(at(0, '20:00'), 'close', cups(15));

      expect(await cupFigures()).toMatchObject({
        closingCount: { counterQty: 15, storageQty: null, totalQty: null },
        expectedQty: 120,
        actualQty: null,
        varianceQty: null,
      });
    });

    it('does not start from an opening count saved after the closing count', async () => {
      await startDay(0);
      await countAt(at(0, '20:00'), 'close', cups(20, 100));
      await countAt(at(0, '20:30'), 'open', cups(50, 100));

      expect(await cupFigures()).toMatchObject({
        startingPoint: null,
        expectedQty: null,
        varianceQty: null,
      });
    });

    it('keeps a day as it was when a sale is cancelled on a later day', async () => {
      const first = await startDay(0);
      await countAt(at(0, '08:00'), 'open', cups(20, 100));
      const sameDay = await saleAt(at(0, '11:00'), 4);
      await saleAt(at(0, '11:10'), 4, sameDay);
      const later = await saleAt(at(0, '12:00'), 6);
      await countAt(at(0, '20:00'), 'close', cups(14, 100));
      expect(await cupFigures()).toMatchObject({ soldQty: 6, varianceQty: 0 });

      await startDay(1);
      await saleAt(at(1, '09:00'), 6, later);

      expect(await cupFigures(first)).toMatchObject({
        soldQty: 6,
        varianceQty: 0,
      });
    });
  });

  describe('before the shop first counts storage', () => {
    it('compares the counter with the whole day, as it did before', async () => {
      const first = await startDay(0);
      await countAt(at(0, '08:00'), 'open', cups(100));
      await saleAt(at(0, '07:30'), 5);
      await saleAt(at(0, '12:00'), 20);
      await countAt(at(0, '20:00'), 'close', cups(73));
      await saleAt(at(0, '20:10'), 2);
      const old = {
        basis: 'COUNTER_ONLY',
        startingPoint: null,
        openingQty: 100,
        soldQty: 27,
        expectedQty: 73,
        actualQty: 73,
        varianceQty: 0,
      };
      expect(await cupFigures()).toMatchObject(old);

      // Counting storage from the next day on leaves this day alone.
      await startDay(1);
      await countAt(at(1, '08:00'), 'open', cups(73, 100));
      expect(await cupFigures(first)).toMatchObject(old);
    });

    it('goes on when only an item that is not compared has a storage answer', async () => {
      await startDay(0);
      await countAt(at(0, '08:00'), 'open', [
        ...cups(100),
        { inventoryItemId: milkId, storageQuarters: 11 },
      ]);
      await saleAt(at(0, '12:00'), 20);
      await countAt(at(0, '20:00'), 'close', cups(78));

      expect(await cupFigures()).toMatchObject({
        basis: 'COUNTER_ONLY',
        expectedQty: 80,
        actualQty: 78,
        varianceQty: -2,
      });
    });

    it('never starts from a count without storage', async () => {
      await startDay(0);
      await countAt(at(0, '20:00'), 'close', cups(73));
      await startDay(1);
      await countAt(at(1, '20:00'), 'close', cups(70, 100));

      expect(await cupFigures()).toMatchObject({
        basis: 'COUNTER_AND_STORAGE',
        startingPoint: null,
        expectedQty: null,
        actualQty: 170,
        varianceQty: null,
      });
    });
  });

  describe('a report of a closed day', () => {
    it('keeps an item that is no longer compared', async () => {
      const day = await startDay(0);
      await countAt(at(0, '08:00'), 'open', cups(20, 100));
      await saleAt(at(0, '12:00'), 20);
      await countAt(at(0, '20:00'), 'close', cups(19, 80));
      await closeAt(day, at(0, '21:00'));
      const setCompared = (reconciled: boolean) =>
        prisma.inventoryItem.update({
          where: { id: cupId },
          data: { reconciled },
        });

      await setCompared(false);
      try {
        expect(
          cupRow(await reconciliation.getReportForTradingDay(day)),
        ).toMatchObject({
          basis: 'COUNTER_AND_STORAGE',
          soldQty: 20,
          expectedQty: 100,
          actualQty: 99,
          varianceQty: -1,
        });
        await reopen(day);
        expect(
          cupRow(await reconciliation.getReportForTradingDay(day)),
        ).toBeUndefined();
      } finally {
        await setCompared(true);
      }
    });
  });

  describe('a day that is opened again', () => {
    it('reports the saved closing while closed, and live figures once it is open again', async () => {
      const day = await startDay(0);
      await countAt(at(0, '08:00'), 'open', cups(20, 100));
      await saleAt(at(0, '12:00'), 20);
      await countAt(at(0, '20:00'), 'close', cups(20, 130));
      await closeAt(day, at(0, '21:00'));

      const report = async () =>
        cupRow(await reconciliation.getReportForTradingDay(day));
      const saved = { expectedQty: 100, actualQty: 150, varianceQty: 50 };
      expect(await report()).toMatchObject(saved);

      await reopen(day);
      await moveAt(at(0, '21:30'), MovementType.DELIVERY, 50);
      expect(await report()).toMatchObject({
        deliveriesQty: 50,
        expectedQty: 150,
        varianceQty: 0,
      });

      // Closed without a new closing, so the report still has the first one.
      await prisma.tradingDay.update({
        where: { id: day.id },
        data: { status: TradingDayStatus.CLOSED },
      });
      expect(await report()).toMatchObject(saved);
    });

    it('counts a delivery added late once, not again on the next day', async () => {
      const first = await startDay(0);
      await countAt(at(0, '08:00'), 'open', cups(20, 100));
      await countAt(at(0, '20:00'), 'close', cups(20, 150));
      await closeAt(first, at(0, '21:00'));
      const second = await startDay(1);
      await saleAt(at(1, '09:00'), 10);
      await countAt(at(1, '20:00'), 'close', cups(10, 150));
      await closeAt(second, at(1, '21:00'));

      await reopen(first);
      await moveAt(at(2, '08:00'), MovementType.DELIVERY, 50);

      expect(await cupFigures(first)).toMatchObject({
        deliveriesQty: 50,
        varianceQty: 0,
      });
      expect(await cupFigures(second)).toMatchObject({
        startingPoint: { qty: 170, phase: 'close', businessDate: '2098-06-01' },
        deliveriesQty: 0,
        expectedQty: 160,
        varianceQty: 0,
      });
    });

    it.each([
      // 1 June 20:00 UTC is 04:00 on 2 June in the shop.
      ['the same evening, after the count', '19:59', { soldQty: 1, varianceQty: -1 }],
      ['the next morning, for before the count', '20:01', { soldQty: 2, varianceQty: 0 }],
    ])('counts a drink entered %s', async (_when, time, figures) => {
      const first = await startDay(0);
      await countAt(at(0, '01:00'), 'open', cups(20, 80));
      await saleAt(at(0, '04:00'), 1);
      await countAt(at(0, '13:00'), 'close', cups(18, 80));
      await closeAt(first, at(0, '13:10'));

      await reopen(first);
      await saleAt(at(0, time), 1);
      expect(await cupFigures(first)).toMatchObject(figures);

      // The next day starts from the closing count and never counts it twice.
      const second = await startDay(1);
      await countAt(at(1, '13:00'), 'close', cups(18, 80));
      expect((await cupFigures(second)).soldQty).toBe(2 - figures.soldQty);
    });

    it('compares a corrected closing count with the time of the first count', async () => {
      const day = await startDay(0);
      await countAt(at(0, '01:00'), 'open', cups(20, 80));
      await countAt(at(0, '13:00'), 'close', cups(20, 80));
      const { id } = await prisma.stockCount.findFirstOrThrow({
        where: { locationId, phase: 'CLOSE' },
      });
      await closeAt(day, at(0, '13:10'));
      await reopen(day);
      await saleAt(at(0, '13:40'), 1);
      expect(await cupFigures(day)).toMatchObject({ soldQty: 0, varianceQty: 0 });

      // So counting again after a sale looks like a missing cup.
      await counts.submit(countInput('close', cups(19, undefined), id));
      expect(await cupFigures(day)).toMatchObject({ soldQty: 0, varianceQty: -1 });
    });

    it('keeps the hours of a day that was first closed the next morning', async () => {
      const first = await startDay(0);
      await countAt(at(0, '01:00'), 'open', cups(20, 80));
      await countAt(at(0, '22:00'), 'close', cups(20, 80));
      await saleAt(at(0, '22:05'), 1);
      await closeAt(first, at(0, '22:10'));
      expect(await cupFigures(first)).toMatchObject({ soldQty: 0, varianceQty: 0 });
    });

    it('places a closing count added late before the next day', async () => {
      const first = await startDay(0);
      await countAt(at(0, '08:00'), 'open', cups(20, 100));
      await saleAt(at(0, '12:00'), 20);
      await closeAt(first, at(0, '21:00'));
      // The next day must have begun before now for its count to come later.
      const second = await startDay(1);
      const began = new Date(Date.now() - 3_600_000);
      await prisma.tradingDay.update({
        where: { id: second.id },
        data: { openedAt: began },
      });
      await countAt(new Date(began.getTime() + 60_000), 'open', cups(20, 80));

      await reopen(first);
      const late = await counts.submit(countInput('close', cups(19, 80)));
      expect(late.cutOffAt).toBe(began.toISOString());
      // Give the first day times that fit the late count.
      await prisma.stockCount.updateMany({
        where: { locationId, businessDate: first.businessDate, phase: 'OPEN' },
        data: { cutOffAt: new Date(began.getTime() - 50_000_000) },
      });
      await prisma.sale.updateMany({
        where: { tradingDayId: first.id },
        data: { completedAt: new Date(began.getTime() - 40_000_000) },
      });

      expect(await cupFigures(first)).toMatchObject({
        soldQty: 20,
        expectedQty: 100,
        actualQty: 99,
        varianceQty: -1,
      });
      openDay = second;
      expect(await cupFigures(second)).toMatchObject({
        startingPoint: { qty: 100, phase: 'open', businessDate: '2098-06-02' },
        soldQty: 0,
        expectedQty: 100,
      });
    });

    it('uses a corrected closing count as the start of the next day', async () => {
      const first = await startDay(0);
      await countAt(at(0, '20:00'), 'close', cups(20, 100));
      const closing = await prisma.stockCount.findFirstOrThrow({
        where: { locationId },
      });
      await closeAt(first, at(0, '21:00'));
      const second = await startDay(1);
      await saleAt(at(1, '09:00'), 10);
      await countAt(at(1, '20:00'), 'close', cups(10, 90));

      await reopen(first);
      await counts.submit(countInput('close', cups(undefined, 90), closing.id));

      expect(await cupFigures(second)).toMatchObject({
        startingPoint: { qty: 110, businessDate: '2098-06-01' },
        expectedQty: 100,
        varianceQty: 0,
      });
    });
  });

  describe('the business day of a count', () => {
    const closeDay = () => {
      const days = new TradingDayService(prisma, reconciliation);
      jest.spyOn(days, 'findCurrentOpenDay').mockResolvedValue(openDay);
      return days.close({
        clientGeneratedId: randomUUID(),
        actualCashCents: 0 as MoneyCents,
        closedByStaffMemberId: staffId,
      });
    };
    /** Both wait for the same day, in the order given here. */
    const race = async (
      first: () => Promise<unknown>,
      second: () => Promise<unknown>,
    ) => {
      let results: Promise<unknown[]> | undefined;
      const answered = jest.fn();
      const start = (save: () => Promise<unknown>) =>
        save()
          .catch((error: unknown) => error)
          .finally(answered);
      const pause = () => new Promise((resolve) => setTimeout(resolve, 300));
      await prisma.$transaction(async (holder) => {
        await holder.$queryRaw`SELECT "id" FROM "trading_days" WHERE "id" = ${openDay!.id}::uuid FOR UPDATE`;
        const one = start(first);
        await pause();
        const two = start(second);
        await pause();
        expect(answered).not.toHaveBeenCalled();
        results = Promise.all([one, two]);
      });
      return results!;
    };
    const savedCupFigures = () =>
      prisma.dayClosingLine.findFirstOrThrow({
        where: {
          inventoryItemId: cupId,
          dayClosing: { tradingDayId: openDay!.id },
        },
        select: { expectedQty: true, actualQty: true, varianceQty: true },
      });
    const closingCounts = () =>
      prisma.stockCount.count({ where: { locationId, phase: 'CLOSE' } });

    it('is in the closing figures when it is saved just before the day closes', async () => {
      await startDay(0);
      const anHourAgo = new Date(Date.now() - 3_600_000);
      await countAt(anHourAgo, 'open', cups(10, 100));

      await race(
        () => counts.submit(countInput('close', cups(35, 70))),
        closeDay,
      );

      expect(await savedCupFigures()).toEqual({
        expectedQty: 110,
        actualQty: 105,
        varianceQty: -5,
      });
    });

    it('refuses a count when the day closes just before it', async () => {
      await startDay(0);

      const [, answer] = await race(closeDay, () =>
        counts.submit(countInput('close', cups(35, 70))),
      );

      expect(answer).toMatchObject({
        status: 409,
        message: 'The business day was just closed. This count was not saved.',
      });
      expect(await closingCounts()).toBe(0);
    });

    it('refuses a correction when the day closes just before it', async () => {
      await startDay(0);
      await countAt(at(0, '08:00'), 'open', cups(10, 100));
      const saved = await counts.submit(countInput('close', cups(35, 75)));

      const [, answer] = await race(closeDay, () =>
        counts.submit(countInput('close', cups(35, 70), saved.id)),
      );

      expect(answer).toMatchObject({ status: 409 });
      expect(await closingCounts()).toBe(1);
      expect(await savedCupFigures()).toMatchObject({ actualQty: 110 });
    });

    it.each([
      ['with storage', 100],
      ['with the counter only', undefined],
    ])('saves the sales that were not cancelled that day, %s', async (_, stored) => {
      const day = await startDay(0);
      await countAt(at(0, '08:00'), 'open', cups(50, stored));
      const cancelledThatDay = await saleAt(at(0, '10:00'), 5);
      const cancelledTheNextDay = await saleAt(at(0, '11:00'), 20);
      await saleAt(at(0, '10:05'), 5, cancelledThatDay);
      await countAt(at(0, '20:00'), 'close', cups(30, stored));

      const nextDay = await startDay(1);
      await saleAt(at(1, '09:00'), 20, cancelledTheNextDay);
      expect(await cupFigures(nextDay)).toMatchObject({ soldQty: 0 });
      await reopen(day);
      await closeDay();

      expect(await savedCupFigures()).toEqual({
        expectedQty: 30 + (stored ?? 0),
        actualQty: 30 + (stored ?? 0),
        varianceQty: 0,
      });
    });

    it('answers a retry of a saved count after the day closed', async () => {
      await startDay(0);
      const input = {
        ...countInput('close', cups(35, 70)),
        businessDate: '2098-06-01',
      };
      const saved = await counts.submit(input);
      await closeDay();

      await expect(counts.submit(input)).resolves.toMatchObject({
        id: saved.id,
      });
      await startDay(1);
      await expect(counts.submit(input)).resolves.toMatchObject({
        id: saved.id,
      });
    });

    it('refuses a count from the page of another day, and names the open day', async () => {
      await startDay(1);
      const input = countInput('close', cups(35, 70));

      await expect(
        counts.submit({ ...input, businessDate: '2098-06-01' }),
      ).rejects.toMatchObject({
        status: 409,
        response: {
          code: 'OTHER_DAY_OPEN',
          message:
            'The open day is now 2 Jun 2098. Check that your numbers are for that day before you save this count.',
          openBusinessDate: '2098-06-02',
        },
      });
      expect(await closingCounts()).toBe(0);

      await counts.submit({ ...input, businessDate: '2098-06-02' });
      // An older page does not say which day it shows.
      await counts.submit(countInput('open', cups(10, 100)));
      expect(await prisma.stockCount.count({ where: { locationId } })).toBe(2);
    });
  });

  it('gives older counts the time of the first count they correct', async () => {
    const migration = readFileSync(
      join(
        __dirname,
        '../../prisma/migrations/20261228030000_add_storage_to_stock_counts/migration.sql',
      ),
      'utf8',
    );
    const backfill = migration.slice(migration.indexOf('WITH RECURSIVE'));
    await startDay(0);
    const ids: string[] = [];
    for (const [index, time] of ['20:00', '20:30', '21:00'].entries()) {
      const { id } = await counts.submit(
        countInput('close', cups(30 - index), ids.at(-1)),
      );
      await prisma.stockCount.update({
        where: { id },
        data: { recordedAt: at(0, time), cutOffAt: at(5, '00:00') },
      });
      ids.push(id);
    }
    const alone = await counts.submit(countInput('open', cups(30)));
    await prisma.stockCount.update({
      where: { id: alone.id },
      data: { recordedAt: at(0, '08:00'), cutOffAt: at(5, '00:00') },
    });

    // It changes every count in the database, so it is undone.
    const undo = new Error('undo');
    let times: (Date | undefined)[] = [];
    await prisma
      .$transaction(async (transaction) => {
        await transaction.$executeRawUnsafe(backfill);
        const saved = await transaction.stockCount.findMany({
          where: { locationId },
          select: { id: true, cutOffAt: true },
        });
        times = [...ids, alone.id].map(
          (id) => saved.find((count) => count.id === id)?.cutOffAt,
        );
        throw undo;
      })
      .catch((error: unknown) => {
        if (error !== undo) throw error;
      });

    const first = at(0, '20:00');
    expect(times).toEqual([first, first, first, at(0, '08:00')]);
  });

  it('shows storage beside the counter in the restock list', async () => {
    const day = await startDay(0);
    await counts.submit(
      countInput('close', [
        ...cups(5, 100),
        { inventoryItemId: lidId, storageQuarters: pieces(40) },
      ]),
    );
    const restock = new RestockService(prisma, {
      toResponse: () => ({}),
    } as unknown as TradingDayService);
    const { rows } = await restock.getStatusForDay(day);

    expect(rows).toEqual([
      expect.objectContaining({
        inventoryItemId: cupId,
        quantity: 5,
        storageQuarters: 400,
        totalQuantity: 105,
      }),
    ]);
  });
});
