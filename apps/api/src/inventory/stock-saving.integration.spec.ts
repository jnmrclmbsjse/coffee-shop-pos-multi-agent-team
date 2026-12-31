import { randomUUID } from 'node:crypto';
import { MovementType, StockLevel } from '@coffee-shop/shared';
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
import { InventoryItemsService } from './inventory-items.service';
import { ClosingSuggestionsService } from './closing-suggestions.service';
import { IngredientGuideService } from './ingredient-guide.service';
import { RecipesService } from '../recipes/recipes.service';
import { ExpectedAmountsService } from './expected-amounts.service';
import { PackagingReconciliationService } from './packaging-reconciliation.service';
import { StockCountsService } from './stock-counts.service';
import { StockMovementsService } from './stock-movements.service';

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = testDatabaseUrl ? describe : describe.skip;

describeWithDatabase('Saving stock counts and movements against Postgres', () => {
  const locationId = randomUUID();
  const staffId = randomUUID();
  const otherStaffId = randomUUID();
  const categoryId = randomUUID();
  const cupId = randomUUID();
  const milkId = randomUUID();
  const lidId = randomUUID();
  const uncountedId = randomUUID();
  let prisma: PrismaService;
  let counts: StockCountsService;
  let movements: StockMovementsService;
  let items: InventoryItemsService;
  let openDay: OpenTradingDay | null;
  let dayNumber = 0;

  const count = (overrides: Partial<SubmitStockCountDto> = {}) =>
    ({
      clientGeneratedId: randomUUID(),
      phase: 'close',
      submittedByStaffMemberId: staffId,
      lines: [
        { inventoryItemId: cupId, quantity: 40, notes: '2 cracked' },
        { inventoryItemId: milkId, level: StockLevel.HALF },
      ],
      ...overrides,
    }) as SubmitStockCountDto;

  const movement = (overrides: Partial<CreateStockMovementDto> = {}) =>
    ({
      clientGeneratedId: randomUUID(),
      inventoryItemId: cupId,
      type: MovementType.DELIVERY,
      quantity: 50,
      recordedByStaffMemberId: staffId,
      reason: 'Supplier',
      ...overrides,
    }) as CreateStockMovementDto;

  const savedCounts = () =>
    prisma.stockCount.count({
      where: { locationId, businessDate: openDay!.businessDate },
    });
  const savedMovements = () =>
    prisma.stockMovement.count({
      where: { locationId, businessDate: openDay!.businessDate },
    });
  const values = (saved: {
    lines: {
      inventoryItemId: string;
      quantity: number | null;
      level: StockLevel | null;
      notes: string | null;
    }[];
  }) =>
    Object.fromEntries(
      saved.lines.map((line) => [
        line.inventoryItemId,
        [line.quantity ?? line.level, line.notes],
      ]),
    );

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
    items = new InventoryItemsService(prisma);

    await prisma.location.create({
      data: { id: locationId, name: `Stock saving ${locationId}` },
    });
    await prisma.staffMember.createMany({
      data: [staffId, otherStaffId].map((id) => ({
        id,
        locationId,
        displayName: 'Counter',
        isActive: true,
      })),
    });
    await prisma.stockCategory.create({
      data: { id: categoryId, name: `Stock saving ${categoryId}`, sortWeight: 1 },
    });
    const item = (
      id: string,
      name: string,
      countMethod: CountMethod,
      critical: boolean,
      reconciled: boolean,
    ) => ({
      id,
      sku: `TEST-${id}`,
      name,
      categoryId,
      unit: 'pcs',
      countMethod,
      critical,
      reconciled,
    });
    await prisma.inventoryItem.createMany({
      data: [
        item(cupId, 'Cup', CountMethod.QUANTITY, true, true),
        item(milkId, 'Milk', CountMethod.LEVEL, true, false),
        item(lidId, 'Lid', CountMethod.QUANTITY, false, true),
        item(uncountedId, 'Never counted', CountMethod.QUANTITY, false, false),
      ],
    });
  });

  beforeEach(async () => {
    dayNumber += 1;
    openDay = {
      id: randomUUID(),
      locationId,
      businessDate: new Date(Date.UTC(2098, 0, dayNumber)),
      dayType: DayType.NORMAL,
      openingFloatCents: 0,
      openedAt: new Date(),
      openedByStaffMember: { displayName: 'Counter' },
    };
    await prisma.tradingDay.updateMany({
      where: { locationId, status: TradingDayStatus.OPEN },
      data: { status: TradingDayStatus.CLOSED, closedAt: new Date() },
    });
    await prisma.tradingDay.create({
      data: {
        id: openDay!.id,
        locationId,
        businessDate: openDay!.businessDate,
        status: TradingDayStatus.OPEN,
        openedAt: openDay!.openedAt,
        openingFloatCents: 0,
        openedByStaffMemberId: staffId,
      },
    });
  });

  afterAll(async () => {
    await prisma.stockMovement.deleteMany({ where: { locationId } });
    await prisma.tradingDay.deleteMany({ where: { locationId } });
    await prisma.stockCountLine.deleteMany({
      where: { stockCount: { locationId } },
    });
    // Corrections point at the count they correct, so newest go first.
    const saved = await prisma.stockCount.findMany({
      where: { locationId },
      orderBy: { recordedAt: 'desc' },
      select: { id: true },
    });
    for (const { id } of saved) {
      await prisma.stockCount.delete({ where: { id } });
    }
    await prisma.inventoryItem.deleteMany({ where: { categoryId } });
    await prisma.stockCategory.delete({ where: { id: categoryId } });
    await prisma.staffMember.deleteMany({ where: { locationId } });
    await prisma.location.delete({ where: { id: locationId } });
    await prisma.$disconnect();
  });

  describe('a repeated save', () => {
    it('returns the saved count instead of saving a second one', async () => {
      const input = count();
      const first = await counts.submit(input);
      const retry = await counts.submit(input);

      expect(retry.id).toBe(first.id);
      expect(await savedCounts()).toBe(1);
    });

    it('saves one count when both requests arrive together', async () => {
      const input = count();
      const saved = await Promise.all([
        counts.submit(input),
        counts.submit(input),
        counts.submit(input),
      ]);

      expect(new Set(saved.map(({ id }) => id)).size).toBe(1);
      expect(await savedCounts()).toBe(1);
    });

    it('answers a retried correction with the saved correction', async () => {
      const original = await counts.submit(count());
      const correction = count({
        correctsStockCountId: original.id,
        lines: [{ inventoryItemId: cupId, quantity: 38 }],
      });
      const saved = await Promise.all([
        counts.submit(correction),
        counts.submit(correction),
      ]);
      const late = await counts.submit(correction);

      expect(new Set([...saved, late].map(({ id }) => id)).size).toBe(1);
      expect(await savedCounts()).toBe(2);
    });

    it('refuses a retried correction that no longer sends an item', async () => {
      const original = await counts.submit(count());
      const correction = count({
        correctsStockCountId: original.id,
        lines: [
          { inventoryItemId: cupId, quantity: 38 },
          { inventoryItemId: milkId, level: StockLevel.FULL },
        ],
      });
      await counts.submit(correction);

      await expect(
        counts.submit({
          ...correction,
          lines: [{ inventoryItemId: cupId, quantity: 38 }],
        } as SubmitStockCountDto),
      ).rejects.toMatchObject({
        status: 409,
        response: { reason: 'ALREADY_SAVED_DIFFERENTLY' },
      });
    });

    it('still answers the retry after the day is closed', async () => {
      const input = count();
      const first = await counts.submit(input);
      openDay = null;

      await expect(counts.submit(input)).resolves.toMatchObject({
        id: first.id,
      });
    });

    const cups = { inventoryItemId: cupId, quantity: 40, notes: '2 cracked' };
    const milk = { inventoryItemId: milkId, level: StockLevel.HALF };
    it.each<[string, object]>([
      ['a quantity', { lines: [{ ...cups, quantity: 41 }, milk] }],
      ['a level', { lines: [cups, { ...milk, level: StockLevel.LOW }] }],
      ['an item note', { lines: [{ ...cups, notes: '3 cracked' }, milk] }],
      [
        'one more item',
        { lines: [cups, milk, { inventoryItemId: lidId, quantity: 7 }] },
      ],
      ['one item fewer', { lines: [cups] }],
      ['the session note', { notes: 'Changed after the first save' }],
      ['the submitter', { submittedByStaffMemberId: otherStaffId }],
      ['the shift lead', { shiftLeadStaffMemberId: otherStaffId }],
      ['the corrected count', { correctsStockCountId: randomUUID() }],
      ['the phase', { phase: 'open' }],
    ])('refuses the same save with %s changed', async (_label, change) => {
      const input = count();
      const { id: savedId } = await counts.submit(input);

      await expect(
        counts.submit({ ...input, ...change } as SubmitStockCountDto),
      ).rejects.toMatchObject({
        status: 409,
        response: { reason: 'ALREADY_SAVED_DIFFERENTLY', savedId },
      });
      expect(await savedCounts()).toBe(1);
    });

    it('keeps two separate counts from pages that send no save id', async () => {
      const input = count({ clientGeneratedId: undefined });
      await counts.submit(input);
      await counts.submit(input);

      expect(await savedCounts()).toBe(2);
    });

    it('treats an empty save id like a missing one', async () => {
      await counts.submit(count({ clientGeneratedId: null } as never));
      await movements.create(movement({ clientGeneratedId: null } as never));

      expect([await savedCounts(), await savedMovements()]).toEqual([1, 1]);
    });

    it.each([
      ['delivery', MovementType.DELIVERY],
      ['wastage', MovementType.WASTAGE],
    ])('saves one %s when it is repeated, also after closing', async (_label, type) => {
      const input = movement({ type });
      const [first, second] = await Promise.all([
        movements.create(input),
        movements.create(input),
      ]);
      expect(await savedMovements()).toBe(1);
      openDay = null;
      const late = await movements.create(input);

      expect(new Set([first.id, second.id, late.id]).size).toBe(1);
    });

    it.each<[string, object]>([
      ['quantity', { quantity: 5 }],
      ['type', { type: MovementType.WASTAGE }],
      ['item', { inventoryItemId: lidId }],
      ['reason', { reason: 'Another supplier' }],
      ['recorder', { recordedByStaffMemberId: otherStaffId }],
    ])('refuses the same delivery with another %s', async (_label, change) => {
      const input = movement();
      await movements.create(input);

      await expect(
        movements.create({ ...input, ...change }),
      ).rejects.toMatchObject({
        status: 409,
        response: { reason: 'ALREADY_SAVED_DIFFERENTLY' },
      });
      expect(await savedMovements()).toBe(1);
    });

    it('saves two equal deliveries that staff entered separately', async () => {
      await movements.create(movement());
      await movements.create(movement());

      expect(await savedMovements()).toBe(2);
    });
  });

  describe('a correction', () => {
    it('keeps every item it does not mention', async () => {
      const original = await counts.submit(count());
      const corrected = await counts.submit(
        count({
          correctsStockCountId: original.id,
          lines: [{ inventoryItemId: milkId, level: StockLevel.LOW }],
        }),
      );

      expect(values(corrected)).toEqual({
        [cupId]: [40, '2 cracked'],
        [milkId]: [StockLevel.LOW, null],
      });
    });

    it('keeps earlier items through a second correction', async () => {
      const original = await counts.submit(count());
      const second = await counts.submit(
        count({
          correctsStockCountId: original.id,
          lines: [{ inventoryItemId: cupId, quantity: 0 }],
        }),
      );
      const third = await counts.submit(
        count({
          correctsStockCountId: second.id,
          lines: [{ inventoryItemId: lidId, quantity: 7 }],
        }),
      );

      expect(values(third)).toEqual({
        [cupId]: [0, null],
        [milkId]: [StockLevel.HALF, null],
        [lidId]: [7, null],
      });
    });

    it('leaves the corrected count unchanged', async () => {
      const original = await counts.submit(count());
      await counts.submit(
        count({
          correctsStockCountId: original.id,
          lines: [{ inventoryItemId: cupId, quantity: 1 }],
        }),
      );
      const stored = await prisma.stockCountLine.findFirstOrThrow({
        where: { stockCountId: original.id, inventoryItemId: cupId },
      });

      expect(stored.quantity).toBe(40);
    });
  });

  describe('correcting a delivery or wastage entry', () => {
    const compared = async (itemId: string) => {
      const rows = await new PackagingReconciliationService(
        prisma,
      ).getForTradingDay(openDay!);
      const row = rows.find(({ inventoryItemId }) => inventoryItemId === itemId);
      return [row?.deliveriesQty, row?.wastageQty];
    };

    it('counts only the newest values, through two corrections', async () => {
      const first = await movements.create(movement({ quantity: 500 }));
      const second = await movements.correct(first.id, movement({ quantity: 5 }));
      const third = await movements.correct(second.id, movement({ quantity: 50 }));

      expect(await compared(cupId)).toEqual([50, 0]);
      expect(third.correctsStockMovementId).toBe(second.id);
      const { movements: listed } = await movements.list();
      expect(
        listed.map(({ quantity, correctedByStockMovementId }) => [
          quantity,
          correctedByStockMovementId,
        ]),
      ).toEqual([
        [50, null],
        [5, third.id],
        [500, second.id],
      ]);
    });

    it('moves the amount when the type or the item was wrong', async () => {
      const delivery = await movements.create(movement({ quantity: 3 }));
      const wastage = await movements.correct(
        delivery.id,
        movement({ type: MovementType.WASTAGE, quantity: 3 }),
      );
      expect(await compared(cupId)).toEqual([0, 3]);

      await movements.correct(
        wastage.id,
        movement({ type: MovementType.WASTAGE, inventoryItemId: lidId, quantity: 3 }),
      );
      expect(await compared(cupId)).toEqual([0, 0]);
      expect(await compared(lidId)).toEqual([0, 3]);
    });

    it('takes an entry out of the total with quantity 0', async () => {
      const saved = await movements.create(movement());
      await movements.correct(saved.id, movement({ quantity: 0 }));

      expect(await compared(cupId)).toEqual([0, 0]);
    });

    it('saves one correction when the same one is sent again', async () => {
      const saved = await movements.create(movement());
      const input = movement({ quantity: 5 });
      const replies = await Promise.all([
        movements.correct(saved.id, input),
        movements.correct(saved.id, input),
      ]);
      const late = await movements.correct(saved.id, input);

      expect(new Set([...replies, late].map(({ id }) => id)).size).toBe(1);
      expect(await savedMovements()).toBe(2);
      await expect(
        movements.correct(saved.id, { ...input, quantity: 6 }),
      ).rejects.toMatchObject({
        status: 409,
        response: { reason: 'ALREADY_SAVED_DIFFERENTLY' },
      });
    });

    it('accepts one of two different corrections of the same entry', async () => {
      const saved = await movements.create(movement());
      const results = await Promise.allSettled([
        movements.correct(saved.id, movement({ quantity: 5 })),
        movements.correct(saved.id, movement({ quantity: 6 })),
      ]);

      expect(results.map(({ status }) => status).sort()).toEqual([
        'fulfilled',
        'rejected',
      ]);
      expect(results.find(({ status }) => status === 'rejected')).toMatchObject({
        reason: { status: 409, response: { reason: 'ALREADY_CORRECTED' } },
      });
      expect(await savedMovements()).toBe(2);
    });

    it('refuses an entry of an earlier day', async () => {
      const saved = await movements.create(movement());
      openDay = {
        ...openDay!,
        businessDate: new Date(openDay!.businessDate.getTime() + 86_400_000),
      };

      await expect(
        movements.correct(saved.id, movement({ quantity: 5 })),
      ).rejects.toMatchObject({
        status: 409,
        response: { reason: 'ENTRY_DAY_CLOSED' },
      });
    });

    it('refuses when the day closes while the correction is on its way', async () => {
      const saved = await movements.create(movement());
      await prisma.tradingDay.update({
        where: { id: openDay!.id },
        data: { status: TradingDayStatus.CLOSED, closedAt: new Date() },
      });

      await expect(
        movements.correct(saved.id, movement({ quantity: 5 })),
      ).rejects.toMatchObject({
        status: 409,
        response: { reason: 'ENTRY_DAY_CLOSED' },
      });
    });

    it('waits for a day that is closing, and is then refused', async () => {
      const saved = await movements.create(movement());
      let correction: Promise<unknown> | undefined;
      let answered = false;
      await prisma.$transaction(async (closing) => {
        await closing.$queryRaw`SELECT "id" FROM "trading_days" WHERE "id" = ${openDay!.id}::uuid FOR UPDATE`;
        correction = movements
          .correct(saved.id, movement({ quantity: 5 }))
          .catch((error: unknown) => error)
          .finally(() => (answered = true));
        await new Promise((resolve) => setTimeout(resolve, 300));
        expect(answered).toBe(false);
        await closing.tradingDay.update({
          where: { id: openDay!.id },
          data: { status: TradingDayStatus.CLOSED, closedAt: new Date() },
        });
      });

      expect(await correction).toMatchObject({
        status: 409,
        response: { reason: 'ENTRY_DAY_CLOSED' },
      });
      expect(await savedMovements()).toBe(1);
    });

    it('answers 404 for an entry that does not exist', async () => {
      await expect(
        movements.correct(randomUUID(), movement()),
      ).rejects.toMatchObject({ status: 404 });
    });

    it('corrects the entry of an item that was switched off since', async () => {
      const saved = await movements.create(movement());
      const setActive = (active: boolean) =>
        prisma.inventoryItem.update({ where: { id: cupId }, data: { active } });
      await setActive(false);
      try {
        await expect(movements.create(movement())).rejects.toMatchObject({
          status: 400,
        });
        await expect(
          movements.correct(saved.id, movement({ quantity: 5 })),
        ).resolves.toMatchObject({ quantity: 5 });
      } finally {
        await setActive(true);
      }
    });
  });

  describe('the opening count', () => {
    it('lists cups and lids that are compared with sales', async () => {
      const sheet = await counts.openingSheet();
      const ids = sheet.items.map(({ id }) => id);

      expect(ids).toEqual(expect.arrayContaining([cupId, milkId, lidId]));
      expect(ids).not.toContain(uncountedId);
    });

    it('accepts a count for them, and refuses an item not on the sheet', async () => {
      const input = count({
        phase: 'open',
        lines: [{ inventoryItemId: lidId, quantity: 60 }],
      });
      await expect(counts.submit(input)).resolves.toMatchObject({
        phase: 'open',
      });
      await expect(
        counts.submit(
          count({
            phase: 'open',
            lines: [{ inventoryItemId: uncountedId, quantity: 1 }],
          }),
        ),
      ).rejects.toMatchObject({ status: 400 });
    });
  });

  describe('how an item is counted', () => {
    it('cannot change once the item has counts', async () => {
      await counts.submit(count());

      await expect(
        items.update(milkId, { countMethod: CountMethod.QUANTITY } as never),
      ).rejects.toMatchObject({
        status: 409,
        response: { field: 'countMethod', reason: 'COUNT_METHOD_IN_USE' },
      });
      await expect(
        items.update(milkId, {
          countMethod: CountMethod.LEVEL,
          name: 'Fresh milk',
        } as never),
      ).resolves.toMatchObject({ name: 'Fresh milk' });
    });

    it('can change before the first count', async () => {
      await expect(
        items.update(uncountedId, { countMethod: CountMethod.LEVEL } as never),
      ).resolves.toMatchObject({ countMethod: CountMethod.LEVEL });
    });
  });
});
