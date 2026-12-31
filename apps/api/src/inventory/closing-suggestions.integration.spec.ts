import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { Logger } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import {
  type ClosingSuggestions,
  type IngredientGuideReport,
  PARTS_PER_BASE_UNIT,
  RecipeUse,
  type RestockStatusResult,
  toStockParts,
} from '@coffee-shop/shared';
import type { SubmitStockCountLineInput } from '@coffee-shop/shared';
import {
  DayType,
  LineDiscountKind,
  MovementType,
  OrderStatus,
  type Prisma,
  Role,
  SaleKind,
  ServiceType,
  StockLevel,
  TradingDayStatus,
} from '@prisma/client';
import { AppModule } from '../app.module';
import { AUTH_COOKIE_NAME } from '../auth/auth.constants';
import { configureApp } from '../configure-app';
import { PrismaService } from '../prisma/prisma.service';
import {
  type OpenTradingDay,
  TradingDayService,
} from '../trading-day/trading-day.service';
import { BuyListService } from './buy-list.service';
import { ClosingSuggestionsService } from './closing-suggestions.service';
import { IngredientGuideReportService } from './ingredient-guide-report.service';
import { IngredientGuideService } from './ingredient-guide.service';
import type { SubmitStockCountDto } from './inventory.dto';
import { RestockService } from './restock.service';
import { StockCountsService } from './stock-counts.service';

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = testDatabaseUrl ? describe : describe.skip;

