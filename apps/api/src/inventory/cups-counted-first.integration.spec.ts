import { randomUUID } from 'node:crypto';
import { ConflictException, Logger } from '@nestjs/common';
import {
  MovementType,
  StockBaseUnit,
  StockGapReason,
} from '@coffee-shop/shared';
import type {
  MoneyCents,
  StockGapRow,
  SubmitStockCountLineInput,
} from '@coffee-shop/shared';
import {
  CountMethod,
  DayType,
  LineDiscountKind,
  OrderStatus,
  type Prisma,
  Role,
  SaleKind,
  ServiceType,
  TradingDayStatus,
} from '@prisma/client';
import { cupsDay } from '../alerts/cups-day';
import { PrismaService } from '../prisma/prisma.service';
import {
  TradingDayService,
  type OpenTradingDay,
} from '../trading-day/trading-day.service';
import { ClosingSuggestionsService } from './closing-suggestions.service';
import { IngredientGuideService } from './ingredient-guide.service';
import { RecipesService } from '../recipes/recipes.service';
import { ExpectedAmountsService } from './expected-amounts.service';
import type {
  CreateStockMovementDto,
  SubmitStockCountDto,
} from './inventory.dto';
import { PackagingReconciliationService } from './packaging-reconciliation.service';
import { RestockService } from './restock.service';
import { StockCountsService } from './stock-counts.service';
import { StockGapsService } from './stock-gaps.service';
import { StockMovementsService } from './stock-movements.service';

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = testDatabaseUrl ? describe : describe.skip;

/** Whole pieces in storage, as the quarters that are saved. */
const pieces = (quantity: number) => quantity * 4;

