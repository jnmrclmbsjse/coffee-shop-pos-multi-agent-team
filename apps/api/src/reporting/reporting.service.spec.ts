import { BadRequestException } from '@nestjs/common';
import { cents, ServiceType } from '@coffee-shop/shared';
import { OrderStatus, TradingDayStatus } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service';
import {
  assertValidRange,
  averageCents,
  deriveOrderHistoryPaymentMethod,
  deriveOrderHistoryStatus,
  formatCsvMoney,
  formatCsvText,
  ReportingService,
} from './reporting.service';

function createReportingService(prisma: PrismaService): ReportingService {
  return new ReportingService(
    prisma,
    undefined as never,
    undefined as never,
    undefined as never,
  );
}

describe('ReportingService', () => {
  function createPrisma() {
    return {
      tradingDay: {
        findUnique: jest.fn(),
      },
      stockCount: {
        findMany: jest.fn().mockResolvedValue([]),
      },
      sale: { findFirst: jest.fn().mockResolvedValue(null) },
      $queryRaw: jest.fn().mockResolvedValue([]),
      inventoryItem: { findFirst: jest.fn().mockResolvedValue(null) },
      $transaction: jest.fn(
        async (queries: Promise<unknown>[]) => Promise.all(queries),
      ),
    };
  }

  const closedDay = {
    id: '2012a72f-0eb2-4fd6-8b5f-c2df334343e0',
    businessDate: new Date('2026-07-20T00:00:00.000Z'),
    status: 'CLOSED',
    openingFloatCents: 10_000,
    cashSalesCents: 25_000n,
    onlineSalesCents: 12_500n,
    tipsCents: 1_200n,
    cashInCents: 2_000n,
    cashOutCents: 500n,
    cashExpensesCents: 3_000n,
    outstandingChangeCents: 800n,
    latestCountedCents: 32_700,
    orderCount: 3n,
    varianceReason: 'Short — change error',
    timesReopened: 1n,
  } as const;

  it('sums gross across every trading day row for the requested date', async () => {
    const prisma = createPrisma();
    prisma.$queryRaw.mockResolvedValue([
      closedDay,
      {
        ...closedDay,
        id: 'second-day',
        cashSalesCents: 2_500n,
        onlineSalesCents: 5_000n,
      },
    ]);
    const service = createReportingService(
      prisma as unknown as PrismaService,
    );

    await expect(
      service.getDailyGrossSales('2026-07-20'),
    ).resolves.toEqual({
      hasBusinessDay: true,
      grossSalesCents: 45_000,
    });
  });

  it('distinguishes a missing business day from a real zero gross', async () => {
    const prisma = createPrisma();
    const service = createReportingService(
      prisma as unknown as PrismaService,
    );
    prisma.$queryRaw.mockResolvedValueOnce([]).mockResolvedValueOnce([
      {
        ...closedDay,
        cashSalesCents: 0n,
        onlineSalesCents: 0n,
      },
    ]);

    await expect(
      service.getDailyGrossSales('2026-07-19'),
    ).resolves.toEqual({ hasBusinessDay: false, grossSalesCents: 0 });
    await expect(
      service.getDailyGrossSales('2026-07-20'),
    ).resolves.toEqual({ hasBusinessDay: true, grossSalesCents: 0 });
  });

  it('returns summed gross for closed business dates only', async () => {
    const prisma = createPrisma();
    prisma.$queryRaw.mockResolvedValue([
      closedDay,
      {
        ...closedDay,
        id: 'same-date-closed-day',
        cashSalesCents: 2_500n,
        onlineSalesCents: 5_000n,
      },
      {
        ...closedDay,
        id: 'open-day',
        businessDate: new Date('2026-07-21T00:00:00.000Z'),
        status: TradingDayStatus.OPEN,
        varianceReason: null,
        cashSalesCents: 99_999n,
        onlineSalesCents: 1n,
      },
    ]);
    const service = createReportingService(
      prisma as unknown as PrismaService,
    );

    await expect(
      service.getClosedDailyGross('2026-07-20', '2026-07-21'),
    ).resolves.toEqual([
      { businessDate: '2026-07-20', grossSalesCents: 45_000 },
    ]);
  });

  it('composes the selected day read model and passes through every restock row', async () => {
    const prisma = createPrisma();
    const day = {
      id: 'day-id',
      locationId: null,
      businessDate: new Date('2026-08-15T00:00:00.000Z'),
      dayType: 'NORMAL',
    };
    const tradingDayService = {
      findByBusinessDate: jest.fn().mockResolvedValue(day),
    };
    const packaging = {
      getReportForTradingDay: jest.fn().mockResolvedValue([
        {
          inventoryItemId: 'cup-id',
          itemName: '12 oz Cup',
          openingQty: 20,
          deliveriesQty: 5,
          wastageQty: 1,
          soldQty: 4,
          expectedQty: 20,
          actualQty: 18,
          varianceQty: -2,
        },
      ]),
    };
    const restock = {
      getStatusForDay: jest.fn().mockResolvedValue({
        businessDay: { businessDate: '2026-08-15' },
        hasCount: true,
        selectedPhase: 'close',
        selectedCountId: 'count-id',
        selectedCountRecordedAt: '2026-08-15T10:00:00.000Z',
        rows: [
          { inventoryItemId: 'low', status: 'LOW' },
          { inventoryItemId: 'enough', status: 'ENOUGH' },
        ],
      }),
    };
    const service = new ReportingService(
      prisma as unknown as PrismaService,
      tradingDayService as never,
      packaging as never,
      restock as never,
    );

    await expect(
      service.getDailyInventory('2026-08-15'),
    ).resolves.toMatchObject({
      businessDate: '2026-08-15',
      locationId: null,
      hasInventoryInformation: true,
      reconciliation: [{ soldQty: 4, varianceQty: -2 }],
      restock: {
        selectedPhase: 'close',
        // ENOUGH rows are NOT dropped here any more. The back office needs the
        // full stock picture available to its "Show all counted items" toggle,
        // and a row the server filters out can never be toggled back into view.
        rows: [
          { inventoryItemId: 'low', status: 'LOW' },
          { inventoryItemId: 'enough', status: 'ENOUGH' },
        ],
      },
    });
    expect(packaging.getReportForTradingDay).toHaveBeenCalledWith(day);
    expect(restock.getStatusForDay).toHaveBeenCalledWith(day);
  });

  it('returns every note for the day, oldest first, labelling corrections', async () => {
    const prisma = createPrisma();
    const day = {
      id: 'day-id',
      locationId: null,
      businessDate: new Date('2026-08-15T00:00:00.000Z'),
      dayType: 'NORMAL',
    };
    prisma.stockCount.findMany.mockResolvedValue([
      {
        id: 'open-count',
        phase: 'OPEN',
        notes: 'Chest freezer reading 4C.',
        submittedByNameSnapshot: 'Alex',
        recordedAt: new Date('2026-08-15T01:00:00.000Z'),
        correctsStockCountId: null,
        lines: [],
      },
      {
        id: 'close-count',
        phase: 'CLOSE',
        notes: 'Recount after the delivery.',
        submittedByNameSnapshot: 'Sam',
        recordedAt: new Date('2026-08-15T13:00:00.000Z'),
        correctsStockCountId: 'earlier-close',
        lines: [],
      },
    ]);
    const tradingDayService = {
      findByBusinessDate: jest.fn().mockResolvedValue(day),
    };
    const packaging = { getReportForTradingDay: jest.fn().mockResolvedValue([]) };
    const restock = {
      getStatusForDay: jest.fn().mockResolvedValue({
        businessDay: { businessDate: '2026-08-15' },
        hasCount: true,
        selectedPhase: 'close',
        selectedCountId: 'close-count',
        selectedCountRecordedAt: '2026-08-15T13:00:00.000Z',
        rows: [],
      }),
    };
    const service = new ReportingService(
      prisma as unknown as PrismaService,
      tradingDayService as never,
      packaging as never,
      restock as never,
    );

    const report = await service.getDailyInventory('2026-08-15');

    expect(report.countNotes).toEqual([
      {
        stockCountId: 'open-count',
        phase: 'open',
        notes: 'Chest freezer reading 4C.',
        submittedByNameSnapshot: 'Alex',
        recordedAt: '2026-08-15T01:00:00.000Z',
        isCorrection: false,
        itemNotes: [],
      },
      {
        stockCountId: 'close-count',
        phase: 'close',
        notes: 'Recount after the delivery.',
        submittedByNameSnapshot: 'Sam',
        recordedAt: '2026-08-15T13:00:00.000Z',
        isCorrection: true,
        itemNotes: [],
      },
    ]);
    // Scoped to the day AND the location, and only counts carrying a note of
    // either kind — session or item.
    expect(prisma.stockCount.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          businessDate: day.businessDate,
          locationId: null,
          OR: [
            { notes: { not: null } },
            { lines: { some: { notes: { not: null } } } },
          ],
        },
        orderBy: [{ recordedAt: 'asc' }, { id: 'asc' }],
      }),
    );
  });

  it('surfaces a count that carries only item notes and no session note', async () => {
    const prisma = createPrisma();
    const day = {
      id: 'day-id',
      locationId: null,
      businessDate: new Date('2026-08-17T00:00:00.000Z'),
      dayType: 'NORMAL',
    };
    prisma.stockCount.findMany.mockResolvedValue([
      {
        id: 'close-count',
        phase: 'CLOSE',
        notes: null,
        submittedByNameSnapshot: 'Sam',
        recordedAt: new Date('2026-08-17T13:00:00.000Z'),
        correctsStockCountId: null,
        lines: [
          {
            inventoryItemId: 'lids',
            notes: '3 lids cracked',
            inventoryItem: { name: '8 oz lids' },
          },
        ],
      },
    ]);
    const tradingDayService = {
      findByBusinessDate: jest.fn().mockResolvedValue(day),
    };
    const packaging = { getReportForTradingDay: jest.fn().mockResolvedValue([]) };
    const restock = {
      getStatusForDay: jest.fn().mockResolvedValue({
        businessDay: { businessDate: '2026-08-17' },
        hasCount: true,
        selectedPhase: 'close',
        selectedCountId: 'close-count',
        selectedCountRecordedAt: '2026-08-17T13:00:00.000Z',
        rows: [],
      }),
    };
    const service = new ReportingService(
      prisma as unknown as PrismaService,
      tradingDayService as never,
      packaging as never,
      restock as never,
    );

    const report = await service.getDailyInventory('2026-08-17');

    // A session note and item notes are independent. Requiring the former
    // would hide a count whose item notes are the whole point.
    expect(report.countNotes).toHaveLength(1);
    expect(report.countNotes[0]!.notes).toBeNull();
    expect(report.countNotes[0]!.itemNotes).toEqual([
      { inventoryItemId: 'lids', itemName: '8 oz lids', notes: '3 lids cracked' },
    ]);
    expect(report.hasInventoryInformation).toBe(true);

    // The query must match on EITHER kind of note.
    const where = prisma.stockCount.findMany.mock.calls[0][0].where;
    expect(where.OR).toEqual([
      { notes: { not: null } },
      { lines: { some: { notes: { not: null } } } },
    ]);
  });

  it('lists a carried-over item note once, under the count that wrote it', async () => {
    const prisma = createPrisma();
    const line = (inventoryItemId: string, notes: string) => ({
      inventoryItemId,
      notes,
      inventoryItem: { name: inventoryItemId },
    });
    const count = (
      id: string,
      lines: ReturnType<typeof line>[],
      earlier: ReturnType<typeof line>[] | null,
    ) => ({
      id,
      phase: 'OPEN',
      notes: null,
      submittedByNameSnapshot: id,
      recordedAt: new Date('2026-08-17T00:00:00.000Z'),
      correctsStockCountId: earlier && 'earlier',
      corrects: earlier && { lines: earlier },
      lines,
    });
    const cracked = line('cups', '2 cracked');
    prisma.stockCount.findMany.mockResolvedValue([
      count('first', [cracked], null),
      count('same notes', [cracked], [cracked]),
      count('new note', [line('cups', '3 cracked')], [cracked]),
    ]);
    const service = new ReportingService(
      prisma as unknown as PrismaService,
      {
        findByBusinessDate: jest.fn().mockResolvedValue({
          id: 'day-id',
          locationId: null,
          businessDate: new Date('2026-08-17T00:00:00.000Z'),
          dayType: 'NORMAL',
        }),
      } as never,
      { getReportForTradingDay: jest.fn().mockResolvedValue([]) } as never,
      {
        getStatusForDay: jest.fn().mockResolvedValue({
          businessDay: { businessDate: '2026-08-17' },
          hasCount: false,
          rows: [],
        }),
      } as never,
    );

    const { countNotes } = await service.getDailyInventory('2026-08-17');

    expect(
      countNotes.map((note) => [
        note.stockCountId,
        note.itemNotes.map(({ notes }) => notes),
      ]),
    ).toEqual([
      ['first', ['2 cracked']],
      ['new note', ['3 cracked']],
    ]);
  });

  it('treats a note as inventory information on an otherwise empty day', async () => {
    const prisma = createPrisma();
    const day = {
      id: 'day-id',
      locationId: null,
      businessDate: new Date('2026-08-16T00:00:00.000Z'),
      dayType: 'NORMAL',
    };
    prisma.stockCount.findMany.mockResolvedValue([
      {
        id: 'open-count',
        phase: 'OPEN',
        notes: 'Opened late, no stock moved yet.',
        submittedByNameSnapshot: 'Alex',
        recordedAt: new Date('2026-08-16T01:00:00.000Z'),
        correctsStockCountId: null,
        lines: [],
      },
    ]);
    const tradingDayService = {
      findByBusinessDate: jest.fn().mockResolvedValue(day),
    };
    // Nothing else to report: no counts for restock, no packaging movement.
    const packaging = { getReportForTradingDay: jest.fn().mockResolvedValue([]) };
    const restock = {
      getStatusForDay: jest.fn().mockResolvedValue({
        businessDay: { businessDate: '2026-08-16' },
        hasCount: false,
        selectedPhase: null,
        selectedCountId: null,
        selectedCountRecordedAt: null,
        rows: [],
      }),
    };
    const service = new ReportingService(
      prisma as unknown as PrismaService,
      tradingDayService as never,
      packaging as never,
      restock as never,
    );

    const report = await service.getDailyInventory('2026-08-16');

    // Without this the panel would be hidden behind hasInventoryInformation
    // and the note the barista deliberately left would never be read.
    expect(report.hasInventoryInformation).toBe(true);
    expect(report.countNotes).toHaveLength(1);
  });

  it.each([
    ['nothing was sold', null, false],
    ['only products without a cup were sold', { id: 'sale-id' }, true],
  ])('says when %s on a day without a count', async (_, sale, hasSales) => {
    const prisma = createPrisma();
    prisma.sale.findFirst.mockResolvedValue(sale);
    const service = new ReportingService(
      prisma as unknown as PrismaService,
      {
        findByBusinessDate: jest.fn().mockResolvedValue({
          id: 'day-id',
          locationId: null,
          businessDate: new Date('2026-08-16T00:00:00.000Z'),
        }),
      } as never,
      { getReportForTradingDay: jest.fn().mockResolvedValue([]) } as never,
      {
        getStatusForDay: jest.fn().mockResolvedValue({ hasCount: false, rows: [] }),
      } as never,
    );

    await expect(
      service.getDailyInventory('2026-08-16'),
    ).resolves.toMatchObject({ hasInventoryInformation: false, hasSales });
  });

  it('returns a safe empty report when the date has no trading day', async () => {
    const prisma = createPrisma();
    const tradingDayService = {
      findByBusinessDate: jest.fn().mockResolvedValue(null),
      toResponse: jest.fn().mockReturnValue({
        isOpen: false,
        businessDate: null,
      }),
    };
    const packaging = { getReportForTradingDay: jest.fn() };
    const restock = { getStatusForDay: jest.fn() };
    const service = new ReportingService(
      prisma as unknown as PrismaService,
      tradingDayService as never,
      packaging as never,
      restock as never,
    );

    await expect(
      service.getDailyInventory('2026-08-20'),
    ).resolves.toEqual({
      businessDate: '2026-08-20',
      locationId: null,
      hasInventoryInformation: false,
      reconciliation: [],
      countNotes: [],
      restock: {
        businessDay: { isOpen: false, businessDate: null },
        hasCount: false,
        selectedPhase: null,
        selectedCountId: null,
        selectedCountRecordedAt: null,
        rows: [],
      },
    });
    expect(packaging.getReportForTradingDay).not.toHaveBeenCalled();
    expect(restock.getStatusForDay).not.toHaveBeenCalled();
  });

  it('builds one range model with integer-cent totals and reconciliation', async () => {
    const prisma = createPrisma();
    prisma.$queryRaw
      .mockResolvedValueOnce([closedDay])
      .mockResolvedValueOnce([
        {
          productId: '2f631fdb-27e6-4010-b8d2-bfc7687d67e0',
          productName: 'Latte',
          quantitySold: 4n,
          cupsSold: 6n,
          revenueCents: 37_500n,
        },
      ]);
    const service = createReportingService(
      prisma as unknown as PrismaService,
    );

    await expect(
      service.getReport('2026-07-20', '2026-07-20'),
    ).resolves.toEqual({
      from: '2026-07-20',
      to: '2026-07-20',
      totals: {
        grossSalesCents: 37_500,
        cashSalesCents: 25_000,
        onlineSalesCents: 12_500,
        tipsCents: 1_200,
      },
      dailyReconciliation: [
        {
          tradingDayId: closedDay.id,
          date: '2026-07-20',
          status: 'closed',
          openingFloatCents: 10_000,
          cashSalesCents: 25_000,
          onlineSalesCents: 12_500,
          grossSalesCents: 37_500,
          tipsCents: 1_200,
          cashInCents: 2_000,
          cashOutCents: 500,
          cashExpensesCents: 3_000,
          outstandingChangeCents: 800,
          expectedCashCents: 35_500,
          actualCashCents: 32_700,
          varianceCents: -2_800,
          varianceReason: 'Short — change error',
          timesReopened: 1,
        },
      ],
      topProducts: [
        {
          productId: '2f631fdb-27e6-4010-b8d2-bfc7687d67e0',
          productName: 'Latte',
          quantitySold: 4,
          cupsSold: 6,
          revenueCents: 37_500,
        },
      ],
      shotChanges: null,
    });
  });

  it('keeps actual cash and variance null for an open day', async () => {
    const prisma = createPrisma();
    prisma.$queryRaw
      .mockResolvedValueOnce([
        {
          ...closedDay,
          status: 'OPEN',
          latestCountedCents: 32_700,
          orderCount: 0n,
          varianceReason: null,
          timesReopened: 0n,
        },
      ])
      .mockResolvedValueOnce([]);
    const service = createReportingService(
      prisma as unknown as PrismaService,
    );

    const report = await service.getReport(
      '2026-07-20',
      '2026-07-20',
    );

    expect(report.dailyReconciliation[0]).toEqual(
      expect.objectContaining({
        expectedCashCents: 35_500,
        actualCashCents: null,
        varianceCents: null,
        varianceReason: null,
      }),
    );
  });

  it('aggregates signed movement kinds in SQL', async () => {
    const prisma = createPrisma();
    prisma.$queryRaw
      .mockResolvedValueOnce([closedDay])
      .mockResolvedValueOnce([]);
    const service = createReportingService(
      prisma as unknown as PrismaService,
    );

    await service.getReport('2026-07-20', '2026-07-20');

    const dailyQuery = prisma.$queryRaw.mock.calls[0]?.[0] as {
      strings: string[];
    };
    const sql = dailyQuery.strings.join('?');
    expect(sql).toContain('FROM cash_movements AS movement');
    expect(sql).toContain("FILTER (WHERE kind = 'CASH_IN')");
    expect(sql).toContain("FILTER (WHERE kind = 'CASH_OUT')");
    expect(sql).toContain("FILTER (WHERE kind = 'EXPENSE')");
    expect(sql).toContain(
      'ORDER BY day.business_date DESC, day.opened_at DESC, day.id DESC',
    );
    expect(sql).not.toContain('ABS(');
    expect(sql).not.toContain('FROM cash_expenses');
  });

  it('excludes parked orders and their lines from sales reporting', async () => {
    const prisma = createPrisma();
    prisma.$queryRaw
      .mockResolvedValueOnce([closedDay])
      .mockResolvedValueOnce([]);
    const service = createReportingService(
      prisma as unknown as PrismaService,
    );

    await service.getReport('2026-07-20', '2026-07-20');

    const dailyQuery = prisma.$queryRaw.mock.calls[0]?.[0] as {
      strings: string[];
    };
    const productsQuery = prisma.$queryRaw.mock.calls[1]?.[0] as {
      strings: string[];
    };
    expect(dailyQuery.strings.join('?')).toContain(
      "sale.status = 'COMPLETED'",
    );
    expect(productsQuery.strings.join('?')).toContain(
      "sale.status = 'COMPLETED'",
    );
    expect(productsQuery.strings.join('?')).toContain(
      'variant.cup_inventory_item_id IS NULL',
    );
  });

  it('loads all-time product sales without a business-date range', async () => {
    const prisma = createPrisma();
    prisma.$queryRaw.mockResolvedValueOnce([
      {
        productId: '2f631fdb-27e6-4010-b8d2-bfc7687d67e0',
        productName: 'Latte',
        quantitySold: 4n,
        cupsSold: 6n,
        revenueCents: 37_500n,
      },
    ]);
    const service = createReportingService(
      prisma as unknown as PrismaService,
    );

    await expect(service.getAllTimeProductSales()).resolves.toEqual([
      {
        productId: '2f631fdb-27e6-4010-b8d2-bfc7687d67e0',
        productName: 'Latte',
        quantitySold: 4,
        cupsSold: 6,
        revenueCents: 37_500,
      },
    ]);

    const query = prisma.$queryRaw.mock.calls[0]?.[0] as {
      strings: string[];
    };
    const sql = query.strings.join('?');
    expect(sql).not.toContain('day.business_date BETWEEN');
    expect(sql).toContain("sale.status = 'COMPLETED'");
    expect(sql).toContain('variant.cup_inventory_item_id IS NULL');
    expect(sql).toContain('SUM(line.line_total_cents) DESC');
    expect(sql).toContain('product.name ASC');
    expect(sql).toContain('product.id ASC');
  });

  it('returns zero totals and empty collections for a range without days', async () => {
    const prisma = createPrisma();
    prisma.$queryRaw.mockResolvedValue([]);
    const service = createReportingService(
      prisma as unknown as PrismaService,
    );

    await expect(
      service.getReport('2026-07-01', '2026-07-02'),
    ).resolves.toEqual({
      from: '2026-07-01',
      to: '2026-07-02',
      totals: {
        grossSalesCents: 0,
        cashSalesCents: 0,
        onlineSalesCents: 0,
        tipsCents: 0,
      },
      dailyReconciliation: [],
      topProducts: [],
      shotChanges: null,
    });
  });

  it('uses the Manila 14-date window, returns an oldest-first trend, and includes an open-day summary', async () => {
    jest.useFakeTimers().setSystemTime(
      new Date('2026-07-25T17:00:00.000Z'),
    );
    const prisma = createPrisma();
    const newerDay = {
      ...closedDay,
      id: '91fa2485-a31b-47b9-a21a-1ec19c2d7f40',
      businessDate: new Date('2026-07-21T00:00:00.000Z'),
      cashSalesCents: 30_000n,
      onlineSalesCents: 15_000n,
    };
    prisma.$queryRaw
      .mockResolvedValueOnce([newerDay, closedDay])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        {
          id: closedDay.id,
          businessDate: closedDay.businessDate,
        },
      ])
      .mockResolvedValueOnce([closedDay]);
    const service = createReportingService(
      prisma as unknown as PrismaService,
    );

    const dashboard = await service.getDashboard();

    expect(dashboard.summary).toEqual({
      date: '2026-07-20',
      status: 'closed',
      orderCount: 3,
      grossSalesCents: 37_500,
      cashSalesCents: 25_000,
      onlineSalesCents: 12_500,
      averageOrderValueCents: 12_500,
      cashTipsCents: 1_200,
      timesReopened: 1,
    });
    expect(dashboard.salesTrend).toEqual([
      {
        date: '2026-07-20',
        cashSalesCents: 25_000,
        onlineSalesCents: 12_500,
      },
      {
        date: '2026-07-21',
        cashSalesCents: 30_000,
        onlineSalesCents: 15_000,
      },
    ]);
    const firstQuery = prisma.$queryRaw.mock.calls[0]![0] as {
      values: unknown[];
    };
    expect(firstQuery.values).toEqual([
      '2026-07-13',
      '2026-07-26',
    ]);
    jest.useRealTimers();
  });

  it('returns an absent dashboard summary when no trading day exists', async () => {
    const prisma = createPrisma();
    prisma.$queryRaw.mockResolvedValue([]);
    const service = createReportingService(
      prisma as unknown as PrismaService,
    );

    await expect(service.getDashboard()).resolves.toEqual(
      expect.objectContaining({ summary: null }),
    );
  });

  it('renders the exact CSV columns, nulls, zeroes, and negatives', () => {
    const service = createReportingService(
      createPrisma() as unknown as PrismaService,
    );

    const csv = service.toCsv({
      from: '2026-07-20',
      to: '2026-07-20',
      totals: {
        grossSalesCents: cents(0),
        cashSalesCents: cents(0),
        onlineSalesCents: cents(0),
        tipsCents: cents(0),
      },
      topProducts: [],
      dailyReconciliation: [
        {
          tradingDayId: closedDay.id,
          date: '2026-07-20',
          status: 'open',
          openingFloatCents: cents(10_000),
          cashSalesCents: cents(0),
          onlineSalesCents: cents(1),
          grossSalesCents: cents(-50),
          tipsCents: cents(105),
          cashInCents: cents(-25),
          cashOutCents: cents(250),
          cashExpensesCents: cents(10_000),
          outstandingChangeCents: cents(75),
          expectedCashCents: cents(-8_944),
          actualCashCents: null,
          varianceCents: null,
          varianceReason: null,
          timesReopened: 2,
        },
      ],
    });

    expect(csv).toBe(
      'Date,Status,Cash sales,Online sales,Gross,Tips,Cash added to drawer,Cash taken from drawer,Cash expenses,Outstanding change,Expected cash,Actual cash,Variance,Variance reason,Times reopened\r\n' +
        '2026-07-20,open,0.00,0.01,-0.50,1.05,-0.25,2.50,100.00,0.75,-89.44,,,,2\r\n',
    );
  });

  it.each([
    ['plain text', 'Gave wrong change', 'Gave wrong change'],
    ['a comma', 'Short, refund missed', '"Short, refund missed"'],
    ['a quote', 'Said "keep it"', '"Said ""keep it"""'],
    ['a line break', 'Line one\nLine two', '"Line one\nLine two"'],
    ['a leading formula sign', '=SUM(A1)', `"'=SUM(A1)"`],
    ['a leading minus', '-50 for ice', `"'-50 for ice"`],
  ])(
    'writes a variance reason with %s as one CSV field',
    (_case, reason, expected) => {
      const service = createReportingService(
        createPrisma() as unknown as PrismaService,
      );

      const csv = service.toCsv({
        from: '2026-07-20',
        to: '2026-07-20',
        totals: {
          grossSalesCents: cents(0),
          cashSalesCents: cents(0),
          onlineSalesCents: cents(0),
          tipsCents: cents(0),
        },
        topProducts: [],
        dailyReconciliation: [
          {
            tradingDayId: closedDay.id,
            date: '2026-07-20',
            status: 'closed',
            openingFloatCents: cents(0),
            cashSalesCents: cents(0),
            onlineSalesCents: cents(0),
            grossSalesCents: cents(0),
            tipsCents: cents(0),
            cashInCents: cents(0),
            cashOutCents: cents(0),
            cashExpensesCents: cents(0),
            outstandingChangeCents: cents(0),
            expectedCashCents: cents(0),
            actualCashCents: cents(-500),
            varianceCents: cents(-500),
            varianceReason: reason,
            timesReopened: 0,
          },
        ],
      });

      expect(csv.split('\r\n')[1]).toBe(
        `2026-07-20,closed,0.00,0.00,0.00,0.00,0.00,0.00,0.00,0.00,0.00,-5.00,-5.00,${expected},0`,
      );
    },
  );

  it('keeps CSV rows oldest-first when the report is newest-first', () => {
    const service = createReportingService(
      createPrisma() as unknown as PrismaService,
    );
    const baseDay = {
      status: 'closed' as const,
      openingFloatCents: cents(0),
      onlineSalesCents: cents(0),
      grossSalesCents: cents(0),
      tipsCents: cents(0),
      cashInCents: cents(0),
      cashOutCents: cents(0),
      cashExpensesCents: cents(0),
      outstandingChangeCents: cents(0),
      expectedCashCents: cents(0),
      actualCashCents: cents(0),
      varianceCents: cents(0),
      varianceReason: null,
      timesReopened: 0,
    };

    const csv = service.toCsv({
      from: '2026-07-20',
      to: '2026-07-22',
      totals: {
        grossSalesCents: cents(0),
        cashSalesCents: cents(0),
        onlineSalesCents: cents(0),
        tipsCents: cents(0),
      },
      topProducts: [],
      dailyReconciliation: [
        {
          ...baseDay,
          tradingDayId: 'newest',
          date: '2026-07-22',
          cashSalesCents: cents(300),
        },
        {
          ...baseDay,
          tradingDayId: 'middle',
          date: '2026-07-21',
          cashSalesCents: cents(200),
        },
        {
          ...baseDay,
          tradingDayId: 'oldest',
          date: '2026-07-20',
          cashSalesCents: cents(100),
        },
      ],
    });

    expect(csv.split('\r\n').slice(1, 4).map((row) => row.split(',')[0])).toEqual([
      '2026-07-20',
      '2026-07-21',
      '2026-07-22',
    ]);
  });

  it('reverses the trading-day tie-break for same-date CSV rows', () => {
    const service = createReportingService(
      createPrisma() as unknown as PrismaService,
    );
    const baseDay = {
      date: '2026-07-22',
      status: 'closed' as const,
      openingFloatCents: cents(0),
      onlineSalesCents: cents(0),
      grossSalesCents: cents(0),
      tipsCents: cents(0),
      cashInCents: cents(0),
      cashOutCents: cents(0),
      cashExpensesCents: cents(0),
      outstandingChangeCents: cents(0),
      expectedCashCents: cents(0),
      actualCashCents: cents(0),
      varianceCents: cents(0),
      varianceReason: null,
      timesReopened: 0,
    };

    const csv = service.toCsv({
      from: '2026-07-22',
      to: '2026-07-22',
      totals: {
        grossSalesCents: cents(0),
        cashSalesCents: cents(0),
        onlineSalesCents: cents(0),
        tipsCents: cents(0),
      },
      topProducts: [],
      dailyReconciliation: [
        {
          ...baseDay,
          tradingDayId: 'opened-later',
          cashSalesCents: cents(200),
        },
        {
          ...baseDay,
          tradingDayId: 'opened-earlier',
          cashSalesCents: cents(100),
        },
      ],
    });

    expect(csv.split('\r\n').slice(1, 3).map((row) => row.split(',')[2])).toEqual([
      '1.00',
      '2.00',
    ]);
  });
});

