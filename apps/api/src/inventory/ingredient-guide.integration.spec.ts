import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { Logger } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import {
  MovementType,
  PARTS_PER_BASE_UNIT,
  RecipeUse,
  toStockParts,
} from '@coffee-shop/shared';
import type {
  IngredientGuideReport,
  IngredientGuideRow,
  SubmitStockCountLineInput,
} from '@coffee-shop/shared';
import {
  DayType,
  LineDiscountKind,
  OrderStatus,
  type Prisma,
  Role,
  SaleKind,
  ServiceType,
  StockCountPhase,
  StockLevel,
  TradingDayStatus,
} from '@prisma/client';
import { AppModule } from '../app.module';
import { AUTH_COOKIE_NAME } from '../auth/auth.constants';
import { configureApp } from '../configure-app';
import { PrismaService } from '../prisma/prisma.service';
import { RecipesService } from '../recipes/recipes.service';
import {
  type OpenTradingDay,
  TradingDayService,
} from '../trading-day/trading-day.service';
import { ClosingSuggestionsService } from './closing-suggestions.service';
import { ExpectedAmountsService } from './expected-amounts.service';
import { IngredientGuideReportService } from './ingredient-guide-report.service';
import { IngredientGuideService } from './ingredient-guide.service';
import type {
  CreateStockMovementDto,
  SubmitStockCountDto,
} from './inventory.dto';
import { PackagingReconciliationService } from './packaging-reconciliation.service';
import { StockCountsService } from './stock-counts.service';
import { StockMovementsService } from './stock-movements.service';

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = testDatabaseUrl ? describe : describe.skip;

/** Before the shop traded, so no real day can be in the way. */
const HTTP_DAY = '2018-03-05';

type Recipe = Record<string, number | 'MISSING'>;