describeWithDatabase('Cups are counted first, against Postgres', () => {
  const staffId = randomUUID();
  const adminId = randomUUID();
  const categoryId = randomUUID();
  const productCategoryId = randomUUID();
  const productId = randomUUID();
  const variantId = randomUUID();
  const cupId = randomUUID();
  const lidId = randomUUID();
  const napkinId = randomUUID();
  const milkId = randomUUID();
  let prisma: PrismaService;
  let counts: StockCountsService;
  let expected: ExpectedAmountsService;
  let gaps: StockGapsService;
  let movements: StockMovementsService;
  let restock: RestockService;
  let reconciliation: PackagingReconciliationService;
  let locationId: string;
  const locationIds: string[] = [];
  let openDay: OpenTradingDay | null;
  let orderNumber = 0;

  /** A time on 1 June 2024 plus `day` days. Before now, as in a real shop. */
  const at = (day: number, time: string) => {
    const [hours, minutes] = time.split(':').map(Number);
    return new Date(Date.UTC(2024, 5, 1 + day, hours, minutes));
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

  const line = (
    inventoryItemId: string,
    quantity?: number,
    storage?: number,
    rest: Partial<SubmitStockCountLineInput> = {},
  ): SubmitStockCountLineInput => ({
    inventoryItemId,
    quantity,
    storageQuarters: storage === undefined ? undefined : pieces(storage),
    ...rest,
  });
  const cups = (
    quantity?: number,
    storage?: number,
    rest: Partial<SubmitStockCountLineInput> = {},
  ) => [line(cupId, quantity, storage, rest)];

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

  const show = async (
    phase: 'open' | 'close',
    quantity: number,
    storage: number,
    inventoryItemId = cupId,
  ) => {
    const answer = await expected.show({
      phase,
      lines: [
        { inventoryItemId, quantity, storageQuarters: pieces(storage) },
      ],
    });
    return answer.lines[0]!.expectedQuantity;
  };

  const moveAt = async (
    time: Date,
    quantity: number,
    corrects?: string,
    type = MovementType.DELIVERY,
  ) => {
    const input = {
      clientGeneratedId: randomUUID(),
      inventoryItemId: cupId,
      type,
      quantity,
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
    return saved;
  };

  const saleAt = async (time: Date, quantity: number, voids?: string) => {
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

  /** A day that starts with 54 + 100 cups and sells 25: 129 are expected. */
  const dayWith129Expected = async () => {
    const day = await startDay(0);
    await countAt(at(0, '08:00'), 'open', cups(54, 100));
    await saleAt(at(0, '12:00'), 25);
    return day;
  };

  /** Saves a closing record, as Close Day does. */
  const closeDay = async (day: OpenTradingDay, time: Date) => {
    const rows = await reconciliation.getForTradingDay(day);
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
        lines: {
          create: rows.map((row) => ({
            inventoryItemId: row.inventoryItemId,
            itemNameSnapshot: row.itemName,
            expectedQty: row.expectedQty,
            actualQty: row.actualQty,
            varianceQty: row.varianceQty,
          })),
        },
      },
    });
    await prisma.tradingDay.update({
      where: { id: day.id },
      data: { status: TradingDayStatus.CLOSED },
    });
    openDay = null;
  };

  const reopenDay = async (day: OpenTradingDay, reopenedAt: Date) => {
    const closing = await prisma.dayClosing.findFirstOrThrow({
      where: { tradingDayId: day.id },
      orderBy: { closingNumber: 'desc' },
    });
    await prisma.dayReopening.create({
      data: {
        tradingDayId: day.id,
        dayClosingId: closing.id,
        reopenedByUserId: adminId,
        reopenedByNameSnapshot: 'Ana',
        reason: 'One more order',
        reopenedAt,
      },
    });
    await prisma.tradingDay.update({
      where: { id: day.id },
      data: { status: TradingDayStatus.OPEN },
    });
    openDay = day;
  };

  /** What "Count again" on the count page sends. */
  const againInput = async (lines: SubmitStockCountLineInput[]) => ({
    ...countInput('close', lines),
    reopeningId: (await counts.closingSheet()).countAgain!.reopeningId,
  });
  const countAgainAt = async (
    time: Date,
    lines: SubmitStockCountLineInput[],
  ) => {
    const saved = await counts.submit(await againInput(lines));
    await prisma.stockCount.update({
      where: { id: saved.id },
      data: { recordedAt: time, cutOffAt: time },
    });
    return saved;
  };

  const gapsOf = (day: OpenTradingDay) => gaps.getForDay(day);
  /** The cup lines that the owner sees on the Dashboard. */
  const alertOf = async (day: OpenTradingDay) => {
    const alert = cupsDay(
      { businessDate: '2024-06-01', counts: await gapsOf(day) },
      new Set([cupId]),
      true,
    );
    return { open: alert?.items ?? [], explained: alert?.explained ?? [] };
  };
  const gapRow = async (
    day: OpenTradingDay,
    phase: 'open' | 'close' = 'close',
    itemId = cupId,
  ): Promise<StockGapRow> => {
    const count = (await gapsOf(day)).find((entry) => entry.phase === phase);
    return count!.rows.find((row) => row.inventoryItemId === itemId)!;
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
    reconciliation = new PackagingReconciliationService(prisma);
    expected = new ExpectedAmountsService(prisma, tradingDay, reconciliation);
    counts = new StockCountsService(
      prisma,
      tradingDay,
      expected,
      new ClosingSuggestionsService(
        prisma,
        tradingDay,
        new IngredientGuideService(prisma, new RecipesService(prisma)),
      ),
    );
    gaps = new StockGapsService(prisma, tradingDay, reconciliation);
    movements = new StockMovementsService(prisma, tradingDay);
    restock = new RestockService(prisma, tradingDay);

    await prisma.staffMember.create({
      data: { id: staffId, displayName: 'Maya', isActive: true },
    });
    await prisma.user.create({
      data: {
        id: adminId,
        username: `cups-${adminId}`,
        displayName: 'Ana',
        passwordHash: 'integration-test-only',
        role: Role.ADMIN,
      },
    });
    await prisma.stockCategory.create({
      data: { id: categoryId, name: `Cups ${categoryId}`, sortWeight: 1 },
    });
    const item = (id: string, name: string, reconciled: boolean) => ({
      id,
      sku: `TEST-${id}`,
      name,
      categoryId,
      unit: 'pcs',
      countMethod: CountMethod.QUANTITY,
      critical: true,
      reconciled,
      createdAt: at(-1, '00:00'),
    });
    await prisma.inventoryItem.createMany({
      data: [
        item(cupId, 'Cup', true),
        item(lidId, 'Lid', true),
        item(napkinId, 'Napkin', false),
        { ...item(milkId, 'Milk', false), countMethod: CountMethod.LEVEL },
      ],
    });
    await prisma.category.create({
      data: {
        id: productCategoryId,
        name: `Cups ${productCategoryId}`,
        sortWeight: 999,
      },
    });
    await prisma.product.create({
      data: {
        id: productId,
        sku: `CUPS-${productId}`,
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
      data: { id: locationId, name: `Cups ${locationId}` },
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
    await prisma.shownCountAgainAmount.deleteMany({
      where: { dayReopening: inDays },
    });
    await prisma.$transaction(async (transaction) => {
      // A reopening is a permanent record. The rest goes the normal way.
      await transaction.$executeRaw`SET LOCAL session_replication_role = 'replica'`;
      await transaction.dayReopening.deleteMany({ where: inDays });
      await transaction.$executeRaw`SET LOCAL session_replication_role = 'origin'`;
      await transaction.dayClosingLine.deleteMany({ where: { dayClosing: inDays } });
      await transaction.dayClosing.deleteMany({ where: inDays });
    });
    await prisma.user.delete({ where: { id: adminId } });
    await prisma.cashCount.deleteMany({ where: inDays });
    await prisma.stockMovement.deleteMany({
      where: { ...here, correctsStockMovementId: { not: null } },
    });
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

  describe('asking for the expected number', () => {
    it('gives it at closing, from the opening count and the sales', async () => {
      await dayWith129Expected();
      await expect(show('close', 27, 100)).resolves.toBe(129);
    });

    it('gives it at opening, from last night and what happened since', async () => {
      const day = await startDay(0);
      await countAt(at(0, '20:00'), 'close', cups(20, 80));
      await saleAt(at(0, '20:10'), 1);
      await closeDay(day, at(0, '20:30'));
      await startDay(1);
      await moveAt(at(1, '07:30'), 50);

      await expect(show('open', 10, 10)).resolves.toBe(149);
    });

    it('has no number, and keeps nothing, without an earlier full count', async () => {
      const day = await startDay(0);
      await expect(show('close', 27, 100)).resolves.toBeNull();
      await expect(
        prisma.shownExpectedAmount.count({ where: { tradingDayId: day.id } }),
      ).resolves.toBe(0);
    });

    it('keeps the first answers only, also when two requests arrive together', async () => {
      const day = await dayWith129Expected();
      await show('close', 0, 0);
      await Promise.all([show('close', 29, 100), show('close', 27, 100)]);

      await expect(
        prisma.shownExpectedAmount.findMany({
          where: { tradingDayId: day.id },
          select: {
            phase: true,
            inventoryItemId: true,
            quantity: true,
            storageQuarters: true,
            expectedQuantity: true,
          },
        }),
      ).resolves.toEqual([
        {
          phase: 'CLOSE',
          inventoryItemId: cupId,
          quantity: 0,
          storageQuarters: 0,
          expectedQuantity: 129,
        },
      ]);
    });

    it('uses the time of a count that is already saved', async () => {
      await dayWith129Expected();
      await countAt(at(0, '20:00'), 'close', cups(27, undefined));
      await saleAt(at(0, '20:10'), 1);

      await expect(show('close', 27, 100)).resolves.toBe(129);
      // Asking for the opening count in the evening does not give tonight's number.
      await expect(show('open', 0, 0)).resolves.toBeNull();
    });

    it('refuses a part of a piece', async () => {
      await dayWith129Expected();
      await expect(
        expected.show({
          phase: 'close',
          lines: [{ inventoryItemId: cupId, quantity: 1, storageQuarters: 5 }],
        }),
      ).rejects.toMatchObject({ status: 400 });
    });

    it('still answers for the others when one item is not compared', async () => {
      const day = await startDay(0);
      await countAt(at(0, '08:00'), 'open', [
        ...cups(54, 100),
        line(napkinId, 7, 10),
      ]);
      await saleAt(at(0, '12:00'), 25);
      const ask = (inventoryItemId: string) => ({
        inventoryItemId,
        quantity: 1,
        storageQuarters: 4,
      });
      await expect(
        expected.show({
          phase: 'close',
          lines: [ask(napkinId), ask(cupId), ask(milkId)],
        }),
      ).resolves.toEqual({
        lines: [
          { inventoryItemId: napkinId, expectedQuantity: null },
          { inventoryItemId: cupId, expectedQuantity: 129 },
          { inventoryItemId: milkId, expectedQuantity: null },
        ],
      });
      const [seen] = await gaps.getSeenWithoutCount(day);
      expect(seen!.items.map((item) => item.inventoryItemId)).toEqual([cupId]);
    });

    it('takes no first value after a count that already shows the number', async () => {
      const day = await dayWith129Expected();
      await counts.submit(countInput('close', cups(27, 100)));
      expect(await show('close', 0, 0)).toBe(129);

      expect(
        await prisma.shownExpectedAmount.count({
          where: { tradingDayId: day.id },
        }),
      ).toBe(0);
      expect(await gapRow(day)).toMatchObject({
        countedQty: 127,
        firstQty: null,
        firstSeenAt: null,
      });
    });

    it('refuses a page of another day, and a day that is not open', async () => {
      await dayWith129Expected();
      const input = {
        phase: 'close' as const,
        lines: [{ inventoryItemId: cupId, quantity: 1, storageQuarters: 4 }],
      };
      await expect(
        expected.show({ ...input, businessDate: '2024-05-31' }),
      ).rejects.toMatchObject({
        status: 409,
        response: { code: 'OTHER_DAY_OPEN' },
      });
      openDay = null;
      await expect(expected.show(input)).rejects.toMatchObject({ status: 409 });
    });
  });

  describe('what the count sheets hold', () => {
    it('Access: never an expected cup number before both boxes are answered', async () => {
      const day = await startDay(0);
      await countAt(at(0, '20:00'), 'close', cups(54, 100, { notes: '154' }));
      await closeDay(day, at(0, '20:30'));
      await startDay(1);

      const opening = await counts.openingSheet();
      // Last night's count is what the opening count should find.
      expect(opening.lastClosingCount?.lines).toEqual([]);
      await countAt(at(1, '08:00'), 'open', [...cups(54), line(lidId, 1)]);
      await saleAt(at(1, '12:00'), 25);

      for (const sheet of [
        await counts.openingSheet(),
        await counts.closingSheet(),
      ]) {
        expect(JSON.stringify(sheet)).not.toMatch(/\b(129|154)\b/);
      }
      const half = (await counts.openingSheet()).submittedCount!.lines;
      expect(half.map((saved) => saved.expectedQuantity)).toEqual([null, null]);
    });

    it('still offers last night for items that are not compared', async () => {
      await startDay(0);
      await countAt(at(0, '20:00'), 'close', [
        ...cups(1, 1),
        line(napkinId, 7, 1),
      ]);
      const { lastClosingCount } = await counts.openingSheet();
      expect(
        lastClosingCount?.lines.map((saved) => saved.inventoryItemId),
      ).toEqual([napkinId]);
    });
  });

  describe('the Close Day screen', () => {
    const days = () => {
      const service = new TradingDayService(prisma, reconciliation);
      jest.spyOn(service, 'findCurrentOpenDay').mockResolvedValue(openDay);
      return service;
    };
    const cupOf = <Row extends { inventoryItemId: string }>(rows: Row[]) =>
      rows.find((row) => row.inventoryItemId === cupId)!;
    const cupOnScreen = async () =>
      cupOf((await days().getClosingSummary()).packaging);
    const hiddenCup = {
      inventoryItemId: cupId,
      itemName: 'Cup',
      expectedQty: null,
      actualQty: null,
      varianceQty: null,
      expectedAfterCount: true,
    };

    it('Access: has no expected number, nor what it is made of, before the count', async () => {
      await dayWith129Expected();
      expect(await cupOnScreen()).toEqual(hiddenCup);
    });

    it.each([
      ['skipped', [] as [number?, number?]],
      ['counted at the counter only', [27] as [number?, number?]],
      ['counted in storage only', [undefined, 100] as [number?, number?]],
    ])('keeps it back for a cup that was %s', async (_, answers) => {
      await dayWith129Expected();
      await counts.submit(
        countInput('close', [
          line(lidId, 1, 1),
          ...(answers.length > 0 ? cups(...answers) : []),
        ]),
      );
      expect(await cupOnScreen()).toEqual(hiddenCup);
    });

    it('shows it once both places are counted', async () => {
      await dayWith129Expected();
      await counts.submit(countInput('close', cups(27, 100)));
      const cup = await cupOnScreen();
      expect(cup).toMatchObject({
        expectedQty: 129,
        actualQty: 127,
        varianceQty: -2,
      });
      expect(cup).not.toHaveProperty('expectedAfterCount');
    });

    it('says something else when there is no number at all', async () => {
      await startDay(0);
      const cup = await cupOnScreen();
      expect(cup.expectedQty).toBeNull();
      expect(cup).not.toHaveProperty('expectedAfterCount');
    });

    it("changes nothing in the saved figures, the owner's report and the cash", async () => {
      const day = await dayWith129Expected();
      await counts.submit(countInput('close', cups(27)));
      const figures = {
        expectedQty: 129,
        actualQty: null,
        varianceQty: null,
      };
      const before = await days().getClosingSummary();
      expect(cupOf(await reconciliation.getReportForTradingDay(day))).toEqual(
        expect.objectContaining({ ...figures, openingQty: 154, soldQty: 25 }),
      );

      const closing = await days().close({
        clientGeneratedId: randomUUID(),
        actualCashCents: 0 as MoneyCents,
        closedByStaffMemberId: staffId,
      });

      expect(
        await prisma.dayClosingLine.findFirstOrThrow({
          where: { inventoryItemId: cupId, dayClosingId: closing.id },
          select: { expectedQty: true, actualQty: true, varianceQty: true },
        }),
      ).toEqual(figures);
      expect(closing.expectedCashCents).toBe(before.expectedCashCents);
      expect(
        cupOf(await reconciliation.getReportForTradingDay(day)),
      ).toMatchObject(figures);
      expect(await gapRow(day)).toMatchObject({
        state: 'HALF_COUNTED',
        expectedQty: 129,
      });
    });
  });

  describe('saving a count', () => {
    it('Count_ChangedAfterExpectedShown_KeepsFirstValue', async () => {
      const day = await dayWith129Expected();
      await show('close', 20, 100);
      const saved = await counts.submit(
        countInput(
          'close',
          cups(27, 100, { gapReason: StockGapReason.DAMAGED }),
        ),
      );

      expect(saved.lines).toEqual([
        expect.objectContaining({
          totalQuantity: 127,
          expectedQuantity: 129,
          gapReason: StockGapReason.DAMAGED,
          gapReasonNotes: null,
        }),
      ]);
      await expect(gapRow(day)).resolves.toMatchObject({
        state: 'COUNTED',
        countedQty: 127,
        expectedQty: 129,
        gapQty: -2,
        reason: StockGapReason.DAMAGED,
        firstQty: 120,
      });
    });

    it('works out the expected number again, and says what the comparison says', async () => {
      const day = await dayWith129Expected();
      await expect(show('close', 27, 100)).resolves.toBe(129);
      await saleAt(at(0, '20:05'), 1);
      const saved = await counts.submit(
        countInput(
          'close',
          cups(27, 100, { gapReason: StockGapReason.DAMAGED }),
        ),
      );

      expect(saved.lines[0]).toMatchObject({
        expectedQuantity: 128,
        gapReason: StockGapReason.DAMAGED,
      });
      const [cup] = await reconciliation.getForTradingDay(day);
      expect(cup).toMatchObject({ expectedQty: 128, varianceQty: -1 });
    });

    it('keeps no reason that does not fit the gap at saving', async () => {
      const day = await dayWith129Expected();
      await show('close', 27, 100);
      await saleAt(at(0, '20:05'), 3);
      const over = await counts.submit(
        countInput(
          'close',
          cups(27, 100, { gapReason: StockGapReason.DAMAGED }),
        ),
      );
      expect(over.lines[0]).toMatchObject({
        expectedQuantity: 126,
        gapReason: null,
      });
      await expect(gapRow(day)).resolves.toMatchObject({
        gapQty: 1,
        reasonAsked: true,
        reason: null,
      });
    });

    it('keeps the words of "Other", and refuses it without words', async () => {
      await dayWith129Expected();
      await expect(
        counts.submit(
          countInput('close', cups(27, 100, { gapReason: StockGapReason.OTHER })),
        ),
      ).rejects.toMatchObject({ status: 400 });
      const saved = await counts.submit(
        countInput(
          'close',
          cups(27, 100, {
            gapReason: StockGapReason.OTHER,
            gapReasonNotes: 'Box was wet',
          }),
        ),
      );
      expect(saved.lines[0]).toMatchObject({
        gapReason: StockGapReason.OTHER,
        gapReasonNotes: 'Box was wet',
      });
    });

    it('saves a gap without a reason, and a half count without a gap', async () => {
      const day = await dayWith129Expected();
      const saved = await counts.submit(
        countInput('close', [
          ...cups(27, 100),
          line(lidId, 5, undefined, { gapReason: StockGapReason.UNKNOWN }),
        ]),
      );
      const [cup, lid] = [cupId, lidId].map(
        (id) => saved.lines.find((entry) => entry.inventoryItemId === id)!,
      );
      expect(cup).toMatchObject({ expectedQuantity: 129, gapReason: null });
      expect(lid).toMatchObject({ expectedQuantity: null, gapReason: null });
      await expect(gapRow(day, 'close', lidId)).resolves.toMatchObject({
        state: 'HALF_COUNTED',
        missingPlace: 'STORAGE',
        countedQty: null,
        gapQty: null,
      });
    });

    it('compares nothing for an item that is not a cup or lid', async () => {
      await startDay(0);
      await countAt(at(0, '08:00'), 'open', [line(napkinId, 10, 10)]);
      const saved = await counts.submit(
        countInput('close', [line(napkinId, 5, 5)]),
      );
      expect(saved.lines[0]).toMatchObject({ expectedQuantity: null });
    });

    it('answers a retry with the first count, and refuses another reason', async () => {
      await dayWith129Expected();
      const input = countInput(
        'close',
        cups(27, 100, { gapReason: StockGapReason.DAMAGED }),
      );
      const first = await counts.submit(input);
      await saleAt(at(0, '20:05'), 1);
      await expect(counts.submit(input)).resolves.toEqual(first);

      await expect(
        counts.submit({
          ...input,
          lines: cups(27, 100, {
            gapReason: StockGapReason.EXTRA_GIVEN,
          }) as never,
        }),
      ).rejects.toMatchObject({
        status: 409,
        response: { reason: 'ALREADY_SAVED_DIFFERENTLY' },
      });
      // A page that knows nothing of reasons sends none.
      await expect(
        counts.submit({ ...input, lines: cups(27, 100) as never }),
      ).rejects.toMatchObject({ status: 409 });
    });

    it('answers a retry whose reason did not fit the gap at saving', async () => {
      await dayWith129Expected();
      await saleAt(at(0, '20:05'), 3);
      const input = countInput(
        'close',
        cups(27, 100, { gapReason: StockGapReason.DAMAGED }),
      );
      const first = await counts.submit(input);
      await expect(counts.submit(input)).resolves.toEqual(first);
    });
  });

  describe('when the expected number cannot be worked out', () => {
    const input = () =>
      countInput('close', [
        line(cupId, 27, 100, { gapReason: StockGapReason.DAMAGED }),
      ]);
    const real = PackagingReconciliationService.prototype.getExpectedAt;
    afterEach(() => jest.restoreAllMocks());

    it.each([
      [
        'fails',
        async () => {
          throw new Error('No figures');
        },
      ],
      [
        'breaks the transaction',
        async (...given: Parameters<typeof real>) => {
          await given[3]!.$queryRaw`SELECT 1 / 0`;
          return new Map();
        },
      ],
      [
        'takes too long',
        async (...given: Parameters<typeof real>) => {
          // It is still asleep when the tests end, and must not keep Jest open.
          await new Promise((resolve) => setTimeout(resolve, 6000).unref());
          return real.apply(reconciliation, given);
        },
      ],
      [
        'waits for the database',
        async (...given: Parameters<typeof real>) => {
          await given[3]!.$queryRaw`SELECT 1 FROM pg_sleep(6)`;
          return new Map();
        },
      ],
    ])(
      'saves the count once, without the number, when it %s',
      async (_name, calculate) => {
        const day = await dayWith129Expected();
        jest.spyOn(Logger.prototype, 'error').mockImplementation();
        const calculation = jest
          .spyOn(reconciliation, 'getExpectedAt')
          .mockImplementation(calculate as typeof real);
        const given = input();
        const start = Date.now();
        const saving = counts.submit(given);
        // Another till that needs the day must not wait long either.
        await new Promise((resolve) => setTimeout(resolve, 200));
        await prisma.$transaction(
          (other) =>
            other.$queryRaw`SELECT "id" FROM "trading_days" WHERE "id" = ${day.id}::uuid FOR UPDATE`,
          { timeout: 10_000, maxWait: 10_000 },
        );
        const saved = await saving;
        expect(Date.now() - start).toBeLessThan(4000);
        expect(calculation).toHaveBeenCalledTimes(1);

        expect(saved.lines).toEqual([
          expect.objectContaining({
            totalQuantity: 127,
            expectedQuantity: null,
            gapReason: null,
            gapReasonNotes: null,
          }),
        ]);
        await expect(counts.submit(given)).resolves.toEqual(saved);
        expect(
          await prisma.stockCount.count({
            where: { locationId, phase: 'CLOSE' },
          }),
        ).toBe(1);
      },
      20_000,
    );
  });

  it('keeps the saved number of a corrected count when it cannot be worked out again', async () => {
    await dayWith129Expected();
    const first = await counts.submit(countInput('close', cups(27, 100)));
    jest.spyOn(Logger.prototype, 'error').mockImplementation();
    jest
      .spyOn(reconciliation, 'getExpectedAt')
      .mockRejectedValue(new Error('No figures'));
    const second = await counts
      .submit(
        countInput(
          'close',
          cups(undefined, 100, { gapReason: StockGapReason.DAMAGED }),
          first.id,
        ),
      )
      .finally(() => jest.restoreAllMocks());
    expect(second.lines[0]).toMatchObject({
      expectedQuantity: 129,
      gapReason: StockGapReason.DAMAGED,
    });
  });

  describe('correcting a count', () => {
    const DAMAGED = { gapReason: StockGapReason.DAMAGED };

    it('keeps the first value through two corrections', async () => {
      const day = await dayWith129Expected();
      await show('close', 20, 100);
      const first = await counts.submit(countInput('close', cups(27, 100)));
      const second = await counts.submit(
        countInput('close', cups(28), first.id),
      );
      await counts.submit(countInput('close', cups(29), second.id));

      await expect(gapRow(day)).resolves.toMatchObject({
        countedQty: 129,
        gapQty: 0,
        firstQty: 120,
      });
    });

    it('takes the saved total as the first value when nobody asked before', async () => {
      // An older page does not ask, but the saved count shows the number.
      const day = await dayWith129Expected();
      const first = await counts.submit(countInput('close', cups(0, 0)));
      await counts.submit(countInput('close', cups(29, 100), first.id));

      await expect(gapRow(day)).resolves.toMatchObject({
        countedQty: 129,
        firstQty: 0,
      });
    });

    it('keeps the reason while the gap stays the same', async () => {
      await dayWith129Expected();
      const first = await counts.submit(
        countInput('close', cups(27, 100, DAMAGED)),
      );
      // Two cups moved to the counter: the total and the gap stay.
      const moved = await counts.submit(
        countInput('close', cups(29, 98), first.id),
      );
      expect(moved.lines[0]).toMatchObject({
        expectedQuantity: 129,
        gapReason: StockGapReason.DAMAGED,
      });
    });

    it('can take a reason away again', async () => {
      const day = await dayWith129Expected();
      const first = await counts.submit(
        countInput(
          'close',
          cups(27, 100, { gapReason: StockGapReason.DAMAGED }),
        ),
      );
      const input = countInput(
        'close',
        cups(undefined, 100, { gapReason: null }),
        first.id,
      );
      const second = await counts.submit(input);
      expect(second.lines[0]).toMatchObject({
        expectedQuantity: 129,
        gapReason: null,
      });
      await expect(counts.submit(input)).resolves.toEqual(second);
      await expect(gapRow(day)).resolves.toMatchObject({ reason: null });
    });

    it('drops the reason when the gap changes, and takes the new one', async () => {
      await dayWith129Expected();
      const first = await counts.submit(
        countInput('close', cups(27, 100, DAMAGED)),
      );
      const changed = await counts.submit(
        countInput('close', cups(26), first.id),
      );
      expect(changed.lines[0]).toMatchObject({
        totalQuantity: 126,
        gapReason: null,
      });
      const explained = await counts.submit(
        countInput(
          'close',
          cups(undefined, 100, { gapReason: StockGapReason.UNKNOWN }),
          changed.id,
        ),
      );
      expect(explained.lines[0]).toMatchObject({
        totalQuantity: 126,
        gapReason: StockGapReason.UNKNOWN,
      });
    });

    it('leaves everything of the items that it does not name', async () => {
      await dayWith129Expected();
      await show('close', 20, 100);
      const first = await counts.submit(
        countInput('close', [
          ...cups(27, 100, {
            gapReason: StockGapReason.OTHER,
            gapReasonNotes: 'Box was wet',
          }),
          line(napkinId, 1, 1),
        ]),
      );
      await saleAt(at(0, '19:00'), 4);
      const corrected = await counts.submit(
        countInput('close', [line(napkinId, 2)], first.id),
      );
      const ofCup = (saved: typeof first) =>
        saved.lines.find((entry) => entry.inventoryItemId === cupId);
      expect(ofCup(corrected)).toEqual(ofCup(first));
      await expect(
        prisma.stockCountLine.findFirst({
          where: { stockCountId: corrected.id, inventoryItemId: cupId },
          select: { firstTotalQuantity: true },
        }),
      ).resolves.toEqual({ firstTotalQuantity: 120 });
    });

    it('gives a half count its gap once the other place is added', async () => {
      await dayWith129Expected();
      const half = await countAt(at(0, '20:00'), 'close', cups(27));
      await saleAt(at(0, '20:10'), 1);
      const full = await counts.submit(
        countInput('close', cups(undefined, 100, DAMAGED), half.id),
      );
      // Up to the time of the first count, so the later sale is left out.
      expect(full.lines[0]).toMatchObject({
        totalQuantity: 127,
        expectedQuantity: 129,
        gapReason: StockGapReason.DAMAGED,
      });
    });
  });

  describe("the owner's list", () => {
    it('AC4: gives an estimate for skipped items, never zero and never "counted"', async () => {
      const day = await startDay(0);
      await countAt(at(0, '08:00'), 'open', [
        ...cups(54, 100),
        line(lidId, 10, 90),
      ]);
      await saleAt(at(0, '12:00'), 25);
      await countAt(at(0, '20:00'), 'close', [
        ...cups(undefined, 100),
        line(napkinId, 1, 1),
      ]);

      await expect(gapRow(day)).resolves.toMatchObject({
        state: 'HALF_COUNTED',
        missingPlace: 'COUNTER',
        countedQty: null,
        expectedQty: 129,
        gapQty: null,
        reasonAsked: false,
      });
      await expect(gapRow(day, 'close', lidId)).resolves.toMatchObject({
        state: 'NOT_COUNTED',
        missingPlace: null,
        countedQty: null,
        expectedQty: 100,
        gapQty: null,
      });
    });

    it('shows that staff saw the number, then left the item empty', async () => {
      const day = await dayWith129Expected();
      await show('close', 1, 1);
      await countAt(at(0, '20:00'), 'close', [line(napkinId, 1, 1)]);
      await expect(gapRow(day)).resolves.toMatchObject({
        state: 'NOT_COUNTED',
        firstQty: 2,
      });
    });

    it('says when the first answer was given', async () => {
      const day = await dayWith129Expected();
      await show('close', 26, 100);
      const { shownAt } = await prisma.shownExpectedAmount.findFirstOrThrow({
        where: { tradingDayId: day.id },
      });
      await counts.submit(countInput('close', cups(29, 100)));
      await expect(gapRow(day)).resolves.toMatchObject({
        firstQty: 126,
        firstSeenAt: shownAt.toISOString(),
      });
    });

    it('gives the expected number that staff saw first when it moved before saving', async () => {
      const day = await dayWith129Expected();
      await expect(show('close', 28, 100)).resolves.toBe(129);
      await moveAt(at(0, '20:00'), 1, undefined, MovementType.WASTAGE);
      await countAt(at(0, '21:00'), 'close', cups(28, 100));
      expect(await gapRow(day)).toMatchObject({
        countedQty: 128,
        expectedQty: 128,
        gapQty: 0,
        firstExpectedQty: 129,
      });
    });

    it('gives no first expected number when it is the saved one', async () => {
      const day = await dayWith129Expected();
      await show('close', 28, 100);
      await countAt(at(0, '21:00'), 'close', cups(28, 100));
      expect(await gapRow(day)).toMatchObject({
        expectedQty: 129,
        gapQty: -1,
        firstExpectedQty: null,
      });
    });

    it('shows an opening number that was seen without an opening count', async () => {
      const first = await startDay(0);
      await countAt(at(0, '20:00'), 'close', cups(54, 100));
      await closeDay(first, at(0, '20:30'));
      const day = await startDay(1);
      await expect(show('open', 1, 1)).resolves.toBe(154);
      const seenAt = at(1, '18:02');
      await prisma.shownExpectedAmount.updateMany({
        where: { tradingDayId: day.id },
        data: { shownAt: seenAt },
      });
      const cupSeen = {
        inventoryItemId: cupId,
        itemName: 'Cup',
        size: null,
        firstQty: 2,
        expectedQty: 154,
        seenAt: seenAt.toISOString(),
      };
      await expect(gaps.getSeenWithoutCount(day)).resolves.toEqual([
        { phase: 'open', items: [cupSeen] },
      ]);

      // A closing count does not explain the opening number.
      await counts.submit(countInput('close', cups(54, 100)));
      await expect(gaps.getSeenWithoutCount(day)).resolves.toHaveLength(1);
      await counts.submit(countInput('open', cups(54, 100)));
      await expect(gaps.getSeenWithoutCount(day)).resolves.toEqual([]);
      await expect(gapRow(day, 'open')).resolves.toMatchObject({ firstQty: 2 });
    });

    it('shows a closing number that was seen without a closing count', async () => {
      const day = await dayWith129Expected();
      await show('close', 1, 1);
      await expect(gaps.getSeenWithoutCount(day)).resolves.toMatchObject([
        { phase: 'close', items: [{ firstQty: 2, expectedQty: 129 }] },
      ]);
    });

    it('says that the number did not load, not that staff gave no reason', async () => {
      const day = await dayWith129Expected();
      const saved = await counts.submit(countInput('close', cups(27, 100)));
      expect(saved.lines[0]).toMatchObject({ numberShown: false });
      await expect(gapRow(day)).resolves.toMatchObject({
        gapQty: -2,
        reasonAsked: false,
        numberNotLoaded: true,
      });
    });

    it('gives the number that a later record makes of the opening count', async () => {
      const day = await startDay(0);
      await countAt(at(0, '20:00'), 'close', cups(54, 100));
      await closeDay(day, at(0, '20:30'));
      const next = await startDay(1);
      const delivery = await moveAt(at(1, '07:30'), 50);
      const saved = await counts.submit(countInput('open', cups(100, 100)));
      expect(saved.lines[0]).toMatchObject({ expectedQuantity: 204 });
      await moveAt(at(1, '09:00'), 48, delivery.id);
      await expect(gapRow(next, 'open')).resolves.toMatchObject({
        expectedQty: 204,
        laterExpectedQty: 202,
      });
    });

    it('lists the opening count with its own gaps', async () => {
      const day = await startDay(0);
      await countAt(at(0, '20:00'), 'close', cups(20, 80));
      await closeDay(day, at(0, '20:30'));
      const next = await startDay(1);
      await countAt(
        at(1, '08:00'),
        'open',
        cups(18, 80, { gapReason: StockGapReason.EARLIER_COUNT_WRONG }),
      );

      expect((await gapsOf(next)).map((count) => count.phase)).toEqual([
        'open',
      ]);
      await expect(gapRow(next, 'open')).resolves.toMatchObject({
        countedQty: 98,
        expectedQty: 100,
        gapQty: -2,
        reason: StockGapReason.EARLIER_COUNT_WRONG,
      });
      await expect(gapRow(next, 'open', lidId)).resolves.toMatchObject({
        state: 'NOT_COUNTED',
        expectedQty: null,
      });
    });

    it('AC7: a later cancellation changes no saved gap of a closed day', async () => {
      const day = await startDay(0);
      await countAt(at(0, '08:00'), 'open', cups(54, 100));
      const sale = await saleAt(at(0, '12:00'), 25);
      await counts.submit(
        countInput(
          'close',
          cups(27, 100, { gapReason: StockGapReason.DAMAGED }),
        ),
      );
      await closeDay(day, new Date());
      const before = await gapsOf(day);
      await startDay(1);
      await saleAt(at(1, '09:00'), 25, sale);

      await expect(gapsOf(day)).resolves.toEqual(before);
      expect(before[1]!.rows[0]).toMatchObject({
        gapQty: -2,
        laterExpectedQty: null,
      });
    });

    it('says so when an entry of the day was corrected after the count', async () => {
      const day = await dayWith129Expected();
      const delivery = await moveAt(at(0, '10:00'), 50);
      await counts.submit(
        countInput(
          'close',
          cups(77, 100, { gapReason: StockGapReason.UNKNOWN }),
        ),
      );
      await moveAt(at(0, '21:00'), 48, delivery.id);

      await expect(gapRow(day)).resolves.toMatchObject({
        countedQty: 177,
        expectedQty: 179,
        gapQty: -2,
        reason: StockGapReason.UNKNOWN,
        laterExpectedQty: 177,
      });
    });

    it('shows older days as they were, without asking for reasons', async () => {
      const day = await startDay(0);
      await countAt(at(0, '08:00'), 'open', cups(100));
      await saleAt(at(0, '12:00'), 25);
      await countAt(at(0, '20:00'), 'close', cups(73));

      expect((await gapsOf(day)).map((count) => count.phase)).toEqual([
        'close',
      ]);
      await expect(gapRow(day)).resolves.toMatchObject({
        state: 'COUNTED',
        countedQty: 73,
        expectedQty: 75,
        gapQty: -2,
        reasonAsked: false,
        reason: null,
      });
    });

    it('fills in a gap that an older app version saved without its number', async () => {
      const day = await dayWith129Expected();
      const saved = await countAt(at(0, '20:00'), 'close', cups(27, 100));
      await prisma.stockCountLine.updateMany({
        where: { stockCountId: saved.id },
        data: { expectedQuantity: null },
      });
      await expect(gapRow(day)).resolves.toMatchObject({
        countedQty: 127,
        expectedQty: 129,
        gapQty: -2,
        reasonAsked: false,
      });
    });
  });

  // Shop time is UTC+8, so 12:00 is 8 in the evening, and 20:00 is 04:00 on the
  // next date.
  describe('a count that was begun before another one was saved', () => {
    const saved = (phase: 'open' | 'close') =>
      prisma.stockCount.findMany({
        where: { locationId, phase: phase === 'open' ? 'OPEN' : 'CLOSE' },
        orderBy: { recordedAt: 'asc' },
        select: { id: true, correctsStockCountId: true },
      });
    /** What a page sends that showed this count, or none. */
    const seen = (
      seenStockCountId: string | null,
      ...input: Parameters<typeof countInput>
    ) => ({ ...countInput(...input), seenStockCountId });
    const refusalOf = async (attempt: Promise<unknown>) => {
      const error = await attempt.then(
        () => null,
        (reason: unknown) => reason,
      );
      expect(error).toBeInstanceOf(ConflictException);
      return (error as ConflictException).getResponse();
    };
    const newerCount = (phase: 'open' | 'close') => ({
      code: 'NEWER_COUNT_SAVED',
      message: `Someone saved a newer ${phase === 'open' ? 'opening' : 'closing'} count. This count was not saved.`,
    });

    beforeEach(() => startDay(0));

    describe.each(['open', 'close'] as const)('phase %s', (phase) => {
      it('is refused when its page showed no count, and can correct the newer one', async () => {
        const first = await counts.submit(seen(null, phase, cups(40, 60)));
        await expect(
          refusalOf(counts.submit(seen(null, phase, cups(38, 60)))),
        ).resolves.toEqual(newerCount(phase));
        await expect(saved(phase)).resolves.toHaveLength(1);

        const correction = await counts.submit(
          seen(first.id, phase, cups(38, 60), first.id),
        );
        await expect(saved(phase)).resolves.toEqual([
          { id: first.id, correctsStockCountId: null },
          { id: correction.id, correctsStockCountId: first.id },
        ]);
      });

      it('is refused when its page showed a count that was corrected since', async () => {
        const first = await counts.submit(seen(null, phase, cups(40, 60)));
        await counts.submit(seen(first.id, phase, cups(39, 60), first.id));
        await expect(
          refusalOf(
            counts.submit(seen(first.id, phase, cups(38, 60), first.id)),
          ),
        ).resolves.toEqual(newerCount(phase));
        await expect(saved(phase)).resolves.toHaveLength(2);
      });

      it('is saved as before when an older page does not say what it showed', async () => {
        const first = await counts.submit(countInput(phase, cups(40, 60)));
        await counts.submit(countInput(phase, cups(39, 60)));
        await expect(saved(phase)).resolves.toHaveLength(2);
        await counts.submit(countInput(phase, cups(38, 60), first.id));
        await expect(
          counts.submit(countInput(phase, cups(37, 60), first.id)),
        ).rejects.toThrow('That count has already been corrected.');
      });

      it('gets its first answer again when it was saved before the newer one', async () => {
        const input = seen(null, phase, cups(40, 60));
        const [first, again] = await Promise.all([
          counts.submit(input),
          counts.submit(input),
        ]);
        expect(again.id).toBe(first.id);
        await counts.submit(seen(first.id, phase, cups(39, 60), first.id));
        await expect(counts.submit(input)).resolves.toMatchObject({
          id: first.id,
        });
        await expect(saved(phase)).resolves.toHaveLength(2);
      });
    });

    it('is the one that hears of the other when both arrive together', async () => {
      for (let round = 0; round < 10; round += 1) {
        const phase = round % 2 === 0 ? 'open' : 'close';
        await startDay(round + 1);
        const results = await Promise.allSettled([
          counts.submit(seen(null, phase, cups(40, 60))),
          counts.submit(seen(null, phase, cups(38, 60))),
        ]);
        const refused = results.filter(({ status }) => status === 'rejected');
        expect(refused).toHaveLength(1);
        expect(
          (
            (refused[0] as PromiseRejectedResult).reason as ConflictException
          ).getResponse(),
        ).toEqual(newerCount(phase));
        await expect(
          prisma.stockCount.count({
            where: { locationId, businessDate: openDay!.businessDate },
          }),
        ).resolves.toBe(1);
      }
    });

    it('does not take an opening count, or one of another day, for a newer one', async () => {
      await counts.submit(seen(null, 'close', cups(40, 60)));
      await startDay(1);
      await counts.submit(seen(null, 'open', cups(40, 60)));
      await expect(
        counts.submit(seen(null, 'close', cups(38, 60))),
      ).resolves.toMatchObject({ phase: 'close' });
    });
  });

  describe('counting again on a day that was opened again', () => {
    /** 100 cups in the morning, 2 sold and 98 counted, then opened again. */
    const reopenedDay = async (
      reopenedAt = at(0, '12:30'),
      counted = cups(38, 60),
    ) => {
      const day = await startDay(0);
      await countAt(at(0, '01:00'), 'open', cups(40, 60));
      await saleAt(at(0, '05:00'), 2);
      const first = await countAt(at(0, '12:00'), 'close', counted);
      await closeDay(day, at(0, '12:10'));
      await reopenDay(day, reopenedAt);
      return { day, first };
    };
    const cupFigures = async (day: OpenTradingDay) =>
      (await reconciliation.getForTradingDay(day)).find(
        ({ inventoryItemId }) => inventoryItemId === cupId,
      )!;
    const closingCounts = () =>
      prisma.stockCount.findMany({
        where: { locationId, phase: 'CLOSE' },
        orderBy: { recordedAt: 'asc' },
        include: { lines: true },
      });
    const refusal = async (attempt: Promise<unknown>) => {
      const error = await attempt.then(
        () => null,
        (reason: unknown) => reason,
      );
      expect(error).toBeInstanceOf(ConflictException);
      return (error as ConflictException).getResponse();
    };

    it('has no gap for a drink that was sold the same evening', async () => {
      const { day, first } = await reopenedDay();
      await saleAt(at(0, '12:40'), 1);
      const second = await countAgainAt(at(0, '12:50'), cups(37, 60));

      // 100 - 3 = 97.
      expect(await cupFigures(day)).toMatchObject({
        soldQty: 3,
        expectedQty: 97,
        actualQty: 97,
        varianceQty: 0,
      });
      const [kept, added] = await closingCounts();
      expect(kept).toMatchObject({
        id: first.id,
        cutOffAt: at(0, '12:00'),
        lines: [{ quantity: 38 }],
      });
      expect(added).toMatchObject({ id: second.id, correctsStockCountId: null });
    });

    it('keeps a forgotten drink of the next morning right without a new count', async () => {
      // The cup of the third drink was gone already, so 97 were counted.
      const { day } = await reopenedDay(at(0, '23:00'), cups(37, 60));
      expect(await cupFigures(day)).toMatchObject({
        expectedQty: 98,
        varianceQty: -1,
      });
      await saleAt(at(0, '23:05'), 1);
      expect(await cupFigures(day)).toMatchObject({
        expectedQty: 97,
        varianceQty: 0,
      });
    });

    it('has no gap for a drink that was really sold the next morning', async () => {
      const { day } = await reopenedDay(at(0, '23:00'));
      await saleAt(at(0, '23:05'), 1);
      // Without a new count, the drink counts as one that was forgotten.
      expect(await cupFigures(day)).toMatchObject({ varianceQty: 1 });
      await countAgainAt(at(0, '23:10'), cups(37, 60));
      expect(await cupFigures(day)).toMatchObject({
        soldQty: 3,
        expectedQty: 97,
        varianceQty: 0,
      });
    });

    it('still finds a cup that is really missing', async () => {
      const { day } = await reopenedDay();
      await saleAt(at(0, '12:40'), 1);
      await countAgainAt(at(0, '12:50'), cups(36, 60));
      expect(await cupFigures(day)).toMatchObject({
        expectedQty: 97,
        actualQty: 96,
        varianceQty: -1,
      });
    });

    it('takes in a delivery and wastage between the two counts', async () => {
      const { day } = await reopenedDay();
      await moveAt(at(0, '12:35'), 50);
      await moveAt(at(0, '12:36'), 3, undefined, MovementType.WASTAGE);
      await saleAt(at(0, '12:40'), 1);
      await countAgainAt(at(0, '12:50'), cups(34, 110));
      // 100 + 50 - 3 - 3 = 144.
      expect(await cupFigures(day)).toMatchObject({
        deliveriesQty: 50,
        wastageQty: 3,
        soldQty: 3,
        expectedQty: 144,
        varianceQty: 0,
      });
    });

    it('starts the next day from the newest closing count', async () => {
      const { day } = await reopenedDay();
      await saleAt(at(0, '12:40'), 1);
      await countAgainAt(at(0, '12:50'), cups(37, 60));
      await closeDay(day, at(0, '13:00'));

      const next = await startDay(1);
      await expect(show('open', 37, 60)).resolves.toBe(97);
      await countAt(at(1, '01:00'), 'open', cups(37, 60));
      expect(await gapRow(next, 'open')).toMatchObject({
        expectedQty: 97,
        gapQty: 0,
      });
    });

    it('takes a second new count after a second reopening', async () => {
      const { day } = await reopenedDay();
      await saleAt(at(0, '12:40'), 1);
      await countAgainAt(at(0, '12:50'), cups(37, 60));
      expect((await counts.closingSheet()).countAgain).toBeNull();
      await closeDay(day, at(0, '12:55'));

      await reopenDay(day, at(0, '13:10'));
      await saleAt(at(0, '13:15'), 2);
      await countAgainAt(at(0, '13:20'), cups(35, 60));
      // 100 - 5 = 95.
      expect(await cupFigures(day)).toMatchObject({
        soldQty: 5,
        expectedQty: 95,
        varianceQty: 0,
      });
      expect(await closingCounts()).toHaveLength(3);
    });

    it('is right again when staff do what Close Day says about a late delivery', async () => {
      const { day } = await reopenedDay();
      await countAgainAt(at(0, '12:50'), cups(38, 60));
      await moveAt(at(0, '12:55'), 50);
      // It counts as before the new count, so the figures of now are wrong.
      expect(await cupFigures(day)).toMatchObject({
        expectedQty: 148,
        varianceQty: -50,
      });
      await closeDay(day, at(0, '13:00'));
      await reopenDay(day, at(0, '13:10'));
      await countAgainAt(at(0, '13:20'), cups(38, 110));
      expect(await cupFigures(day)).toMatchObject({
        expectedQty: 148,
        varianceQty: 0,
      });
      await expect(alertOf(day)).resolves.toEqual({ open: [], explained: [] });
    });

    it('saves one of two new counts that arrive together, and tells the other till', async () => {
      await reopenedDay();
      const [one, two] = [
        await againInput(cups(37, 60)),
        await againInput(cups(36, 60)),
      ];
      const results = await Promise.allSettled([
        counts.submit(one),
        counts.submit(two),
      ]);
      expect(results.map(({ status }) => status).sort()).toEqual([
        'fulfilled',
        'rejected',
      ]);
      const refused = results.find(({ status }) => status === 'rejected');
      expect(
        ((refused as PromiseRejectedResult).reason as ConflictException).getResponse(),
      ).toMatchObject({ code: 'NEWER_COUNT_SAVED' });
      expect(await closingCounts()).toHaveLength(2);
    });

    it('answers the same request with the count that it saved, also after closing', async () => {
      const { day } = await reopenedDay();
      const input = await againInput(cups(37, 60));
      const [first, second] = await Promise.all([
        counts.submit(input),
        counts.submit(input),
      ]);
      expect(second.id).toBe(first.id);
      await closeDay(day, at(0, '13:00'));
      await expect(counts.submit(input)).resolves.toMatchObject({
        id: first.id,
        cutOffAt: first.cutOffAt,
      });
      expect(await closingCounts()).toHaveLength(2);
    });

    it('is refused once a later day was opened, and says why', async () => {
      const { day, first } = await reopenedDay();
      const again = await againInput(cups(37, 60));
      await closeDay(day, at(0, '13:00'));
      await closeDay(await startDay(1), at(1, '13:00'));
      await reopenDay(day, at(1, '14:00'));

      expect((await counts.closingSheet()).countAgain).toMatchObject({
        laterBusinessDate: '2024-06-02',
      });
      const why = {
        code: 'LATER_DAY_OPENED',
        message:
          '2 Jun 2024 was already opened, so what is there now is not the stock of 1 Jun 2024. This count was not saved. You can only correct the saved closing count.',
      };
      await expect(refusal(counts.submit(again))).resolves.toEqual(why);
      // A page that was loaded before the first closing count.
      await expect(
        refusal(counts.submit(countInput('close', cups(37, 60)))),
      ).resolves.toEqual(why);
      await expect(
        refusal(
          expected.show({
            phase: 'close',
            reopeningId: again.reopeningId,
            lines: [
              { inventoryItemId: cupId, quantity: 37, storageQuarters: pieces(60) },
            ],
          }),
        ),
      ).resolves.toEqual(why);
      expect(await closingCounts()).toHaveLength(1);

      await expect(
        counts.submit(countInput('close', cups(37), first.id)),
      ).resolves.toMatchObject({ cutOffAt: at(0, '12:00').toISOString() });
    });

    it('is offered only when the day was opened again after its closing count', async () => {
      const day = await startDay(0);
      await countAt(at(0, '01:00'), 'open', cups(40, 60));
      expect((await counts.closingSheet()).countAgain).toBeNull();
      await closeDay(day, at(0, '12:10'));
      await reopenDay(day, at(0, '12:30'));
      // Nothing to count again: the first closing count is still to come.
      expect((await counts.closingSheet()).countAgain).toBeNull();
      const { id } = await countAt(at(0, '12:40'), 'close', cups(40, 60));
      expect((await counts.closingSheet()).countAgain).toBeNull();
      await closeDay(day, at(0, '12:50'));
      await reopenDay(day, at(0, '13:00'));
      // A correction is not a new count.
      await counts.submit(countInput('close', cups(39), id));
      expect((await counts.closingSheet()).countAgain).toMatchObject({
        laterBusinessDate: null,
      });
      expect((await counts.openingSheet()).countAgain).toBeNull();
    });

    it('corrects the new count at its own time, and the earlier one not any more', async () => {
      const { day, first } = await reopenedDay();
      await saleAt(at(0, '12:40'), 1);
      const second = await countAgainAt(at(0, '12:50'), cups(36, 60));
      await expect(
        refusal(counts.submit(countInput('close', cups(30), first.id))),
      ).resolves.toMatchObject({ code: 'NEWER_COUNT_SAVED' });

      await expect(
        counts.submit(countInput('close', cups(37), second.id)),
      ).resolves.toMatchObject({ cutOffAt: at(0, '12:50').toISOString() });
      expect(await cupFigures(day)).toMatchObject({
        expectedQty: 97,
        varianceQty: 0,
      });
    });

    it('keeps the first answers of each count apart', async () => {
      const day = await startDay(0);
      await countAt(at(0, '01:00'), 'open', cups(40, 60));
      await saleAt(at(0, '05:00'), 2);
      await show('close', 30, 60);
      await countAt(at(0, '12:00'), 'close', cups(38, 60));
      await closeDay(day, at(0, '12:10'));
      expect(await gapRow(day)).toMatchObject({ firstQty: 90 });

      await reopenDay(day, at(0, '12:30'));
      await saleAt(at(0, '12:40'), 1);
      const again = await againInput(cups(37, 60));
      const showAgain = (quantity: number) =>
        expected.show({
          phase: 'close',
          reopeningId: again.reopeningId,
          lines: [{ inventoryItemId: cupId, quantity, storageQuarters: pieces(60) }],
        });
      await expect(showAgain(36)).resolves.toMatchObject({
        lines: [{ expectedQuantity: 97 }],
      });
      await showAgain(37);
      // Nobody saved it yet, so the owner hears that staff saw the number.
      await expect(gaps.getSeenWithoutCount(day)).resolves.toMatchObject([
        {
          phase: 'close',
          isCountAgain: true,
          items: [{ firstQty: 96, expectedQty: 97 }],
        },
      ]);

      await counts.submit(again);
      await expect(gaps.getSeenWithoutCount(day)).resolves.toEqual([]);
      expect(await gapRow(day)).toMatchObject({
        countedQty: 97,
        expectedQty: 97,
        gapQty: 0,
        firstQty: 96,
      });
      // Its number is out. Asking again is for a correction.
      await expect(refusal(showAgain(37))).resolves.toMatchObject({
        code: 'NEWER_COUNT_SAVED',
      });
    });

    describe('when the day was opened again twice', () => {
      const seeNumber = async (quantity: number, storage = 60) =>
        expected.show({
          phase: 'close',
          reopeningId: (await counts.closingSheet()).countAgain!.reopeningId,
          lines: [
            { inventoryItemId: cupId, quantity, storageQuarters: pieces(storage) },
          ],
        });
      /** 98 counted, opened again, and 90 entered to see the number. */
      const seenAfterFirst = async () => {
        const { day } = await reopenedDay();
        await seeNumber(30);
        return day;
      };
      const openAgain = async (day: OpenTradingDay) => {
        await closeDay(day, at(0, '12:55'));
        await reopenDay(day, at(0, '13:10'));
      };

      it('new count only after the first: it keeps the answer from there', async () => {
        const day = await seenAfterFirst();
        await saleAt(at(0, '12:40'), 1);
        await countAgainAt(at(0, '12:50'), cups(37, 60));
        await openAgain(day);
        expect(await gapRow(day)).toMatchObject({
          countedQty: 97,
          expectedQty: 97,
          gapQty: 0,
          firstQty: 90,
        });
        expect((await counts.closingSheet()).countAgain).not.toBeNull();
      });

      it('new count only after the second: it has no answer from the first', async () => {
        const day = await seenAfterFirst();
        await openAgain(day);
        await saleAt(at(0, '13:15'), 1);
        await expect(seeNumber(37)).resolves.toMatchObject({
          lines: [{ expectedQuantity: 97 }],
        });
        await countAgainAt(at(0, '13:20'), cups(37, 60));
        expect(await gapRow(day)).toMatchObject({
          countedQty: 97,
          expectedQty: 97,
          gapQty: 0,
          firstQty: 97,
        });
        // The owner still hears of the number that was seen the first time.
        await expect(gaps.getSeenWithoutCount(day)).resolves.toMatchObject([
          { isCountAgain: true, items: [{ firstQty: 90, expectedQty: 98 }] },
        ]);
      });

      it('new counts after both: each has its own answer', async () => {
        const day = await seenAfterFirst();
        await saleAt(at(0, '12:40'), 1);
        await countAgainAt(at(0, '12:50'), cups(37, 60));
        expect(await gapRow(day)).toMatchObject({ firstQty: 90, gapQty: 0 });
        await openAgain(day);
        await saleAt(at(0, '13:15'), 2);
        await seeNumber(34);
        await countAgainAt(at(0, '13:20'), cups(35, 60));
        expect(await gapRow(day)).toMatchObject({
          countedQty: 95,
          expectedQty: 95,
          gapQty: 0,
          firstQty: 94,
        });
        await expect(gaps.getSeenWithoutCount(day)).resolves.toEqual([]);
      });

      it('refuses a count that was begun after the first, and says why', async () => {
        const { day } = await reopenedDay();
        const begun = await againInput(cups(37, 60));
        await openAgain(day);
        await expect(refusal(counts.submit(begun))).resolves.toEqual({
          code: 'DAY_OPENED_AGAIN',
          message:
            'The day was closed and opened again. This count was not saved.',
        });
        expect(await closingCounts()).toHaveLength(1);
      });
    });

    it('tells the till if the closing count is a new one or was corrected', async () => {
      const facts = async () => {
        const days = new TradingDayService(prisma, reconciliation);
        jest.spyOn(days, 'findCurrentOpenDay').mockResolvedValue(openDay);
        const { isCountedAgain, countAgain } = await days.getClosingSummary();
        return [isCountedAgain, countAgain?.correctedSince ?? null];
      };
      const { day, first } = await reopenedDay();
      await expect(facts()).resolves.toEqual([false, false]);
      await counts.submit(countInput('close', cups(37), first.id));
      await expect(facts()).resolves.toEqual([false, true]);
      const again = await againInput(cups(37, 60));
      await counts.submit(again);
      await expect(facts()).resolves.toEqual([true, null]);
      expect((await gapsOf(day)).map(({ isCountAgain }) => isCountAgain)).toEqual([
        false,
        true,
      ]);
    });

    it('does not call the first closing count of a reopened day a new one', async () => {
      const day = await startDay(0);
      await countAt(at(0, '01:00'), 'open', cups(40, 60));
      await closeDay(day, at(0, '12:10'));
      await reopenDay(day, at(0, '12:30'));
      await countAt(at(0, '12:40'), 'close', cups(40, 60));
      const days = new TradingDayService(prisma, reconciliation);
      jest.spyOn(days, 'findCurrentOpenDay').mockResolvedValue(openDay);
      await expect(days.getClosingSummary()).resolves.toMatchObject({
        isCountedAgain: false,
        countAgain: null,
      });
    });

    it('still takes a second count of a missed day that was never opened again', async () => {
      await closeDay(await startDay(1), at(1, '12:00'));
      await startDay(0);
      await counts.submit(countInput('close', cups(38, 60)));
      await counts.submit(countInput('close', cups(37, 60)));
      expect(await closingCounts()).toMatchObject([
        { correctsStockCountId: null, lines: [{ quantity: 38 }] },
        { correctsStockCountId: null, lines: [{ quantity: 37 }] },
      ]);
    });

    describe('a gap at the count that a later change explains', () => {
      const open = (gapQty: number, atCount?: object) => ({
        open: [
          {
            itemName: 'Cup',
            size: null,
            phase: 'close',
            state: 'COUNTED',
            gapQty,
            ...(atCount && { atCount }),
          },
        ],
        explained: [],
      });
      const explained = (
        gapQty: number,
        change: string | null,
        isEarlierCount = false,
        phase = 'close',
      ) => ({
        open: [],
        explained: [
          {
            itemName: 'Cup',
            size: null,
            phase,
            atCount: { gapQty, isEarlierCount },
            change,
          },
        ],
      });

      it('stays for the owner after a sale was entered, right or not', async () => {
        const { day } = await reopenedDay(at(0, '23:00'), cups(37, 60));
        await expect(alertOf(day)).resolves.toEqual(open(-1));
        await saleAt(at(0, '23:05'), 1);
        await expect(alertOf(day)).resolves.toEqual(explained(-1, 'SALE_ENTERED'));
        await closeDay(day, at(0, '23:10'));
        await expect(alertOf(day)).resolves.toEqual(explained(-1, 'SALE_ENTERED'));
      });

      it('stays after more wastage was entered', async () => {
        const day = await startDay(0);
        await countAt(at(0, '01:00'), 'open', cups(40, 60));
        const wastage = await moveAt(
          at(0, '06:00'),
          1,
          undefined,
          MovementType.WASTAGE,
        );
        await countAt(at(0, '12:00'), 'close', cups(38, 60));
        await closeDay(day, at(0, '12:10'));
        await expect(alertOf(day)).resolves.toEqual(open(-1));
        await reopenDay(day, at(0, '12:30'));
        await moveAt(at(0, '12:40'), 2, wastage.id, MovementType.WASTAGE);
        await expect(alertOf(day)).resolves.toEqual(explained(-1, 'WASTAGE'));
      });

      it.each([
        ['opened again', true],
        ['never opened again', false],
      ])('stays after a delivery was changed on a day that was %s', async (_, again) => {
        const day = await startDay(0);
        await countAt(at(0, '01:00'), 'open', cups(40, 60));
        const delivery = await moveAt(at(0, '06:00'), 50);
        await countAt(at(0, '12:00'), 'close', cups(39, 110));
        await expect(alertOf(day)).resolves.toEqual(open(-1));
        if (again) {
          await closeDay(day, at(0, '12:10'));
          await reopenDay(day, at(0, '12:30'));
        }
        await moveAt(at(0, '12:40'), 49, delivery.id);
        await expect(alertOf(day)).resolves.toEqual(explained(-1, 'DELIVERY'));
        await closeDay(day, at(0, '12:50'));
        await expect(alertOf(day)).resolves.toEqual(explained(-1, 'DELIVERY'));
      });

      it('names a sale that was voided, and nothing when two kinds changed', async () => {
        const day = await startDay(0);
        await countAt(at(0, '01:00'), 'open', cups(40, 60));
        const delivery = await moveAt(at(0, '04:00'), 50);
        const sale = await saleAt(at(0, '05:00'), 2);
        // 100 + 50 - 2 = 148, and 150 were counted.
        await countAt(at(0, '12:00'), 'close', cups(40, 110));
        await expect(alertOf(day)).resolves.toEqual(open(2));
        await saleAt(at(0, '12:10'), 2, sale);
        await expect(alertOf(day)).resolves.toEqual(explained(2, 'SALE_VOIDED'));

        await moveAt(at(0, '12:20'), 49, delivery.id);
        await expect(alertOf(day)).resolves.toEqual(
          open(1, { gapQty: 2, isEarlierCount: false }),
        );
      });

      it('names no change when sales and wastage changed together', async () => {
        const day = await startDay(0);
        await countAt(at(0, '01:00'), 'open', cups(40, 60));
        const wastage = await moveAt(
          at(0, '06:00'),
          1,
          undefined,
          MovementType.WASTAGE,
        );
        await countAt(at(0, '12:00'), 'close', cups(37, 60));
        await closeDay(day, at(0, '12:10'));
        await reopenDay(day, at(0, '23:00'));
        await moveAt(at(0, '23:01'), 2, wastage.id, MovementType.WASTAGE);
        await expect(alertOf(day)).resolves.toEqual(
          open(-1, { gapQty: -2, isEarlierCount: false }),
        );
        await saleAt(at(0, '23:05'), 1);
        await expect(alertOf(day)).resolves.toEqual(explained(-2, null));
      });

      it('names the change also after the count was corrected', async () => {
        const { day, first } = await reopenedDay(at(0, '23:00'), cups(36, 60));
        await saleAt(at(0, '23:05'), 1);
        await counts.submit(countInput('close', cups(37), first.id));
        expect(await gapRow(day)).toMatchObject({
          countedQty: 97,
          expectedQty: 98,
          gapQty: -1,
          laterExpectedQty: 97,
        });
        await expect(alertOf(day)).resolves.toEqual(explained(-1, 'SALE_ENTERED'));
      });

      it('stays when staff send the same number again as a correction', async () => {
        const day = await startDay(0);
        await countAt(at(0, '01:00'), 'open', cups(40, 60));
        const delivery = await moveAt(at(0, '06:00'), 50);
        const first = await countAt(
          at(0, '12:00'),
          'close',
          cups(39, 110, { gapReason: StockGapReason.UNKNOWN }),
        );
        await moveAt(at(0, '12:40'), 49, delivery.id);
        await counts.submit(countInput('close', cups(39, 110), first.id));
        expect(await gapRow(day)).toMatchObject({
          gapQty: -1,
          reason: StockGapReason.UNKNOWN,
        });
        await expect(alertOf(day)).resolves.toEqual(explained(-1, 'DELIVERY'));
      });

      it('goes when staff correct a number that they counted wrong', async () => {
        const { day, first } = await reopenedDay(undefined, cups(37, 60));
        await counts.submit(countInput('close', cups(38), first.id));
        await expect(alertOf(day)).resolves.toEqual({ open: [], explained: [] });
      });

      it('stays for an opening count', async () => {
        const first = await startDay(0);
        await countAt(at(0, '12:00'), 'close', cups(40, 60));
        await closeDay(first, at(0, '12:10'));
        const day = await startDay(1);
        const delivery = await moveAt(at(1, '07:30'), 50);
        await countAt(at(1, '08:00'), 'open', cups(48, 100));
        await moveAt(at(1, '09:00'), 48, delivery.id);
        await countAt(at(1, '12:00'), 'close', cups(48, 100));
        await expect(alertOf(day)).resolves.toEqual(
          explained(-2, 'DELIVERY', false, 'open'),
        );
      });

      it('stays when a new count has no gap', async () => {
        // 95 of 98, then 3 are entered as wastage before the new count.
        const { day } = await reopenedDay(at(0, '12:30'), cups(35, 60));
        await expect(alertOf(day)).resolves.toEqual(open(-3));
        await moveAt(at(0, '12:35'), 3, undefined, MovementType.WASTAGE);
        await countAgainAt(at(0, '12:50'), cups(35, 60));
        expect(await gapRow(day)).toMatchObject({
          countedQty: 95,
          expectedQty: 95,
          gapQty: 0,
          earlierCountGapQty: -3,
        });
        await expect(alertOf(day)).resolves.toEqual(explained(-3, null, true));
      });

      it('also gives the gap that the new count had before a later change', async () => {
        const { day } = await reopenedDay(at(0, '23:00'), cups(35, 60));
        await countAgainAt(at(0, '23:02'), cups(37, 60));
        await saleAt(at(0, '23:05'), 1);
        expect(await gapRow(day)).toMatchObject({
          countedQty: 97,
          expectedQty: 98,
          laterExpectedQty: 97,
          earlierCountGapQty: -3,
        });
        const { open: left, explained: gone } = await alertOf(day);
        expect(left).toEqual([]);
        expect(gone).toEqual([
          {
            itemName: 'Cup',
            size: null,
            phase: 'close',
            atCount: { gapQty: -3, isEarlierCount: true },
            newCountGapQty: -1,
            change: 'SALE_ENTERED',
          },
        ]);
      });

      it('gives the gap of the new count too when a part of it is left', async () => {
        // 3 short, then 2 short at the new count, then a sale explains 1.
        const { day } = await reopenedDay(at(0, '23:00'), cups(35, 60));
        await countAgainAt(at(0, '23:02'), cups(36, 60));
        const atCount = { gapQty: -3, isEarlierCount: true };
        await expect(alertOf(day)).resolves.toEqual(open(-2, atCount));
        await saleAt(at(0, '23:05'), 1);
        const { open: left } = await alertOf(day);
        expect(left).toEqual([
          { ...open(-1, atCount).open[0], newCountGapQty: -2 },
        ]);
      });

      it('names no change when the opening count was corrected too', async () => {
        // 98 were expected. Now 101 - 2 = 99 before the new sale, and 97 with it.
        const { day } = await reopenedDay(at(0, '23:00'), cups(37, 60));
        const opening = await prisma.stockCount.findFirstOrThrow({
          where: { locationId, phase: 'OPEN' },
        });
        await counts.submit(countInput('open', cups(41, 60), opening.id));
        await saleAt(at(0, '23:05'), 2);
        expect(await gapRow(day)).toMatchObject({
          countedQty: 97,
          expectedQty: 98,
          laterExpectedQty: 97,
        });
        await expect(alertOf(day)).resolves.toEqual(explained(-1, null));
      });

      it('names no change when the cup was taken off the drink too', async () => {
        const { day } = await reopenedDay(at(0, '23:00'), cups(37, 60));
        const setCup = (cupInventoryItemId: string | null) =>
          prisma.productVariant.update({
            where: { id: variantId },
            data: { cupInventoryItemId },
          });
        await setCup(null);
        try {
          await moveAt(at(0, '23:05'), 3, undefined, MovementType.WASTAGE);
          await expect(alertOf(day)).resolves.toEqual(explained(-1, null));
        } finally {
          await setCup(cupId);
        }
      });

      it('leaves the owner the gap that is left', async () => {
        const { day } = await reopenedDay(at(0, '23:00'), cups(35, 60));
        await saleAt(at(0, '23:05'), 1);
        await expect(alertOf(day)).resolves.toEqual(
          open(-2, { gapQty: -3, isEarlierCount: false }),
        );
      });

      it('keeps a gap that a later change made or left larger as it was', async () => {
        const { day } = await reopenedDay(at(0, '23:00'));
        await expect(alertOf(day)).resolves.toEqual({ open: [], explained: [] });
        await saleAt(at(0, '23:05'), 1);
        await expect(alertOf(day)).resolves.toEqual(open(1));
      });
    });

    it('refuses the reopening beside an opening count or a correction', async () => {
      const { first } = await reopenedDay();
      const again = await againInput(cups(37, 60));
      await expect(counts.submit({ ...again, phase: 'open' })).rejects.toThrow(
        'reopeningId is only for a new closing count',
      );
      await expect(
        counts.submit({ ...again, correctsStockCountId: first.id }),
      ).rejects.toThrow('reopeningId is only for a new closing count');
    });
  });

  describe('Constraint_InvalidRow_IsRefusedByDatabase', () => {
    it.each([
      ['an expected number for half a count', { quantity: 1, expected: 1 }],
      ['a first value below zero', { quantity: 1, first: -1 }],
      ['a reason without an expected number', { quantity: 1, storage: 4, reason: 'DAMAGED' }],
      ['a reason without a gap', { quantity: 1, storage: 4, expected: 2, reason: 'DAMAGED' }],
      ['"Other" without words', { quantity: 1, storage: 4, expected: 3, reason: 'OTHER' }],
      ['"Other" with blank words', { quantity: 1, storage: 4, expected: 3, reason: 'OTHER', words: ' ' }],
      ['words without a reason', { quantity: 1, storage: 4, expected: 3, words: 'x' }],
    ] as [string, Record<string, number | string>][])(
      'refuses %s',
      async (_name, row) => {
        await startDay(0);
        const { id } = await counts.submit(countInput('close', cups(1)));
        const insert = (values: Record<string, number | string>) =>
          prisma.$executeRaw`
            INSERT INTO stock_count_lines (
              id, stock_count_id, inventory_item_id, quantity, storage_quarters,
              expected_quantity, first_total_quantity, gap_reason, gap_reason_notes
            ) VALUES (
              ${randomUUID()}::uuid, ${id}::uuid, ${lidId}::uuid,
              ${values.quantity ?? null}::int, ${values.storage ?? null}::int,
              ${values.expected ?? null}::int, ${values.first ?? null}::int,
              ${values.reason ?? null}::"StockGapReason", ${values.words ?? null}
            )`;
        await expect(insert(row)).rejects.toThrow(/check constraint/);
        await expect(
          insert({ quantity: 1, storage: 4, expected: 3, reason: 'DAMAGED' }),
        ).resolves.toBe(1);
      },
    );
  });

  describe('with item sizes (ADR 0033)', () => {
    const sleeves = {
      baseUnit: StockBaseUnit.PIECE,
      packName: 'sleeve',
      packSize: 50,
    };
    let sizedId: typeof cupId;

    /** A cup that nobody sells here, so only counts and deliveries matter. */
    beforeEach(async () => {
      sizedId = randomUUID();
      await prisma.inventoryItem.create({
        data: {
          id: sizedId,
          sku: `TEST-${sizedId}`,
          name: 'Sized cup',
          categoryId,
          unit: 'pcs',
          countMethod: CountMethod.QUANTITY,
          critical: true,
          reconciled: true,
          createdAt: at(-1, '00:00'),
          ...sleeves,
        },
      });
    });
    afterEach(() =>
      prisma.inventoryItem.update({
        where: { id: sizedId },
        data: { active: false },
      }),
    );
    const resize = (data: Prisma.InventoryItemUpdateInput) =>
      prisma.inventoryItem.update({ where: { id: sizedId }, data });
    const linesOf = async (stockCountId: string) =>
      new Map(
        (
          await prisma.stockCountLine.findMany({ where: { stockCountId } })
        ).map((stored) => [stored.inventoryItemId, stored]),
      );

    it('counts a delivery by pack in pieces, and leaves out one in ml', async () => {
      const day = await startDay(0);
      await countAt(at(0, '08:00'), 'open', [line(sizedId, 54, 100)]);
      // Three sleeves of 50, as the form sends them.
      const delivery = await movements.create({
        clientGeneratedId: randomUUID(),
        inventoryItemId: sizedId,
        type: MovementType.DELIVERY,
        quantity: 150,
        baseUnit: StockBaseUnit.PIECE,
        recordedByStaffMemberId: staffId,
        reason: 'Supplier: 3 sleeves of 50',
      } as CreateStockMovementDto);
      await prisma.stockMovement.update({
        where: { id: delivery.id },
        data: { recordedAt: at(0, '09:00') },
      });
      await prisma.stockMovement.create({
        data: {
          locationId,
          businessDate: day.businessDate,
          inventoryItemId: sizedId,
          type: MovementType.DELIVERY,
          quantity: 24_000,
          baseUnit: StockBaseUnit.ML,
          recordedAt: at(0, '10:00'),
        },
      });

      await expect(show('close', 54, 250, sizedId)).resolves.toBe(304);
      const saved = await counts.submit(
        countInput('close', [line(sizedId, 54, 250)]),
      );
      expect(saved.lines[0]).toMatchObject({
        totalQuantity: 304,
        expectedQuantity: 304,
      });
      await expect(gapRow(day, 'close', sizedId)).resolves.toMatchObject({
        countedQty: 304,
        expectedQty: 304,
        gapQty: 0,
      });
    });

    it('saves the sizes and the gap on one line, and corrects each by its own rule', async () => {
      await startDay(0);
      await countAt(at(0, '08:00'), 'open', [
        line(sizedId, 54, 100),
        line(lidId, 20, 100),
      ]);
      await show('close', 40, 100, sizedId);
      const input = countInput('close', [
        line(sizedId, 50, 100, { gapReason: StockGapReason.DAMAGED }),
        line(lidId, 19, 100),
      ]);
      const saved = await counts.submit(input);
      const first = {
        ...sleeves,
        storageByPack: false,
        openOneMeasured: false,
        expectedQuantity: 154,
        firstTotalQuantity: 140,
        gapReason: StockGapReason.DAMAGED,
      };
      expect((await linesOf(saved.id)).get(sizedId)).toMatchObject(first);
      await expect(counts.submit(input)).resolves.toMatchObject({
        id: saved.id,
      });

      await resize({ packName: 'box', packSize: 100 });
      const correction = countInput(
        'close',
        [line(sizedId, 48, 102)],
        saved.id,
      );
      const corrected = await counts.submit(correction);
      const lines = await linesOf(corrected.id);
      // The same gap keeps its reason. The sizes are those of today.
      expect(lines.get(sizedId)).toMatchObject({
        ...first,
        packName: 'box',
        packSize: 100,
      });
      const lid = (await linesOf(saved.id)).get(lidId)!;
      expect(lid.expectedQuantity).toBe(120);
      expect(lines.get(lidId)).toEqual({
        ...lid,
        id: expect.any(String),
        stockCountId: corrected.id,
      });

      await expect(counts.submit(correction)).resolves.toMatchObject({
        id: corrected.id,
      });
      correction.lines[0]!.gapReason = StockGapReason.UNKNOWN;
      await expect(counts.submit(correction)).rejects.toThrow();
    });

    it('makes no false gap when the owner changes the pack or the storage unit', async () => {
      // Not a cup yet: storage is counted in sleeves of 50.
      await resize({ reconciled: false, storageByPack: true });
      const day = await startDay(0);
      const opening = await countAt(at(0, '08:00'), 'open', [
        line(sizedId, 20, 2, { storageByPack: true }),
      ]);
      await resize({ reconciled: true, storageByPack: false, packSize: 100 });

      await expect(show('close', 20, 100, sizedId)).resolves.toBe(120);
      // A correction of the counter alone keeps the 2 sleeves of 50.
      const correction = countInput(
        'open',
        [{ inventoryItemId: sizedId, quantity: 25 }],
        opening.id,
      );
      const corrected = await counts.submit(correction);
      expect(corrected.lines[0]).toMatchObject({ totalQuantity: 125 });
      await expect(counts.submit(correction)).resolves.toMatchObject({
        id: corrected.id,
      });
      await expect(show('close', 25, 100, sizedId)).resolves.toBe(125);

      await counts.submit(countInput('close', [line(sizedId, 25, 100)]));
      await expect(gapRow(day, 'close', sizedId)).resolves.toMatchObject({
        countedQty: 125,
        gapQty: 0,
      });
    });

    it('saves a reason when the number of packs only looks like no gap', async () => {
      await startDay(0);
      await countAt(at(0, '08:00'), 'open', [line(sizedId, 29, 100)]);
      // Storage is counted in sleeves of 50 while nobody compares this item.
      await resize({ reconciled: false, storageByPack: true });
      const closing = await counts.submit(
        countInput('close', [line(sizedId, 120, 2, { storageByPack: true })]),
      );
      await resize({ reconciled: true, storageByPack: false });

      // 127 and 2 sleeves are 227 pieces. Read as pieces they would be 129.
      const corrected = await counts.submit(
        countInput(
          'close',
          [
            {
              inventoryItemId: sizedId,
              quantity: 127,
              gapReason: StockGapReason.DELIVERY_NOT_RECORDED,
            },
          ],
          closing.id,
        ),
      );
      expect((await linesOf(corrected.id)).get(sizedId)).toMatchObject({
        quantity: 127,
        storageQuarters: 8,
        storageByPack: true,
        packSize: 50,
        expectedQuantity: 129,
        gapReason: StockGapReason.DELIVERY_NOT_RECORDED,
      });
    });

    it('never gives staff the expected number in Restock', async () => {
      const cupInRestock = async () => {
        const status = await restock.getStatus();
        expect(JSON.stringify(status)).not.toMatch(/expected/i);
        expect(JSON.stringify(status)).not.toMatch(/\b129\b/);
        return status.rows.find((row) => row.inventoryItemId === cupId);
      };
      await dayWith129Expected();
      // What was counted this morning, without the 25 that were sold since.
      await expect(cupInRestock()).resolves.toMatchObject({
        quantity: 54,
        totalQuantity: 154,
        countedPhase: 'open',
      });

      await counts.submit(countInput('close', cups(27)));
      await expect(cupInRestock()).resolves.toMatchObject({
        quantity: 27,
        storageQuarters: null,
        totalQuantity: null,
        countedPhase: 'close',
      });
      await expect(show('close', 27, 100)).resolves.toBe(129);
      await expect(cupInRestock()).resolves.toMatchObject({ quantity: 27 });

      // Three short, and saved with its expected number.
      const { id } = (await prisma.stockCount.findFirst({
        where: { locationId, phase: 'CLOSE' },
      }))!;
      await counts.submit(countInput('close', cups(27, 99), id));
      await expect(cupInRestock()).resolves.toMatchObject({
        quantity: 27,
        totalQuantity: 126,
      });
    });

    it('hides last night\'s cups in Restock until staff count again', async () => {
      const day = await startDay(0);
      await countAt(at(0, '20:00'), 'close', [
        ...cups(31, 86),
        line(napkinId, 31, 86),
      ]);
      const rowsNow = async () => {
        const { rows } = await restock.getStatus();
        return new Map(rows.map((row) => [row.inventoryItemId, row]));
      };
      const expectHidden = async () => {
        const rows = await rowsNow();
        expect(rows.get(cupId)).toMatchObject({ reason: 'COUNT_FIRST' });
        expect(JSON.stringify(rows.get(cupId))).not.toMatch(/\b(31|86|117|344)\b/);
        // Nobody compares napkins, so their last count stays useful.
        expect(rows.get(napkinId)).toMatchObject({ totalQuantity: 117 });
      };
      expect((await rowsNow()).get(cupId)).toMatchObject({ totalQuantity: 117 });

      await closeDay(day, at(0, '20:30'));
      // The shop has no location yet, and Restock looks for its last day there.
      jest
        .spyOn(prisma.tradingDay, 'findFirst')
        .mockResolvedValueOnce(day as never);
      await expectHidden();
      await startDay(1);
      await expectHidden();
      // The owner needs the number to buy cups.
      expect(
        (await restock.getBuyList()).rows.find(
          (row) => row.inventoryItemId === cupId,
        ),
      ).toMatchObject({ totalQuantity: 117, reason: null });

      await countAt(at(1, '08:00'), 'open', cups(30, 86));
      expect((await rowsNow()).get(cupId)).toMatchObject({ totalQuantity: 116 });
    });
  });
});