describe('expense report read model', () => {
  it('maps effective expenses, groups trimmed categories, and sorts totals', async () => {
    const prisma = {
      cashMovement: { count: jest.fn().mockResolvedValue(1) },
      $queryRaw: jest.fn().mockResolvedValue([
        {
          id: 'amendment',
          businessDate: new Date('2026-08-02T00:00:00.000Z'),
          dayStatus: TradingDayStatus.OPEN,
          recordedAt: new Date('2026-08-02T09:30:00.000Z'),
          category: 'Supplies',
          description: 'Corrected paper cups',
          amountCents: 12_500,
          recordedByName: 'Mika Reyes',
          amended: true,
        },
        {
          id: 'uncategorized',
          businessDate: new Date('2026-08-01T00:00:00.000Z'),
          dayStatus: TradingDayStatus.CLOSED,
          recordedAt: new Date('2026-08-01T10:00:00.000Z'),
          category: null,
          description: 'Courier fee',
          amountCents: 3_000,
          recordedByName: null,
          amended: false,
        },
        {
          id: 'supplies-second',
          businessDate: new Date('2026-08-01T00:00:00.000Z'),
          dayStatus: TradingDayStatus.CLOSED,
          recordedAt: new Date('2026-08-01T08:00:00.000Z'),
          category: 'Supplies',
          description: 'Napkins',
          amountCents: 2_500,
          recordedByName: 'Mika Reyes',
          amended: false,
        },
      ]),
    };
    const service = createReportingService(
      prisma as unknown as PrismaService,
    );

    await expect(
      service.getExpenseReport('2026-08-01', '2026-08-02'),
    ).resolves.toEqual({
      from: '2026-08-01',
      to: '2026-08-02',
      totalCents: 18_000,
      byCategory: [
        { category: 'Supplies', entryCount: 2, totalCents: 15_000 },
        { category: null, entryCount: 1, totalCents: 3_000 },
      ],
      items: [
        expect.objectContaining({
          id: 'amendment',
          businessDate: '2026-08-02',
          dayStatus: 'open',
          amountCents: 12_500,
          amended: true,
        }),
        expect.objectContaining({
          id: 'uncategorized',
          businessDate: '2026-08-01',
          dayStatus: 'closed',
          category: null,
        }),
        expect.objectContaining({ id: 'supplies-second' }),
      ],
      withoutCategoryCount: 1,
    });

    const query = prisma.$queryRaw.mock.calls[0]![0] as {
      strings: readonly string[];
      values: readonly unknown[];
    };
    const sql = query.strings.join('?');
    expect(sql).toContain('day.business_date BETWEEN ?::date AND ?::date');
    expect(query.values).toEqual(['2026-08-01', '2026-08-02']);
    expect(sql).toContain("movement.kind = 'EXPENSE'");
    expect(sql).toContain(
      'WHERE amendment.amends_cash_movement_id = movement.id',
    );
    expect(sql).toContain("NULLIF(BTRIM(movement.category), '')");
  });

  it('returns a zero total with no category rows when there are no expenses', async () => {
    const prisma = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      cashMovement: { count: jest.fn().mockResolvedValue(7) },
    };
    const service = createReportingService(
      prisma as unknown as PrismaService,
    );

    await expect(
      service.getExpenseReport('2026-08-01', '2026-08-01'),
    ).resolves.toEqual({
      from: '2026-08-01',
      to: '2026-08-01',
      totalCents: 0,
      byCategory: [],
      items: [],
      withoutCategoryCount: 7,
    });
  });

  it('validates the inclusive range before querying', async () => {
    const prisma = { $queryRaw: jest.fn() };
    const service = createReportingService(
      prisma as unknown as PrismaService,
    );

    await expect(
      service.getExpenseReport('2026-08-02', '2026-08-01'),
    ).rejects.toThrow('from must be on or before to');
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
  });
});

