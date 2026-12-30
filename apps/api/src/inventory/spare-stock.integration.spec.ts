import { randomUUID } from 'node:crypto';
import {
  MovementType,
  NO_ITEM_SIZES,
  StockBaseUnit,
  StockLevel,
  type RestockStatusResult,
  type StockItemSizes,
  type SubmitStockCountLineInput,
} from '@coffee-shop/shared';
import { CountMethod, DayType, TradingDayStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import type {
  OpenTradingDay,
  TradingDayService,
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
import { StockMovementsService } from './stock-movements.service';

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = testDatabaseUrl ? describe : describe.skip;

const bag: StockItemSizes = {
  ...NO_ITEM_SIZES,
  baseUnit: StockBaseUnit.G,
  fullSize: 1000,
  packName: 'bag',
  packSize: 1000,
};
const strawPacks: StockItemSizes = {
  ...NO_ITEM_SIZES,
  baseUnit: StockBaseUnit.PIECE,
  packName: 'box',
  packSize: 50,
  storageByPack: true,
};
const milkCases: StockItemSizes = {
  ...NO_ITEM_SIZES,
  baseUnit: StockBaseUnit.ML,
  fullSize: 1000,
  packName: 'case',
  packSize: 12_000,
  storageByPack: true,
  openOneMeasured: true,
};

describeWithDatabase('Spare stock against Postgres', () => {
  const staffId = randomUUID();
  const categoryId = randomUUID();
  const locationIds: string[] = [];
  let prisma: PrismaService;
  let counts: StockCountsService;
  let movements: StockMovementsService;
  let restock: RestockService;
  let locationId: string;
  let openDay: OpenTradingDay | null;

  const at = (day: number, time: string) => {
    const [hours, minutes] = time.split(':').map(Number);
    return new Date(Date.UTC(2199, 5, 1 + day, hours, minutes));
  };
  const startDay = async (day: number, dayType: DayType = DayType.NORMAL) => {
    openDay = {
      id: randomUUID(),
      locationId,
      businessDate: at(day, '00:00'),
      dayType,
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
        dayType,
        status: TradingDayStatus.OPEN,
        openingFloatCents: 0,
        openedAt: openDay.openedAt,
        openedByStaffMemberId: staffId,
      },
    });
    return openDay;
  };
  const addItem = async (
    name: string,
    countMethod: CountMethod,
    sizes: StockItemSizes = NO_ITEM_SIZES,
    par: {
      parQty?: number;
      parLevel?: StockLevel;
      lowThreshold?: number;
      urgentThreshold?: number;
    } | null = null,
    more: { reconciled?: boolean; active?: boolean } = {},
  ) => {
    const id = randomUUID();
    await prisma.inventoryItem.create({
      data: {
        id,
        sku: `SPARE-${id}`,
        name,
        categoryId,
        unit: 'pcs',
        countMethod,
        critical: true,
        ...sizes,
        ...more,
        parLevels:
          par === null
            ? undefined
            : { create: { dayType: DayType.NORMAL, ...par } },
      },
    });
    return id;
  };
  const resize = (id: string, sizes: Partial<StockItemSizes>) =>
    prisma.inventoryItem.update({ where: { id }, data: sizes });

  const input = (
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
  const count = (...given: Parameters<typeof input>) =>
    counts.submit(input(...given));
  const countAt = async (time: Date, ...given: Parameters<typeof input>) => {
    const saved = await count(...given);
    await prisma.stockCount.update({
      where: { id: saved.id },
      data: { recordedAt: time, cutOffAt: time },
    });
    return saved;
  };
  const storedLine = (stockCountId: string, inventoryItemId: string) =>
    prisma.stockCountLine.findUniqueOrThrow({
      where: {
        stockCountId_inventoryItemId: { stockCountId, inventoryItemId },
      },
    });
  const rowOf = (result: RestockStatusResult, id: string) =>
    result.rows.find((row) => row.inventoryItemId === id);

  beforeAll(async () => {
    prisma = new PrismaService({
      datasources: { db: { url: testDatabaseUrl } },
    });
    await prisma.$connect();
    const tradingDay = {
      findCurrentOpenDay: () => Promise.resolve(openDay),
      toResponse: (day: OpenTradingDay | null) => ({
        isOpen: day !== null,
        businessDate: day?.businessDate.toISOString().slice(0, 10) ?? null,
      }),
    } as unknown as TradingDayService;
    const expected = new ExpectedAmountsService(
      prisma,
      tradingDay,
      new PackagingReconciliationService(prisma),
    );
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
    movements = new StockMovementsService(prisma, tradingDay);
    restock = new RestockService(prisma, tradingDay);
    await prisma.staffMember.create({
      data: { id: staffId, displayName: 'Maya', isActive: true },
    });
    await prisma.stockCategory.create({
      data: { id: categoryId, name: `Spare ${categoryId}`, sortWeight: 1 },
    });
  });

  beforeEach(async () => {
    // Restock looks at every active item, so each test starts without any.
    await prisma.inventoryItem.updateMany({
      where: { categoryId },
      data: { active: false },
    });
    locationId = randomUUID();
    locationIds.push(locationId);
    await prisma.location.create({
      data: { id: locationId, name: `Spare ${locationId}` },
    });
    await startDay(0);
  });

  afterAll(async () => {
    const mine = { inventoryItem: { categoryId } };
    const countIds = (
      await prisma.stockCount.findMany({
        where: { submittedByStaffMemberId: staffId },
        select: { id: true },
      })
    ).map(({ id }) => id);
    await prisma.stockCountLine.deleteMany({ where: mine });
    for (;;) {
      const { count: deleted } = await prisma.stockCount.deleteMany({
        where: { id: { in: countIds }, corrections: { none: {} } },
      });
      if (deleted === 0) break;
    }
    for (;;) {
      const { count: deleted } = await prisma.stockMovement.deleteMany({
        where: { ...mine, correctedBy: null },
      });
      if (deleted === 0) break;
    }
    await prisma.tradingDay.deleteMany({
      where: { openedByStaffMemberId: staffId },
    });
    await prisma.inventoryItem.deleteMany({ where: { categoryId } });
    await prisma.stockCategory.delete({ where: { id: categoryId } });
    await prisma.staffMember.delete({ where: { id: staffId } });
    await prisma.location.deleteMany({ where: { id: { in: locationIds } } });
    await prisma.$disconnect();
  });

  describe('what a count line saves', () => {
    it('keeps the sizes and the storage unit of the count', async () => {
      const straws = await addItem('Straw', CountMethod.QUANTITY, strawPacks);
      const saved = await count('close', [
        {
          inventoryItemId: straws,
          quantity: 10,
          storageQuarters: 9,
          storageByPack: true,
        },
      ]);
      await resize(straws, { packSize: 40 });

      expect(saved.lines[0]).toMatchObject({
        storageQuarters: 9,
        storageByPack: true,
        totalQuantity: 122.5,
      });
      expect(await storedLine(saved.id, straws)).toMatchObject({
        storageByPack: true,
        openOneMeasured: false,
        baseUnit: 'PIECE',
        fullSize: null,
        packName: 'box',
        packSize: 50,
        acceptedCounterParts: null,
        acceptedFullSize: null,
      });
      const { submittedCount } = await counts.closingSheet();
      expect(submittedCount!.lines[0]!.totalQuantity).toBe(122.5);
    });

    it('keeps how full the open carton is beside the full ones', async () => {
      const milk = await addItem('Milk', CountMethod.QUANTITY, milkCases);
      const saved = await count('close', [
        {
          inventoryItemId: milk,
          quantity: 9,
          openLevel: StockLevel.HALF,
          storageQuarters: 8,
          storageByPack: true,
        },
      ]);

      expect(saved.lines[0]).toMatchObject({
        quantity: 9,
        level: null,
        openLevel: StockLevel.HALF,
        totalQuantity: 33.5,
      });
    });

    it('takes an answer from an older page as single pieces', async () => {
      const straws = await addItem('Straw', CountMethod.QUANTITY, strawPacks);
      const saved = await count('close', [
        { inventoryItemId: straws, quantity: 10, storageQuarters: 400 },
      ]);

      expect(saved.lines[0]).toMatchObject({
        storageByPack: false,
        totalQuantity: 110,
      });
    });

    it('refuses part of a piece, and an open one without the full ones', async () => {
      const straws = await addItem('Straw', CountMethod.QUANTITY, strawPacks);
      const milk = await addItem('Milk', CountMethod.QUANTITY, milkCases);

      await expect(
        count('close', [
          { inventoryItemId: straws, quantity: 1, storageQuarters: 9 },
        ]),
      ).rejects.toMatchObject({ status: 400 });
      await expect(
        count('close', [
          {
            inventoryItemId: milk,
            openLevel: StockLevel.HALF,
            storageQuarters: 4,
          },
        ]),
      ).rejects.toMatchObject({ status: 400 });
    });

    it('counts a compared cup by piece only', async () => {
      const cup = await addItem(
        'Cup',
        CountMethod.QUANTITY,
        NO_ITEM_SIZES,
        null,
        { reconciled: true },
      );

      await expect(
        count('close', [
          {
            inventoryItemId: cup,
            quantity: 1,
            storageQuarters: 4,
            storageByPack: true,
          },
        ]),
      ).rejects.toMatchObject({ status: 400 });
      await expect(
        count('close', [
          { inventoryItemId: cup, quantity: 1, openLevel: StockLevel.HALF },
        ]),
      ).rejects.toMatchObject({ status: 400 });
    });
  });

  describe('a correction', () => {
    const accept = (stockCountId: string, inventoryItemId: string) =>
      prisma.stockCountLine.update({
        where: {
          stockCountId_inventoryItemId: { stockCountId, inventoryItemId },
        },
        data: { acceptedCounterParts: 120_000n, acceptedFullSize: 1000 },
      });

    it('keeps the sizes of items it does not touch', async () => {
      const coffee = await addItem('Beans', CountMethod.LEVEL, bag);
      const straws = await addItem('Straw', CountMethod.QUANTITY, strawPacks);
      const first = await count('close', [
        {
          inventoryItemId: coffee,
          level: StockLevel.HALF,
          storageQuarters: 8,
        },
        { inventoryItemId: straws, quantity: 1, storageQuarters: 4 },
      ]);
      await accept(first.id, coffee);
      await resize(coffee, { fullSize: 500, packSize: 500 });

      const second = await count(
        'close',
        [{ inventoryItemId: straws, quantity: 2 }],
        first.id,
      );

      expect(await storedLine(second.id, coffee)).toMatchObject({
        fullSize: 1000,
        packSize: 1000,
        acceptedCounterParts: 120_000n,
        acceptedFullSize: 1000,
      });
    });

    it('drops the accepted amount only when the counter changes', async () => {
      const coffee = await addItem('Beans', CountMethod.LEVEL, bag);
      const first = await count('close', [
        {
          inventoryItemId: coffee,
          level: StockLevel.HALF,
          storageQuarters: 8,
        },
      ]);
      await accept(first.id, coffee);
      const storage = await count(
        'close',
        [{ inventoryItemId: coffee, storageQuarters: 4 }],
        first.id,
      );
      const counter = await count(
        'close',
        [{ inventoryItemId: coffee, level: StockLevel.LOW }],
        storage.id,
      );

      expect(await storedLine(storage.id, coffee)).toMatchObject({
        acceptedCounterParts: 120_000n,
      });
      expect(await storedLine(counter.id, coffee)).toMatchObject({
        acceptedCounterParts: null,
        acceptedFullSize: null,
      });
    });

    it('keeps 100 pieces as pieces when storage is now counted by pack', async () => {
      const straws = await addItem('Straw', CountMethod.QUANTITY, {
        ...strawPacks,
        storageByPack: false,
      });
      const first = await count('close', [
        { inventoryItemId: straws, quantity: 5, storageQuarters: 400 },
      ]);
      await resize(straws, { storageByPack: true });
      const second = await count(
        'close',
        [{ inventoryItemId: straws, quantity: 6, storageByPack: true }],
        first.id,
      );

      expect(second.lines[0]).toMatchObject({
        storageQuarters: 400,
        storageByPack: false,
        totalQuantity: 106,
      });
    });

    const levelAnswer = {
      level: StockLevel.HALF,
      storageQuarters: 9,
      notes: 'Old bag',
    };
    const numberAnswer = {
      quantity: 3,
      openLevel: StockLevel.HALF,
      storageQuarters: 400,
      notes: 'Old box',
    };
    const { LEVEL, QUANTITY } = CountMethod;
    type Answer = Partial<SubmitStockCountLineInput>;
    it.each<[string, CountMethod, Answer, Answer, object]>([
      [
        'a number after a level',
        LEVEL,
        levelAnswer,
        { quantity: 4 },
        { quantity: 4, openOneMeasured: false },
      ],
      [
        'a level after a number',
        QUANTITY,
        numberAnswer,
        { level: StockLevel.LOW },
        { level: StockLevel.LOW, openOneMeasured: true },
      ],
      [
        'only storage after a level',
        LEVEL,
        levelAnswer,
        { storageQuarters: 8 },
        { storageQuarters: 8, storageByPack: false, openOneMeasured: false },
      ],
      [
        'only storage after a number',
        QUANTITY,
        numberAnswer,
        { storageQuarters: 8 },
        { storageQuarters: 8, storageByPack: true, openOneMeasured: true },
      ],
      [
        'a level after pieces in storage',
        QUANTITY,
        { storageQuarters: 400 },
        { level: StockLevel.LOW },
        { level: StockLevel.LOW, openOneMeasured: true },
      ],
    ])('starts again when the count method changed: %s', async (
      _name,
      before,
      firstAnswer,
      secondAnswer,
      stored,
    ) => {
      const item = await addItem('Syrup', before);
      const first = await count('close', [
        { inventoryItemId: item, ...firstAnswer },
      ]);
      if (firstAnswer.notes) await accept(first.id, item);
      await prisma.inventoryItem.update({
        where: { id: item },
        data: { countMethod: before === LEVEL ? QUANTITY : LEVEL },
      });
      const body = input(
        'close',
        [{ inventoryItemId: item, ...secondAnswer }],
        first.id,
      );
      const second = await counts.submit(body);

      expect(await storedLine(second.id, item)).toMatchObject({
        quantity: null,
        level: null,
        openLevel: null,
        storageQuarters: null,
        acceptedCounterParts: null,
        notes: null,
        ...stored,
      });
      expect(await counts.submit(body)).toEqual(second);
    });

    it('never saves that a compared cup was asked how full it is', async () => {
      const cup = await addItem('Cup', CountMethod.QUANTITY, {
        ...NO_ITEM_SIZES,
        baseUnit: StockBaseUnit.PIECE,
        fullSize: 1,
        openOneMeasured: true,
      });
      const first = await count('close', [
        {
          inventoryItemId: cup,
          quantity: 9,
          openLevel: StockLevel.HALF,
          storageQuarters: 8,
        },
      ]);
      await prisma.inventoryItem.update({
        where: { id: cup },
        data: { reconciled: true, openOneMeasured: false },
      });
      const body = input(
        'close',
        [{ inventoryItemId: cup, quantity: 10, openLevel: null }],
        first.id,
      );
      const second = await counts.submit(body);

      expect(second.lines[0]).toMatchObject({ totalQuantity: 12 });
      expect(await storedLine(second.id, cup)).toMatchObject({
        openLevel: null,
        openOneMeasured: false,
      });
      expect(await counts.submit(body)).toEqual(second);
    });

    it.each([
      [null, 12, false],
      // An answer that staff gave still counts.
      [StockLevel.HALF, 12.5, true],
    ])('has a total when the open one (%s) is no longer asked for', async (
      openLevel,
      totalQuantity,
      openOneMeasured,
    ) => {
      const milk = await addItem('Milk', CountMethod.QUANTITY, {
        ...milkCases,
        storageByPack: false,
      });
      const first = await count('close', [
        { inventoryItemId: milk, quantity: 9, openLevel, storageQuarters: 8 },
      ]);
      await resize(milk, { openOneMeasured: false });
      const second = await count(
        'close',
        [{ inventoryItemId: milk, quantity: 10 }],
        first.id,
      );

      expect(second.lines[0]).toMatchObject({ totalQuantity });
      expect(await storedLine(second.id, milk)).toMatchObject({
        openLevel,
        openOneMeasured,
      });
    });

    it('answers a retry after a size change with the saved count', async () => {
      const straws = await addItem('Straw', CountMethod.QUANTITY, strawPacks);
      const body = input('close', [
        {
          inventoryItemId: straws,
          quantity: 10,
          storageQuarters: 9,
          storageByPack: true,
        },
      ]);
      const saved = await counts.submit(body);
      await resize(straws, { packSize: 40 });

      expect(await counts.submit(body)).toEqual(saved);
      await expect(
        counts.submit({
          ...body,
          lines: [{ ...body.lines[0]!, storageByPack: false }],
        }),
      ).rejects.toMatchObject({ status: 409 });
    });
  });

  describe('the last storage answer on the sheet', () => {
    it('is offered only in the unit that is asked for today', async () => {
      const straws = await addItem('Straw', CountMethod.QUANTITY, strawPacks);
      await count('close', [
        {
          inventoryItemId: straws,
          quantity: 1,
          storageQuarters: 9,
          storageByPack: true,
        },
      ]);
      const sheetItem = async () =>
        (await counts.closingSheet()).items.find(({ id }) => id === straws);

      expect(await sheetItem()).toMatchObject({
        storageByPack: true,
        packName: 'box',
        packSize: 50,
        lastStorageQuarters: null,
        lastStoragePackQuarters: 9,
        lastStorageDate: '2199-06-01',
      });
      await resize(straws, { storageByPack: false });
      expect(await sheetItem()).toMatchObject({
        lastStorageQuarters: null,
        lastStoragePackQuarters: null,
        lastStorageDate: null,
      });
    });
  });

  describe('rules of the database', () => {
    const insert = async (values: Record<string, unknown>) => {
      const itemId = await addItem('Rule', CountMethod.QUANTITY);
      const { id } = await prisma.stockCount.create({
        data: {
          locationId,
          businessDate: openDay!.businessDate,
          phase: 'CLOSE',
          submittedByStaffMemberId: staffId,
          submittedByNameSnapshot: 'Maya',
        },
      });
      return prisma.stockCountLine.create({
        data: { stockCountId: id, inventoryItemId: itemId, ...values },
      });
    };

    it('Constraint_InvalidRow_IsRefusedByDatabase', async () => {
      const asked = { storageByPack: true, openOneMeasured: true };
      for (const values of [
        { quantity: 1, storageQuarters: 9 },
        { quantity: 1, storageQuarters: 9, storageByPack: false, openOneMeasured: false },
        { quantity: 1, storageQuarters: -4, ...asked },
        { quantity: 1, openLevel: 'HALF' },
        { level: 'HALF', openLevel: 'HALF', ...asked },
        { quantity: 1, fullSize: 1000 },
        { quantity: 1, storageByPack: true },
        { quantity: 1, fullSize: 0, ...asked },
        { quantity: 1, packSize: 50, ...asked },
        { quantity: 1, acceptedCounterParts: 1n },
        { quantity: 1, acceptedCounterParts: -1n, acceptedFullSize: 1 },
        { storageQuarters: 4, acceptedCounterParts: 1n, acceptedFullSize: 1 },
      ]) {
        await expect(insert(values)).rejects.toThrow(/_check/);
      }
    });

    it('takes 2¼ packs of a counted item, and a line without sizes', async () => {
      await expect(
        insert({
          quantity: 1,
          storageQuarters: 9,
          storageByPack: true,
          openOneMeasured: false,
        }),
      ).resolves.toMatchObject({ storageQuarters: 9 });
      await expect(
        insert({ quantity: 1, storageQuarters: 8 }),
      ).resolves.toMatchObject({ storageByPack: null, baseUnit: null });
    });
  });

  describe('restock', () => {
    const threeQuarters = { parLevel: StockLevel.THREE_QUARTERS };
    const bags = (
      inventoryItemId: string,
      level: StockLevel,
      storageQuarters: number,
    ) => ({ inventoryItemId, level, storageQuarters });

    it('does not list half a bag with two sealed bags in storage', async () => {
      const coffee = await addItem(
        'Beans',
        CountMethod.LEVEL,
        bag,
        threeQuarters,
      );
      await count('close', [bags(coffee, StockLevel.HALF, 8)]);

      expect(rowOf(await restock.getStatus(), coffee)).toMatchObject({
        refill: null,
        buy: null,
        reason: null,
        status: 'ENOUGH',
      });
    });

    it('lists an empty bag as an urgent refill', async () => {
      const coffee = await addItem(
        'Beans',
        CountMethod.LEVEL,
        bag,
        threeQuarters,
      );
      await count('close', [bags(coffee, StockLevel.EMPTY, 8)]);

      expect(rowOf(await restock.getStatus(), coffee)).toMatchObject({
        refill: { status: 'URGENT', quantity: 1, unit: 'PACK' },
        buy: null,
        status: 'URGENT',
      });
    });

    it('gives each list its own state, and the row the worse of the two', async () => {
      const straws = await addItem(
        'Straw',
        CountMethod.QUANTITY,
        NO_ITEM_SIZES,
        { parQty: 100, lowThreshold: 40, urgentThreshold: 10 },
      );
      await count('close', [
        { inventoryItemId: straws, quantity: 5, storageQuarters: 200 },
      ]);

      expect(rowOf(await restock.getStatus(), straws)).toMatchObject({
        refill: { status: 'URGENT', quantity: 50, unit: 'ITEM' },
        buy: { status: 'BELOW_PAR', quantity: 45, unit: 'ITEM' },
        status: 'URGENT',
      });
    });

    it('never lists an item because of a low or urgent limit alone', async () => {
      const straws = await addItem(
        'Straw',
        CountMethod.QUANTITY,
        NO_ITEM_SIZES,
        { parQty: 50, lowThreshold: 50, urgentThreshold: 10 },
      );
      await count('close', [
        { inventoryItemId: straws, quantity: 50, storageQuarters: 0 },
      ]);

      expect(rowOf(await restock.getStatus(), straws)).toMatchObject({
        refill: null,
        buy: null,
        status: 'ENOUGH',
      });
    });

    it('says why an item has no answer, and keeps its earlier status', async () => {
      const noSize = await addItem(
        'Syrup',
        CountMethod.LEVEL,
        NO_ITEM_SIZES,
        threeQuarters,
      );
      const half = await addItem('Lid', CountMethod.QUANTITY, NO_ITEM_SIZES, {
        parQty: 50,
      });
      const onlyStorage = await addItem(
        'Napkin',
        CountMethod.QUANTITY,
        NO_ITEM_SIZES,
        { parQty: 50 },
      );
      await count('close', [
        bags(noSize, StockLevel.LOW, 8),
        { inventoryItemId: half, quantity: 10 },
        { inventoryItemId: onlyStorage, storageQuarters: 40 },
      ]);
      const result = await restock.getStatus();

      expect(rowOf(result, noSize)).toMatchObject({
        reason: 'SIZE_MISSING',
        refill: null,
        buy: null,
        status: 'URGENT',
      });
      expect(rowOf(result, half)).toMatchObject({
        reason: 'HALF_COUNTED',
        status: 'BELOW_PAR',
      });
      expect(rowOf(result, onlyStorage)).toMatchObject({
        reason: 'HALF_COUNTED',
        quantity: null,
        storageQuarters: 40,
      });
      // The report has no place for a row without a counter answer.
      const report = await restock.getStatusForDay(openDay!);
      expect(rowOf(report, onlyStorage)).toBeUndefined();
      expect(rowOf(report, half)).toBeDefined();
    });

    it('says what to do about an empty item without a size', async () => {
      const addSyrup = (name: string) =>
        addItem(name, CountMethod.LEVEL, NO_ITEM_SIZES, threeQuarters);
      const gone = await addSyrup('Vanilla');
      const inStorage = await addSyrup('Caramel');
      const enough = await addSyrup('Matcha');
      const milk = await addItem('Milk', CountMethod.QUANTITY, NO_ITEM_SIZES, {
        parQty: 20,
      });
      await count('close', [
        bags(gone, StockLevel.EMPTY, 0),
        bags(inStorage, StockLevel.EMPTY, 8),
        { inventoryItemId: enough, level: StockLevel.FULL },
        { inventoryItemId: milk, quantity: 0, storageQuarters: 0 },
      ]);
      const result = await restock.getStatus();

      expect(rowOf(result, gone)).toMatchObject({
        refill: null,
        buy: { status: 'URGENT', quantity: null, unit: 'PACK' },
        buyReason: 'BELOW_TARGET',
        reason: null,
        status: 'URGENT',
      });
      expect(rowOf(result, inStorage)).toMatchObject({
        refill: { status: 'URGENT', quantity: 1, unit: 'PACK' },
        buy: null,
        reason: 'SIZE_MISSING',
        status: 'URGENT',
      });
      expect(rowOf(result, enough)).toMatchObject({
        refill: null,
        buy: null,
        reason: null,
        status: 'ENOUGH',
      });
      expect(rowOf(result, milk)).toMatchObject({
        buy: { status: 'URGENT', quantity: 20, unit: 'ITEM' },
      });
    });

    it('ranks an item without a target by the counter', async () => {
      const empty = await addItem('Beans', CountMethod.LEVEL, bag);
      const full = await addItem('Syrup', CountMethod.LEVEL, bag);
      await count('close', [
        bags(empty, StockLevel.EMPTY, 8),
        bags(full, StockLevel.FULL, 8),
      ]);
      const result = await restock.getStatus();

      expect(rowOf(result, empty)).toMatchObject({
        refill: null,
        buy: null,
        reason: null,
        status: 'URGENT',
      });
      expect(rowOf(result, full)).toMatchObject({ status: 'ENOUGH' });
    });

    it('needs no size when both places are counted in cartons', async () => {
      const milk = await addItem(
        'Milk',
        CountMethod.QUANTITY,
        { ...NO_ITEM_SIZES, baseUnit: StockBaseUnit.ML, buyWhenStorageBelow: 3 },
        { parQty: 10 },
      );
      await count('close', [
        { inventoryItemId: milk, quantity: 0, storageQuarters: 8 },
      ]);

      expect(rowOf(await restock.getStatus(), milk)).toMatchObject({
        refill: { quantity: 2, unit: 'ITEM' },
        buy: { status: 'LOW', quantity: 8, unit: 'ITEM' },
        buyReason: 'BELOW_TARGET',
        reason: null,
      });
    });

    it('does not say enough while a storage limit cannot be checked', async () => {
      const straws = await addItem(
        'Straws',
        CountMethod.QUANTITY,
        {
          ...NO_ITEM_SIZES,
          baseUnit: StockBaseUnit.PIECE,
          packName: 'pack',
          packSize: 50,
          storageByPack: true,
          buyWhenStorageBelow: 5,
        },
        { parQty: 200 },
      );
      await count('close', [{ inventoryItemId: straws, quantity: 200 }]);

      expect(rowOf(await restock.getStatus(), straws)).toMatchObject({
        refill: null,
        buy: null,
        reason: 'HALF_COUNTED',
      });
    });

    it('marks a counted item without a target when nothing is left', async () => {
      const add = (name: string, sizes: StockItemSizes = NO_ITEM_SIZES) =>
        addItem(name, CountMethod.QUANTITY, sizes);
      const none = await add('Straws');
      const inStorage = await add('Lids');
      const notCounted = await add('Spoons');
      const notAnswered = await add('Milk', {
        ...NO_ITEM_SIZES,
        baseUnit: StockBaseUnit.ML,
        fullSize: 1000,
        openOneMeasured: true,
      });
      const line = (inventoryItemId: string, storageQuarters?: number) => ({
        inventoryItemId,
        quantity: 0,
        storageQuarters,
      });
      await count('close', [
        line(none, 0),
        line(inStorage, 40),
        line(notCounted),
        line(notAnswered, 0),
      ]);
      const result = await restock.getStatus();

      expect(rowOf(result, none)).toMatchObject({
        refill: null,
        buy: null,
        status: 'URGENT',
      });
      for (const item of [inStorage, notCounted, notAnswered]) {
        expect(rowOf(result, item)).toMatchObject({ status: 'ENOUGH' });
      }
    });

    it('says whether the total or only the storage limit asks to buy', async () => {
      const lowStorage = { ...bag, buyWhenStorageBelow: 3 };
      const add = (
        name: string,
        sizes: StockItemSizes,
        parLevel = StockLevel.THREE_QUARTERS,
      ) => addItem(name, CountMethod.LEVEL, sizes, { parLevel });
      const onlyLimit = await add('Beans', lowStorage);
      const both = await add('Decaf', lowStorage);
      const noSize = await add('Syrup', {
        ...NO_ITEM_SIZES,
        buyWhenStorageBelow: 3,
      });
      const enough = await add('Sugar', bag);
      await count('close', [
        bags(onlyLimit, StockLevel.HALF, 8),
        bags(both, StockLevel.HALF, 0),
        bags(noSize, StockLevel.HALF, 5),
        bags(enough, StockLevel.FULL, 0),
      ]);
      const result = await restock.getStatus();

      expect(
        [onlyLimit, both, noSize, enough].map(
          (id) => rowOf(result, id)!.buyReason,
        ),
      ).toEqual(['STORAGE_LOW', 'BELOW_TARGET', 'STORAGE_LOW', null]);
    });

    it('still says buy when storage is below the limit of the owner', async () => {
      const syrup = await addItem('Syrup', CountMethod.LEVEL, {
        ...NO_ITEM_SIZES,
        buyWhenStorageBelow: 3,
      });
      await count('close', [bags(syrup, StockLevel.FULL, 5)]);

      expect(rowOf(await restock.getStatus(), syrup)).toMatchObject({
        reason: 'SIZE_MISSING',
        buy: { status: 'LOW', quantity: 2, unit: 'PACK' },
        status: 'LOW',
      });
    });

    it('does not blame staff when the open one was not asked for yet', async () => {
      const milk = await addItem(
        'Milk',
        CountMethod.QUANTITY,
        { ...milkCases, openOneMeasured: false },
        { parQty: 12 },
      );
      const line = {
        inventoryItemId: milk,
        quantity: 9,
        storageQuarters: 8,
        storageByPack: true,
      };
      const first = await count('close', [line]);
      await resize(milk, { openOneMeasured: true });
      const reason = async () => rowOf(await restock.getStatus(), milk)!.reason;

      expect(await reason()).toBe('OPEN_ONE_NOT_ASKED');
      await count('close', [{ ...line, openLevel: null }], first.id);
      expect(await reason()).toBe('HALF_COUNTED');
    });

    it('Size_ChangedAfterCount_KeepsBagsAsBags', async () => {
      const coffee = await addItem(
        'Beans',
        CountMethod.LEVEL,
        bag,
        threeQuarters,
      );
      const saved = await count('close', [bags(coffee, StockLevel.HALF, 1)]);
      expect(rowOf(await restock.getStatus(), coffee)).toMatchObject({
        buy: null,
      });
      await resize(coffee, { fullSize: 1200, packSize: 1200 });

      expect(rowOf(await restock.getStatus(), coffee)).toMatchObject({
        buy: null,
      });
      expect(await storedLine(saved.id, coffee)).toMatchObject({
        fullSize: 1000,
        packSize: 1000,
      });
    });

    it('lists a new item with a target until its first count', async () => {
      const beans = await addItem('Beans', CountMethod.LEVEL, bag, threeQuarters);
      const syrup = await addItem('Syrup', CountMethod.LEVEL, bag, threeQuarters);
      await count('close', [bags(beans, StockLevel.FULL, 8)]);
      for (const result of [
        await restock.getStatus(),
        await restock.getBuyList(),
      ]) {
        expect(rowOf(result, syrup)).toMatchObject({
          reason: 'NOT_COUNTED_YET',
          parLevel: StockLevel.THREE_QUARTERS,
          buy: null,
        });
      }
    });

    it('goes on with the last count of an item, and says its day', async () => {
      const straws = await addItem(
        'Straw',
        CountMethod.QUANTITY,
        NO_ITEM_SIZES,
        { parQty: 50 },
      );
      const beans = await addItem(
        'Beans',
        CountMethod.LEVEL,
        bag,
        threeQuarters,
      );
      await countAt(at(0, '20:00'), 'close', [
        { inventoryItemId: straws, quantity: 1, storageQuarters: 0 },
        bags(beans, StockLevel.FULL, 0),
      ]);
      await startDay(1);
      await countAt(at(1, '08:00'), 'open', [
        bags(beans, StockLevel.EMPTY, 0),
      ]);
      const result = await restock.getStatus();

      expect(result).toMatchObject({ hasCount: true, selectedPhase: 'open' });
      expect(rowOf(result, beans)).toMatchObject({
        countedOn: '2199-06-02',
        countedPhase: 'open',
        level: StockLevel.EMPTY,
      });
      expect(rowOf(result, straws)).toMatchObject({
        countedOn: '2199-06-01',
        countedPhase: 'close',
        buy: { quantity: 49, unit: 'ITEM' },
      });
    });

    it('works after the day is closed, for the targets of that day', async () => {
      const straws = await addItem(
        'Straw',
        CountMethod.QUANTITY,
        NO_ITEM_SIZES,
        { parQty: 50 },
      );
      const old = await addItem('Old straw', CountMethod.QUANTITY);
      const { id } = await count('close', [
        { inventoryItemId: straws, quantity: 1, storageQuarters: 0 },
        { inventoryItemId: old, quantity: 1, storageQuarters: 0 },
      ]);
      await prisma.inventoryItem.update({
        where: { id: old },
        data: { active: false },
      });
      // The shop has no location row yet, as in the live database.
      await prisma.stockCount.update({
        where: { id },
        data: { locationId: null },
      });
      await prisma.tradingDay.update({
        where: { id: openDay!.id },
        data: { locationId: null, status: TradingDayStatus.CLOSED },
      });
      openDay = null;
      const result = await restock.getStatus();

      expect(result).toMatchObject({
        businessDay: { isOpen: false },
        hasCount: true,
        selectedPhase: 'close',
      });
      expect(result.rows).toEqual([
        expect.objectContaining({
          inventoryItemId: straws,
          countedOn: '2199-06-01',
          buy: { status: 'BELOW_PAR', quantity: 49, unit: 'ITEM' },
        }),
      ]);
    });
  });

  describe('a cup that was once stored by pack', () => {
    it.each([
      [8, 110, 12],
      // 112½ pieces are not a count of cups, so there is nothing to start from.
      [9, null, null],
    ])('starts from the whole pieces in %i quarter packs', async (
      storageQuarters,
      expectedQty,
      varianceQty,
    ) => {
      const cup = await addItem('Cup', CountMethod.QUANTITY, strawPacks);
      await countAt(at(0, '20:00'), 'close', [
        {
          inventoryItemId: cup,
          quantity: 10,
          storageQuarters,
          storageByPack: true,
        },
      ]);
      await prisma.inventoryItem.update({
        where: { id: cup },
        data: { storageByPack: false, reconciled: true },
      });
      const day = await startDay(1);
      await countAt(at(1, '20:00'), 'close', [
        { inventoryItemId: cup, quantity: 22, storageQuarters: 400 },
      ]);
      const row = (
        await new PackagingReconciliationService(prisma).getForTradingDay(day)
      ).find(({ inventoryItemId }) => inventoryItemId === cup);

      expect(row).toMatchObject({
        startingPoint: expectedQty === null ? null : { qty: expectedQty },
        expectedQty,
        actualQty: 122,
        varianceQty,
      });
    });
  });

  describe('a delivery by pack', () => {
    const delivery = (
      inventoryItemId: string,
      changes: Partial<CreateStockMovementDto> = {},
    ) =>
      ({
        clientGeneratedId: randomUUID(),
        inventoryItemId,
        type: MovementType.DELIVERY,
        quantity: 24_000,
        baseUnit: StockBaseUnit.ML,
        seenDeliveryIds: [],
        ...changes,
      }) as CreateStockMovementDto;

    it('keeps the exact amount and what it is in, once', async () => {
      const milk = await addItem('Milk', CountMethod.QUANTITY, milkCases);
      const body = delivery(milk);
      const saved = await movements.create(body);

      expect(saved).toMatchObject({ quantity: 24_000, baseUnit: 'ML' });
      expect(await movements.create(body)).toEqual(saved);
      await expect(
        movements.create({ ...body, baseUnit: null }),
      ).rejects.toMatchObject({ status: 409 });
      await expect(movements.create(delivery(milk))).rejects.toMatchObject({
        status: 409,
        response: {
          reason: 'LIKELY_REPEAT',
          repeats: [{ quantity: 24_000, baseUnit: 'ML' }],
        },
      });
    });

    it('is not a number of cups when the item is compared later', async () => {
      const cup = await addItem('Cup', CountMethod.QUANTITY);
      const line = { inventoryItemId: cup, storageQuarters: 0 };
      await countAt(at(0, '08:00'), 'open', [{ ...line, quantity: 10 }]);
      const amounts: [number, StockBaseUnit | null][] = [
        [24_000, StockBaseUnit.ML],
        [5, null],
        [2, StockBaseUnit.PIECE],
      ];
      const seenDeliveryIds: string[] = [];
      for (const [quantity, baseUnit] of amounts) {
        await resize(cup, { ...NO_ITEM_SIZES, baseUnit });
        const { id } = await movements.create(
          delivery(cup, { quantity, baseUnit, seenDeliveryIds }),
        );
        seenDeliveryIds.push(id);
      }
      await prisma.stockMovement.updateMany({
        where: { inventoryItemId: cup },
        data: { recordedAt: at(0, '10:00') },
      });
      await prisma.inventoryItem.update({
        where: { id: cup },
        data: { reconciled: true },
      });
      await countAt(at(0, '20:00'), 'close', [{ ...line, quantity: 17 }]);
      const row = (
        await new PackagingReconciliationService(prisma).getForTradingDay(
          openDay!,
        )
      ).find(({ inventoryItemId }) => inventoryItemId === cup);

      expect(row).toMatchObject({ expectedQty: 17, varianceQty: 0 });
    });

    it('keeps 84 cases of 12,000 ml', async () => {
      const milk = await addItem('Milk', CountMethod.QUANTITY, milkCases);

      expect(
        await movements.create(delivery(milk, { quantity: 1_008_000 })),
      ).toMatchObject({ quantity: 1_008_000, baseUnit: 'ML' });
    });

    it('keeps the unit when an older page corrects the amount', async () => {
      const milk = await addItem('Milk', CountMethod.QUANTITY, milkCases);
      const other = await addItem('Straw', CountMethod.QUANTITY, strawPacks);
      const { id } = await movements.create(delivery(milk));
      const body = delivery(milk, { quantity: 36_000, baseUnit: undefined });
      const fixed = await movements.correct(id, body);
      const moved = await movements.correct(
        fixed.id,
        delivery(other, { quantity: 5, baseUnit: undefined }),
      );

      expect(fixed).toMatchObject({ quantity: 36_000, baseUnit: 'ML' });
      expect(await movements.correct(id, body)).toMatchObject({
        id: fixed.id,
        baseUnit: 'ML',
      });
      expect(moved).toMatchObject({ quantity: 5, baseUnit: null });
    });

    it('refuses an amount in a unit that the item does not have', async () => {
      const straws = await addItem('Straw', CountMethod.QUANTITY, strawPacks);

      await expect(movements.create(delivery(straws))).rejects.toMatchObject({
        status: 400,
        response: { reason: 'UNIT_CHANGED' },
      });
      const milk = await addItem('Milk', CountMethod.QUANTITY, milkCases);
      const { id } = await movements.create(delivery(milk));
      await expect(
        movements.correct(id, delivery(straws)),
      ).rejects.toMatchObject({ response: { reason: 'UNIT_CHANGED' } });
    });
  });
});
