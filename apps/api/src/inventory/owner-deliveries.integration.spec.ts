import { randomUUID } from 'node:crypto';
import { MovementType, Role } from '@coffee-shop/shared';
import type { StockMovementHistoryEntry } from '@coffee-shop/shared';
import { CountMethod, DayType, TradingDayStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import type { TradingDayService } from '../trading-day/trading-day.service';
import type {
  CreateStockMovementDto,
  StockMovementHistoryQueryDto,
} from './inventory.dto';
import { PackagingReconciliationService } from './packaging-reconciliation.service';
import { StockMovementsController } from './stock-movements.controller';
import { StockMovementsService } from './stock-movements.service';

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = testDatabaseUrl ? describe : describe.skip;

describeWithDatabase('Deliveries by the owner against Postgres', () => {
  const locationId = randomUUID();
  const mayaId = randomUUID();
  const ownerId = randomUUID();
  const tillId = randomUUID();
  const categoryId = randomUUID();
  const cupId = randomUUID();
  const milkId = randomUUID();
  let prisma: PrismaService;
  let movements: StockMovementsService;
  let controller: StockMovementsController;
  let dayNumber = 0;

  const isoDay = (day: number) =>
    new Date(Date.UTC(2097, 0, day)).toISOString().slice(0, 10);
  const today = () => isoDay(dayNumber);

  const delivery = (overrides: Partial<CreateStockMovementDto> = {}) =>
    ({
      clientGeneratedId: randomUUID(),
      inventoryItemId: cupId,
      type: MovementType.DELIVERY,
      quantity: 200,
      ...overrides,
    }) as CreateStockMovementDto;

  const asOwner = { headers: {}, user: { id: ownerId, username: 'owner', role: Role.ADMIN } };
  const asTill = { headers: {}, user: { id: tillId, username: 'till', role: Role.STAFF } };
  const ownerSaves = (overrides: Partial<CreateStockMovementDto> = {}) =>
    controller.create(delivery({ seenDeliveryIds: [], ...overrides }), asOwner);
  const mayaSaves = (overrides: Partial<CreateStockMovementDto> = {}) =>
    controller.create(
      delivery({ recordedByStaffMemberId: mayaId, ...overrides }),
      asTill,
    );

  const history = (query: Partial<StockMovementHistoryQueryDto> = {}) =>
    controller.history({
      page: 1,
      from: today(),
      to: today(),
      ...query,
    });
  const brief = (entries: StockMovementHistoryEntry[]) =>
    entries.map(({ itemName, type, quantity, replaced }) => [
      itemName,
      type,
      quantity,
      replaced.map((entry) => entry.quantity),
    ]);

  const setDay = (status: TradingDayStatus, day = dayNumber) =>
    prisma.tradingDay.updateMany({
      where: { locationId, businessDate: new Date(isoDay(day)) },
      data: {
        status,
        closedAt: status === TradingDayStatus.CLOSED ? new Date() : null,
      },
    });
  const closeDay = () => setDay(TradingDayStatus.CLOSED);
  const openNextDay = async () => {
    await closeDay();
    dayNumber += 1;
    await prisma.tradingDay.create({
      data: {
        locationId,
        businessDate: new Date(today()),
        status: TradingDayStatus.OPEN,
        openedAt: new Date(),
        openingFloatCents: 0,
        openedByStaffMemberId: mayaId,
      },
    });
  };
  const savedToday = () =>
    prisma.stockMovement.count({
      where: { locationId, businessDate: new Date(today()) },
    });

  const findOpenDay = async () => {
    const day = await prisma.tradingDay.findFirst({
      where: { locationId, status: TradingDayStatus.OPEN },
    });
    return (
      day && {
        ...day,
        dayType: DayType.NORMAL,
        openedByStaffMember: { displayName: 'Maya' },
      }
    );
  };

  beforeAll(async () => {
    prisma = new PrismaService({
      datasources: { db: { url: testDatabaseUrl } },
    });
    await prisma.$connect();
    movements = new StockMovementsService(prisma, {
      findCurrentOpenDay: findOpenDay,
      toResponse: () => ({}),
    } as unknown as TradingDayService);
    controller = new StockMovementsController(movements);

    await prisma.location.create({
      data: { id: locationId, name: `Owner deliveries ${locationId}` },
    });
    await prisma.staffMember.create({
      data: { id: mayaId, locationId, displayName: 'Maya', isActive: true },
    });
    await prisma.user.createMany({
      data: [
        { id: ownerId, displayName: 'Bruno', role: Role.ADMIN },
        { id: tillId, displayName: 'Shop till', role: Role.STAFF },
      ].map((user) => ({
        ...user,
        username: `test-${user.id}`,
        passwordHash: 'not-a-hash',
      })),
    });
    await prisma.stockCategory.create({
      data: { id: categoryId, name: `Owner ${categoryId}`, sortWeight: 1 },
    });
    await prisma.inventoryItem.createMany({
      data: [
        { id: cupId, name: 'Cup', reconciled: true },
        { id: milkId, name: 'Milk', reconciled: false },
      ].map((item) => ({
        ...item,
        sku: `TEST-${item.id}`,
        categoryId,
        unit: 'pcs',
        countMethod: CountMethod.QUANTITY,
        critical: true,
      })),
    });
  });

  beforeEach(openNextDay);

  afterAll(async () => {
    await prisma.stockMovement.deleteMany({ where: { locationId } });
    await prisma.tradingDay.deleteMany({ where: { locationId } });
    await prisma.inventoryItem.deleteMany({ where: { categoryId } });
    await prisma.stockCategory.delete({ where: { id: categoryId } });
    await prisma.user.deleteMany({ where: { id: { in: [ownerId, tillId] } } });
    await prisma.staffMember.delete({ where: { id: mayaId } });
    await prisma.location.delete({ where: { id: locationId } });
    await prisma.$disconnect();
  });

  describe('who recorded it', () => {
    it('lists the owner and staff by name in the list that the POS shows', async () => {
      await mayaSaves({ inventoryItemId: milkId });
      await ownerSaves();

      const { movements: listed } = await controller.list();
      expect(
        listed.map((entry) => [entry.itemName, entry.recordedByNameSnapshot]),
      ).toEqual([
        ['Cup', 'Bruno'],
        ['Milk', 'Maya'],
      ]);
    });

    it('names the owner when the owner fixes an entry by staff', async () => {
      const saved = await mayaSaves({ quantity: 500 });
      const fixed = await controller.correct(
        saved.id,
        delivery({ quantity: 50 }),
        asOwner,
      );

      expect(fixed.recordedByNameSnapshot).toBe('Bruno');
      const [entry] = (await history()).entries;
      expect(entry?.replaced[0]?.recordedByNameSnapshot).toBe('Maya');
    });

    it('does not put the name of a shared till login on an entry', async () => {
      const saved = await mayaSaves({ recordedByStaffMemberId: null });

      expect(saved.recordedByNameSnapshot).toBeNull();
    });
  });

  it('changes the expected cups in the same way as a delivery from the POS', async () => {
    const deliveredCups = async () => {
      const day = (await findOpenDay())!;
      const rows = await new PackagingReconciliationService(
        prisma,
      ).getForTradingDay(day);
      return rows.find((row) => row.inventoryItemId === cupId)?.deliveriesQty;
    };
    await mayaSaves();
    expect(await deliveredCups()).toBe(200);
    await openNextDay();
    await ownerSaves();
    expect(await deliveredCups()).toBe(200);
  });

  it('refuses a delivery when no day is open', async () => {
    await closeDay();

    await expect(ownerSaves()).rejects.toMatchObject({
      status: 409,
      message: 'No business day is open',
    });
    expect(await savedToday()).toBe(0);
  });

  describe('the day that the person sees', () => {
    it('refuses an entry for another day than the open one, and saves nothing', async () => {
      const seen = today();
      await openNextDay();

      await expect(ownerSaves({ businessDate: seen })).rejects.toMatchObject({
        status: 409,
        response: {
          code: 'OTHER_DAY_OPEN',
          message: `The open day is now ${dayNumber} Jan 2097. Check that it is the right day before you save this entry.`,
          openBusinessDate: today(),
        },
      });
      expect(await savedToday()).toBe(0);
      await expect(
        ownerSaves({ businessDate: today() }),
      ).resolves.toMatchObject({ businessDate: today() });
    });

    it('writes September as Sep, like every other date on the screens', async () => {
      const moveDay = (businessDate: string) =>
        prisma.tradingDay.updateMany({
          where: { locationId, status: TradingDayStatus.OPEN },
          data: { businessDate: new Date(businessDate) },
        });
      await moveDay('2097-09-05');
      const refusal = await ownerSaves({ businessDate: today() }).catch(
        (error: unknown) => error,
      );
      await moveDay(today());

      expect(refusal).toMatchObject({
        message: expect.stringContaining('The open day is now 5 Sep 2097.'),
      });
    });

    it('returns a saved entry to a retry after the day changed', async () => {
      const seen = today();
      const input = delivery({ businessDate: seen, seenDeliveryIds: [] });
      const saved = await controller.create(input, asOwner);
      await openNextDay();

      await expect(controller.create(input, asOwner)).resolves.toMatchObject({
        id: saved.id,
        businessDate: seen,
      });
      expect(await savedToday()).toBe(0);
    });
  });

  it('reads an old amount above the limit, and corrects it down', async () => {
    const old = await prisma.stockMovement.create({
      data: {
        locationId,
        businessDate: new Date(today()),
        inventoryItemId: cupId,
        type: MovementType.DELIVERY,
        quantity: 2_000_000,
      },
    });
    await controller.correct(old.id, delivery({ quantity: 200 }), asOwner);

    expect(brief((await history()).entries)).toEqual([
      ['Cup', MovementType.DELIVERY, 200, [2_000_000]],
    ]);
  });

  it('waits for a day that is closing, and is then refused', async () => {
    let save: Promise<unknown> | undefined;
    await prisma.$transaction(async (closing) => {
      await closing.$queryRaw`SELECT "id" FROM "trading_days" WHERE "location_id" = ${locationId}::uuid AND "status" = 'OPEN' FOR UPDATE`;
      save = ownerSaves().catch((error: unknown) => error);
      await new Promise((resolve) => setTimeout(resolve, 300));
      await closing.tradingDay.updateMany({
        where: { locationId, status: TradingDayStatus.OPEN },
        data: { status: TradingDayStatus.CLOSED, closedAt: new Date() },
      });
    });

    expect(await save).toMatchObject({ status: 409 });
    expect(await savedToday()).toBe(0);
  });

  describe('a likely repeat', () => {
    it('answers with the delivery that is already there, and saves nothing', async () => {
      await mayaSaves();

      await expect(ownerSaves()).rejects.toMatchObject({
        status: 409,
        response: {
          reason: 'LIKELY_REPEAT',
          repeats: [
            { itemName: 'Cup', quantity: 200, recordedByNameSnapshot: 'Maya' },
          ],
        },
      });
      expect(await savedToday()).toBe(1);
    });

    it('saves after the owner has seen it, and asks again about a newer one', async () => {
      const first = await mayaSaves();
      const second = await mayaSaves({ quantity: 100 });

      await expect(
        ownerSaves({ seenDeliveryIds: [first.id] }),
      ).rejects.toMatchObject({ response: { reason: 'LIKELY_REPEAT' } });
      await ownerSaves({ seenDeliveryIds: [first.id, second.id] });
      expect(await savedToday()).toBe(3);
    });

    it('never treats a retry of the same save as a repeat', async () => {
      const input = delivery({ seenDeliveryIds: [] });
      const replies = await Promise.all([
        controller.create(input, asOwner),
        controller.create(input, asOwner),
      ]);
      const late = await controller.create(input, asOwner);

      expect(new Set([...replies, late].map(({ id }) => id)).size).toBe(1);
      expect(await savedToday()).toBe(1);
    });

    it('saves one of two that arrive together, and asks about the other', async () => {
      const replies = await Promise.allSettled([ownerSaves(), ownerSaves()]);

      expect(replies.map(({ status }) => status).sort()).toEqual([
        'fulfilled',
        'rejected',
      ]);
      expect(await savedToday()).toBe(1);
    });

    it('does not ask about wastage, another item, a cancelled entry or an earlier day', async () => {
      await mayaSaves();
      await openNextDay();
      await mayaSaves({ inventoryItemId: milkId });
      await mayaSaves({ type: MovementType.WASTAGE });
      const mistake = await mayaSaves();
      await controller.correct(mistake.id, delivery({ quantity: 0 }), asTill);

      await expect(ownerSaves()).resolves.toMatchObject({ quantity: 200 });
      await expect(
        ownerSaves({ type: MovementType.WASTAGE, quantity: 1 }),
      ).resolves.toMatchObject({ type: MovementType.WASTAGE });
    });

    it('does not ask a page that does not say what the person has seen', async () => {
      await mayaSaves();
      await mayaSaves();

      expect(await savedToday()).toBe(2);
    });
  });

  describe('the history', () => {
    it('finds a milk delivery after its day is closed', async () => {
      await mayaSaves({ inventoryItemId: milkId, quantity: 12 });
      const day = today();
      await openNextDay();

      const found = await history({
        from: day,
        to: day,
        inventoryItemId: milkId,
        type: MovementType.DELIVERY,
      });
      expect(found).toMatchObject({
        totalEntries: 1,
        entries: [
          { businessDate: day, quantity: 12, recordedByNameSnapshot: 'Maya' },
        ],
      });
    });

    it('filters by day, item and type, newest first', async () => {
      const firstDay = today();
      await mayaSaves({ quantity: 1 });
      await openNextDay();
      await mayaSaves({ inventoryItemId: milkId, quantity: 2 });
      await mayaSaves({ type: MovementType.WASTAGE, quantity: 3 });
      const amounts = async (query: Partial<StockMovementHistoryQueryDto>) =>
        (await history({ from: firstDay, ...query })).entries.map(
          ({ quantity }) => quantity,
        );

      expect(await amounts({})).toEqual([3, 2, 1]);
      expect(await amounts({ to: firstDay })).toEqual([1]);
      expect(await amounts({ from: today() })).toEqual([3, 2]);
      expect(await amounts({ inventoryItemId: cupId })).toEqual([3, 1]);
      expect(await amounts({ type: MovementType.WASTAGE })).toEqual([3]);
    });

    it('shows a corrected entry once, with the entries it replaced', async () => {
      const first = await mayaSaves({ quantity: 500 });
      const second = await controller.correct(
        first.id,
        delivery({ quantity: 5 }),
        asTill,
      );
      await controller.correct(second.id, delivery({ quantity: 50 }), asOwner);

      expect(brief((await history()).entries)).toEqual([
        ['Cup', MovementType.DELIVERY, 50, [5, 500]],
      ]);
    });

    it('finds an entry by the item it was first saved under', async () => {
      const wrongItem = await mayaSaves({ inventoryItemId: milkId });
      await controller.correct(wrongItem.id, delivery(), asOwner);

      const found = await history({ inventoryItemId: milkId });
      expect(brief(found.entries)).toEqual([
        ['Cup', MovementType.DELIVERY, 200, [200]],
      ]);
    });

    it('can be corrected only while its day is open, also when it opens again', async () => {
      const { id } = await mayaSaves();
      const canCorrect = async () =>
        (await history()).entries.map((entry) => entry.canCorrect);
      const fix = () =>
        controller.correct(id, delivery({ quantity: 150 }), asOwner);

      expect(await canCorrect()).toEqual([true]);
      await closeDay();
      expect(await canCorrect()).toEqual([false]);
      await expect(fix()).rejects.toMatchObject({ status: 409 });

      await setDay(TradingDayStatus.OPEN);
      expect(await canCorrect()).toEqual([true]);
      await expect(fix()).resolves.toMatchObject({ quantity: 150 });
    });

    it('gives 25 entries a page, and the last page for a page past the end', async () => {
      await prisma.stockMovement.createMany({
        data: Array.from({ length: 26 }, (_, index) => ({
          locationId,
          businessDate: new Date(today()),
          inventoryItemId: milkId,
          type: MovementType.DELIVERY,
          quantity: index + 1,
          recordedAt: new Date(Date.UTC(2097, 0, 1, 0, index)),
        })),
      });

      const first = await history();
      expect(first.entries).toHaveLength(25);
      expect(first).toMatchObject({ page: 1, totalEntries: 26, totalPages: 2 });
      const last = await history({ page: 9 });
      expect(last.page).toBe(2);
      expect(last.entries.map(({ quantity }) => quantity)).toEqual([1]);
    });
  });
});