describe('order history read model', () => {
  function createPrisma() {
    return {
      tradingDay: {
        findUnique: jest.fn(),
      },
      $queryRaw: jest.fn(),
      $transaction: jest.fn(
        async (queries: Promise<unknown>[]) => Promise.all(queries),
      ),
    };
  }

  const baseOrder = {
    id: 'b70f5635-4c68-444e-b659-9c087d36268c',
    clientGeneratedId: '5dd5ac08-eb2b-43b8-ac52-50e61e58a83f',
    businessDay: new Date('2026-07-20T00:00:00.000Z'),
    dayOrderNumber: 4,
    storedStatus: OrderStatus.COMPLETED,
    customerName: 'Mina Santos',
    cashierNameSnapshot: 'Original Cashier Name',
    serviceType: 'DINE_IN',
    subtotalCents: 20_000,
    discountCents: 0,
    totalCents: 20_000,
    cashTipCents: 1_000,
    cashReceivedCents: 8_000,
    changeOwedCents: 0,
    changeSettledAt: null,
    completedAt: new Date('2026-07-20T06:00:00.000Z'),
    hasCorrection: false,
    voidReason: null,
    voidedAt: null,
    voidedByName: null,
    tipReturnedCents: null,
    changeReturnedCents: null,
    hasCash: true,
    hasOnline: true,
    cashPortionCents: 8_000n,
    onlinePortionCents: 12_000n,
  } as const;

  it('derives void status from a correcting row, never the stored status', () => {
    expect(
      deriveOrderHistoryStatus(OrderStatus.COMPLETED, true),
    ).toBe('Void');
    expect(
      deriveOrderHistoryStatus(OrderStatus.PARKED, false),
    ).toBe('Parked');
    expect(
      deriveOrderHistoryStatus(OrderStatus.COMPLETED, false),
    ).toBe('Completed');
  });

  it('keeps the change of an older void unknown on the owner page', async () => {
    const prisma = createPrisma();
    prisma.$queryRaw.mockResolvedValueOnce([
      {
        ...baseOrder,
        hasCorrection: true,
        voidReason: 'Charged twice',
        voidedAt: new Date('2026-07-20T07:00:00.000Z'),
        tipReturnedCents: 1_000,
        changeOwedCents: 3_000,
        changeSettledAt: new Date('2026-07-20T07:00:00.000Z'),
        changeReturnedCents: null,
        lines: [],
      },
    ]);
    const service = createReportingService(
      prisma as unknown as PrismaService,
    );
    await expect(service.getOrderHistoryDetail(baseOrder.id)).resolves.toMatchObject({
      status: 'Void',
      cashBack: {
        cashPaymentCents: 8_000,
        cashTipCents: 1_000,
        owedChangeCents: null,
        totalCents: null,
      },
    });
  });

  it('derives split, cash, online, and parked payment methods', () => {
    expect(deriveOrderHistoryPaymentMethod(true, true)).toBe('Split');
    expect(deriveOrderHistoryPaymentMethod(true, false)).toBe('Cash');
    expect(deriveOrderHistoryPaymentMethod(false, true)).toBe('Online');
    expect(deriveOrderHistoryPaymentMethod(false, false)).toBeNull();
  });

  it('keeps walk-in customer names null and maps stored list money', async () => {
    const prisma = createPrisma();
    prisma.$queryRaw
      .mockResolvedValueOnce([{ count: 1n }])
      .mockResolvedValueOnce([
        {
          ...baseOrder,
          customerName: null,
        },
      ]);
    const service = createReportingService(
      prisma as unknown as PrismaService,
    );

    await expect(service.getOrderHistory({})).resolves.toEqual({
      items: [
        {
          id: baseOrder.id,
          businessDay: '2026-07-20',
          dayOrderNumber: 4,
          customerName: null,
          serviceType: 'DINE_IN',
          status: 'Completed',
          paymentMethod: 'Split',
          totalCents: 20_000,
          tipCents: 1_000,
          changeOwedCents: 0,
          changeSettled: true,
          completedAt: '2026-07-20T06:00:00.000Z',
          voidedAt: null,
          voidedByName: null,
          removedUnpaid: false,
        },
      ],
      page: 1,
      pageSize: 10,
      totalItems: 1,
      totalPages: 1,
    });
  });

  it('pushes combined filters into both page and count SQL', async () => {
    const prisma = createPrisma();
    prisma.$queryRaw
      .mockResolvedValueOnce([{ count: 0n }])
      .mockResolvedValueOnce([]);
    const service = createReportingService(
      prisma as unknown as PrismaService,
    );

    await service.getOrderHistory({
      status: 'Void',
      paymentMethod: 'Split',
      serviceType: ServiceType.DINE_IN,
      search: 'mInA',
    });

    for (const call of prisma.$queryRaw.mock.calls) {
      const query = call[0] as {
        strings: readonly string[];
        values: readonly unknown[];
      };
      const sql = query.strings.join('?');
      expect(sql).toContain(
        'WHERE has_correction AND has_cash AND has_online AND service_type = ?::"ServiceType" AND customer_name ILIKE ?',
      );
      expect(query.values).toEqual(
        expect.arrayContaining(['DINE_IN', '%mInA%']),
      );
    }
  });

  it('returns correct page-boundary metadata and an empty result', async () => {
    const prisma = createPrisma();
    prisma.$queryRaw
      .mockResolvedValueOnce([{ count: 6n }])
      .mockResolvedValueOnce([baseOrder])
      .mockResolvedValueOnce([{ count: 0n }])
      .mockResolvedValueOnce([]);
    const service = createReportingService(
      prisma as unknown as PrismaService,
    );

    const lastPage = await service.getOrderHistory({
      page: 2,
      pageSize: 5,
    });
    expect(lastPage).toEqual(
      expect.objectContaining({
        page: 2,
        pageSize: 5,
        totalItems: 6,
        totalPages: 2,
      }),
    );
    expect(lastPage.items).toHaveLength(1);

    await expect(
      service.getOrderHistory({ page: 1, pageSize: 25 }),
    ).resolves.toEqual({
      items: [],
      page: 1,
      pageSize: 25,
      totalItems: 0,
      totalPages: 0,
    });
  });

  it('returns one detail read with stored split portions and line values', async () => {
    const prisma = createPrisma();
    prisma.$queryRaw.mockResolvedValueOnce([
      {
        ...baseOrder,
        cashReceivedCents: 7_500,
        lines: [
          {
            id: 'fdf3f40f-56e3-4b76-a70f-34670507a1f5',
            productName: 'Fixture Latte',
            size: 'Regular',
            quantity: 2,
            preferences: ['SWEETER', 'LESS_ICE'],
            shotChange: 0,
            servings: 1,
            preferenceNote: 'Extra hot',
            discountKind: 'PWD',
            discountCents: 5_000,
            lineTotalCents: 20_000,
          },
        ],
      },
    ]);
    const service = createReportingService(
      prisma as unknown as PrismaService,
    );

    const detail = await service.getOrderHistoryDetail(baseOrder.id);

    expect(detail).toEqual(
      expect.objectContaining({
        clientGeneratedId: baseOrder.clientGeneratedId,
        status: 'Completed',
        serviceType: 'DINE_IN',
        paymentMethod: 'Split',
        totalCents: 20_000,
        cashPortionCents: 8_000,
        onlinePortionCents: 12_000,
        cashReceivedCents: 7_500,
      }),
    );
    expect(
      detail.cashPortionCents! + detail.onlinePortionCents!,
    ).toBe(detail.totalCents);
    expect(detail.lines).toEqual([
      {
        id: 'fdf3f40f-56e3-4b76-a70f-34670507a1f5',
        productName: 'Fixture Latte',
        size: 'Regular',
        quantity: 2,
        preferences: ['SWEETER', 'LESS_ICE'],
        shotChange: 0,
        servings: 1,
        preferenceNote: 'Extra hot',
        discountKind: 'PWD',
        discountCents: 5_000,
        lineTotalCents: 20_000,
      },
    ]);
  });

  it('returns the correcting reason and stored completion for a void', async () => {
    const prisma = createPrisma();
    prisma.$queryRaw.mockResolvedValueOnce([
      {
        ...baseOrder,
        serviceType: 'TAKE_OUT',
        hasCorrection: true,
        voidReason: 'Duplicate order',
        lines: [],
      },
    ]);
    const service = createReportingService(
      prisma as unknown as PrismaService,
    );

    await expect(
      service.getOrderHistoryDetail(baseOrder.id),
    ).resolves.toEqual(
      expect.objectContaining({
        status: 'Void',
        serviceType: 'TAKE_OUT',
        completedAt: '2026-07-20T06:00:00.000Z',
        voidReason: 'Duplicate order',
      }),
    );
  });

  it('returns the complete staff card projection in one day-scoped query', async () => {
    const prisma = createPrisma();
    prisma.tradingDay.findUnique.mockResolvedValue({ id: 'day-id' });
    prisma.$queryRaw.mockResolvedValue([
      {
        ...baseOrder,
        customerName: null,
        cashierNameSnapshot: null,
        changeOwedCents: 3_000,
        changeSettledAt: new Date('2026-07-20T06:30:00.000Z'),
        lines: [
          {
            id: 'fdf3f40f-56e3-4b76-a70f-34670507a1f5',
            productName: 'Fixture Latte',
            size: 'Regular',
            quantity: 2,
            preferences: ['STRONGER'],
            shotChange: 0,
            servings: 1,
            preferenceNote: null,
            discountKind: 'SENIOR',
            discountCents: 5_000,
            lineTotalCents: 20_000,
          },
        ],
      },
    ]);
    const service = createReportingService(
      prisma as unknown as PrismaService,
    );

    await expect(
      service.getStaffOrderLedger('day-id', {}),
    ).resolves.toEqual({
      businessDayId: 'day-id',
      orders: [
        {
          id: baseOrder.id,
          clientGeneratedId: baseOrder.clientGeneratedId,
          dayOrderNumber: 4,
          customerName: null,
          serviceType: 'DINE_IN',
          cashierName: null,
          status: 'Completed',
          paymentMethod: 'Split',
          completedAt: '2026-07-20T06:00:00.000Z',
          totalCents: 20_000,
          lines: [
            {
              id: 'fdf3f40f-56e3-4b76-a70f-34670507a1f5',
              productName: 'Fixture Latte',
              size: 'Regular',
              quantity: 2,
              preferences: ['STRONGER'],
              shotChange: 0,
              servings: 1,
              preferenceNote: null,
              discountKind: 'SENIOR',
              discountCents: 5_000,
              lineTotalCents: 20_000,
            },
          ],
          cashPortionCents: 8_000,
          onlinePortionCents: 12_000,
          cashReceivedCents: 8_000,
          expectedChangeCents: 0,
          voidReason: null,
          voidedAt: null,
          voidedByName: null,
          removedUnpaid: false,
          changeOwedCents: 3_000,
          changeSettled: true,
          changeSettledAt: '2026-07-20T06:30:00.000Z',
          tipCents: 1_000,
          tipReturnedCents: null,
          cashBack: null,
        },
      ],
    });

    const sql = (
      prisma.$queryRaw.mock.calls[0]![0] as { strings: string[] }
    ).strings.join('?');
    expect(sql).toContain('sale.trading_day_id = ?::uuid');
    expect(sql).toContain(
      'ORDER BY history.day_order_number DESC, history.id ASC',
    );
  });

  it('rejects an unknown stored line preference', async () => {
    const prisma = createPrisma();
    prisma.$queryRaw.mockResolvedValueOnce([
      {
        ...baseOrder,
        lines: [
          {
            id: 'fdf3f40f-56e3-4b76-a70f-34670507a1f5',
            productName: 'Fixture Latte',
            size: 'Regular',
            quantity: 1,
            preferences: ['EXTRA_FOAM'],
            shotChange: 0,
            servings: 1,
            preferenceNote: null,
            discountKind: 'NONE',
            discountCents: 0,
            lineTotalCents: 10_000,
          },
        ],
      },
    ]);
    const service = createReportingService(
      prisma as unknown as PrismaService,
    );

    await expect(service.getOrderHistoryDetail(baseOrder.id)).rejects.toThrow(
      'Order history line has an invalid shape',
    );
  });

  it.each([
    {
      name: 'exact cash',
      row: {},
      expected: { cashReceivedCents: 8_000, expectedChangeCents: 0 },
    },
    {
      name: 'cash with change',
      row: { cashReceivedCents: 9_000 },
      expected: { cashReceivedCents: 9_000, expectedChangeCents: 1_000 },
    },
    {
      name: 'online only',
      row: {
        hasCash: false,
        hasOnline: true,
        cashReceivedCents: null,
      },
      expected: { cashReceivedCents: null, expectedChangeCents: null },
    },
    {
      name: 'split payment using only its cash portion',
      row: { cashReceivedCents: 10_000 },
      expected: { cashReceivedCents: 10_000, expectedChangeCents: 2_000 },
    },
    {
      name: 'parked order',
      row: {
        storedStatus: OrderStatus.PARKED,
        cashReceivedCents: 9_000,
      },
      expected: { cashReceivedCents: null, expectedChangeCents: null },
    },
    {
      name: 'cash payment without recorded cash received',
      row: { cashReceivedCents: null },
      expected: { cashReceivedCents: null, expectedChangeCents: null },
    },
    {
      name: 'legacy cash received without a cash payment portion',
      row: { hasCash: false, cashReceivedCents: 7_500 },
      expected: { cashReceivedCents: 7_500, expectedChangeCents: null },
    },
    {
      name: 'legacy under-received cash',
      row: { cashReceivedCents: 7_500 },
      expected: { cashReceivedCents: 7_500, expectedChangeCents: -500 },
    },
  ])(
    'maps $name without collapsing null or signed values',
    async ({ row, expected }) => {
      const prisma = createPrisma();
      prisma.tradingDay.findUnique.mockResolvedValue({ id: 'day-id' });
      prisma.$queryRaw.mockResolvedValue([
        { ...baseOrder, lines: [], ...row },
      ]);
      const service = createReportingService(
        prisma as unknown as PrismaService,
      );

      const ledger = await service.getStaffOrderLedger('day-id', {});

      expect(ledger.orders[0]).toEqual(expect.objectContaining(expected));
    },
  );

  it.each([
    [{ status: 'Completed' }, "stored_status = 'COMPLETED'"],
    [{ status: 'Parked' }, "stored_status = 'PARKED'"],
    [{ status: 'Void' }, 'WHERE has_correction'],
    [{ paymentMethod: 'Cash' }, 'has_cash AND NOT has_online'],
    [{ paymentMethod: 'Online' }, 'has_online AND NOT has_cash'],
    [{ paymentMethod: 'Split' }, 'has_cash AND has_online'],
  ] as const)('applies staff ledger filter %#', async (query, expectedSql) => {
    const prisma = createPrisma();
    prisma.tradingDay.findUnique.mockResolvedValue({ id: 'day-id' });
    prisma.$queryRaw.mockResolvedValue([]);
    const service = createReportingService(
      prisma as unknown as PrismaService,
    );

    await service.getStaffOrderLedger('day-id', query);

    const sql = (
      prisma.$queryRaw.mock.calls[0]![0] as { strings: string[] }
    ).strings.join('?');
    expect(sql).toContain(expectedSql);
  });

  it('matches only the exact Walk-in search to null customer names', async () => {
    const prisma = createPrisma();
    prisma.tradingDay.findUnique.mockResolvedValue({ id: 'day-id' });
    prisma.$queryRaw.mockResolvedValue([]);
    const service = createReportingService(
      prisma as unknown as PrismaService,
    );

    await service.getStaffOrderLedger('day-id', { search: 'Walk-in' });
    await service.getStaffOrderLedger('day-id', { search: 'walk' });

    const exactSql = (
      prisma.$queryRaw.mock.calls[0]![0] as { strings: string[] }
    ).strings.join('?');
    const partialSql = (
      prisma.$queryRaw.mock.calls[1]![0] as { strings: string[] }
    ).strings.join('?');
    expect(exactSql).toContain('OR customer_name IS NULL');
    expect(partialSql).not.toContain('customer_name IS NULL');
  });

  it('rejects an unknown business day before querying orders', async () => {
    const prisma = createPrisma();
    prisma.tradingDay.findUnique.mockResolvedValue(null);
    const service = createReportingService(
      prisma as unknown as PrismaService,
    );

    await expect(
      service.getStaffOrderLedger('unknown-day', {}),
    ).rejects.toThrow('Business day not found');
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
  });
});