describeWithDatabase('Suggestions at closing, against Postgres', () => {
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
  let suggestions: ClosingSuggestionsService;
  let guide: IngredientGuideService;
  let reports: IngredientGuideReportService;
  let restock: RestockService;
  let buyList: BuyListService;
  let locationId: string;
  let openDay: OpenTradingDay | null = null;
  let orderNumber = 0;
  let bottleId: string;
  let bagId: string;
  let latte: string;

  const at = (day: number, time: string) => {
    const [hours, minutes] = time.split(':').map(Number);
    return new Date(Date.UTC(2023, 2, 1 + day, hours, minutes));
  };
  const dateOf = (day: number) => at(day, '00:00').toISOString().slice(0, 10);

  const addItem = async (
    data: Partial<Prisma.InventoryItemUncheckedCreateInput> = {},
  ) => {
    const { id } = await prisma.inventoryItem.create({
      data: {
        sku: `suggest-${randomUUID()}`,
        name: 'Hazelnut syrup',
        categoryId: stockCategoryId,
        unit: 'bottle',
        countMethod: 'LEVEL',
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
  const addMilk = () =>
    addItem({
      name: 'Oat drink',
      unit: 'carton',
      countMethod: 'QUANTITY',
      fullSize: 1000,
      packName: null,
      packSize: null,
      openOneMeasured: true,
    });

  const addLid = () =>
    addItem({
      name: 'Lid 12 oz',
      unit: 'pcs',
      countMethod: 'QUANTITY',
      reconciled: true,
      baseUnit: 'PIECE',
      fullSize: null,
      packName: null,
      packSize: null,
    });

  const addDrink = async (
    name: string,
    recipe: Record<string, number> | null,
    cupInventoryItemId?: string,
  ) => {
    const product = await prisma.product.create({
      data: {
        sku: `suggest-${randomUUID()}`,
        name,
        categoryId,
        variants: {
          create: {
            name: 'Regular',
            priceCents: 10_000,
            sortWeight: 0,
            cupInventoryItemId,
          },
        },
      },
      include: { variants: true },
    });
    const variantId = product.variants[0]!.id;
    if (recipe) await saveRecipe(-30, variantId, recipe);
    return variantId;
  };

  const saveRecipe = async (
    day: number,
    productVariantId: string,
    recipe: Record<string, number>,
  ) => {
    const { productId } = await prisma.productVariant.findUniqueOrThrow({
      where: { id: productVariantId },
    });
    const items = await prisma.inventoryItem.findMany({
      where: { id: { in: Object.keys(recipe) } },
    });
    await prisma.recipeSave.create({
      data: {
        clientGeneratedId: randomUUID(),
        productId,
        number: 1 + (await prisma.recipeSave.count({ where: { productId } })),
        startsOn: at(day, '00:00'),
        savedByUserId: users[Role.ADMIN],
        versions: {
          create: {
            productVariantId,
            lines: {
              create: Object.entries(recipe).map(([inventoryItemId, amount]) => ({
                inventoryItemId,
                use: RecipeUse.AMOUNT,
                amountParts: toStockParts(amount),
                baseUnit: items.find(({ id }) => id === inventoryItemId)!.baseUnit,
              })),
            },
          },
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
    answer: StockLevel,
    more: Partial<SubmitStockCountLineInput> = {},
  ) =>
    ({
      inventoryItemId,
      level: answer,
      storageQuarters: 0,
      ...more,
    }) as SubmitStockCountLineInput;
  const accepted = { suggestionResponse: 'ACCEPTED' } as Pick<
    SubmitStockCountLineInput,
    'suggestionResponse'
  >;
  const changed = { suggestionResponse: 'CHANGED' } as typeof accepted;

  const countInput = (
    phase: 'open' | 'close',
    lines: SubmitStockCountLineInput[],
    more: Partial<SubmitStockCountDto> = {},
  ) =>
    ({
      clientGeneratedId: randomUUID(),
      phase,
      submittedByStaffMemberId: staffId,
      lines,
      ...more,
    }) as SubmitStockCountDto;

  /** The save works everything out up to now. The count then gets its time. */
  const countAt = async (
    time: Date,
    phase: 'open' | 'close',
    lines: SubmitStockCountLineInput[],
    more: Partial<SubmitStockCountDto> = {},
  ) => {
    const saved = await counts.submit(countInput(phase, lines, more));
    await prisma.stockCount.update({
      where: { id: saved.id },
      data: {
        recordedAt: time,
        ...(more.correctsStockCountId ? {} : { cutOffAt: time }),
      },
    });
    return saved.id;
  };
  const lineOf = (stockCountId: string, inventoryItemId: string) =>
    prisma.stockCountLine.findUniqueOrThrow({
      where: {
        stockCountId_inventoryItemId: { stockCountId, inventoryItemId },
      },
    });

  const saleAt = async (
    time: Date,
    quantity = 1,
    sizeId = latte,
    name = 'Latte',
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
        correctsSaleId: voids,
        status: OrderStatus.COMPLETED,
        completedAt: time,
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
            packagingServingsSnapshot: 1,
            takesShots: false,
            shotChange: 0,
            lineTotalCents,
          },
        },
      },
    });
    return id;
  };
  const deliver = (inventoryItemId: string, time: Date, quantity: number) =>
    prisma.stockMovement.create({
      data: {
        clientGeneratedId: randomUUID(),
        inventoryItemId,
        locationId,
        businessDate: openDay!.businessDate,
        type: MovementType.DELIVERY,
        quantity,
        recordedByStaffMemberId: staffId,
        recordedAt: time,
      },
    });

  const closeDay = async (day: OpenTradingDay, time: Date) => {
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
        closingNumber: 1,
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
    await guide.saveForClosing(id);
  };

  /** One whole day. Each line gets its answer from what is suggested. */
  const wholeDay = async (
    day: number,
    drinks: number,
    lines: SubmitStockCountLineInput[],
  ) => {
    const started = await startDay(day);
    if (drinks > 0) await saleAt(at(day, '12:00'), drinks);
    const countId =
      lines.length > 0 ? await countAt(at(day, '20:00'), 'close', lines) : null;
    await closeDay(started, at(day, '20:30'));
    return { day: started, countId };
  };
  const fullNight = (lines?: SubmitStockCountLineInput[]) =>
    wholeDay(0, 0, lines ?? [level(bottleId, 'FULL'), level(bagId, 'FULL')]);

  const suggestionOf = async (itemId = bottleId) =>
    (await suggestions.list()).items.find(
      ({ inventoryItemId }) => inventoryItemId === itemId,
    );
  const rowOf = async (day: OpenTradingDay, itemId = bottleId) =>
    (await reports.getForDay(day)).rows.find(
      ({ inventoryItemId }) => inventoryItemId === itemId,
    )!;
  const units = (parts: number | bigint | null | undefined) =>
    parts == null ? null : Number(parts) / PARTS_PER_BASE_UNIT;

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

  beforeAll(async () => {
    process.env.JWT_SECRET = 'test-jwt-secret-with-at-least-32-characters';
    prisma = new PrismaService({ datasources: { db: { url: testDatabaseUrl } } });
    // The app finds the open day of the shop itself. These have their own place.
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PrismaService)
      .useValue(prisma)
      .overrideProvider(TradingDayService)
      .useValue({
        findCurrentOpenDay: () => Promise.resolve(openDay),
        toResponse: () => ({}),
      })
      .compile();
    app = moduleRef.createNestApplication<NestExpressApplication>({
      logger: false,
    });
    configureApp(app);
    await app.listen(0, '127.0.0.1');
    url = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
    const get = <Service>(service: new (...args: never[]) => Service) =>
      app.get<Service>(service, { strict: false });
    counts = get(StockCountsService);
    suggestions = get(ClosingSuggestionsService);
    guide = get(IngredientGuideService);
    reports = get(IngredientGuideReportService);
    restock = get(RestockService);
    buyList = get(BuyListService);

    await prisma.staffMember.create({
      data: { id: staffId, displayName: 'Maya', isActive: true },
    });
    await prisma.stockCategory.create({
      data: { id: stockCategoryId, name: `Suggest ${stockCategoryId}`, sortWeight: 1 },
    });
    await prisma.category.create({
      data: { id: categoryId, name: `Suggest ${categoryId}`, sortWeight: 999 },
    });
    for (const role of [Role.ADMIN, Role.STAFF]) {
      const username = `suggest_${role.toLowerCase()}_${users[role]}`;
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
    openDay = null;
    locationId = randomUUID();
    locationIds.push(locationId);
    await prisma.location.create({
      data: { id: locationId, name: `Suggest ${locationId}` },
    });
    bottleId = await addItem();
    bagId = await addItem({
      name: 'House beans',
      unit: 'bag',
      baseUnit: 'G',
      fullSize: 1000,
      packName: 'bag',
      packSize: 1000,
    });
    latte = await addDrink('Latte', { [bottleId]: 35, [bagId]: 60 });
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    const inDays = { tradingDay: { locationId } };
    await prisma.saleLine.deleteMany({ where: { sale: inDays } });
    await prisma.sale.deleteMany({ where: { ...inDays, kind: SaleKind.VOID } });
    await prisma.sale.deleteMany({ where: inDays });
    await prisma.dayClosing.deleteMany({ where: inDays });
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
    await prisma.tradingDay.deleteMany({ where: { locationId } });
    const ofProduct = { product: { categoryId } };
    await prisma.recipeVersion.deleteMany({ where: { recipeSave: ofProduct } });
    await prisma.recipeSave.deleteMany({ where: ofProduct });
    await prisma.productVariant.deleteMany({ where: ofProduct });
    await prisma.product.deleteMany({ where: { categoryId } });
    await prisma.parLevel.deleteMany({
      where: { inventoryItem: { categoryId: stockCategoryId } },
    });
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

  describe('what staff are shown', () => {
    it('Expected_TwoDrinksFromFullBottle_SuggestsThreeQuarters', async () => {
      await fullNight();
      const day = await startDay(1);
      await saleAt(at(1, '12:00'), 2);

      expect(await suggestionOf()).toEqual({
        inventoryItemId: bottleId,
        suggestion: { quantity: null, level: 'THREE_QUARTERS' },
        reason: null,
        mayBeTooHighFor: [],
      });

      const countId = await countAt(at(1, '20:00'), 'close', [
        level(bottleId, 'HALF', changed),
      ]);
      expect(await lineOf(countId, bottleId)).toMatchObject({
        level: 'HALF',
        suggestionResponse: 'CHANGED',
        suggestedLevel: 'THREE_QUARTERS',
        suggestedQuantity: null,
        acceptedCounterParts: null,
        acceptedFullSize: null,
      });
      await closeDay(day, at(1, '20:30'));

      // The next day starts from half: 180 less one drink is 145 ml.
      await startDay(2);
      await saleAt(at(2, '12:00'), 1);
      expect((await suggestionOf())?.suggestion?.level).toBe('ONE_THIRD');
    });

    it('starts from the changed answer, also when it is close to the suggestion', async () => {
      await fullNight();
      // Expected 290 ml. Two-thirds is 240, less than one step away.
      await wholeDay(1, 2, [level(bottleId, 'TWO_THIRDS', changed)]);
      const day = await startDay(2);
      await countAt(at(2, '20:00'), 'close', [level(bottleId, 'TWO_THIRDS')]);
      await closeDay(day, at(2, '20:30'));

      expect(units((await rowOf(day)).expected?.parts)).toBe(240);
    });

    it('starts from the changed answer when the suggestion could not be saved', async () => {
      await fullNight();
      const day = await startDay(1);
      await saleAt(at(1, '12:00'), 2);
      jest.spyOn(Logger.prototype, 'error').mockImplementation();
      const slow = jest
        .spyOn(guide, 'expectedAt')
        .mockRejectedValue(new Error('too slow'));
      const countId = await countAt(at(1, '20:00'), 'close', [
        level(bottleId, 'TWO_THIRDS', changed),
      ]);
      slow.mockRestore();
      await closeDay(day, at(1, '20:30'));
      expect(await lineOf(countId, bottleId)).toMatchObject({
        suggestionResponse: 'CHANGED',
        suggestedLevel: null,
      });

      const next = await wholeDay(2, 0, [level(bottleId, 'TWO_THIRDS')]);
      expect(units((await rowOf(next.day)).expected?.parts)).toBe(240);
    });

    it('Suggestion_MilkCartons_SplitsFullAndOpen', async () => {
      const milkId = await addMilk();
      const flatWhite = await addDrink('Flat white', { [milkId]: 100 });
      const milk = (quantity: number, openLevel: StockLevel, more = {}) =>
        ({
          inventoryItemId: milkId,
          quantity,
          openLevel,
          storageQuarters: 0,
          ...more,
        }) as SubmitStockCountLineInput;
      await fullNight([milk(10, 'EMPTY')]);
      await startDay(1);
      await saleAt(at(1, '12:00'), 3, flatWhite, 'Flat white');

      expect((await suggestionOf(milkId))?.suggestion).toEqual({
        quantity: 9,
        level: 'TWO_THIRDS',
      });
      const countId = await countAt(at(1, '20:00'), 'close', [
        milk(9, 'TWO_THIRDS', accepted),
      ]);
      const saved = await lineOf(countId, milkId);
      expect(saved).toMatchObject({
        quantity: 9,
        openLevel: 'TWO_THIRDS',
        suggestedQuantity: 9,
        suggestedLevel: 'TWO_THIRDS',
        acceptedFullSize: 1000,
      });
      expect(units(saved.acceptedCounterParts)).toBe(9700);
    });

    it('Suggestion_SoldDrinkWithoutList_SaysMayBeTooHigh', async () => {
      const mystery = await addDrink('Mystery latte', null);
      await fullNight();
      await startDay(1);
      await saleAt(at(1, '12:00'), 1, mystery, 'Mystery latte');

      expect(await suggestionOf()).toMatchObject({
        suggestion: { level: 'FULL' },
        mayBeTooHighFor: ['Mystery latte'],
      });
    });

    it('keeps "may be too high" for the nights after an accepted suggestion', async () => {
      const mystery = await addDrink('Mystery latte', null);
      await fullNight();
      const day = await startDay(1);
      await saleAt(at(1, '12:00'), 1, mystery, 'Mystery latte');
      // Storage is a can short, so the guide of this day has a gap.
      await countAt(at(1, '20:00'), 'close', [
        level(bottleId, 'FULL', { ...accepted, storageQuarters: 4 }),
      ]);
      await closeDay(day, at(1, '20:30'));

      await startDay(2);
      expect((await suggestionOf())?.mayBeTooHighFor).toEqual(['Mystery latte']);
    });

    it('gives a reason and no number when something is missing', async () => {
      const noSize = await addItem({ name: 'Napkins', fullSize: null, packName: null, packSize: null });
      const unused = await addItem({ name: 'Cinnamon' });
      const neverCounted = await addItem({ name: 'Vanilla' });
      await saveRecipe(-20, latte, { [bottleId]: 35, [neverCounted]: 10 });
      await fullNight();
      await startDay(1);

      expect(await suggestionOf(noSize)).toMatchObject({
        suggestion: null,
        reason: 'SIZE_MISSING',
      });
      expect((await suggestionOf(unused))?.reason).toBe('NOT_IN_RECIPE');
      expect((await suggestionOf(neverCounted))?.reason).toBe('NO_STARTING_POINT');
      expect((await suggestionOf())?.suggestion?.level).toBe('FULL');
    });

    it('leaves out cups, items that are off, and everything without an open day', async () => {
      const cupId = await addItem({
        name: 'Cup 12 oz',
        unit: 'pcs',
        countMethod: 'QUANTITY',
        reconciled: true,
        baseUnit: null,
        fullSize: null,
        packName: null,
        packSize: null,
      });
      await addDrink('Americano', { [bottleId]: 10 }, cupId);
      await fullNight();
      await startDay(1);
      expect(await suggestionOf(cupId)).toBeUndefined();
      expect(await suggestionOf()).toBeDefined();

      await prisma.inventoryItem.update({
        where: { id: bottleId },
        data: { suggestAtClosing: false },
      });
      expect(await suggestionOf()).toBeUndefined();
      expect(await suggestionOf(bagId)).toBeDefined();
      const sheet = await counts.closingSheet();
      const onSheet = (id: string) =>
        sheet.items.find((item) => item.id === id)?.suggestAtClosing;
      expect([bottleId, bagId, cupId].map(onSheet)).toEqual([false, true, false]);

      openDay = null;
      expect(await suggestions.list()).toEqual({ businessDate: null, items: [] });
    });

    it('works a new closing count out from before the first one', async () => {
      await fullNight();
      await startDay(1);
      await saleAt(at(1, '12:00'), 2);
      await countAt(at(1, '20:00'), 'close', [level(bottleId, 'EMPTY')]);

      expect((await suggestionOf())?.suggestion?.level).toBe('THREE_QUARTERS');
    });
  });

  describe('an accepted suggestion', () => {
    it('Suggestion_SmallSalesAcceptedForTenDays_StillGoesDown', async () => {
      await fullNight();
      let day!: OpenTradingDay;
      for (let night = 1; night <= 10; night += 1) {
        day = await startDay(night);
        await saleAt(at(night, '12:00'), 1);
        const { suggestion } = (await suggestionOf(bagId))!;
        await countAt(at(night, '20:00'), 'close', [
          level(bagId, suggestion!.level!, accepted),
        ]);
        await closeDay(day, at(night, '20:30'));
      }

      const row = await rowOf(day, bagId);
      expect(units(row.expected?.parts)).toBe(400);
      expect(units(row.counted?.parts)).toBe(400);
      expect(row.isGap).toBe(false);
      expect(row.suggested).toEqual({
        response: 'ACCEPTED',
        suggestion: { quantity: null, level: 'ONE_THIRD' },
        saved: { quantity: null, level: 'ONE_THIRD' },
      });
      expect(row.recent.map(({ suggestionResponse }) => suggestionResponse)).toEqual(
        Array(7).fill('ACCEPTED'),
      );
    });

    it('goes on when the guide of that day was not saved', async () => {
      await fullNight();
      jest.spyOn(Logger.prototype, 'error').mockImplementation();
      for (const night of [1, 2]) {
        const day = await startDay(night);
        await saleAt(at(night, '12:00'), 1);
        await countAt(at(night, '20:00'), 'close', [level(bagId, 'FULL', accepted)]);
        jest.spyOn(prisma, '$transaction').mockRejectedValueOnce(new Error('gone'));
        await closeDay(day, at(night, '20:30'));
      }
      expect(await prisma.ingredientGuide.count({ where: { locationId } })).toBe(1);

      const countId = await (async () => {
        await startDay(3);
        return countAt(at(3, '20:00'), 'close', [level(bagId, 'FULL', accepted)]);
      })();
      expect(units((await lineOf(countId, bagId)).acceptedCounterParts)).toBe(880);
    });

    it('keeps a sale that came between showing it and saving it', async () => {
      await fullNight();
      const day = await startDay(1);
      await saleAt(at(1, '12:00'), 2);
      const shown = (await suggestionOf())!.suggestion!.level!;
      expect(shown).toBe('THREE_QUARTERS');
      // Three more drinks: 185 ml, about half.
      await saleAt(at(1, '19:59'), 3);

      const countId = await countAt(at(1, '20:00'), 'close', [
        level(bottleId, shown, accepted),
      ]);
      const saved = await lineOf(countId, bottleId);
      // The answer of staff stays. The amount and the suggestion are of the save.
      expect(saved).toMatchObject({
        level: 'THREE_QUARTERS',
        suggestedLevel: 'HALF',
        suggestionResponse: 'ACCEPTED',
        acceptedFullSize: 360,
      });
      expect(units(saved.acceptedCounterParts)).toBe(185);

      await closeDay(day, at(1, '20:30'));
      const row = await rowOf(day);
      expect(row.isGap).toBe(false);
      expect(units(row.counted?.parts)).toBe(185);
      await startDay(2);
      expect((await suggestionOf())?.suggestion?.level).toBe('HALF');
    });

    describe('when the suggestion is higher at the save than what staff confirmed', () => {
      const saved = async (countId: string, itemId = bottleId) => {
        const { acceptedCounterParts, suggestionResponse, suggestedLevel } =
          await lineOf(countId, itemId);
        return { acceptedCounterParts, suggestionResponse, suggestedLevel };
      };

      it('does not raise the answer after another size was entered', async () => {
        await fullNight();
        const day = await startDay(1);
        await saleAt(at(1, '12:00'), 6);
        expect((await suggestionOf())?.suggestion?.level).toBe('ONE_THIRD');
        await prisma.inventoryItem.update({
          where: { id: bottleId },
          data: { fullSize: 750, packSize: 750 },
        });

        const countId = await countAt(at(1, '20:00'), 'close', [
          level(bottleId, 'ONE_THIRD', accepted),
        ]);
        expect(await saved(countId)).toEqual({
          acceptedCounterParts: null,
          suggestionResponse: 'ACCEPTED',
          suggestedLevel: 'THREE_QUARTERS',
        });
        await closeDay(day, at(1, '20:30'));

        const next = await wholeDay(2, 0, [level(bottleId, 'ONE_THIRD')]);
        expect(units((await rowOf(next.day)).expected?.parts)).toBe(250);
      });

      it('takes "Empty" as empty, also from a page that says it was suggested', async () => {
        await fullNight();
        const day = await startDay(1);
        const { status, body } = await send<{ id: string }>(
          'POST',
          '/inventory/counts',
          Role.STAFF,
          countInput('close', [level(bagId, 'EMPTY', accepted)]),
        );
        expect(status).toBe(201);
        expect(await saved(body.id, bagId)).toEqual({
          acceptedCounterParts: null,
          suggestionResponse: 'ACCEPTED',
          suggestedLevel: 'FULL',
        });
        await closeDay(day, at(1, '20:30'));

        await startDay(2);
        expect((await suggestionOf(bagId))?.suggestion?.level).toBe('EMPTY');
      });

      it('goes on from the answer after a sale was cancelled before the save', async () => {
        await fullNight();
        const day = await startDay(1);
        await saleAt(at(1, '12:00'), 4);
        const wrongSale = await saleAt(at(1, '19:00'), 1);
        expect((await suggestionOf())?.suggestion?.level).toBe('HALF');
        await saleAt(at(1, '19:59'), 1, latte, 'Latte', wrongSale);

        const countId = await countAt(at(1, '20:00'), 'close', [
          level(bottleId, 'HALF', accepted),
        ]);
        expect(await saved(countId)).toEqual({
          acceptedCounterParts: null,
          suggestionResponse: 'ACCEPTED',
          suggestedLevel: 'TWO_THIRDS',
        });
        await closeDay(day, at(1, '20:30'));

        // 180 ml, and not the 220 ml that the guide of that day agreed with.
        const next = await wholeDay(2, 0, [level(bottleId, 'HALF')]);
        expect(units((await rowOf(next.day)).expected?.parts)).toBe(180);
      });
    });

    it('has the exact amount of the cut-off, not of the end of the day', async () => {
      await fullNight();
      await startDay(1);
      await saleAt(at(1, '12:00'), 1);
      await saleAt(new Date(Date.now() + 3_600_000), 3);

      const countId = await countAt(at(1, '20:00'), 'close', [
        level(bottleId, 'FULL', accepted),
      ]);
      expect(units((await lineOf(countId, bottleId)).acceptedCounterParts)).toBe(325);
    });

    it.each([
      ['another pack size', { packSize: 720 }],
      ['another unit', { baseUnit: 'G' }],
    ] as const)('starts from the answer after %s', async (_what, change) => {
      await fullNight();
      await wholeDay(1, 2, [level(bottleId, 'THREE_QUARTERS', accepted)]);
      await prisma.inventoryItem.update({ where: { id: bottleId }, data: change });

      const { day } = await wholeDay(2, 0, [level(bottleId, 'THREE_QUARTERS')]);
      expect(units((await rowOf(day)).expected?.parts)).toBe(270);
    });

    it('goes on through an opening count that agrees with it', async () => {
      await prisma.inventoryItem.update({
        where: { id: bottleId },
        data: { critical: true },
      });
      await fullNight();
      await wholeDay(1, 2, [level(bottleId, 'THREE_QUARTERS', accepted)]);
      await startDay(2);
      await countAt(at(2, '07:30'), 'open', [level(bottleId, 'THREE_QUARTERS')]);
      await saleAt(at(2, '12:00'), 2);

      // 290 less 70 is 220 ml. From the level it would be 200 ml, about half.
      expect((await suggestionOf())?.suggestion?.level).toBe('TWO_THIRDS');
    });

    it('starts from this morning when the opening count says something else', async () => {
      await prisma.inventoryItem.update({
        where: { id: bottleId },
        data: { critical: true },
      });
      await fullNight();
      await startDay(1);
      await countAt(at(1, '07:30'), 'open', [level(bottleId, 'HALF')]);
      await saleAt(at(1, '12:00'), 1);

      expect((await suggestionOf())?.suggestion?.level).toBe('ONE_THIRD');
    });

    it('loses its exact amount when storage is corrected after another pack size', async () => {
      await fullNight();
      await startDay(1);
      const firstId = await countAt(at(1, '20:00'), 'close', [
        level(bottleId, 'FULL', accepted),
      ]);
      await prisma.inventoryItem.update({
        where: { id: bottleId },
        data: { packSize: 720 },
      });
      const secondId = await countAt(
        at(1, '20:05'),
        'close',
        [{ inventoryItemId: bottleId, storageQuarters: 4 }],
        { correctsStockCountId: firstId },
      );
      expect(await lineOf(firstId, bottleId)).toMatchObject({ acceptedFullSize: 360 });
      expect(await lineOf(secondId, bottleId)).toMatchObject({
        level: 'FULL',
        suggestionResponse: 'ACCEPTED',
        acceptedCounterParts: null,
        acceptedFullSize: null,
      });
    });

    it('is not kept for an item that is a cup or lid now', async () => {
      const lidId = await addLid();
      await fullNight();
      await startDay(1);
      const countId = await countAt(at(1, '20:00'), 'close', [
        { inventoryItemId: lidId, quantity: 5, storageQuarters: 0, ...accepted },
      ]);
      expect(await lineOf(countId, lidId)).toMatchObject({
        quantity: 5,
        suggestionResponse: null,
        acceptedCounterParts: null,
      });
    });

    it('can be sent again for an item that became a cup or lid', async () => {
      const lidId = await addLid();
      await fullNight();
      await startDay(1);
      const input = countInput('close', [
        { inventoryItemId: lidId, quantity: 5, storageQuarters: 0, ...accepted },
      ]);
      const first = await counts.submit(input);

      expect((await counts.submit(input)).id).toBe(first.id);
    });

    it('shows a gap when storage is short, and starts the next day from both', async () => {
      await fullNight([level(bottleId, 'FULL', { storageQuarters: 12 })]);
      const { day } = await wholeDay(1, 2, [
        level(bottleId, 'THREE_QUARTERS', { ...accepted, storageQuarters: 8 }),
      ]);
      const row = await rowOf(day);
      expect(row.isGap).toBe(true);
      expect(units(row.gapParts)).toBe(-360);

      const next = await wholeDay(2, 0, [level(bottleId, 'FULL', { storageQuarters: 8 })]);
      expect(units((await rowOf(next.day)).expected?.parts)).toBe(290 + 720);
    });

    it('is saved as zero when more was used than there was', async () => {
      await fullNight([level(bottleId, 'LOW')]);
      await startDay(1);
      await saleAt(at(1, '12:00'), 3);
      expect((await suggestionOf())?.suggestion).toEqual({
        quantity: null,
        level: 'EMPTY',
      });
      const countId = await countAt(at(1, '20:00'), 'close', [
        level(bottleId, 'EMPTY', accepted),
      ]);
      expect(await lineOf(countId, bottleId)).toMatchObject({
        acceptedCounterParts: 0n,
        suggestedLevel: 'EMPTY',
      });
    });

    it('can be sent again without a second count or another amount', async () => {
      await fullNight();
      await startDay(1);
      const input = countInput('close', [level(bottleId, 'FULL', accepted)]);
      const first = await counts.submit(input);
      const before = await lineOf(first.id, bottleId);
      await saleAt(new Date(), 4);
      const again = await counts.submit(input);

      expect(again.id).toBe(first.id);
      expect(await lineOf(first.id, bottleId)).toEqual(before);
      expect(await prisma.stockCount.count({ where: { locationId } })).toBe(2);
      await expect(
        counts.submit({
          ...input,
          lines: [level(bottleId, 'FULL', changed)],
        } as SubmitStockCountDto),
      ).rejects.toMatchObject({ status: 409 });
    });

    it('stays with a correction of the storage, and goes with a new counter answer', async () => {
      await fullNight();
      await startDay(1);
      await saleAt(at(1, '12:00'), 2);
      const firstId = await countAt(at(1, '20:00'), 'close', [
        level(bottleId, 'THREE_QUARTERS', accepted),
        level(bagId, 'FULL', accepted),
      ]);
      const secondId = await countAt(
        at(1, '20:05'),
        'close',
        [{ inventoryItemId: bottleId, storageQuarters: 4 }],
        { correctsStockCountId: firstId },
      );
      for (const itemId of [bottleId, bagId]) {
        const { acceptedCounterParts, suggestionResponse, suggestedLevel } =
          await lineOf(firstId, itemId);
        expect(await lineOf(secondId, itemId)).toMatchObject({
          acceptedCounterParts,
          suggestionResponse,
          suggestedLevel,
        });
      }

      const thirdId = await countAt(
        at(1, '20:10'),
        'close',
        [{ inventoryItemId: bottleId, level: 'HALF' } as SubmitStockCountLineInput],
        { correctsStockCountId: secondId },
      );
      expect(await lineOf(thirdId, bottleId)).toMatchObject({
        level: 'HALF',
        storageQuarters: 4,
        suggestionResponse: null,
        suggestedLevel: null,
        acceptedCounterParts: null,
      });
      expect(await lineOf(thirdId, bagId)).toMatchObject({
        suggestionResponse: 'ACCEPTED',
      });
    });

    it('saves the count when the suggestion cannot be worked out again', async () => {
      const lidId = await addLid();
      const lids = (quantity: number) =>
        ({ inventoryItemId: lidId, quantity, storageQuarters: 0 }) as SubmitStockCountLineInput;
      await fullNight([level(bottleId, 'FULL'), lids(40)]);
      await startDay(1);
      jest.spyOn(Logger.prototype, 'error').mockImplementation();
      jest.spyOn(guide, 'expectedAt').mockRejectedValue(new Error('too slow'));

      const countId = await countAt(at(1, '20:00'), 'close', [
        level(bottleId, 'FULL', accepted),
        lids(40),
      ]);
      expect(await lineOf(countId, bottleId)).toMatchObject({
        level: 'FULL',
        suggestionResponse: 'ACCEPTED',
        suggestedLevel: null,
        acceptedCounterParts: null,
      });
      // Cups and lids are still compared.
      expect(await lineOf(countId, lidId)).toMatchObject({ expectedQuantity: 40 });
    });

    it('saves the count when the database is too slow for the suggestions', async () => {
      await fullNight();
      await startDay(1);
      jest.spyOn(Logger.prototype, 'error').mockImplementation();
      const slow = jest.spyOn(guide, 'expectedAt').mockImplementation(async (client) => {
        await client.$executeRaw`SELECT pg_sleep(20)`;
        return new Map();
      });

      const startedAt = Date.now();
      const countId = await countAt(at(1, '20:00'), 'close', [
        level(bottleId, 'FULL', accepted),
      ]);
      expect(Date.now() - startedAt).toBeLessThan(4_000);
      expect(slow).toHaveBeenCalledTimes(1);
      expect(await lineOf(countId, bottleId)).toMatchObject({
        level: 'FULL',
        suggestionResponse: 'ACCEPTED',
        suggestedLevel: null,
      });
    });
  });

  it('keeps what was suggested and saved after a recipe and a size change', async () => {
    await fullNight();
    const { day } = await wholeDay(1, 2, [level(bottleId, 'HALF', changed)]);
    const before = await rowOf(day);
    expect(before.suggested).toEqual({
      response: 'CHANGED',
      suggestion: { quantity: null, level: 'THREE_QUARTERS' },
      saved: { quantity: null, level: 'HALF' },
    });

    await saveRecipe(1, latte, { [bottleId]: 150 });
    await prisma.inventoryItem.update({
      where: { id: bottleId },
      data: { fullSize: 750, packSize: 750, suggestAtClosing: false },
    });
    expect(await rowOf(day)).toEqual(before);
  });

  it('refuses a suggestion that does not fit in the database', async () => {
    const { countId } = await fullNight();
    const update = (data: Prisma.StockCountLineUpdateInput) =>
      prisma.stockCountLine.update({
        where: {
          stockCountId_inventoryItemId: {
            stockCountId: countId!,
            inventoryItemId: bottleId,
          },
        },
        data,
      });
    await expect(update({ suggestedLevel: 'HALF' })).rejects.toThrow();
    await expect(
      update({ suggestionResponse: 'CHANGED', suggestedQuantity: -1 }),
    ).rejects.toThrow();
    await expect(
      update({ suggestionResponse: 'CHANGED', level: null }),
    ).rejects.toThrow();
  });

  describe('through the running API', () => {
    const path = '/inventory/counts/closing-suggestions';

    it('Access_StaffRole_ReadsSuggestionsAndNothingOfTheOwner', async () => {
      await fullNight();
      await startDay(1);
      await saleAt(at(1, '12:00'), 2);

      expect((await send('GET', path, null)).status).toBe(401);
      const { status, body } = await send<ClosingSuggestions>('GET', path, Role.STAFF);
      expect(status).toBe(200);
      expect(body.businessDate).toBe(dateOf(1));
      expect(Object.keys(body.items[0]!).sort()).toEqual([
        'inventoryItemId',
        'mayBeTooHighFor',
        'reason',
        'suggestion',
      ]);
      expect(JSON.stringify(body)).not.toMatch(/parts|storage|amount|cents|Latte/i);
      for (const owners of [
        `/inventory/ingredient-guide?businessDate=${dateOf(1)}`,
        '/inventory/buy-list',
      ]) {
        expect((await send('GET', owners, Role.STAFF)).status).toBe(403);
      }
    });

    it('takes the word of staff only, and never an amount', async () => {
      await fullNight();
      await startDay(1);
      const post = (line: object, more: object = {}) =>
        send<{ message: string | string[] }>('POST', '/inventory/counts', Role.STAFF, {
          ...countInput('close', [{ ...level(bottleId, 'FULL'), ...line }]),
          ...more,
        });
      for (const field of ['acceptedCounterParts', 'suggestedLevel', 'suggestedQuantity']) {
        const refused = await post({ ...accepted, [field]: 1 });
        expect(refused.status).toBe(400);
        expect(String(refused.body.message)).toContain(field);
      }
      expect((await post({ suggestionResponse: 'YES' })).status).toBe(400);
      expect((await post({ ...accepted, level: undefined })).status).toBe(400);
      expect((await post(accepted, { phase: 'open' })).status).toBe(400);
      const first = await counts.submit(countInput('close', [level(bottleId, 'FULL')]));
      const correction = { correctsStockCountId: first.id };
      expect((await post(accepted, correction)).status).toBe(400);
      expect((await post({}, correction)).status).toBe(201);
      expect((await post(accepted)).status).toBe(201);
    });

    it('lets the owner switch it off for one item', async () => {
      const before = await send<{ suggestAtClosing: boolean }>(
        'GET',
        `/inventory/items/${bottleId}`,
        Role.ADMIN,
      );
      expect(before.body.suggestAtClosing).toBe(true);
      const after = await send<{ suggestAtClosing: boolean; name: string }>(
        'PATCH',
        `/inventory/items/${bottleId}`,
        Role.ADMIN,
        { suggestAtClosing: false },
      );
      expect(after.body).toMatchObject({
        suggestAtClosing: false,
        name: 'Hazelnut syrup',
      });
    });
  });

  describe('an item that nobody counted', () => {
    const setTarget = (inventoryItemId: string, target: { parQty: number } | { parLevel: StockLevel }) =>
      prisma.parLevel.create({
        data: { inventoryItemId, dayType: DayType.NORMAL, ...target },
      });
    const itemIn = ({ rows }: RestockStatusResult, itemId: string) =>
      rows.find(({ inventoryItemId }) => inventoryItemId === itemId);
    const ownersRow = async (itemId = bagId) =>
      itemIn(await buyList.getBuyList(), itemId);
    const bottleOnly = (answer: StockLevel = 'FULL') => [level(bottleId, answer)];
    const setLimit = (buyWhenStorageBelow: number, itemId = bagId) =>
      prisma.inventoryItem.update({
        where: { id: itemId },
        data: { buyWhenStorageBelow },
      });

    it('has an expected amount in the report after one and after two days', async () => {
      await fullNight();
      const one = await wholeDay(1, 2, bottleOnly());
      expect(await rowOf(one.day, bagId)).toMatchObject({
        state: 'NOT_COUNTED',
        counted: null,
        suggested: null,
        startedOn: dateOf(0),
        expected: { parts: toStockParts(880) },
      });

      const two = await wholeDay(2, 3, bottleOnly());
      expect(await rowOf(two.day, bagId)).toMatchObject({
        state: 'NOT_COUNTED',
        startedOn: dateOf(0),
        expected: { parts: toStockParts(700) },
      });
    });

    it.each([
      ['counter', { storageQuarters: null }, 'STORAGE'],
      ['storage', { level: undefined, storageQuarters: 8 }, 'COUNTER'],
    ] as const)(
      'goes on from the last full count when only the %s was counted',
      async (_place, answer, missingPlace) => {
        await fullNight();
        await wholeDay(1, 2, [level(bagId, 'LOW', answer)]);
        const { day } = await wholeDay(2, 1, [level(bagId, 'LOW', answer)]);

        expect(await rowOf(day, bagId)).toMatchObject({
          state: 'HALF_COUNTED',
          missingPlace,
          startedOn: dateOf(0),
          expected: { parts: toStockParts(820) },
        });
      },
    );

    it('is on the Buy list as an estimate when it is under the target', async () => {
      await setTarget(bagId, { parLevel: 'THREE_QUARTERS' });
      await fullNight();
      await wholeDay(1, 6, bottleOnly());
      await startDay(2);
      await saleAt(at(2, '09:00'), 1);

      const row = await ownersRow();
      expect(row).toMatchObject({
        countedOn: dateOf(0),
        level: 'FULL',
        estimate: {
          parts: toStockParts(580),
          notCountedOn: dateOf(1),
          missingPlace: null,
          mayBeTooHighFor: [],
          buy: { quantity: 1, unit: 'PACK' },
          storageLimitNotChecked: false,
        },
      });
      // Staff see what they saw before, and nothing was saved.
      expect(itemIn(await restock.getStatus(), bagId)).not.toHaveProperty('estimate');
      expect(
        await prisma.stockCountLine.count({
          where: { inventoryItemId: bagId, stockCount: { locationId } },
        }),
      ).toBe(1);
    });

    it('goes down over two forgotten days, and says when it can be less', async () => {
      const mystery = await addDrink('Mystery latte', null);
      await setTarget(bagId, { parLevel: 'HALF' });
      await fullNight();
      await wholeDay(1, 6, bottleOnly());
      const day = await startDay(2);
      expect((await ownersRow())?.estimate).toMatchObject({
        parts: toStockParts(640),
        buy: null,
        notCountedOn: dateOf(1),
      });
      await saleAt(at(2, '12:00'), 4);
      await saleAt(at(2, '12:05'), 1, mystery, 'Mystery latte');
      await countAt(at(2, '20:00'), 'close', bottleOnly());
      await closeDay(day, at(2, '20:30'));

      await startDay(3);
      expect((await ownersRow())?.estimate).toMatchObject({
        parts: toStockParts(400),
        notCountedOn: dateOf(2),
        mayBeTooHighFor: ['Mystery latte'],
        buy: { quantity: 1, status: 'LOW' },
      });
    });

    it('still asks for what the storage limit needs after a forgotten night', async () => {
      await setTarget(bagId, { parLevel: 'QUARTER' });
      await setLimit(2);
      await fullNight([
        level(bottleId, 'FULL'),
        level(bagId, 'FULL', { storageQuarters: 4 }),
      ]);
      await wholeDay(1, 0, bottleOnly());
      await startDay(2);

      const row = await ownersRow();
      expect(row).toMatchObject({
        buyReason: 'STORAGE_LOW',
        buy: { quantity: 1 },
        estimate: { parts: toStockParts(2000), storageLimitNotChecked: false },
      });
      expect(row?.estimate?.buy).toEqual(row?.buy);
    });

    it('checks the storage limit against the storage of the last count', async () => {
      await setTarget(bagId, { parLevel: 'HALF' });
      await setLimit(3);
      await fullNight([level(bagId, 'FULL', { storageQuarters: 12 })]);
      await wholeDay(1, 0, bottleOnly());
      await startDay(2);
      await saleAt(at(2, '09:00'), 1);
      expect((await ownersRow())?.estimate).toMatchObject({
        parts: toStockParts(3_940),
        buy: null,
        storageLimitNotChecked: false,
      });

      // 1,020 g in all: a new bag came out of storage.
      await saleAt(at(2, '10:00'), 16);
      expect((await ownersRow())?.estimate).toMatchObject({
        parts: toStockParts(2_980),
        buy: { quantity: 1, unit: 'PACK' },
      });
    });

    it('needs no more for the storage limit after a delivery that surely covers it', async () => {
      await setTarget(bagId, { parLevel: 'QUARTER' });
      await prisma.inventoryItem.update({
        where: { id: bagId },
        data: { buyWhenStorageBelow: 2 },
      });
      await fullNight([
        level(bottleId, 'FULL'),
        level(bagId, 'FULL', { storageQuarters: 4 }),
      ]);
      const day = await startDay(1);
      await deliver(bagId, at(1, '10:00'), 10);
      await countAt(at(1, '20:00'), 'close', bottleOnly());
      await closeDay(day, at(1, '20:30'));
      await startDay(2);

      // The open one is one bag at most, so at least eleven are in storage.
      expect(await ownersRow()).toMatchObject({
        buyReason: 'STORAGE_LOW',
        estimate: {
          parts: toStockParts(12_000),
          buy: null,
          storageLimitNotChecked: false,
        },
      });
    });

    it('is one that staff counted at opening and forgot at closing', async () => {
      await setTarget(bagId, { parLevel: 'FULL' });
      await prisma.inventoryItem.update({
        where: { id: bagId },
        data: { critical: true },
      });
      await fullNight();
      const day = await startDay(1);
      await countAt(at(1, '07:30'), 'open', [level(bagId, 'HALF')]);
      await saleAt(at(1, '12:00'), 1);
      await countAt(at(1, '20:00'), 'close', bottleOnly());
      await closeDay(day, at(1, '20:30'));
      await startDay(2);

      expect(await ownersRow()).toMatchObject({
        countedOn: dateOf(1),
        countedPhase: 'open',
        estimate: {
          parts: toStockParts(440),
          notCountedOn: dateOf(1),
          missingPlace: null,
        },
      });
    });

    it('goes on with the exact amount that staff accepted', async () => {
      await setTarget(bagId, { parLevel: 'FULL' });
      await fullNight();
      await wholeDay(1, 1, [level(bagId, 'FULL', accepted)]);
      await wholeDay(2, 1, bottleOnly());
      await startDay(3);

      expect((await ownersRow())?.estimate?.parts).toBe(toStockParts(880));
    });

    it('was forgotten on a day that was closed without any count', async () => {
      await setTarget(bagId, { parLevel: 'FULL' });
      await fullNight();
      await wholeDay(1, 1, []);
      await startDay(2);

      expect((await ownersRow())?.estimate).toMatchObject({
        parts: toStockParts(940),
        notCountedOn: dateOf(1),
      });
    });

    it('was forgotten on an open day that has its closing count', async () => {
      await setTarget(bagId, { parLevel: 'FULL' });
      await fullNight();
      await startDay(1);
      await saleAt(at(1, '12:00'), 1);
      expect((await ownersRow())?.estimate ?? null).toBeNull();
      await countAt(at(1, '20:00'), 'close', bottleOnly());

      expect((await ownersRow())?.estimate).toMatchObject({
        parts: toStockParts(940),
        notCountedOn: dateOf(1),
      });
    });

    describe('after half a count', () => {
      const counterOnly = (answer: StockLevel) => [
        level(bagId, answer, { storageQuarters: null }),
      ];
      const storageOnly = (bags: number) => [
        level(bagId, 'FULL', { level: undefined, storageQuarters: bags * 4 }),
      ];
      const fullWith = (bags: number) =>
        fullNight([level(bagId, 'FULL', { storageQuarters: bags * 4 })]);

      it('keeps the counted storage when the next night is forgotten', async () => {
        await setTarget(bagId, { parLevel: 'THREE_QUARTERS' });
        await setLimit(2);
        await fullWith(4);
        await wholeDay(1, 1, storageOnly(0));
        const day = await startDay(2);
        await saleAt(at(2, '12:00'), 1);
        await countAt(at(2, '20:00'), 'close', bottleOnly());
        await closeDay(day, at(2, '20:30'));

        await startDay(3);
        expect((await ownersRow())?.estimate).toMatchObject({
          parts: toStockParts(880),
          notCountedOn: dateOf(2),
          missingPlace: null,
          buy: { quantity: 2, unit: 'PACK' },
          storageLimitNotChecked: false,
        });

        await deliver(bagId, at(3, '10:00'), 3);
        expect((await ownersRow())?.estimate).toMatchObject({
          parts: toStockParts(3_880),
          buy: null,
          storageLimitNotChecked: false,
        });
      });

      it('keeps the counted counter when the next night is forgotten', async () => {
        await setTarget(bagId, { parLevel: 'THREE_QUARTERS' });
        await fullWith(0);
        await wholeDay(1, 1, counterOnly('EMPTY'));
        await wholeDay(2, 1, bottleOnly());
        await startDay(3);

        expect((await ownersRow())?.estimate).toMatchObject({
          parts: 0,
          notCountedOn: dateOf(2),
          missingPlace: null,
          buy: { quantity: 1, unit: 'PACK', status: 'URGENT' },
        });
      });

      it('keeps the counter of the opening count when closing is forgotten', async () => {
        await setTarget(bagId, { parLevel: 'THREE_QUARTERS' });
        await prisma.inventoryItem.update({
          where: { id: bagId },
          data: { critical: true },
        });
        await fullWith(1);
        const day = await startDay(1);
        await countAt(at(1, '07:30'), 'open', counterOnly('LOW'));
        await saleAt(at(1, '12:00'), 1);
        await countAt(at(1, '20:00'), 'close', bottleOnly());
        await closeDay(day, at(1, '20:30'));
        await startDay(2);

        // 125 g less 60 g, and the bag in storage.
        expect((await ownersRow())?.estimate).toMatchObject({
          parts: toStockParts(1_065),
          notCountedOn: dateOf(1),
          missingPlace: null,
        });
      });

      it('adds the counter of one night to the storage of the next', async () => {
        await setTarget(bagId, { parLevel: 'FULL' });
        await fullWith(4);
        await wholeDay(1, 1, counterOnly('HALF'));
        await wholeDay(2, 1, storageOnly(2));
        await startDay(3);

        // Without the first half it would be 880 g and two bags.
        expect((await ownersRow())?.estimate).toMatchObject({
          parts: toStockParts(2_440),
          notCountedOn: dateOf(2),
          missingPlace: 'COUNTER',
          buy: null,
        });
      });

      it.each([
        ['one drink after "Full"', 0, 'FULL', 1, 3_940],
        ['two-thirds chosen for 640 g', 6, 'TWO_THIRDS', 0, 3_000 + 2_000 / 3],
      ] as const)(
        'buys nothing for a storage limit that is still met: %s',
        async (_what, before, answer, after, left) => {
          await setTarget(bagId, { parLevel: 'HALF' });
          await setLimit(3);
          await fullWith(3);
          await wholeDay(1, before, counterOnly(answer));
          await startDay(2);
          if (after > 0) await saleAt(at(2, '09:00'), after);

          expect((await ownersRow())?.estimate).toMatchObject({
            parts: Math.round(left * PARTS_PER_BASE_UNIT),
            buy: null,
            storageLimitNotChecked: true,
          });
        },
      );

      it.each([
        ['no delivery since', 0, { quantity: 1, unit: 'PACK' }],
        ['a delivery since', 1, null],
      ] as const)(
        'still buys for a storage limit that the last storage was under: %s',
        async (_what, delivered, buy) => {
          await setTarget(bagId, { parLevel: 'THREE_QUARTERS' });
          await setLimit(2);
          await fullWith(1);
          const day = await startDay(1);
          if (delivered > 0) await deliver(bagId, at(1, '10:00'), delivered);
          await countAt(at(1, '20:00'), 'close', counterOnly('FULL'));
          await closeDay(day, at(1, '20:30'));
          await startDay(2);

          expect((await ownersRow())?.estimate).toMatchObject({
            parts: toStockParts(2_000 + delivered * 1_000),
            missingPlace: 'STORAGE',
            buy,
            storageLimitNotChecked: false,
          });
        },
      );

      it.each([
        ['before the counter was counted', 1],
        ['after the counter was counted', 2],
      ])('adds a delivery to the most that storage can hold: %s', async (_when, deliveredOn) => {
        await setTarget(bagId, { parLevel: 'THREE_QUARTERS' });
        await setLimit(2);
        await fullWith(0);
        const day = await startDay(1);
        const deliverOn = async (number: number) => {
          if (number === deliveredOn) await deliver(bagId, at(number, '10:00'), 1);
        };
        await deliverOn(1);
        await countAt(at(1, '20:00'), 'close', counterOnly('FULL'));
        await closeDay(day, at(1, '20:30'));
        await startDay(2);
        await deliverOn(2);

        expect((await ownersRow())?.estimate).toMatchObject({
          parts: toStockParts(2_000),
          buy: { quantity: 1, unit: 'PACK' },
        });
      });

      it('does not lose a bag when the open one lasts longer than the recipes say', async () => {
        await setTarget(bagId, { parLevel: 'THREE_QUARTERS' });
        await fullWith(1);
        // 1,020 g: by the recipes, the second bag is open.
        await wholeDay(1, 17, counterOnly('LOW'));
        await startDay(2);

        expect((await ownersRow())?.estimate).toMatchObject({
          parts: toStockParts(1_125),
          buy: null,
        });
      });

      it.each([
        [20, 1_000, null],
        [22, 0, { quantity: 1, unit: 'PACK' }],
      ])('after %i drinks and an empty counter has %i g', async (drinks, grams, buy) => {
        await setTarget(bagId, { parLevel: 'THREE_QUARTERS' });
        await fullWith(1);
        // 1,200 g and 1,320 g: 200 and 320 more than the open bag had.
        await wholeDay(1, drinks, counterOnly('EMPTY'));
        await startDay(2);

        expect((await ownersRow())?.estimate).toMatchObject({
          parts: toStockParts(grams),
          buy,
        });
      });

      it('takes the sales after it from storage once the counter is empty', async () => {
        await setTarget(bagId, { parLevel: 'HALF' });
        await fullWith(1);
        await wholeDay(1, 1, counterOnly('EMPTY'));
        await startDay(2);
        expect((await ownersRow())?.estimate).toMatchObject({
          parts: toStockParts(1_000),
          buy: null,
        });

        await saleAt(at(2, '12:00'), 10);
        expect((await ownersRow())?.estimate).toMatchObject({
          parts: toStockParts(400),
          buy: { quantity: 1, unit: 'PACK' },
        });
      });
    });

    describe('with only one place counted', () => {
      const milk = (inventoryItemId: string, answer: object) =>
        ({ inventoryItemId, storageQuarters: 0, ...answer }) as SubmitStockCountLineInput;

      it('buys when the counter is empty and storage should be too', async () => {
        await setTarget(bagId, { parLevel: 'QUARTER' });
        await fullNight();
        await wholeDay(1, 1, [level(bagId, 'EMPTY', { storageQuarters: null })]);
        await startDay(2);

        // 940 g should be left, but staff saw that the open one is empty.
        expect(await ownersRow()).toMatchObject({
          level: 'EMPTY',
          estimate: {
            parts: 0,
            notCountedOn: dateOf(1),
            missingPlace: 'STORAGE',
            buy: { quantity: 1, unit: 'PACK', status: 'URGENT' },
          },
        });
      });

      it('adds what should be in storage to the counted counter', async () => {
        await setTarget(bagId, { parLevel: 'FULL' });
        await fullNight([level(bagId, 'FULL', { storageQuarters: 8 })]);
        await wholeDay(1, 1, [level(bagId, 'EMPTY', { storageQuarters: null })]);
        await startDay(2);

        expect((await ownersRow())?.estimate).toMatchObject({
          parts: toStockParts(2_000),
          buy: null,
        });
      });

      it('adds what should be at the counter to the counted storage', async () => {
        await setTarget(bagId, { parLevel: 'FULL' });
        await prisma.inventoryItem.update({
          where: { id: bagId },
          data: { buyWhenStorageBelow: 1 },
        });
        await fullNight([level(bagId, 'FULL', { storageQuarters: 16 })]);
        await wholeDay(1, 1, [
          level(bagId, 'FULL', { level: undefined, storageQuarters: 4 }),
        ]);
        await startDay(2);

        // 4,940 g should be left. Staff saw one bag in storage.
        expect(await ownersRow()).toMatchObject({
          level: null,
          storageQuarters: 4,
          estimate: {
            parts: toStockParts(1_940),
            missingPlace: 'COUNTER',
            buy: null,
            storageLimitNotChecked: false,
          },
        });
      });

      it('leaves half a count that already says to buy as it is', async () => {
        await setTarget(bagId, { parLevel: 'FULL' });
        await prisma.inventoryItem.update({
          where: { id: bagId },
          data: { buyWhenStorageBelow: 3 },
        });
        await fullNight([level(bagId, 'FULL', { storageQuarters: 16 })]);
        await wholeDay(1, 1, [
          level(bagId, 'FULL', { level: undefined, storageQuarters: 4 }),
        ]);
        await startDay(2);

        const row = await ownersRow();
        expect(row).toMatchObject({
          reason: 'HALF_COUNTED',
          buy: { quantity: 2, unit: 'PACK' },
        });
        expect(row?.estimate ?? null).toBeNull();
      });

      it.each([
        [
          'the counted cartons and no more, when storage should be empty',
          { quantity: 10, openLevel: 'EMPTY' },
          { quantity: 1, openLevel: 'EMPTY', storageQuarters: null },
          { parts: toStockParts(1_000), buy: { quantity: 5, unit: 'ITEM' } },
        ],
        [
          'not twice what staff took from storage',
          { quantity: 2, openLevel: 'EMPTY', storageQuarters: 48 },
          { quantity: 5, openLevel: 'TWO_THIRDS', storageQuarters: null },
          { parts: toStockParts(13_700), buy: null },
        ],
        [
          'the counted cartons when only the open one is missing',
          { quantity: 10, openLevel: 'EMPTY' },
          { quantity: 3, openLevel: null },
          { parts: toStockParts(3_700), buy: { quantity: 3 } },
        ],
      ])('has for milk %s', async (_what, first, second, estimate) => {
        const milkId = await addMilk();
        await setTarget(milkId, { parQty: 6 });
        const flatWhite = await addDrink('Flat white', { [milkId]: 100 });
        await fullNight([milk(milkId, first)]);
        const day = await startDay(1);
        await saleAt(at(1, '12:00'), 3, flatWhite, 'Flat white');
        await countAt(at(1, '20:00'), 'close', [milk(milkId, second)]);
        await closeDay(day, at(1, '20:30'));
        await startDay(2);

        expect((await ownersRow(milkId))?.estimate).toMatchObject(estimate);
      });

      it('counts a refill of milk once, that night and the next', async () => {
        const milkId = await addMilk();
        await setTarget(milkId, { parQty: 10 });
        const flatWhite = await addDrink('Flat white', { [milkId]: 100 });
        await fullNight([
          milk(milkId, { quantity: 6, openLevel: 'EMPTY', storageQuarters: 48 }),
        ]);
        const night = async (number: number, answer: object) => {
          await saleAt(at(number, '12:00'), 50, flatWhite, 'Flat white');
          await countAt(at(number, '20:00'), 'close', [milk(milkId, answer)]);
          await closeDay(openDay!, at(number, '20:30'));
          await startDay(number + 1);
        };
        await startDay(1);

        // 5 cartons used, and 5 put at the counter.
        await night(1, { quantity: undefined, storageQuarters: 28 });
        expect((await ownersRow(milkId))?.estimate).toMatchObject({
          parts: toStockParts(13_000),
          missingPlace: 'COUNTER',
          buy: null,
        });

        await night(2, { quantity: 6, openLevel: 'EMPTY', storageQuarters: null });
        expect((await ownersRow(milkId))?.estimate).toMatchObject({
          parts: toStockParts(8_000),
          missingPlace: 'STORAGE',
          buy: { quantity: 2, unit: 'ITEM' },
        });
      });

      it('still buys cups for a storage limit that the last storage was under', async () => {
        const cupId = await addItem({
          name: 'Cup 12 oz',
          unit: 'pcs',
          countMethod: 'QUANTITY',
          reconciled: true,
          baseUnit: 'PIECE',
          fullSize: null,
          packName: null,
          packSize: null,
          buyWhenStorageBelow: 100,
        });
        await setTarget(cupId, { parQty: 50 });
        const cups = (storageQuarters: number | null) =>
          ({ inventoryItemId: cupId, quantity: 50, storageQuarters }) as SubmitStockCountLineInput;
        await fullNight([cups(320)]);
        await wholeDay(1, 0, [cups(null)]);
        await startDay(2);

        expect((await ownersRow(cupId))?.estimate).toMatchObject({
          parts: toStockParts(130),
          missingPlace: 'STORAGE',
          buy: { quantity: 20, unit: 'ITEM' },
          storageLimitNotChecked: false,
        });
      });

      it.each([
        ['counter', { quantity: 0, storageQuarters: null }, 'STORAGE', 20],
        ['storage', { quantity: undefined, storageQuarters: 40 }, 'COUNTER', 80],
      ] as const)('keeps the counted %s of a cup', async (_place, answer, missingPlace, left) => {
        const cupId = await addItem({
          name: 'Cup 12 oz',
          unit: 'pcs',
          countMethod: 'QUANTITY',
          reconciled: true,
          baseUnit: 'PIECE',
          fullSize: null,
          packName: null,
          packSize: null,
        });
        await setTarget(cupId, { parQty: 100 });
        const americano = await addDrink('Americano', { [bagId]: 20 }, cupId);
        await fullNight([
          { inventoryItemId: cupId, quantity: 90, storageQuarters: 80 },
        ] as SubmitStockCountLineInput[]);
        const day = await startDay(1);
        await saleAt(at(1, '12:00'), 30, americano, 'Americano');
        await countAt(at(1, '20:00'), 'close', [
          { inventoryItemId: cupId, ...answer } as SubmitStockCountLineInput,
        ]);
        await closeDay(day, at(1, '20:30'));
        await startDay(2);

        expect((await ownersRow(cupId))?.estimate).toMatchObject({
          parts: toStockParts(left),
          missingPlace,
          buy: { quantity: 100 - left, unit: 'ITEM' },
        });
      });
    });

    it('has no estimate once it was really counted', async () => {
      await setTarget(bagId, { parLevel: 'THREE_QUARTERS' });
      await fullNight();
      await wholeDay(1, 6, bottleOnly());
      await startDay(2);
      expect((await ownersRow())?.estimate).toBeTruthy();
      await countAt(at(2, '08:00'), 'close', [level(bagId, 'FULL')]);

      const row = await ownersRow();
      expect(row?.estimate ?? null).toBeNull();
      expect(row).toMatchObject({ buy: null, level: 'FULL' });
    });

    it('stays as it was without a recipe, a target or an earlier full count', async () => {
      const noRecipe = await addItem({ name: 'Cinnamon' });
      const halfCounted = await addItem({ name: 'Vanilla' });
      await saveRecipe(-20, latte, { [bagId]: 60, [halfCounted]: 10 });
      await setTarget(noRecipe, { parLevel: 'FULL' });
      await setTarget(halfCounted, { parLevel: 'FULL' });
      await fullNight([
        level(noRecipe, 'HALF'),
        level(halfCounted, 'HALF', { storageQuarters: null }),
        level(bagId, 'FULL'),
      ]);
      await wholeDay(1, 6, bottleOnly());
      await startDay(2);

      const asBefore = await restock.getBuyList();
      const now = await buyList.getBuyList();
      for (const itemId of [noRecipe, halfCounted, bagId]) {
        expect(itemIn(now, itemId)?.estimate ?? null).toBeNull();
        expect({ ...itemIn(now, itemId), estimate: null }).toEqual({
          ...itemIn(asBefore, itemId),
          estimate: null,
        });
      }
    });

    it('works for a cup, for the owner only', async () => {
      const cupId = await addItem({
        name: 'Cup 12 oz',
        unit: 'pcs',
        countMethod: 'QUANTITY',
        reconciled: true,
        baseUnit: 'PIECE',
        fullSize: null,
        packName: 'sleeve',
        packSize: 50,
      });
      await setTarget(cupId, { parQty: 100 });
      const americano = await addDrink('Americano', { [bagId]: 20 }, cupId);
      const cups = {
        inventoryItemId: cupId,
        quantity: 90,
        storageQuarters: 80,
      } as SubmitStockCountLineInput;
      await fullNight([cups, level(bagId, 'FULL')]);
      const day = await startDay(1);
      await saleAt(at(1, '12:00'), 30, americano, 'Americano');
      await countAt(at(1, '20:00'), 'close', [level(bagId, 'HALF')]);
      await closeDay(day, at(1, '20:30'));
      await startDay(2);

      expect((await ownersRow(cupId))?.estimate).toMatchObject({
        parts: toStockParts(80),
        notCountedOn: dateOf(1),
        buy: { quantity: 1, unit: 'PACK', status: 'BELOW_PAR' },
      });
      const staffRow = itemIn(await restock.getStatus(), cupId);
      expect(staffRow).toMatchObject({ reason: 'COUNT_FIRST', quantity: null });
      expect(staffRow).not.toHaveProperty('estimate');
    });

    it('puts a delivery of cups in storage, for the storage limit', async () => {
      const cupId = await addItem({
        name: 'Cup 12 oz',
        unit: 'pcs',
        countMethod: 'QUANTITY',
        reconciled: true,
        baseUnit: 'PIECE',
        fullSize: null,
        packName: null,
        packSize: null,
        buyWhenStorageBelow: 60,
      });
      await setTarget(cupId, { parQty: 100 });
      await fullNight([
        { inventoryItemId: cupId, quantity: 90, storageQuarters: 80 },
      ] as SubmitStockCountLineInput[]);
      const day = await startDay(1);
      await deliver(cupId, at(1, '10:00'), 50);
      await countAt(at(1, '20:00'), 'close', bottleOnly());
      await closeDay(day, at(1, '20:30'));
      await startDay(2);

      expect((await ownersRow(cupId))?.estimate).toMatchObject({
        parts: toStockParts(160),
        buy: null,
        storageLimitNotChecked: false,
      });
    });

    it('still gives the list when the estimates fail', async () => {
      await setTarget(bagId, { parLevel: 'THREE_QUARTERS' });
      await fullNight();
      await wholeDay(1, 6, bottleOnly());
      await startDay(2);
      jest.spyOn(Logger.prototype, 'error').mockImplementation();
      jest.spyOn(guide, 'sinceFullCount').mockRejectedValue(new Error('too slow'));

      expect(await buyList.getBuyList()).toEqual(await restock.getBuyList());
    });

    it('is still not counted on the next sheet and in the report', async () => {
      await setTarget(bagId, { parLevel: 'THREE_QUARTERS' });
      await fullNight();
      await wholeDay(1, 6, bottleOnly());
      await startDay(2);
      await buyList.getBuyList();

      const sheet = await counts.closingSheet();
      expect(sheet.submittedCount).toBeNull();
      expect(sheet.items.find(({ id }) => id === bagId)?.lastStorageDate).toBe(dateOf(0));
      const report = await reports.getForDay({
        id: (await prisma.tradingDay.findFirstOrThrow({
          where: { locationId, businessDate: at(1, '00:00') },
        })).id,
        locationId,
        businessDate: at(1, '00:00'),
      });
      expect((report as IngredientGuideReport).rows.find(
        ({ inventoryItemId }) => inventoryItemId === bagId,
      )?.state).toBe('NOT_COUNTED');
    });
  });
});
