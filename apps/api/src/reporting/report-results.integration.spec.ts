import { randomUUID } from 'node:crypto';
import {
  CashMovementKind,
  CountMethod,
  DayType,
  OrderStatus,
  PaymentMethod,
  Prisma,
  SaleKind,
  ServiceType,
  StockCountPhase,
  TradingDayStatus,
} from '@prisma/client';
import { PackagingReconciliationService } from '../inventory/packaging-reconciliation.service';
import { RestockService } from '../inventory/restock.service';
import { PrismaService } from '../prisma/prisma.service';
import { TradingDayService } from '../trading-day/trading-day.service';
import { ReportingService } from './reporting.service';

// Many steps in a row, on a database that can be busy.
jest.setTimeout(60_000);

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = testDatabaseUrl ? describe : describe.skip;

/** One day too early for the dashboard, and its first day. */
const TOO_EARLY = '2095-04-27';
const FIRST_SHOWN = '2095-04-28';
const CLOSED = '2095-05-10';
const TODAY = '2095-05-11';
const LATER = '2095-05-20';

const PRICES = {
  Latte: 7_000,
  Cookie: 2_000,
  Americano: 10_000,
  One: 100,
  Two: 200,
  Three: 300,
  Four: 400,
};
type ProductName = keyof typeof PRICES;

interface SaleInput {
  customer?: string;
  lines: Partial<Record<ProductName, number>>;
  cash?: number;
  online?: number;
  status?: OrderStatus;
  tip?: number;
  corrects?: string;
}

/**
 * The reports over one small shop history, with every figure worked out by
 * hand. The days around the reported ones would change it if they leaked in.
 */