describe('reporting value rules', () => {
  it('rounds AOV to nearest cent with exact half cents rounded up', () => {
    expect(averageCents(cents(100), 3)).toBe(33);
    expect(averageCents(cents(101), 2)).toBe(51);
    expect(averageCents(cents(-101), 2)).toBe(-50);
    expect(averageCents(cents(999), 0)).toBe(0);
  });

  it('formats cents without floating-point conversion', () => {
    expect(formatCsvMoney(cents(12_345_678))).toBe('123456.78');
    expect(formatCsvMoney(cents(-5))).toBe('-0.05');
  });

  it.each([
    [null, ''],
    ['', ''],
    ['Gave wrong change', 'Gave wrong change'],
    ['+1', `"'+1"`],
    ['@SUM(A1)', `"'@SUM(A1)"`],
    ['\tx', `"'\tx"`],
    ['\rx', `"'\rx"`],
    ['a\r\nb', '"a\r\nb"'],
    ['=HYPERLINK("x")', `"'=HYPERLINK(""x"")"`],
  ])('formats free text %j as the CSV field %j', (value, expected) => {
    expect(formatCsvText(value)).toBe(expected);
  });

  it('rejects malformed, impossible, and inverted ranges', () => {
    expect(() => assertValidRange('2026-02-30', '2026-03-01')).toThrow(
      BadRequestException,
    );
    expect(() => assertValidRange('07/20/2026', '2026-07-21')).toThrow(
      BadRequestException,
    );
    expect(() => assertValidRange('2026-07-21', '2026-07-20')).toThrow(
      new BadRequestException('from must be on or before to'),
    );
  });
});
