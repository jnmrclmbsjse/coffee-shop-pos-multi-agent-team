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
    counts = new StockCountsService(prisma, tradingDay);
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
        bags(noSize, StockLevel.EMPTY, 8),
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