describeWithDatabase('The guide for ingredients, against Postgres', () => {
  const originalEnvironment = { ...process.env };
  const staffId = randomUUID();
  const stockCategoryId = randomUUID();
  const categoryId = randomUUID();
  const users = { [Role.ADMIN]: randomUUID(), [Role.STAFF]: randomUUID() };
  const cookies: Partial<Record<Role, string>> = {};
  const locationIds: string[] = [];
  let app: NestExpressApplication;
  let url: string;
  let prisma: PrismaService;
  let counts: StockCountsService;
  let movements: StockMovementsService;
  let guide: IngredientGuideService;
  let suggestions: ClosingSuggestionsService;
  let reports: IngredientGuideReportService;
  let locationId: string;
  let openDay: OpenTradingDay | null;
  let orderNumber = 0;

  let bottleId: string;
  let bagId: string;
  let latte: { productId: string; regularId: string; largeId: string };

  const at = (day: number, time: string) => {
    const [hours, minutes] = time.split(':').map(Number);
    return new Date(Date.UTC(2024, 5, 1 + day, hours, minutes));
  };

  const addItem = async (
    data: Partial<Prisma.InventoryItemUncheckedCreateInput> = {},
  ) => {
    const { id } = await prisma.inventoryItem.create({
      data: {
        sku: `guide-${randomUUID()}`,
        name: 'Condensed milk',
        categoryId: stockCategoryId,
        unit: 'bottle',
        countMethod: 'LEVEL',
        critical: true,
        baseUnit: 'ML',
        fullSize: 360,
        packName: 'can',
        packSize: 360,
        createdAt: at(-60, '00:00'),
        ...data,
      },
    });
    return id;
  };

  const addProduct = async (name: string) => {
    const { id, variants } = await prisma.product.create({
      data: {
        sku: `guide-${randomUUID()}`,
        name,
        categoryId,
        variants: {
          create: ['Regular', 'Large'].map((size, sortWeight) => ({
            name: size,
            priceCents: 10_000,
            sortWeight,
          })),
        },
      },
      include: { variants: { orderBy: { sortWeight: 'asc' } } },
    });
    return {
      productId: id,
      regularId: variants[0]!.id,
      largeId: variants[1]!.id,
    };
  };

  const saveRecipe = async (
    day: number,
    regular: Recipe | null,
    large: Recipe | null = regular,
    product = latte,
    usesNoIngredients = false,
  ) => {
    const items = await prisma.inventoryItem.findMany({
      where: { categoryId: stockCategoryId },
    });
    const lines = (recipe: Recipe) =>
      Object.entries(recipe).map(([inventoryItemId, amount]) => ({
        inventoryItemId,
        ...(amount === 'MISSING'
          ? { use: RecipeUse.AMOUNT_MISSING }
          : {
              use: RecipeUse.AMOUNT,
              amountParts: toStockParts(amount),
              baseUnit: items.find(({ id }) => id === inventoryItemId)!.baseUnit,
            }),
      }));
    await prisma.recipeSave.create({
      data: {
        clientGeneratedId: randomUUID(),
        productId: product.productId,
        number:
          1 +
          (await prisma.recipeSave.count({
            where: { productId: product.productId },
          })),
        startsOn: at(day, '00:00'),
        savedByUserId: users[Role.ADMIN],
        usesNoIngredients,
        versions: {
          create: [
            { productVariantId: product.regularId, recipe: regular },
            { productVariantId: product.largeId, recipe: large },
          ].flatMap(({ productVariantId, recipe }) =>
            recipe === null
              ? []
              : [{ productVariantId, lines: { create: lines(recipe) } }],
          ),
        },
      },
    });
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
    await prisma.tradingDay.create({
      data: {
        id: openDay.id,
        locationId,
        businessDate: openDay.businessDate,
        status: TradingDayStatus.OPEN,
        openingFloatCents: 0,
        openedAt: openDay.openedAt,
        openedByStaffMemberId: staffId,
      },
    });
    return openDay;
  };

  /** How full the open one is, and whole packs in storage. */
  const level = (
    inventoryItemId: string,
    answer?: StockLevel,
    packs: number | undefined = 0,
  ): SubmitStockCountLineInput =>
    ({
      inventoryItemId,
      level: answer,
      storageQuarters: packs * 4,
    }) as SubmitStockCountLineInput;

  const countAt = async (
    time: Date,
    phase: 'open' | 'close',
    lines: SubmitStockCountLineInput[],
    correctsStockCountId?: string,
  ) => {
    const saved = await counts.submit({
      clientGeneratedId: randomUUID(),
      phase,
      submittedByStaffMemberId: staffId,
      lines,
      correctsStockCountId,
    } as SubmitStockCountDto);
    await prisma.stockCount.update({
      where: { id: saved.id },
      // A correction keeps the cut-off of the count that it corrects.
      data: {
        recordedAt: time,
        ...(correctsStockCountId ? {} : { cutOffAt: time }),
      },
    });
    return saved.id;
  };

  const saleAt = async (
    time: Date,
    quantity = 1,
    {
      sizeId = latte.regularId,
      name = 'Latte',
      voids,
      shotChange = 0,
      servings = 1,
    }: {
      sizeId?: string;
      name?: string;
      voids?: string;
      shotChange?: number;
      servings?: number;
    } = {},
  ) => {
    const lineTotalCents = quantity * 10_000;
    const { id } = await prisma.sale.create({
      data: {
        clientGeneratedId: randomUUID(),
        tradingDayId: openDay!.id,
        locationId,
        cashierStaffMemberId: staffId,
        kind: voids ? SaleKind.VOID : SaleKind.PURCHASE,
        status: OrderStatus.COMPLETED,
        completedAt: time,
        correctsSaleId: voids,
        dayOrderNumber: (orderNumber += 1),
        serviceType: ServiceType.DINE_IN,
        taxCents: 0,
        subtotalCents: lineTotalCents,
        totalCents: lineTotalCents,
        lines: {
          create: {
            productVariantId: sizeId,
            productNameSnapshot: name,
            variantNameSnapshot: 'Regular',
            unitPriceCents: 10_000,
            quantity,
            lineGrossCents: lineTotalCents,
            discountKind: LineDiscountKind.NONE,
            freeUpsizeEligible: false,
            packagingServingsSnapshot: servings,
            takesShots: shotChange !== 0,
            shotChange,
            lineTotalCents,
          },
        },
      },
    });
    return id;
  };

  const moveAt = async (
    time: Date,
    type: MovementType,
    quantity: number,
    corrects?: string,
  ) => {
    const input = {
      clientGeneratedId: randomUUID(),
      inventoryItemId: bottleId,
      type,
      quantity,
      baseUnit: 'ML',
      recordedByStaffMemberId: staffId,
      reason: 'Supplier',
    } as CreateStockMovementDto;
    const saved = corrects
      ? await movements.correct(corrects, input)
      : await movements.create(input);
    await prisma.stockMovement.update({
      where: { id: saved.id },
      data: { recordedAt: time },
    });
    return saved.id;
  };

  /** Only the closing itself, without the figures of the guide. */
  const closeOnly = async (day: OpenTradingDay, time: Date) => {
    const cashCount = await prisma.cashCount.create({
      data: {
        tradingDayId: day.id,
        countedByStaffMemberId: staffId,
        countedAt: time,
        countedCents: 0,
      },
    });
    const { id } = await prisma.dayClosing.create({
      data: {
        tradingDayId: day.id,
        closingNumber:
          1 + (await prisma.dayClosing.count({ where: { tradingDayId: day.id } })),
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
      },
    });
    await prisma.tradingDay.update({
      where: { id: day.id },
      data: { status: TradingDayStatus.CLOSED },
    });
    openDay = null;
    return id;
  };

  const closeDay = async (day: OpenTradingDay, time: Date) => {
    const id = await closeOnly(day, time);
    await guide.saveForClosing(id);
    return id;
  };

  const reopen = async (
    day: OpenTradingDay,
    dayClosingId: string,
    reopenedAt = new Date(),
  ) => {
    await prisma.dayReopening.create({
      data: {
        tradingDayId: day.id,
        dayClosingId,
        reopenedByUserId: users[Role.ADMIN],
        reopenedByNameSnapshot: 'Bruno',
        reason: 'Late entry',
        reopenedAt,
      },
    });
    await prisma.tradingDay.update({
      where: { id: day.id },
      data: { status: TradingDayStatus.OPEN },
    });
    openDay = day;
  };

  /** The night before: everything full, nothing in storage. */
  const fullNight = async (day = 0) => {
    const night = await startDay(day);
    await countAt(at(day, '20:00'), 'close', [
      level(bottleId, 'FULL'),
      level(bagId, 'FULL'),
    ]);
    await closeDay(night, at(day, '20:30'));
  };

  const rowOf = async (day: OpenTradingDay, itemId = bottleId) => {
    const report = await reports.getForDay(day);
    return report.rows.find(
      ({ inventoryItemId }) => inventoryItemId === itemId,
    )!;
  };
  const units = (parts: number | null | undefined) =>
    parts == null ? null : parts / PARTS_PER_BASE_UNIT;
  const expectedOf = (row: IngredientGuideRow) => units(row.expected?.parts);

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

    // The app finds the open day of the shop itself. These have their own place.
    const tradingDay = {
      findCurrentOpenDay: () => Promise.resolve(openDay),
      toResponse: () => ({}),
    } as unknown as TradingDayService;
    const expected = new ExpectedAmountsService(
      prisma,
      tradingDay,
      new PackagingReconciliationService(prisma),
    );
    movements = new StockMovementsService(prisma, tradingDay);
    guide = new IngredientGuideService(prisma, new RecipesService(prisma));
    suggestions = new ClosingSuggestionsService(prisma, tradingDay, guide);
    counts = new StockCountsService(prisma, tradingDay, expected, suggestions);
    reports = new IngredientGuideReportService(prisma, tradingDay);

    await prisma.staffMember.create({
      data: { id: staffId, displayName: 'Maya', isActive: true },
    });
    await prisma.stockCategory.create({
      data: { id: stockCategoryId, name: `Guide ${stockCategoryId}`, sortWeight: 1 },
    });
    await prisma.category.create({
      data: { id: categoryId, name: `Guide ${categoryId}`, sortWeight: 999 },
    });
    for (const role of [Role.ADMIN, Role.STAFF]) {
      const username = `guide_${role.toLowerCase()}_${users[role]}`;
      await prisma.user.create({
        data: {
          id: users[role],
          username,
          displayName: 'Bruno',
          passwordHash: 'not used',
          role,
          ...(role === Role.STAFF
            ? { staffMember: { create: { displayName: 'Bruno' } } }
            : {}),
        },
      });
      const token = await app
        .get(JwtService, { strict: false })
        .signAsync({ sub: users[role], username, role });
      cookies[role] = `${AUTH_COOKIE_NAME}=${token}`;
    }
  });

  beforeEach(async () => {
    locationId = randomUUID();
    locationIds.push(locationId);
    await prisma.location.create({
      data: { id: locationId, name: `Guide ${locationId}` },
    });
    bottleId = await addItem();
    bagId = await addItem({
      name: 'Coffee beans',
      unit: 'bag',
      critical: false,
      baseUnit: 'G',
      fullSize: 1000,
      packName: 'bag',
      packSize: 1000,
    });
    latte = await addProduct('Latte');
    await saveRecipe(-30, { [bottleId]: 35, [bagId]: 60 });
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    const here = {
      OR: [{ locationId }, { openedByStaffMemberId: staffId }],
    };
    const inDays = { tradingDay: here };
    await prisma.saleLine.deleteMany({ where: { sale: inDays } });
    await prisma.sale.deleteMany({
      where: { ...inDays, correctsSaleId: { not: null } },
    });
    await prisma.sale.deleteMany({ where: inDays });
    await prisma.$transaction(async (transaction) => {
      // A reopening is a permanent record. The rest goes the normal way.
      await transaction.$executeRaw`SET LOCAL session_replication_role = 'replica'`;
      await transaction.dayReopening.deleteMany({ where: inDays });
      await transaction.$executeRaw`SET LOCAL session_replication_role = 'origin'`;
      await transaction.dayClosing.deleteMany({ where: inDays });
    });
    await prisma.cashCount.deleteMany({ where: inDays });
    await prisma.stockMovement.deleteMany({ where: { locationId } });
    await prisma.stockCountLine.deleteMany({
      where: { stockCount: { locationId } },
    });
    for (;;) {
      const { count } = await prisma.stockCount.deleteMany({
        where: { locationId, corrections: { none: {} } },
      });
      if (count === 0) break;
    }
    await prisma.tradingDay.deleteMany({ where: here });
    const ofProduct = { product: { categoryId } };
    await prisma.recipeVersion.deleteMany({ where: { recipeSave: ofProduct } });
    await prisma.recipeSave.deleteMany({ where: ofProduct });
    await prisma.productVariant.deleteMany({ where: ofProduct });
    await prisma.product.deleteMany({ where: { categoryId } });
    await prisma.inventoryItem.deleteMany({
      where: { categoryId: stockCategoryId },
    });
  });

  afterAll(async () => {
    const userIds = Object.values(users);
    await prisma.location.deleteMany({ where: { id: { in: locationIds } } });
    await prisma.category.deleteMany({ where: { id: categoryId } });
    await prisma.stockCategory.deleteMany({ where: { id: stockCategoryId } });
    await prisma.staffMember.deleteMany({
      where: { OR: [{ id: staffId }, { userId: { in: userIds } }] },
    });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
    process.env = originalEnvironment;
  });

  describe('where the expected amount starts', () => {
    it('Anchor_CriticalItem_StartsFromThisMorningsOpening', async () => {
      await fullNight();
      const day = await startDay(1);
      await countAt(at(1, '08:00'), 'open', [level(bottleId, 'HALF')]);
      await saleAt(at(1, '12:00'), 1);
      await countAt(at(1, '20:00'), 'close', [level(bottleId, 'HALF')]);
      await closeDay(day, at(1, '20:30'));

      const row = await rowOf(day);
      expect(expectedOf(row)).toBe(145);
      expect(row).toMatchObject({ startedOn: '2024-06-02', isGap: false });
      // The night took half a bottle, and that is not lost.
      expect(units(row.openingGapParts)).toBe(-180);
      expect(row.openingIsGap).toBe(true);
    });

    it('Anchor_ItemNotOnOpening_StartsFromLastClosing', async () => {
      await fullNight();
      const day = await startDay(1);
      await countAt(at(1, '08:00'), 'open', [level(bottleId, 'FULL')]);
      await saleAt(at(1, '12:00'), 5);
      await countAt(at(1, '20:00'), 'close', [level(bagId, 'HALF')]);
      await closeDay(day, at(1, '20:30'));

      const row = await rowOf(day, bagId);
      expect(expectedOf(row)).toBe(700);
      expect(row).toMatchObject({
        startedOn: '2024-06-01',
        counted: { level: 'HALF', storageQuarters: 0 },
        state: 'COUNTED',
        isGap: true,
        openingGapParts: null,
      });
      expect(units(row.gapParts)).toBe(-200);
    });

    it('Anchor_SaleAfterClosingCount_CountsForNextDay', async () => {
      const first = await startDay(0);
      await countAt(at(0, '20:00'), 'close', [level(bagId, 'FULL')]);
      await saleAt(at(0, '20:10'), 2);
      await closeDay(first, at(0, '20:30'));
      const day = await startDay(1);
      await saleAt(at(1, '20:05'), 1);
      await countAt(at(1, '20:00'), 'close', [level(bagId, 'FULL')]);
      await closeDay(day, at(1, '20:30'));

      expect(expectedOf(await rowOf(day, bagId))).toBe(880);
    });

    it('Anchor_ParkedOrderCompletedAfterCount_UsesCompletionTime', async () => {
      await fullNight();
      const day = await startDay(1);
      const parked = await saleAt(at(1, '20:20'), 4);
      await prisma.sale.update({
        where: { id: parked },
        data: { recordedAt: at(1, '19:00') },
      });
      await countAt(at(1, '20:00'), 'close', [level(bagId, 'FULL')]);
      await closeDay(day, at(1, '20:30'));

      expect(expectedOf(await rowOf(day, bagId))).toBe(1000);
    });

    it('Anchor_OpeningCorrectedAfterClosing_KeepsClosingAsNewest', async () => {
      const first = await startDay(0);
      const opening = await countAt(at(0, '08:00'), 'open', [
        level(bottleId, 'HALF'),
      ]);
      await countAt(at(0, '20:00'), 'close', [level(bottleId, 'FULL')]);
      await countAt(
        at(0, '20:20'),
        'open',
        [level(bottleId, 'QUARTER')],
        opening,
      );
      await closeDay(first, at(0, '20:30'));
      const day = await startDay(1);
      await countAt(at(1, '20:00'), 'close', [level(bottleId, 'FULL')]);
      await closeDay(day, at(1, '20:30'));

      expect(expectedOf(await rowOf(first))).toBe(90);
      expect(expectedOf(await rowOf(day))).toBe(360);
    });

    it('Anchor_SkippedThreeDays_ContinuesFromLastRealCount', async () => {
      await fullNight();
      for (const day of [1, 2, 3]) {
        const skipped = await startDay(day);
        await saleAt(at(day, '12:00'), 2);
        await closeDay(skipped, at(day, '20:30'));
        const row = await rowOf(skipped, bagId);
        expect(expectedOf(row)).toBe(1000 - 120 * day);
        // Not counted is never zero.
        expect(row).toMatchObject({
          state: 'NOT_COUNTED',
          counted: null,
          gapParts: null,
          isGap: null,
          startedOn: '2024-06-01',
        });
      }
      const day = await startDay(4);
      await countAt(at(4, '20:00'), 'close', [level(bagId, 'TWO_THIRDS')]);
      await closeDay(day, at(4, '20:30'));

      expect(expectedOf(await rowOf(day, bagId))).toBe(640);
    });

    it('does not use a count that is older than a month', async () => {
      await fullNight();
      const last = await startDay(31);
      await closeDay(last, at(31, '20:30'));
      expect(expectedOf(await rowOf(last))).toBe(360);
      const late = await startDay(32);
      await closeDay(late, at(32, '20:30'));
      expect(await rowOf(late)).toMatchObject({
        expected: null,
        reason: 'NO_STARTING_POINT',
      });
    });

    it('Anchor_OldLineWithoutStorage_GivesNoExpectedNumber', async () => {
      await fullNight();
      await prisma.stockCountLine.updateMany({
        where: { inventoryItemId: bottleId },
        data: { storageQuarters: null },
      });
      const day = await startDay(1);
      await countAt(at(1, '20:00'), 'close', [level(bottleId, 'HALF')]);
      await closeDay(day, at(1, '20:30'));

      const row = await rowOf(day);
      expect(row).toMatchObject({
        expected: null,
        reason: 'NO_STARTING_POINT',
        isGap: null,
      });
      expect(units(row.counted?.parts)).toBe(180);
    });

    it('goes on from the last full count after half a count', async () => {
      await fullNight();
      const half = await startDay(1);
      await countAt(at(1, '20:00'), 'close', [
        { inventoryItemId: bagId, level: 'QUARTER' } as never,
      ]);
      await closeDay(half, at(1, '20:30'));
      expect(await rowOf(half, bagId)).toMatchObject({
        state: 'HALF_COUNTED',
        missingPlace: 'STORAGE',
        counted: null,
        isGap: null,
      });
      const day = await startDay(2);
      await saleAt(at(2, '12:00'), 1);
      await countAt(at(2, '20:00'), 'close', [level(bagId, 'FULL')]);
      await closeDay(day, at(2, '20:30'));

      expect(expectedOf(await rowOf(day, bagId))).toBe(940);
    });

    it('uses the correction of the closing count', async () => {
      await fullNight();
      const day = await startDay(1);
      const wrong = await countAt(at(1, '20:00'), 'close', [
        level(bottleId, 'EMPTY'),
      ]);
      await countAt(
        at(1, '20:10'),
        'close',
        [level(bottleId, 'FULL')],
        wrong,
      );
      await closeDay(day, at(1, '20:30'));

      expect(await rowOf(day)).toMatchObject({
        counted: { level: 'FULL' },
        isGap: false,
      });
    });
  });

  it('adds deliveries and takes off wastage', async () => {
    await fullNight();
    const day = await startDay(1);
    await moveAt(at(1, '09:00'), MovementType.DELIVERY, 720);
    await moveAt(at(1, '10:00'), MovementType.WASTAGE, 60);
    await countAt(at(1, '20:00'), 'close', [level(bottleId, 'THREE_QUARTERS', 2)]);
    await closeDay(day, at(1, '20:30'));

    const row = await rowOf(day);
    expect(expectedOf(row)).toBe(1020);
    expect(units(row.gapParts)).toBe(-30);
    expect(row.isGap).toBe(false);
  });

  it('counts a corrected delivery or wastage once, at the time of the first entry', async () => {
    await fullNight();
    const day = await startDay(1);
    const delivery = await moveAt(at(1, '09:00'), MovementType.DELIVERY, 7200);
    const wastage = await moveAt(at(1, '10:00'), MovementType.WASTAGE, 600);
    await countAt(at(1, '20:00'), 'close', [level(bottleId, 'THREE_QUARTERS', 2)]);
    // Both are corrected after the count.
    await moveAt(at(1, '20:10'), MovementType.DELIVERY, 720, delivery);
    await moveAt(at(1, '20:15'), MovementType.WASTAGE, 60, wastage);
    await closeDay(day, at(1, '20:30'));

    expect(expectedOf(await rowOf(day))).toBe(1020);
    const saved = await prisma.ingredientGuideLine.findFirstOrThrow({
      where: { inventoryItemId: bottleId, expectedParts: { not: null } },
    });
    expect(units(Number(saved.newStockParts))).toBe(720);
    expect(units(Number(saved.wastageParts))).toBe(60);
  });

  it('reads the changes once, however many days the items start from', async () => {
    const itemIds = [bottleId, bagId];
    for (const name of ['Honey', 'Cocoa', 'Sugar', 'Syrup']) {
      itemIds.push(await addItem({ name, critical: false }));
    }
    await saveRecipe(-20, Object.fromEntries(itemIds.map((id) => [id, 10])));

    const counting = new PrismaService({
      datasources: { db: { url: testDatabaseUrl } },
      log: [{ emit: 'event', level: 'query' }],
    });
    let reads = 0;
    (
      counting as unknown as {
        $on: (event: 'query', run: (event: Prisma.QueryEvent) => void) => void;
      }
    ).$on('query', ({ query }) => {
      // The event of a COMMIT can come after the answer.
      if (/^\s*SELECT/i.test(query)) reads += 1;
    });
    const counted = new IngredientGuideService(counting, new RecipesService(counting));
    const readsFor = async (day: OpenTradingDay, time: Date) => {
      const closingId = await closeOnly(day, time);
      reads = 0;
      await counted.saveForClosing(closingId);
      return reads;
    };

    try {
      const first = await startDay(0);
      await countAt(at(0, '20:00'), 'close', itemIds.map((id) => level(id, 'FULL')));
      await closeDay(first, at(0, '20:30'));
      const second = await startDay(1);
      await saleAt(at(1, '12:00'), 1);
      const withOneStart = await readsFor(second, at(1, '20:30'));

      // Each day another item gets a full count, so every item has its own start.
      for (const [index, id] of itemIds.entries()) {
        const day = await startDay(index + 2);
        await saleAt(at(index + 2, '12:00'), 1);
        await countAt(at(index + 2, '20:00'), 'close', [level(id, 'FULL')]);
        await saleAt(at(index + 2, '20:10'), 2);
        await closeDay(day, at(index + 2, '20:30'));
      }
      const last = await startDay(8);
      await saleAt(at(8, '12:00'), 1);
      expect(await readsFor(last, at(8, '20:30'))).toBe(withOneStart);

      const rows = (await reports.getForDay(last)).rows;
      const left = itemIds.map((id) =>
        expectedOf(rows.find(({ inventoryItemId }) => inventoryItemId === id)!),
      );
      // Counted on day 2 to 7. After that, 10 for each drink. The first three
      // counts agreed with the guide, so their exact amounts went on.
      expect(left).toEqual([
        340 - 180, 950 - 150, 280 - 120, 360 - 90, 360 - 60, 360 - 30,
      ]);
    } finally {
      await counting.$disconnect();
    }
  });

  it('Suggestion_SmallSalesAcceptedForTenDays_StillGoesDown', async () => {
    await fullNight();
    const levels: StockLevel[] = [
      'FULL', 'FULL', 'THREE_QUARTERS', 'THREE_QUARTERS', 'TWO_THIRDS',
      'TWO_THIRDS', 'HALF', 'HALF', 'HALF', 'ONE_THIRD',
    ];
    let day!: OpenTradingDay;
    for (const [index, answer] of levels.entries()) {
      day = await startDay(index + 1);
      await saleAt(at(index + 1, '12:00'), 1);
      await countAt(at(index + 1, '20:00'), 'close', [level(bagId, answer)]);
      await closeDay(day, at(index + 1, '20:30'));
    }

    const row = await rowOf(day, bagId);
    expect(expectedOf(row)).toBe(400);
    expect(row.recent).toHaveLength(7);
    expect(row.recent.map(({ isGap }) => isGap)).not.toContain(true);
    expect(row.recent.at(-1)!.businessDate).toBe('2024-06-11');
  });

  it('carries the exact amount through the opening of a critical item', async () => {
    await fullNight();
    let day!: OpenTradingDay;
    for (const index of [1, 2]) {
      day = await startDay(index);
      await countAt(at(index, '08:00'), 'open', [level(bottleId, 'FULL')]);
      await saleAt(at(index, '12:00'), 1);
      await countAt(at(index, '20:00'), 'close', [level(bottleId, 'FULL')]);
      await closeDay(day, at(index, '20:30'));
    }
    expect(expectedOf(await rowOf(day))).toBe(290);
  });

  it('Size_ChangedAfterCount_DoesNotCreateGap', async () => {
    await fullNight();
    await prisma.inventoryItem.update({
      where: { id: bottleId },
      data: { fullSize: 400, packSize: 400 },
    });
    const day = await startDay(1);
    await countAt(at(1, '20:00'), 'close', [level(bottleId, 'FULL')]);
    await closeDay(day, at(1, '20:30'));

    const row = await rowOf(day);
    expect(expectedOf(row)).toBe(400);
    expect(units(row.gapParts)).toBe(0);
    expect(row.recent.map(({ fullSize }) => fullSize)).toEqual([360, 400]);
  });

  it('Void_SaleSinceCount_IsNotSubtracted', async () => {
    await fullNight();
    const day = await startDay(1);
    const sale = await saleAt(at(1, '12:00'), 3);
    await saleAt(at(1, '12:05'), 3, { voids: sale });
    await countAt(at(1, '20:00'), 'close', [level(bagId, 'FULL')]);
    await closeDay(day, at(1, '20:30'));

    expect(expectedOf(await rowOf(day, bagId))).toBe(1000);
  });

  describe('fewer and extra coffee shots', () => {
    /** One shot is 15 g, and the recipe of a latte has 60 g. */
    const setShot = () =>
      prisma.inventoryItem.update({
        where: { id: bagId },
        data: { shotParts: toStockParts(15) },
      });
    const beansAfter = async (sell: () => Promise<unknown>) => {
      await fullNight();
      const day = await startDay(1);
      await sell();
      await countAt(at(1, '20:00'), 'close', [
        level(bottleId, 'FULL'),
        level(bagId, 'HALF'),
      ]);
      await closeDay(day, at(1, '20:30'));
      return day;
    };

    it('takes off what each drink used, when the same drink was sold in different ways', async () => {
      await setShot();
      const day = await beansAfter(async () => {
        await saleAt(at(1, '10:00'), 3);
        await saleAt(at(1, '11:00'), 2, { shotChange: 1 });
        await saleAt(at(1, '12:00'), 1, { shotChange: -1 });
        await saleAt(at(1, '13:00'), 1, { shotChange: 2 });
      });

      // 7 drinks of 60 g, and 2 - 1 + 2 = 3 shots of 15 g.
      expect(expectedOf(await rowOf(day, bagId))).toBe(1000 - 420 - 45);
      expect(expectedOf(await rowOf(day))).toBe(360 - 7 * 35);
    });

    it('takes one shot for the two drinks of "buy one, take one"', async () => {
      await setShot();
      const day = await beansAfter(() =>
        saleAt(at(1, '10:00'), 1, { servings: 2, shotChange: 1 }),
      );

      expect(expectedOf(await rowOf(day, bagId))).toBe(1000 - 120 - 15);
    });

    it('leaves out an order that was cancelled the same day', async () => {
      await setShot();
      const day = await beansAfter(async () => {
        const id = await saleAt(at(1, '10:00'), 2, { shotChange: 2 });
        await saleAt(at(1, '10:05'), -2, { shotChange: 2, voids: id });
      });

      expect(expectedOf(await rowOf(day, bagId))).toBe(1000);
    });

    it('keeps a closed day when the order is cancelled or the shot amount changes later', async () => {
      await setShot();
      let id = '';
      const day = await beansAfter(async () => {
        id = await saleAt(at(1, '10:00'), 1, { shotChange: 1 });
      });
      await startDay(2);
      await saleAt(at(2, '09:00'), -1, { shotChange: 1, voids: id });
      await prisma.inventoryItem.update({
        where: { id: bagId },
        data: { shotParts: toStockParts(30) },
      });

      expect(expectedOf(await rowOf(day, bagId))).toBe(1000 - 75);
    });

    it('changes nothing while no item has a shot amount', async () => {
      const day = await beansAfter(() =>
        saleAt(at(1, '10:00'), 1, { shotChange: 2 }),
      );

      expect(expectedOf(await rowOf(day, bagId))).toBe(940);
    });
  });

  describe('a saved day', () => {
    /** Five drinks from a full bag, and the bag is half full. */
    const savedDay = async () => {
      await fullNight();
      const day = await startDay(1);
      const sale = await saleAt(at(1, '12:00'), 5);
      await countAt(at(1, '20:00'), 'close', [level(bagId, 'HALF')]);
      await closeDay(day, at(1, '20:30'));
      return { day, sale, before: await reports.getForDay(day) };
    };

    it('Void_AfterCountOfEarlierSale_KeepsSavedGap', async () => {
      const { day, sale, before } = await savedDay();
      await startDay(2);
      await saleAt(at(2, '09:00'), 5, { voids: sale });

      expect(await reports.getForDay(day)).toEqual(before);
    });

    it('Recipe_ChangedToday_KeepsEarlierDays', async () => {
      const { day, before } = await savedDay();
      await saveRecipe(1, { [bottleId]: 10, [bagId]: 90 });
      await prisma.inventoryItem.update({
        where: { id: bagId },
        data: { name: 'New beans', unit: 'sack', fullSize: 500, packSize: 500 },
      });
      expect(await reports.getForDay(day)).toEqual(before);
    });

    it('is saved once, also when two requests arrive together', async () => {
      await fullNight();
      const day = await startDay(1);
      await countAt(at(1, '20:00'), 'close', [level(bagId, 'HALF')]);
      const closingId = await closeOnly(day, at(1, '20:30'));
      const log = jest.spyOn(Logger.prototype, 'error').mockImplementation();
      await Promise.all([1, 2, 3].map(() => guide.saveForClosing(closingId)));
      const saved = await prisma.ingredientGuide.findMany({
        where: { dayClosingId: closingId },
      });
      await guide.saveForClosing(closingId);

      expect(saved).toHaveLength(1);
      expect(log).not.toHaveBeenCalled();
      expect(
        await prisma.ingredientGuide.findMany({
          where: { dayClosingId: closingId },
        }),
      ).toEqual(saved);
    });
  });

  describe('a day that is opened again', () => {
    it.each([
      // 21:30 in the shop: a real sale, after the closing count.
      ['the same evening', at(1, '13:30'), 940],
      // 08:05 the next morning: one that was forgotten.
      ['the next morning', at(2, '00:05'), 880],
    ])('puts a sale of %s on the right side of the closing count', async (_when, time, expected) => {
      await fullNight();
      const day = await startDay(1);
      await saleAt(at(1, '10:00'));
      await countAt(at(1, '12:00'), 'close', [level(bagId, 'FULL')]);
      const first = await closeDay(day, at(1, '12:30'));
      expect(expectedOf(await rowOf(day, bagId))).toBe(940);

      await reopen(day, first);
      await saleAt(time);
      await closeDay(day, at(2, '00:30'));
      expect(expectedOf(await rowOf(day, bagId))).toBe(expected);

      // The next day counts it only when this one did not.
      const next = await startDay(2);
      await countAt(at(2, '12:00'), 'close', [level(bagId, 'FULL')]);
      await closeDay(next, at(2, '12:30'));
      expect(expectedOf(await rowOf(next, bagId))).toBe(880);
    });

    it('shows no figures while it is open, and then the ones of the last closing', async () => {
      await fullNight();
      const day = await startDay(1);
      await countAt(at(1, '12:00'), 'close', [level(bagId, 'FULL')]);
      const first = await closeDay(day, at(1, '12:30'));
      await reopen(day, first);
      expect(await reports.getForDay(day)).toMatchObject({
        state: 'DAY_OPEN',
        rows: [],
        days: [{ state: 'SAVED' }],
      });

      // The recipe of its own date still counts.
      await saveRecipe(2, { [bagId]: 100 });
      await saleAt(at(2, '00:05'));
      const second = await closeDay(day, at(2, '00:30'));
      const report = await reports.getForDay(day);
      expect(report.days).toHaveLength(2);
      const row = report.rows.find(({ inventoryItemId }) => inventoryItemId === bagId)!;
      expect(expectedOf(row)).toBe(940);
      expect(row.recent).toHaveLength(2);
      const saved = await prisma.ingredientGuide.findMany({
        where: { dayClosing: { tradingDayId: day.id } },
        orderBy: { recordedAt: 'asc' },
        select: { dayClosingId: true },
      });
      expect(saved.map(({ dayClosingId }) => dayClosingId)).toEqual([first, second]);
    });

    it('compares the second closing with the new count, and starts the next day from it', async () => {
      await fullNight();
      const day = await startDay(1);
      await countAt(at(1, '08:00'), 'open', [level(bottleId, 'FULL')]);
      await saleAt(at(1, '10:00'));
      await countAt(at(1, '12:00'), 'close', [
        level(bottleId, 'FULL'),
        level(bagId, 'FULL'),
      ]);
      const first = await closeDay(day, at(1, '12:30'));
      // 360 - 35 ml and 1000 - 60 g.
      expect(expectedOf(await rowOf(day))).toBe(325);
      expect(expectedOf(await rowOf(day, bagId))).toBe(940);

      await reopen(day, first, at(1, '12:40'));
      await saleAt(at(1, '13:00'), 5);
      const { countAgain } = await counts.closingSheet();
      const again = await counts.submit({
        clientGeneratedId: randomUUID(),
        phase: 'close',
        submittedByStaffMemberId: staffId,
        reopeningId: countAgain!.reopeningId,
        lines: [level(bottleId, 'HALF'), level(bagId, 'HALF')],
      } as SubmitStockCountDto);
      await prisma.stockCount.update({
        where: { id: again.id },
        data: { recordedAt: at(1, '13:30'), cutOffAt: at(1, '13:30') },
      });
      await closeDay(day, at(1, '13:40'));

      // Six drinks since the morning and since last night: 360 - 210 ml and
      // 1000 - 360 g. Not five drinks since the first closing count.
      const bottle = await rowOf(day);
      expect(expectedOf(bottle)).toBe(150);
      expect(bottle).toMatchObject({
        startedOn: '2024-06-02',
        counted: { level: 'HALF' },
      });
      const bag = await rowOf(day, bagId);
      expect(expectedOf(bag)).toBe(640);
      expect(bag).toMatchObject({
        startedOn: '2024-06-01',
        counted: { level: 'HALF' },
        isGap: false,
      });

      const next = await startDay(2);
      await saleAt(at(2, '10:00'));
      await countAt(at(2, '12:00'), 'close', [level(bagId, 'HALF')]);
      await closeDay(next, at(2, '12:30'));
      const nextBag = await rowOf(next, bagId);
      // The new count agreed, so its exact 640 g go on: 640 - 60.
      expect(expectedOf(nextBag)).toBe(580);
      expect(nextBag).toMatchObject({ startedOn: '2024-06-02' });
    });

    it('saves nothing for a closing that was opened again', async () => {
      const day = await startDay(1);
      const first = await closeOnly(day, at(1, '12:30'));
      await reopen(day, first);
      await guide.saveForClosing(first);
      expect(
        await prisma.ingredientGuide.count({
          where: { dayClosing: { tradingDayId: day.id } },
        }),
      ).toBe(0);
    });

    it('does not go on with an amount of the morning that its first closing saved', async () => {
      await fullNight();
      const day = await startDay(1);
      const delivery = await moveAt(at(1, '07:10'), MovementType.DELIVERY, 360);
      await saleAt(at(1, '07:30'));
      await countAt(at(1, '08:00'), 'open', [level(bottleId, 'FULL', 1)]);
      await countAt(at(1, '12:00'), 'close', [level(bottleId, 'FULL', 1)]);
      const first = await closeDay(day, at(1, '12:30'));
      expect(expectedOf(await rowOf(day))).toBe(685);

      // Two cans came, so the morning has a gap. The day then starts from its count.
      await reopen(day, first);
      await moveAt(at(2, '00:05'), MovementType.DELIVERY, 720, delivery);
      await closeDay(day, at(2, '00:30'));
      const row = await rowOf(day);
      expect(row.openingIsGap).toBe(true);
      expect(expectedOf(row)).toBe(720);
    });
  });

  it('Recipe_SaleAfterMidnight_UsesBusinessDate', async () => {
    await fullNight();
    await saveRecipe(2, { [bottleId]: 35, [bagId]: 100 });
    const day = await startDay(1);
    await saleAt(at(2, '00:20'), 1);
    await countAt(at(2, '00:30'), 'close', [level(bagId, 'FULL')]);
    await closeDay(day, at(2, '00:40'));

    expect(expectedOf(await rowOf(day, bagId))).toBe(940);
  });

  it('asks for the amount of a size that is known from a size that is off', async () => {
    const mocha = await addProduct('Mocha');
    await saveRecipe(-20, { [bottleId]: 35 }, undefined, mocha);
    await saveRecipe(-10, null, { [bottleId]: 35, [bagId]: 60 }, mocha);
    await prisma.productVariant.update({
      where: { id: mocha.largeId },
      data: { active: false },
    });
    await fullNight();
    const day = await startDay(1);
    await saleAt(at(1, '12:00'), 1, { sizeId: mocha.regularId, name: 'Mocha' });
    await closeDay(day, at(1, '20:30'));

    expect(await rowOf(day, bagId)).toMatchObject({
      expected: null,
      reason: 'AMOUNT_MISSING',
      drinks: ['Mocha'],
    });
    expect(expectedOf(await rowOf(day))).toBe(325);
  });

  it('Suggestion_SoldDrinkWithoutList_SaysMayBeTooHigh', async () => {
    const croissant = await addProduct('Croissant');
    await fullNight();
    const day = await startDay(1);
    await saleAt(at(1, '12:00'), 1, {
      sizeId: croissant.regularId,
      name: 'Croissant',
    });
    await countAt(at(1, '20:00'), 'close', [level(bagId, 'FULL')]);
    await closeDay(day, at(1, '20:30'));
    expect(await rowOf(day, bagId)).toMatchObject({ drinks: ['Croissant'] });

    // The exact amount goes on, and so does the doubt.
    const next = await startDay(2);
    await countAt(at(2, '20:00'), 'close', [level(bagId, 'FULL')]);
    await closeDay(next, at(2, '20:30'));
    expect(await rowOf(next, bagId)).toMatchObject({
      drinks: ['Croissant'],
      recent: [
        { mayBeTooHigh: false },
        { mayBeTooHigh: true },
        { mayBeTooHigh: true },
      ],
    });
  });

  it('ignores a product that uses no ingredients, from the day that this starts', async () => {
    const bread = await addProduct('Bread');
    const sellBread = (day: number) =>
      saleAt(at(day, '12:00'), 3, { sizeId: bread.regularId, name: 'Bread' });
    const sellAndClose = async (day: number) => {
      const open = await startDay(day);
      await sellBread(day);
      await countAt(at(day, '20:00'), 'close', [level(bagId, 'FULL')]);
      await closeDay(open, at(day, '20:30'));
      return open;
    };
    await fullNight();
    const before = await sellAndClose(1);
    const saved = await rowOf(before, bagId);
    expect(saved.drinks).toEqual(['Bread']);

    await saveRecipe(2, {}, {}, bread, true);
    const after = await sellAndClose(2);

    // The amount of the night before goes on, but the doubt about bread is over.
    expect(await rowOf(after, bagId)).toMatchObject({
      drinks: [],
      expected: saved.expected,
      recent: [
        { mayBeTooHigh: false },
        { mayBeTooHigh: true },
        { mayBeTooHigh: false },
      ],
    });
    expect(await rowOf(before, bagId)).toEqual(saved);
  });

  it.each([
    ['has the same name', 'Bread'],
    ['had the same name when it was sold', 'Loaf'],
  ])(
    'keeps the warning of another product that %s as the marked one',
    async (_, nameNow) => {
      const other = await addProduct(nameNow);
      const bread = await addProduct('Bread');
      await fullNight();
      const before = await startDay(1);
      await saleAt(at(1, '12:00'), 3, { sizeId: other.regularId, name: 'Bread' });
      await countAt(at(1, '20:00'), 'close', [level(bagId, 'FULL')]);
      await closeDay(before, at(1, '20:30'));

      await saveRecipe(2, {}, {}, bread, true);
      const after = await startDay(2);
      await countAt(at(2, '20:00'), 'close', [level(bagId, 'FULL')]);
      await closeDay(after, at(2, '20:30'));

      expect(await rowOf(after, bagId)).toMatchObject({ drinks: ['Bread'] });
    },
  );

  it('ends the warning for an item that was last counted before the mark', async () => {
    const bread = await addProduct('Bread');
    const melt = await addProduct('Tuna melt');
    await saveRecipe(1, { [bottleId]: 35 }, undefined, melt);
    await fullNight();
    const sell = async (day: number) => {
      const open = await startDay(day);
      await saleAt(at(day, '12:00'), 1, { sizeId: bread.regularId, name: 'Bread' });
      await saleAt(at(day, '13:00'), 1, {
        sizeId: melt.regularId,
        name: 'Tuna melt',
      });
      await closeDay(open, at(day, '20:30'));
      return open;
    };
    expect(await rowOf(await sell(1))).toMatchObject({ drinks: ['Bread'] });

    await saveRecipe(2, {}, {}, bread, true);
    await saveRecipe(2, {}, {}, melt, true);
    const row = await rowOf(await sell(2));

    expect(row.drinks).toEqual([]);
    // What the old recipe used on the first day stays used.
    expect(expectedOf(row)).toBe(325);
  });

  it('still takes off the cup of a product that uses no ingredients', async () => {
    const cupId = await addItem({
      name: 'Cup',
      unit: 'pcs',
      countMethod: 'QUANTITY',
      reconciled: true,
      baseUnit: null,
      fullSize: null,
      packName: null,
      packSize: null,
    });
    const bread = await addProduct('Bread');
    await prisma.productVariant.update({
      where: { id: bread.regularId },
      data: { cupInventoryItemId: cupId },
    });
    await saveRecipe(1, {}, {}, bread, true);
    const day = await startDay(1);
    await countAt(at(1, '08:00'), 'open', [
      { inventoryItemId: cupId, quantity: 50, storageQuarters: 0 },
    ] as SubmitStockCountLineInput[]);
    await saleAt(at(1, '12:00'), 3, { sizeId: bread.regularId, name: 'Bread' });

    const expected = await new PackagingReconciliationService(prisma).getExpectedAt(
      day,
      { phase: StockCountPhase.CLOSE, cutOffAt: at(1, '20:00') },
      [cupId],
    );
    expect(expected.get(cupId)).toBe(47);
  });

  it('leaves out cups, and names an item that no recipe uses', async () => {
    const cupId = await addItem({
      name: 'Cup',
      unit: 'pcs',
      countMethod: 'QUANTITY',
      reconciled: true,
      baseUnit: null,
      fullSize: null,
      packName: null,
      packSize: null,
    });
    const syrupId = await addItem({ name: 'Syrup' });
    await fullNight();
    const day = await startDay(1);
    await closeDay(day, at(1, '20:30'));

    expect(await rowOf(day, cupId)).toBeUndefined();
    expect(await rowOf(day, syrupId)).toMatchObject({ reason: 'NOT_IN_RECIPE' });
  });

  describe('when the figures are not there', () => {
    it('gives up in time when many queries are slow', async () => {
      await fullNight();
      const day = await startDay(1);
      const closingId = await closeOnly(day, at(1, '20:30'));
      jest.spyOn(Logger.prototype, 'error').mockImplementation();
      const slow = new IngredientGuideService(prisma, {
        versionsOf: async (
          _ids: string[],
          _options: object,
          client: Prisma.TransactionClient,
        ) => {
          for (let query = 0; query < 10; query += 1) {
            await client.$executeRaw`SELECT pg_sleep(1.5)`;
          }
          return new Map();
        },
      } as unknown as RecipesService);
      const started = Date.now();
      await slow.saveForClosing(closingId);

      expect(Date.now() - started).toBeLessThan(7000);
      expect((await reports.getForDay(day)).state).toBe('NOT_SAVED');
    }, 20_000);

    it('does not throw, logs it, and tells the owner', async () => {
      await fullNight();
      const day = await startDay(1);
      const closingId = await closeOnly(day, at(1, '20:30'));
      const log = jest.spyOn(Logger.prototype, 'error').mockImplementation();
      const broken = new IngredientGuideService(prisma, {
        versionsOf: () => Promise.reject(new Error('no recipes')),
      } as unknown as RecipesService);

      await expect(broken.saveForClosing(closingId)).resolves.toBeUndefined();
      expect(log).toHaveBeenCalledWith(
        expect.stringContaining(closingId),
        expect.stringContaining('no recipes'),
      );
      expect(await reports.getForDay(day)).toMatchObject({
        state: 'NOT_SAVED',
        rows: [],
        days: [
          { businessDate: '2024-06-01', state: 'SAVED' },
          { businessDate: '2024-06-02', state: 'NOT_SAVED' },
        ],
      });
    });

    it('says so for an open day and for a day before the guide', async () => {
      const day = await startDay(0);
      expect(await reports.getForDay(day)).toMatchObject({ state: 'DAY_OPEN' });
      const closingId = await closeOnly(day, at(0, '20:30'));
      await prisma.dayClosing.update({
        where: { id: closingId },
        data: { keepsIngredientGuide: false },
      });
      await guide.saveForClosing(closingId);
      expect(await reports.getForDay(day)).toMatchObject({
        state: 'BEFORE_GUIDE',
        rows: [],
      });
    });
  });

  it('Constraint_InvalidRow_IsRefusedByDatabase', async () => {
    await fullNight();
    const line = await prisma.ingredientGuideLine.findFirstOrThrow({
      where: { inventoryItemId: bagId },
    });
    const day = await startDay(1);
    await countAt(at(1, '20:00'), 'close', [level(bagId, 'FULL')]);
    await closeDay(day, at(1, '20:30'));
    const compared = await prisma.ingredientGuideLine.findFirstOrThrow({
      where: { inventoryItemId: bagId, expectedParts: { not: null } },
    });
    const change = (id: string, data: Prisma.IngredientGuideLineUpdateInput) =>
      prisma.ingredientGuideLine.update({ where: { id }, data });

    for (const [id, data, name] of [
      [line.id, { noNumberReason: null }, 'expected_check'],
      [compared.id, { expectedParts: 1n }, 'expected_check'],
      [compared.id, { noNumberReason: 'SIZE_MISSING' }, 'expected_check'],
      [compared.id, { countedParts: -1n }, 'amounts_check'],
      [compared.id, { isGap: null }, 'gap_check'],
      [compared.id, { carriedCounterParts: null }, 'gap_check'],
      [compared.id, { packName: null }, 'sizes_check'],
      [compared.id, { fullSize: 0 }, 'sizes_check'],
      [line.id, { phase: 'OPEN' }, 'opening_check'],
    ] as const) {
      await expect(change(id, data)).rejects.toThrow(
        `ingredient_guide_lines_${name}`,
      );
    }
    const { dayClosingId } = await prisma.ingredientGuide.findUniqueOrThrow({
      where: { id: line.ingredientGuideId },
    });
    await expect(
      prisma.ingredientGuide.create({ data: { dayClosingId } }),
    ).rejects.toMatchObject({ code: 'P2002' });
  });

  describe('through the running API', () => {
    const send = async <Body>(
      method: string,
      path: string,
      role: Role | null,
      body?: unknown,
    ) => {
      const response = await fetch(`${url}${path}`, {
        method,
        headers: {
          'Content-Type': 'application/json',
          ...(role ? { Cookie: cookies[role] } : {}),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      return { status: response.status, body: (await response.json()) as Body };
    };
    const path = `/inventory/ingredient-guide?businessDate=${HTTP_DAY}`;
    const openRealDay = () =>
      prisma.tradingDay.create({
        data: {
          businessDate: new Date(HTTP_DAY),
          status: TradingDayStatus.OPEN,
          // The newest open day is the current one.
          openedAt: new Date('2096-01-01T00:00:00.000Z'),
          openingFloatCents: 0,
          openedByStaffMemberId: staffId,
        },
      });
    const close = () =>
      send<Record<string, unknown>>('POST', '/trading-day/close', Role.STAFF, {
        clientGeneratedId: randomUUID(),
        actualCashCents: 0,
        closedByStaffMemberId: staffId,
      });

    it('Access_StaffRole_IsRefusedOnEveryOwnerRoute', async () => {
      expect((await send('GET', path, null)).status).toBe(401);
      expect((await send('GET', path, Role.STAFF)).status).toBe(403);
      expect(await send('GET', path, Role.ADMIN)).toMatchObject({
        status: 200,
        body: { state: 'NO_DAY', rows: [], days: [] },
      });
      expect(
        (await send('GET', '/inventory/ingredient-guide', Role.ADMIN)).status,
      ).toBe(400);
    });

    it('saves the figures at Close Day, and tells staff nothing about them', async () => {
      await openRealDay();
      const closed = await close();

      expect(closed.status).toBe(201);
      expect(JSON.stringify(closed.body)).not.toMatch(/guide/i);
      const { body } = await send<IngredientGuideReport>('GET', path, Role.ADMIN);
      expect(body.state).toBe('SAVED');
      expect(
        body.rows.find(({ inventoryItemId }) => inventoryItemId === bagId),
      ).toMatchObject({ itemName: 'Coffee beans', reason: 'NOT_IN_RECIPE' });
    });

    it('shows staff nothing of a reopened day, and the owner the last figures', async () => {
      const { id } = await openRealDay();
      const firstId = randomUUID();
      const closeAgain = (clientGeneratedId: string, more = {}) =>
        send<Record<string, unknown>>('POST', '/trading-day/close', Role.STAFF, {
          clientGeneratedId,
          actualCashCents: 0,
          closedByStaffMemberId: staffId,
          ...more,
        });
      const savedFor = async () =>
        (
          await prisma.ingredientGuide.findMany({
            where: { dayClosing: { tradingDayId: id } },
            orderBy: { recordedAt: 'asc' },
          })
        ).map(({ dayClosingId }) => dayClosingId);
      expect((await closeAgain(firstId)).status).toBe(201);

      const reopeningId = randomUUID();
      const reopenIt = (role: Role) =>
        send('POST', `/trading-day/${id}/reopen`, role, {
          clientGeneratedId: reopeningId,
          reason: 'Late entry',
        });
      expect((await reopenIt(Role.STAFF)).status).toBe(403);
      expect((await reopenIt(Role.ADMIN)).status).toBe(201);
      expect((await send('GET', path, Role.STAFF)).status).toBe(403);
      expect((await send('GET', path, Role.ADMIN)).body).toMatchObject({
        state: 'DAY_OPEN',
        rows: [],
      });

      // A late repeat of the first closing changes nothing.
      expect((await closeAgain(firstId)).body.id).toBe(firstId);
      expect(await savedFor()).toEqual([firstId]);
      expect((await closeAgain(randomUUID())).status).toBe(409);
      expect(await savedFor()).toEqual([firstId]);

      const secondId = randomUUID();
      const closed = await closeAgain(secondId, { businessDate: HTTP_DAY, reopeningId });
      expect(closed.status).toBe(201);
      expect(JSON.stringify(closed.body)).not.toMatch(/guide|ingredient/i);
      expect(await savedFor()).toEqual([firstId, secondId]);
      expect((await send('GET', path, Role.ADMIN)).body).toMatchObject({
        state: 'SAVED',
      });
    });

    it('saves the figures once when four requests close the day together', async () => {
      const { id } = await openRealDay();
      const log = jest.spyOn(Logger.prototype, 'error').mockImplementation();
      const closed = await Promise.all([close(), close(), close(), close()]);

      expect(closed.map(({ status }) => status)).toEqual([201, 201, 201, 201]);
      expect(new Set(closed.map(({ body }) => body.id)).size).toBe(1);
      expect(
        await prisma.ingredientGuide.count({
          where: { dayClosing: { tradingDayId: id } },
        }),
      ).toBe(1);
      expect(log).not.toHaveBeenCalled();
    });

    it('closes the day when a query is too slow', async () => {
      await openRealDay();
      const log = jest.spyOn(Logger.prototype, 'error').mockImplementation();
      jest
        .spyOn(app.get(RecipesService, { strict: false }), 'versionsOf')
        .mockImplementation(async (_ids, _options, client) => {
          await (client as Prisma.TransactionClient)
            .$executeRaw`SELECT pg_sleep(4)`;
          return new Map();
        });
      const started = Date.now();

      expect((await close()).status).toBe(201);
      expect(Date.now() - started).toBeLessThan(3500);
      expect(log).toHaveBeenCalledWith(
        expect.stringContaining('were not saved'),
        expect.stringContaining('statement timeout'),
      );
      expect((await send('GET', path, Role.ADMIN)).body).toMatchObject({
        state: 'NOT_SAVED',
      });
    }, 20_000);

    it('closes the day when the figures cannot be saved', async () => {
      await openRealDay();
      jest.spyOn(Logger.prototype, 'error').mockImplementation();
      jest
        .spyOn(app.get(RecipesService, { strict: false }), 'versionsOf')
        .mockRejectedValue(new Error('no recipes'));

      expect((await close()).status).toBe(201);
      expect((await send('GET', path, Role.ADMIN)).body).toMatchObject({
        state: 'NOT_SAVED',
      });
    });
  });
});