describeWithDatabase('Report results against Postgres', () => {
  const marker = `Results ${randomUUID().slice(0, 8)}`;
  const staffId = randomUUID();
  const categoryId = randomUUID();
  const stockCategoryId = randomUUID();
  const cupId = randomUUID();
  const productIds = Object.fromEntries(
    Object.keys(PRICES).map((name) => [name, randomUUID()]),
  ) as Record<ProductName, string>;
  const variantIds = Object.fromEntries(
    Object.keys(PRICES).map((name) => [name, randomUUID()]),
  ) as Record<ProductName, string>;
  const dayIds = new Map<string, string>();
  const numbers = new Map<string, number>();
  let prisma: PrismaService;
  let reports: ReportingService;

  beforeAll(async () => {
    prisma = new PrismaService({
      datasources: { db: { url: testDatabaseUrl } },
    });
    await prisma.$connect();
    const packaging = new PackagingReconciliationService(prisma);
    const days = new TradingDayService(prisma, packaging);
    reports = new ReportingService(
      prisma,
      days,
      packaging,
      new RestockService(prisma, days),
    );
    await prisma.staffMember.create({
      data: { id: staffId, displayName: 'Results Staff' },
    });
    await prisma.stockCategory.create({
      data: { id: stockCategoryId, name: marker, sortWeight: 999 },
    });
    await prisma.inventoryItem.create({
      data: {
        id: cupId,
        sku: `RESULTS-${cupId}`,
        name: 'Results Cup',
        categoryId: stockCategoryId,
        unit: 'piece',
        countMethod: CountMethod.QUANTITY,
        parLevels: {
          create: [
            { dayType: DayType.NORMAL, parQty: 10 },
            { dayType: DayType.PEAK, parQty: 30 },
          ],
        },
      },
    });
    await prisma.category.create({
      data: { id: categoryId, name: marker, sortWeight: 999 },
    });
    for (const name of Object.keys(PRICES) as ProductName[]) {
      await prisma.product.create({
        data: {
          id: productIds[name],
          sku: `RESULTS-${productIds[name]}`,
          name: `${marker} ${name}`,
          categoryId,
          variants: {
            create: {
              id: variantIds[name],
              name: 'Regular',
              priceCents: PRICES[name],
              sortWeight: 1,
              cupInventoryItemId: name === 'Latte' ? cupId : null,
            },
          },
        },
      });
    }

    await addDay(TOO_EARLY);
    await addSale(TOO_EARLY, { lines: { Cookie: 500 }, cash: 1_000_000 });
    await addMovement(TOO_EARLY, 'EXPENSE', 9_999, 'Rent');
    await addDay(FIRST_SHOWN);
    await addSale(FIRST_SHOWN, {
      lines: { One: 1, Two: 1, Three: 1, Four: 1 },
      online: 1_000,
    });
    await addDay(LATER);
    await addSale(LATER, {
      customer: 'Next',
      lines: { Cookie: 1 },
      online: 2_000,
    });
    await addMovement(LATER, 'EXPENSE', 8_888, 'Rent');

    await addDay(CLOSED);
    await addSale(CLOSED, {
      customer: 'Ana',
      lines: { Latte: 2, Cookie: 3 },
      cash: 20_000,
      tip: 700,
    });
    await addSale(CLOSED, { customer: 'Ben', lines: { Latte: 1 }, online: 7_000 });
    await addSale(CLOSED, {
      customer: 'Split',
      lines: { Latte: 2 },
      cash: 5_000,
      online: 9_000,
    });
    await addSale(CLOSED, {
      customer: 'Parked',
      lines: { Latte: 10 },
      status: OrderStatus.PARKED,
    });
    const voided = await addSale(CLOSED, {
      customer: 'Voided',
      lines: { Latte: 1 },
      cash: 7_000,
    });
    await addSale(CLOSED, {
      customer: 'Voided',
      lines: { Latte: -1 },
      cash: -7_000,
      corrects: voided,
    });
    await addMovement(CLOSED, 'CASH_IN', 3_000);
    await addMovement(CLOSED, 'CASH_OUT', 1_100);
    await addMovement(CLOSED, 'EXPENSE', 450, 'Ice');
    const wrong = await addMovement(CLOSED, 'EXPENSE', 800, 'Ice');
    await addMovement(CLOSED, 'EXPENSE', 600, 'Supplies', wrong);
    await prisma.cashCount.createMany({
      data: [
        { countedCents: 31_000, countedAt: new Date(`${CLOSED}T12:00:00Z`) },
        { countedCents: 1_000, countedAt: new Date(`${CLOSED}T09:00:00Z`) },
      ].map((count) => ({
        ...count,
        tradingDayId: dayIds.get(CLOSED)!,
        countedByStaffMemberId: staffId,
      })),
    });

    await addDay(TODAY, DayType.PEAK, TradingDayStatus.OPEN);
    await addSale(TODAY, { lines: { Cookie: 2 }, cash: 4_000 });
    await addSale(TODAY, { lines: { Americano: 1 }, cash: 10_000 });
    await addSale(TODAY, {
      lines: { Americano: 9 },
      status: OrderStatus.PARKED,
    });
    await addMovement(TODAY, 'EXPENSE', 200, '  Supplies ');

    for (const date of [CLOSED, TODAY]) {
      await prisma.stockCount.create({
        data: {
          businessDate: new Date(`${date}T00:00:00.000Z`),
          phase: StockCountPhase.CLOSE,
          submittedByStaffMemberId: staffId,
          submittedByNameSnapshot: 'Results Staff',
          lines: { create: { inventoryItemId: cupId, quantity: 15 } },
        },
      });
    }
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  afterAll(async () => {
    if (!prisma) return;
    const mine = { tradingDayId: { in: [...dayIds.values()] } };
    await prisma.stockCountLine.deleteMany({
      where: { inventoryItemId: cupId },
    });
    await prisma.stockCount.deleteMany({
      where: { submittedByStaffMemberId: staffId },
    });
    await prisma.salePayment.deleteMany({ where: { sale: mine } });
    await prisma.saleLine.deleteMany({ where: { sale: mine } });
    await prisma.sale.deleteMany({
      where: { ...mine, correctsSaleId: { not: null } },
    });
    await prisma.sale.deleteMany({ where: mine });
    await prisma.cashCount.deleteMany({ where: mine });
    await prisma.cashMovement.deleteMany({
      where: { ...mine, amendsCashMovementId: { not: null } },
    });
    await prisma.cashMovement.deleteMany({ where: mine });
    await prisma.tradingDay.deleteMany({
      where: { openedByStaffMemberId: staffId },
    });
    const products = { in: Object.values(productIds) };
    await prisma.productVariant.deleteMany({ where: { productId: products } });
    await prisma.product.deleteMany({ where: { id: products } });
    await prisma.category.deleteMany({ where: { id: categoryId } });
    await prisma.inventoryItem.deleteMany({ where: { id: cupId } });
    await prisma.stockCategory.deleteMany({ where: { id: stockCategoryId } });
    await prisma.staffMember.deleteMany({ where: { id: staffId } });
    await prisma.$disconnect();
  });

  async function addDay(
    date: string,
    dayType: DayType = DayType.NORMAL,
    status: TradingDayStatus = TradingDayStatus.CLOSED,
  ): Promise<void> {
    const closed = status === TradingDayStatus.CLOSED;
    const day = await prisma.tradingDay.create({
      data: {
        businessDate: new Date(`${date}T00:00:00.000Z`),
        status,
        dayType,
        openedAt: new Date(`${date}T01:00:00.000Z`),
        closedAt: closed ? new Date(`${date}T13:00:00.000Z`) : null,
        openingFloatCents: 5_000,
        openedByStaffMemberId: staffId,
      },
    });
    dayIds.set(date, day.id);
  }

  async function addSale(date: string, input: SaleInput): Promise<string> {
    const number = (numbers.get(date) ?? 0) + 1;
    numbers.set(date, number);
    const lines = Object.entries(input.lines) as [ProductName, number][];
    const total = lines.reduce(
      (sum, [name, quantity]) => sum + PRICES[name] * quantity,
      0,
    );
    const status = input.status ?? OrderStatus.COMPLETED;
    const payments = [
      { method: PaymentMethod.CASH, amountCents: input.cash },
      { method: PaymentMethod.ONLINE, amountCents: input.online },
    ].filter(
      (payment): payment is Prisma.SalePaymentCreateManySaleInput =>
        payment.amountCents !== undefined,
    );
    const sale = await prisma.sale.create({
      data: {
        clientGeneratedId: randomUUID(),
        tradingDayId: dayIds.get(date)!,
        kind: input.corrects ? SaleKind.VOID : SaleKind.PURCHASE,
        correctsSaleId: input.corrects,
        voidReason: input.corrects ? 'Wrong drink' : null,
        dayOrderNumber: number,
        status,
        customerName: input.customer ? `${marker} ${input.customer}` : null,
        serviceType: ServiceType.DINE_IN,
        subtotalCents: total,
        taxCents: 0,
        totalCents: total,
        cashTipCents: input.tip ?? 0,
        completedAt:
          status === OrderStatus.COMPLETED && !input.corrects
            ? new Date(`${date}T0${number}:00:00.000Z`)
            : null,
        payments: { createMany: { data: payments } },
        lines: {
          create: lines.map(([name, quantity]) => ({
            productVariantId: variantIds[name],
            quantity,
            unitPriceCents: PRICES[name],
            lineGrossCents: PRICES[name] * quantity,
            discountKind: 'NONE' as const,
            freeUpsizeEligible: false,
            lineTotalCents: PRICES[name] * quantity,
            productNameSnapshot: name,
            variantNameSnapshot: 'Regular',
          })),
        },
      },
    });
    return sale.id;
  }

  let movements = 0;
  async function addMovement(
    date: string,
    kind: CashMovementKind,
    amountCents: number,
    category: string | null = null,
    amendsCashMovementId: string | null = null,
  ): Promise<string> {
    movements += 1;
    const { id } = await prisma.cashMovement.create({
      data: {
        tradingDayId: dayIds.get(date)!,
        kind,
        amountCents,
        category,
        description: 'Results',
        amendsCashMovementId,
        recordedAt: new Date(Date.parse(`${date}T02:00:00Z`) + movements * 1_000),
      },
    });
    return id;
  }

  /** Product, pieces, cups and revenue of the products of this test. */
  const products = (
    rows: Awaited<ReturnType<ReportingService['getAllTimeProductSales']>>,
  ) =>
    rows
      .filter(({ productName }) => productName.startsWith(marker))
      .map((row) => [
        row.productName.slice(marker.length + 1),
        row.quantitySold,
        row.cupsSold,
        row.revenueCents,
      ]);

  it('adds up money, movements and the last cash count of each day in the range', async () => {
    const report = await reports.getReport(CLOSED, TODAY);

    expect(report.totals).toEqual({
      cashSalesCents: 39_000,
      onlineSalesCents: 16_000,
      grossSalesCents: 55_000,
      tipsCents: 700,
    });
    expect(report.dailyReconciliation).toEqual([
      expect.objectContaining({
        tradingDayId: dayIds.get(TODAY),
        date: TODAY,
        status: 'open',
        openingFloatCents: 5_000,
        cashSalesCents: 14_000,
        onlineSalesCents: 0,
        grossSalesCents: 14_000,
        tipsCents: 0,
        cashInCents: 0,
        cashOutCents: 0,
        cashExpensesCents: 200,
        outstandingChangeCents: 0,
        expectedCashCents: 18_800,
        actualCashCents: null,
        varianceCents: null,
        varianceReason: null,
      }),
      expect.objectContaining({
        tradingDayId: dayIds.get(CLOSED),
        date: CLOSED,
        status: 'closed',
        openingFloatCents: 5_000,
        cashSalesCents: 25_000,
        onlineSalesCents: 16_000,
        grossSalesCents: 41_000,
        tipsCents: 700,
        cashInCents: 3_000,
        cashOutCents: 1_100,
        cashExpensesCents: 1_050,
        outstandingChangeCents: 0,
        expectedCashCents: 31_550,
        actualCashCents: 31_000,
        varianceCents: -550,
        varianceReason: null,
      }),
    ]);
  });

  it('ranks the products sold in the range, without parked and voided orders', async () => {
    const { topProducts } = await reports.getReport(CLOSED, TODAY);
    // Equal revenue goes by name. Only the latte uses a cup.
    expect(products(topProducts)).toEqual([
      ['Latte', 5, 5, 35_000],
      ['Americano', 1, 0, 10_000],
      ['Cookie', 5, 0, 10_000],
    ]);
  });

  it('counts products of every day in the all-time list', async () => {
    const rows = products(await reports.getAllTimeProductSales());
    expect(rows.slice(0, 3)).toEqual([
      ['Cookie', 506, 0, 1_012_000],
      ['Latte', 5, 5, 35_000],
      ['Americano', 1, 0, 10_000],
    ]);
    expect(rows).toHaveLength(7);
  });

  it('gives gross sales by day, and by closed day only', async () => {
    expect(await reports.getDailyGrossSales(TODAY)).toEqual({
      hasBusinessDay: true,
      grossSalesCents: 14_000,
    });
    expect(await reports.getClosedDailyGross(CLOSED, TODAY)).toEqual([
      { businessDate: CLOSED, grossSalesCents: 41_000 },
    ]);
  });

  it('shows the open day and the last 14 days on the dashboard', async () => {
    jest.useFakeTimers({
      now: new Date(`${TODAY}T03:00:00.000Z`),
      doNotFake: [
        'nextTick',
        'queueMicrotask',
        'setImmediate',
        'setInterval',
        'setTimeout',
      ],
    });
    const dashboard = await reports.getDashboard();

    expect(dashboard.summary).toEqual(
      expect.objectContaining({
        date: TODAY,
        status: 'open',
        orderCount: 2,
        grossSalesCents: 14_000,
        cashSalesCents: 14_000,
        onlineSalesCents: 0,
        averageOrderValueCents: 7_000,
        cashTipsCents: 0,
      }),
    );
    expect(dashboard.salesTrend).toEqual([
      { date: FIRST_SHOWN, cashSalesCents: 0, onlineSalesCents: 1_000 },
      { date: CLOSED, cashSalesCents: 25_000, onlineSalesCents: 16_000 },
      { date: TODAY, cashSalesCents: 14_000, onlineSalesCents: 0 },
    ]);
    expect(products(dashboard.topProducts).map(([name]) => name)).toEqual([
      'Latte',
      'Americano',
      'Cookie',
      'Four',
      'Three',
    ]);
  });

  it('shows the newest day on the dashboard when no day is open', async () => {
    const where = { id: dayIds.get(TODAY)! };
    await prisma.tradingDay.update({
      where,
      data: { status: TradingDayStatus.CLOSED },
    });
    try {
      expect((await reports.getDashboard()).summary).toEqual(
        expect.objectContaining({
          date: LATER,
          status: 'closed',
          grossSalesCents: 2_000,
        }),
      );
    } finally {
      await prisma.tradingDay.update({
        where,
        data: { status: TradingDayStatus.OPEN },
      });
    }
  });

  it('lists each expense of the range once, newest first, by category', async () => {
    const report = await reports.getExpenseReport(CLOSED, TODAY);

    expect(
      report.items.map((item) => [
        item.businessDate,
        item.category,
        item.amountCents,
        item.amended,
      ]),
    ).toEqual([
      [TODAY, 'Supplies', 200, false],
      [CLOSED, 'Supplies', 600, true],
      [CLOSED, 'Ice', 450, false],
    ]);
    expect(report.byCategory).toEqual([
      { category: 'Supplies', entryCount: 2, totalCents: 800 },
      { category: 'Ice', entryCount: 1, totalCents: 450 },
    ]);
    expect(report.totalCents).toBe(1_250);
  });

  describe('order history', () => {
    const names = async (
      query: Parameters<ReportingService['getOrderHistory']>[0],
    ) =>
      (await reports.getOrderHistory({ search: marker, ...query })).items.map(
        ({ customerName }) => customerName!.slice(marker.length + 1),
      );

    it.each([
      [{ status: 'Completed' }, ['Next', 'Split', 'Ben', 'Ana']],
      [{ status: 'Parked' }, ['Parked']],
      [{ status: 'Void' }, ['Voided']],
      [{ paymentMethod: 'Cash' }, ['Voided', 'Ana']],
      [{ paymentMethod: 'Online' }, ['Next', 'Ben']],
      [{ paymentMethod: 'Split' }, ['Split']],
      [{ status: 'Completed', paymentMethod: 'Cash' }, ['Ana']],
      [{}, ['Next', 'Voided', 'Parked', 'Split', 'Ben', 'Ana']],
    ] as const)('shows for %j: %j', async (query, expected) => {
      expect(await names(query)).toEqual(expected);
    });

    it.each([
      ['total', 'asc', ['Next', 'Voided', 'Ben', 'Split', 'Ana', 'Parked']],
      ['status', 'asc', ['Parked', 'Next', 'Split', 'Ben', 'Ana', 'Voided']],
      ['completedAt', 'asc', ['Ana', 'Ben', 'Split', 'Voided', 'Next', 'Parked']],
      ['completedAt', 'desc', ['Next', 'Voided', 'Split', 'Ben', 'Ana', 'Parked']],
      ['orderNumber', 'asc', ['Ana', 'Ben', 'Split', 'Parked', 'Voided', 'Next']],
    ] as const)('sorts by %s, %s', async (sort, direction, expected) => {
      expect(await names({ sort, direction })).toEqual(expected);
    });

    it('continues on the next page and counts every match', async () => {
      const page = await reports.getOrderHistory({
        search: marker,
        page: 2,
        pageSize: 5,
      });
      expect(page).toEqual(
        expect.objectContaining({ totalItems: 6, totalPages: 2 }),
      );
      expect(page.items.map(({ customerName }) => customerName)).toEqual([
        `${marker} Ana`,
      ]);
    });

    it('splits a payment into its cash and online part', async () => {
      const [split, voided] = await Promise.all(
        (['Split', 'Voided'] as const).map(async (name) => {
          const { items } = await reports.getOrderHistory({
            search: `${marker} ${name}`,
          });
          return reports.getOrderHistoryDetail(items[0]!.id);
        }),
      );
      expect(split).toEqual(
        expect.objectContaining({
          cashPortionCents: 5_000,
          onlinePortionCents: 9_000,
          totalCents: 14_000,
          voidReason: null,
        }),
      );
      expect(voided).toEqual(
        expect.objectContaining({
          status: 'Void',
          voidReason: 'Wrong drink',
          totalCents: 7_000,
        }),
      );
    });
  });

  it.each([
    ['a normal day', CLOSED, 10, 'ENOUGH'],
    ['a peak day', TODAY, 30, 'BELOW_PAR'],
  ])(
    'compares the same count with the target of %s',
    async (_day, date, par, status) => {
      const { restock } = await reports.getDailyInventory(date);
      expect(restock.rows).toEqual([
        expect.objectContaining({
          inventoryItemId: cupId,
          quantity: 15,
          par,
          status,
        }),
      ]);
    },
  );
});
