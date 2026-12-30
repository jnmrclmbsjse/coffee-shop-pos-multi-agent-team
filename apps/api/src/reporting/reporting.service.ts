import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  addMoney,
  calculateCashReconciliation,
  calculateVoidCashBack,
  cents,
  LineDiscountKind as SharedLineDiscountKind,
  LinePreference as SharedLinePreference,
  ServiceType as SharedServiceType,
} from '@coffee-shop/shared';
import type {
  DailyInventoryCountNote,
  DailyInventoryItemNote,
  DailyInventoryReport,
  DailyReconciliationWithReopenings,
  ExpenseCategoryTotal,
  ExpenseReport,
  ExpenseReportItem,
  LinePreference,
  MoneyCents,
  OrderHistoryDetailWithVoid,
  OrderHistoryLine,
  OrderHistoryListWithVoids,
  OrderHistoryListItemWithVoid,
  OrderHistoryListQuery,
  OrderHistoryPaymentMethod,
  OrderHistoryStatus,
  ProductSales,
  ReportingDashboardWithReopenings,
  SalesRangeReportWithReopenings,
  ShotChangeSales,
  StaffOrderLedgerWithVoids,
  StaffOrderLedgerOrderWithVoid,
  OrderVoidRecord,
  StaffOrderLedgerQuery,
  VoidCashBack,
} from '@coffee-shop/shared';
import {
  CashMovementPurpose,
  OrderStatus as StoredOrderStatus,
  Prisma,
  SaleKind,
  ServiceType,
  StockCountPhase as PrismaStockCountPhase,
  TradingDayStatus,
} from '@prisma/client';
import { WITHOUT_CATEGORY } from '../expenses/old-expenses.service';
import { PrismaService } from '../prisma/prisma.service';
import { PackagingReconciliationService } from '../inventory/packaging-reconciliation.service';
import { RestockService } from '../inventory/restock.service';
import { HAS_SHOT_AMOUNT } from '../recipes/has-shot-amount';
import { shiftIsoDate, shopDate } from '../trading-day/shop-date';
import { TradingDayService } from '../trading-day/trading-day.service';

export { shopDate };

type DatabaseInteger = bigint | number;

export interface ClosedGcashDay {
  businessDate: string;
  grossSalesCents: MoneyCents;
  onlineSalesCents: MoneyCents;
  receivedCents: MoneyCents;
  sentCents: MoneyCents;
}

interface DailyAggregateRow {
  id: string;
  businessDate: Date;
  status: TradingDayStatus;
  openingFloatCents: number;
  cashSalesCents: DatabaseInteger;
  onlineSalesCents: DatabaseInteger;
  tipsCents: DatabaseInteger;
  cashInCents: DatabaseInteger;
  cashOutCents: DatabaseInteger;
  cashExpensesCents: DatabaseInteger;
  outstandingChangeCents: DatabaseInteger;
  latestCountedCents: number | null;
  orderCount: DatabaseInteger;
  varianceReason: string | null;
  timesReopened: DatabaseInteger;
}

interface ProductAggregateRow {
  productId: string;
  productName: string;
  quantitySold: DatabaseInteger;
  cupsSold: DatabaseInteger;
  revenueCents: DatabaseInteger;
}

type ShotChangeRow = {
  [Key in keyof ShotChangeSales]: ShotChangeSales[Key] extends number
    ? DatabaseInteger
    : string;
};

interface SummaryDayRow {
  id: string;
  businessDate: Date;
}

interface ExpenseReportRow {
  id: string;
  businessDate: Date;
  dayStatus: TradingDayStatus;
  recordedAt: Date;
  category: string | null;
  description: string;
  amountCents: number;
  salaryStaffName: string | null;
  recordedByName: string | null;
  amended: boolean;
}

interface DailyReadModel extends DailyReconciliationWithReopenings {
  id: string;
  storedStatus: TradingDayStatus;
  orderCount: number;
}

interface OrderHistoryBaseRow {
  id: string;
  clientGeneratedId: string;
  businessDay: Date;
  dayOrderNumber: number;
  storedStatus: StoredOrderStatus;
  customerName: string | null;
  serviceType: ServiceType;
  subtotalCents: number;
  discountCents: number;
  totalCents: number;
  cashTipCents: number;
  cashReceivedCents: number | null;
  changeOwedCents: number;
  changeSettledAt: Date | null;
  completedAt: Date | null;
  hasCorrection: boolean;
  voidReason: string | null;
  voidedAt: Date | null;
  voidedByName: string | null;
  hasCash: boolean;
  hasOnline: boolean;
}

interface OrderHistoryDetailRow extends OrderHistoryBaseRow {
  tipReturnedCents: number | null;
  changeReturnedCents: number | null;
  cashierNameSnapshot: string | null;
  cashPortionCents: DatabaseInteger;
  onlinePortionCents: DatabaseInteger;
  lines: unknown;
}

type StaffOrderLedgerRow = OrderHistoryDetailRow;

type OrderHistoryListRow = OrderHistoryBaseRow;

interface CountRow {
  count: DatabaseInteger;
}

interface DatabaseOrderHistoryLine {
  id: string;
  productName: string;
  size: string;
  quantity: number;
  discountKind: 'NONE' | 'PWD' | 'SENIOR';
  preferences: LinePreference[];
  shotChange: number;
  servings: number;
  preferenceNote: string | null;
  discountCents: number;
  lineTotalCents: number;
}

const ISO_DATE_LENGTH = 10;

@Injectable()
export class ReportingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tradingDayService: TradingDayService,
    private readonly packagingReconciliation: PackagingReconciliationService,
    private readonly restockService: RestockService,
  ) {}

  async getDailyInventory(
    businessDate: string,
  ): Promise<DailyInventoryReport> {
    const day = await this.tradingDayService.findByBusinessDate(
      businessDate,
    );

    if (day === null) {
      // Counts and movements use date/location while sold packaging usage uses
      // a trading-day ID. Without that row, combining orphaned inventory data
      // with an assumed sold quantity of zero would fabricate a variance, so
      // the selected date is intentionally reported as having no safe read model.
      return {
        businessDate,
        locationId: null,
        hasInventoryInformation: false,
        reconciliation: [],
        countNotes: [],
        restock: {
          businessDay: this.tradingDayService.toResponse(null),
          hasCount: false,
          selectedPhase: null,
          selectedCountId: null,
          selectedCountRecordedAt: null,
          rows: [],
        },
      };
    }

    const [reconciliation, restock, countNotes, sale] = await Promise.all([
      this.packagingReconciliation.getReportForTradingDay(day),
      this.restockService.getStatusForDay(day),
      this.loadCountNotes(day.businessDate, day.locationId),
      this.prisma.sale.findFirst({
        where: {
          tradingDayId: day.id,
          kind: SaleKind.PURCHASE,
          status: StoredOrderStatus.COMPLETED,
        },
        select: { id: true },
      }),
    ]);
    const hasInventoryInformation =
      restock.hasCount ||
      countNotes.length > 0 ||
      reconciliation.some(
        (row) =>
          row.openingQty !== null ||
          row.actualQty !== null ||
          row.deliveriesQty !== 0 ||
          row.wastageQty !== 0 ||
          row.soldQty !== 0,
      );

    return {
      businessDate,
      locationId: day.locationId,
      hasInventoryInformation,
      hasSales: sale !== null,
      reconciliation: hasInventoryInformation ? reconciliation : [],
      // Notes are never filtered by hasInventoryInformation: they are the
      // record of what the counter said, and a note on an otherwise empty day
      // is exactly the case worth surfacing.
      countNotes,
      // EVERY row, including ENOUGH. This used to drop ENOUGH server-side, which
      // meant the back office could not show a full stock picture at all — the
      // data never reached the page. Filtering is now the panel's job, behind a
      // toggle that still defaults to restock-needs-only.
      restock,
    };
  }

  // Counts are append-only, so a day can hold several counts per phase — an
  // original plus its corrections. Return every one that carries a note,
  // oldest first, rather than collapsing them to the latest: the earlier note
  // is part of what happened and the admin decides what it means.
  //
  // A count qualifies on EITHER a session note or at least one item note. The
  // two are independent: a barista may annotate three items and say nothing
  // about the shift, and that count is exactly the one worth reading.
  private async loadCountNotes(
    businessDate: Date,
    locationId: string | null,
  ): Promise<DailyInventoryCountNote[]> {
    const counts = await this.prisma.stockCount.findMany({
      where: {
        businessDate,
        locationId,
        OR: [{ notes: { not: null } }, { lines: { some: { notes: { not: null } } } }],
      },
      select: {
        id: true,
        phase: true,
        notes: true,
        submittedByNameSnapshot: true,
        recordedAt: true,
        correctsStockCountId: true,
        corrects: { select: { lines: { select: { inventoryItemId: true, notes: true } } } },
        lines: {
          where: { notes: { not: null } },
          select: {
            inventoryItemId: true,
            notes: true,
            inventoryItem: { select: { name: true } },
          },
          orderBy: { inventoryItem: { name: 'asc' } },
        },
      },
      orderBy: [{ recordedAt: 'asc' }, { id: 'asc' }],
    });

    // A correction carries over the lines it did not change. Their notes belong
    // to the earlier count, which lists them under the person who wrote them.
    const withOwnNotes = counts.map((count) => {
      const earlier = new Map(
        count.corrects?.lines.map((line) => [line.inventoryItemId, line.notes]),
      );
      return {
        ...count,
        lines: count.lines.filter(
          (line) => earlier.get(line.inventoryItemId) !== line.notes,
        ),
      };
    }).filter((count) => count.notes !== null || count.lines.length > 0);

    return withOwnNotes.map((count) => ({
      stockCountId: count.id,
      phase: count.phase === PrismaStockCountPhase.OPEN ? 'open' : 'close',
      notes: count.notes,
      itemNotes: count.lines.map(
        (line): DailyInventoryItemNote => ({
          inventoryItemId: line.inventoryItemId,
          itemName: line.inventoryItem.name,
          // The `where` narrows the rows, not the TS type.
          notes: line.notes ?? '',
        }),
      ),
      submittedByNameSnapshot: count.submittedByNameSnapshot,
      recordedAt: count.recordedAt.toISOString(),
      isCorrection: count.correctsStockCountId !== null,
    }));
  }

  async getDashboard(): Promise<ReportingDashboardWithReopenings> {
    const to = shopDate(new Date());
    const from = shiftIsoDate(to, -13);
    const [days, topProducts, summaryDay] = await Promise.all([
      this.loadDailyReadModel(from, to),
      this.loadProductSales(from, to, 5),
      this.loadSummaryDay(),
    ]);

    let summary: ReportingDashboardWithReopenings['summary'] = null;
    if (summaryDay) {
      const summaryRows = await this.loadDailyReadModel(
        toIsoDate(summaryDay.businessDate),
        toIsoDate(summaryDay.businessDate),
      );
      const day = summaryRows.find((row) => row.id === summaryDay.id);
      if (day) {
        summary = {
          date: day.date,
          status: day.status,
          orderCount: day.orderCount,
          grossSalesCents: day.grossSalesCents,
          cashSalesCents: day.cashSalesCents,
          onlineSalesCents: day.onlineSalesCents,
          averageOrderValueCents: averageCents(
            day.grossSalesCents,
            day.orderCount,
          ),
          cashTipsCents: day.tipsCents,
          timesReopened: day.timesReopened,
        };
      }
    }

    return {
      summary,
      salesTrend: [...days].reverse().map((day) => ({
        date: day.date,
        cashSalesCents: day.cashSalesCents,
        onlineSalesCents: day.onlineSalesCents,
      })),
      topProducts,
    };
  }

  async getReport(from: string, to: string): Promise<SalesRangeReportWithReopenings> {
    assertValidRange(from, to);
    const [days, topProducts, shotChanges] = await Promise.all([
      this.loadDailyReadModel(from, to),
      this.loadProductSales(from, to),
      this.loadShotChanges(from, to),
    ]);

    return {
      from,
      to,
      totals: {
        grossSalesCents: addMoney(
          ...days.map((day) => day.grossSalesCents),
        ),
        cashSalesCents: addMoney(
          ...days.map((day) => day.cashSalesCents),
        ),
        onlineSalesCents: addMoney(
          ...days.map((day) => day.onlineSalesCents),
        ),
        tipsCents: addMoney(...days.map((day) => day.tipsCents)),
      },
      dailyReconciliation: days.map((day) => ({
        tradingDayId: day.tradingDayId,
        date: day.date,
        status: day.status,
        openingFloatCents: day.openingFloatCents,
        cashSalesCents: day.cashSalesCents,
        onlineSalesCents: day.onlineSalesCents,
        grossSalesCents: day.grossSalesCents,
        tipsCents: day.tipsCents,
        cashInCents: day.cashInCents,
        cashOutCents: day.cashOutCents,
        cashExpensesCents: day.cashExpensesCents,
        outstandingChangeCents: day.outstandingChangeCents,
        expectedCashCents: day.expectedCashCents,
        actualCashCents: day.actualCashCents,
        varianceCents: day.varianceCents,
        varianceReason: day.varianceReason,
        timesReopened: day.timesReopened,
      })),
      topProducts,
      shotChanges,
    };
  }

  async getDailyGrossSales(
    businessDate: string,
  ): Promise<{
    hasBusinessDay: boolean;
    grossSalesCents: MoneyCents;
  }> {
    const days = await this.loadDailyReadModel(businessDate, businessDate);

    return {
      hasBusinessDay: days.length > 0,
      grossSalesCents: addMoney(
        ...days.map((day) => day.grossSalesCents),
      ),
    };
  }

  async getClosedDailyGross(
    from: string,
    to: string,
  ): Promise<
    ReadonlyArray<{ businessDate: string; grossSalesCents: MoneyCents }>
  > {
    assertValidRange(from, to);
    const days = await this.loadDailyReadModel(from, to);
    const grossByBusinessDate = new Map<string, MoneyCents>();

    for (const day of days) {
      if (day.storedStatus !== TradingDayStatus.CLOSED) continue;

      grossByBusinessDate.set(
        day.date,
        addMoney(
          grossByBusinessDate.get(day.date) ?? cents(0),
          day.grossSalesCents,
        ),
      );
    }

    return [...grossByBusinessDate].map(
      ([businessDate, grossSalesCents]) => ({
        businessDate,
        grossSalesCents,
      }),
    );
  }

  /**
   * Online sales and GCash swaps of each closed business date (ADR 0037). A
   * corrected swap counts once, as its last correction.
   */
  async getClosedDailyGcash(
    from: string,
    to: string,
  ): Promise<readonly ClosedGcashDay[]> {
    assertValidRange(from, to);
    const [days, swaps] = await Promise.all([
      this.loadDailyReadModel(from, to),
      this.prisma.cashMovement.groupBy({
        by: ['tradingDayId', 'purpose'],
        where: {
          purpose: { not: CashMovementPurpose.ORDINARY },
          amendedBy: { is: null },
          tradingDay: {
            businessDate: { gte: new Date(from), lte: new Date(to) },
          },
        },
        _sum: { amountCents: true },
      }),
    ]);
    const swapTotal = (tradingDayId: string, purpose: CashMovementPurpose) =>
      cents(
        swaps.find(
          (swap) =>
            swap.tradingDayId === tradingDayId && swap.purpose === purpose,
        )?._sum.amountCents ?? 0,
      );
    const byBusinessDate = new Map<string, ClosedGcashDay>();

    for (const day of days) {
      if (day.storedStatus !== TradingDayStatus.CLOSED) continue;
      const total = byBusinessDate.get(day.date);
      byBusinessDate.set(day.date, {
        businessDate: day.date,
        grossSalesCents: addMoney(
          total?.grossSalesCents ?? cents(0),
          day.grossSalesCents,
        ),
        onlineSalesCents: addMoney(
          total?.onlineSalesCents ?? cents(0),
          day.onlineSalesCents,
        ),
        receivedCents: addMoney(
          total?.receivedCents ?? cents(0),
          swapTotal(day.tradingDayId, CashMovementPurpose.GCASH_RECEIVED),
        ),
        sentCents: addMoney(
          total?.sentCents ?? cents(0),
          swapTotal(day.tradingDayId, CashMovementPurpose.GCASH_SENT),
        ),
      });
    }

    return [...byBusinessDate.values()];
  }

  async getAllTimeProductSales(): Promise<ProductSales[]> {
    return this.loadProductSales();
  }

  async getExpenseReport(from: string, to: string): Promise<ExpenseReport> {
    assertValidRange(from, to);
    const rows = await this.prisma.$queryRaw<ExpenseReportRow[]>(Prisma.sql`
      SELECT
        movement.id,
        day.business_date AS "businessDate",
        day.status AS "dayStatus",
        movement.recorded_at AS "recordedAt",
        COALESCE(
          movement.expense_category_name_snapshot,
          NULLIF(BTRIM(movement.category), '')
        ) AS category,
        movement.description,
        movement.amount_cents AS "amountCents",
        movement.salary_staff_name_snapshot AS "salaryStaffName",
        movement.recorded_by_name_snapshot AS "recordedByName",
        movement.amends_cash_movement_id IS NOT NULL AS amended
      FROM cash_movements AS movement
      INNER JOIN trading_days AS day ON day.id = movement.trading_day_id
      WHERE day.business_date BETWEEN ${from}::date AND ${to}::date
        AND movement.kind = 'EXPENSE'
        AND NOT EXISTS (
          SELECT 1
          FROM cash_movements AS amendment
          WHERE amendment.amends_cash_movement_id = movement.id
        )
      ORDER BY day.business_date DESC, movement.recorded_at DESC, movement.id ASC
    `);

    const items: ExpenseReportItem[] = rows.map((row) => ({
      id: row.id,
      businessDate: toIsoDate(row.businessDate),
      dayStatus: row.dayStatus === TradingDayStatus.OPEN ? 'open' : 'closed',
      recordedAt: toIsoTimestamp(row.recordedAt),
      category: row.category,
      description: row.description,
      amountCents: cents(row.amountCents),
      salaryStaffName: row.salaryStaffName,
      recordedByName: row.recordedByName,
      amended: row.amended,
    }));
    const categories = new Map<string | null, ExpenseCategoryTotal>();
    for (const item of items) {
      const current = categories.get(item.category);
      categories.set(item.category, {
        category: item.category,
        entryCount: (current?.entryCount ?? 0) + 1,
        totalCents: addMoney(current?.totalCents ?? cents(0), item.amountCents),
      });
    }
    const byCategory = [...categories.values()].sort(
      (left, right) =>
        right.totalCents - left.totalCents ||
        (left.category ?? 'Uncategorized').localeCompare(
          right.category ?? 'Uncategorized',
        ),
    );

    return {
      from,
      to,
      totalCents: addMoney(...items.map((item) => item.amountCents)),
      byCategory,
      items,
      withoutCategoryCount: await this.prisma.cashMovement.count({
        where: WITHOUT_CATEGORY,
      }),
    };
  }

  async getOrderHistory(
    query: OrderHistoryListQuery,
  ): Promise<OrderHistoryListWithVoids> {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 10;
    const filters = orderHistoryFilters(query);
    const orderBy = orderHistoryOrderBy(
      query.sort ?? 'businessDay',
      query.direction ?? 'desc',
    );
    const offset = (page - 1) * pageSize;

    const [countRows, rows] = await this.prisma.$transaction([
      this.prisma.$queryRaw<CountRow[]>(Prisma.sql`
        ${orderHistoryCte()}
        SELECT COUNT(*) AS count
        FROM order_history
        ${filters}
      `),
      this.prisma.$queryRaw<OrderHistoryListRow[]>(Prisma.sql`
        ${orderHistoryCte()}
        SELECT
          id,
          business_day AS "businessDay",
          day_order_number AS "dayOrderNumber",
          stored_status AS "storedStatus",
          customer_name AS "customerName",
          service_type AS "serviceType",
          subtotal_cents AS "subtotalCents",
          discount_cents AS "discountCents",
          total_cents AS "totalCents",
          cash_tip_cents AS "cashTipCents",
          cash_received_cents AS "cashReceivedCents",
          change_owed_cents AS "changeOwedCents",
          change_settled_at AS "changeSettledAt",
          completed_at AS "completedAt",
          has_correction AS "hasCorrection",
          void_reason AS "voidReason",
          voided_at AS "voidedAt",
          voided_by_name AS "voidedByName",
          has_cash AS "hasCash",
          has_online AS "hasOnline"
        FROM order_history
        ${filters}
        ${orderBy}
        LIMIT ${pageSize}
        OFFSET ${offset}
      `),
    ]);

    const totalItems = databaseNumber(countRows[0]?.count ?? 0);
    return {
      items: rows.map(toOrderHistoryListItem),
      page,
      pageSize,
      totalItems,
      totalPages: Math.ceil(totalItems / pageSize),
    };
  }

  async getOrderHistoryDetail(id: string): Promise<OrderHistoryDetailWithVoid> {
    const rows = await this.prisma.$queryRaw<OrderHistoryDetailRow[]>(
      Prisma.sql`
        ${orderHistoryCte()}
        SELECT
          ${orderHistoryExpandedColumns()}
        FROM order_history AS history
        WHERE history.id = ${id}::uuid
        LIMIT 1
      `,
    );
    const row = rows[0];
    if (!row) {
      throw new NotFoundException('Order not found');
    }

    return toOrderHistoryDetail(row);
  }

  async getStaffOrderLedger(
    businessDayId: string,
    query: StaffOrderLedgerQuery,
  ): Promise<StaffOrderLedgerWithVoids> {
    const day = await this.prisma.tradingDay.findUnique({
      where: { id: businessDayId },
      select: { id: true },
    });
    if (day === null) {
      throw new NotFoundException('Business day not found');
    }

    const filters = orderHistoryFilters(query, {
      matchWalkInNull: true,
    });
    const rows = await this.prisma.$queryRaw<StaffOrderLedgerRow[]>(
      Prisma.sql`
        ${orderHistoryCte(businessDayId)}
        SELECT
          ${orderHistoryExpandedColumns()}
        FROM order_history AS history
        ${filters}
        ORDER BY history.day_order_number DESC, history.id ASC
      `,
    );

    return {
      businessDayId,
      orders: rows.map(toStaffOrderLedgerOrder),
    };
  }

  toCsv(report: SalesRangeReportWithReopenings): string {
    const header = [
      'Date',
      'Status',
      'Cash sales',
      'Online sales',
      'Gross',
      'Tips',
      'Cash added to drawer',
      'Cash taken from drawer',
      'Cash expenses',
      'Outstanding change',
      'Expected cash',
      'Actual cash',
      'Variance',
      'Variance reason',
      'Times reopened',
    ].join(',');
    const rows = [...report.dailyReconciliation].reverse().map((day) =>
      [
        day.date,
        day.status,
        formatCsvMoney(day.cashSalesCents),
        formatCsvMoney(day.onlineSalesCents),
        formatCsvMoney(day.grossSalesCents),
        formatCsvMoney(day.tipsCents),
        formatCsvMoney(day.cashInCents),
        formatCsvMoney(day.cashOutCents),
        formatCsvMoney(day.cashExpensesCents),
        formatCsvMoney(day.outstandingChangeCents),
        formatCsvMoney(day.expectedCashCents),
        formatNullableCsvMoney(day.actualCashCents),
        formatNullableCsvMoney(day.varianceCents),
        formatCsvText(day.varianceReason),
        day.timesReopened,
      ].join(','),
    );

    return [header, ...rows].join('\r\n') + '\r\n';
  }

  private async loadSummaryDay(): Promise<SummaryDayRow | null> {
    const rows = await this.prisma.$queryRaw<SummaryDayRow[]>(Prisma.sql`
      SELECT id, business_date AS "businessDate"
      FROM trading_days
      ORDER BY
        CASE WHEN status = 'OPEN' THEN 0 ELSE 1 END,
        business_date DESC,
        opened_at DESC,
        id ASC
      LIMIT 1
    `);

    return rows[0] ?? null;
  }

  private async loadDailyReadModel(
    from: string,
    to: string,
  ): Promise<DailyReadModel[]> {
    const rows = await this.prisma.$queryRaw<DailyAggregateRow[]>(Prisma.sql`
      WITH selected_days AS (
        SELECT *
        FROM trading_days
        WHERE business_date BETWEEN ${from}::date AND ${to}::date
      ),
      payment_totals AS (
        SELECT
          sale.trading_day_id,
          COALESCE(
            SUM(payment.amount_cents) FILTER (WHERE payment.method = 'CASH'),
            0
          ) AS cash_sales_cents,
          COALESCE(
            SUM(payment.amount_cents) FILTER (WHERE payment.method = 'ONLINE'),
            0
          ) AS online_sales_cents
        FROM sales AS sale
        INNER JOIN selected_days AS selected_day
          ON selected_day.id = sale.trading_day_id
        LEFT JOIN sale_payments AS payment ON payment.sale_id = sale.id
        GROUP BY sale.trading_day_id
      ),
      sale_totals AS (
        SELECT
          trading_day_id,
          COALESCE(SUM(cash_tip_cents), 0) AS tips_cents,
          COUNT(*) FILTER (
            WHERE kind = 'PURCHASE'
              AND sale.status = 'COMPLETED'
              AND NOT ${voidedOnOwnDaySql}
          ) AS order_count
        FROM sales AS sale
        INNER JOIN selected_days AS selected_day
          ON selected_day.id = sale.trading_day_id
        GROUP BY sale.trading_day_id
      ),
      movement_totals AS (
        SELECT
          trading_day_id,
          COALESCE(
            SUM(amount_cents) FILTER (WHERE kind = 'CASH_IN'),
            0
          ) AS cash_in_cents,
          COALESCE(
            SUM(amount_cents) FILTER (WHERE kind = 'CASH_OUT'),
            0
          ) AS cash_out_cents,
          COALESCE(
            SUM(amount_cents) FILTER (WHERE kind = 'EXPENSE'),
            0
          ) AS cash_expenses_cents
        FROM cash_movements AS movement
        INNER JOIN selected_days AS selected_day
          ON selected_day.id = movement.trading_day_id
        WHERE NOT EXISTS (
          SELECT 1
          FROM cash_movements AS amendment
          WHERE amendment.amends_cash_movement_id = movement.id
        )
        GROUP BY movement.trading_day_id
      ),
      outstanding_change_totals AS (
        SELECT
          trading_day_id,
          COALESCE(SUM(change_owed_cents), 0) AS outstanding_change_cents
        FROM sales AS sale
        INNER JOIN selected_days AS selected_day
          ON selected_day.id = sale.trading_day_id
        WHERE (
            (
              sale.change_settled_at IS NULL
              -- Paid from a later day's drawer: this day closed still holding it.
              OR sale.change_settled_at > selected_day.closed_at
            )
            AND NOT ${voidedOnOwnDaySql}
          )
          -- Or paid while this day was closed, before it was reopened. A void
          -- after that does not hand it back again, so the drawer keeps it.
          OR EXISTS (
            SELECT 1
            FROM day_reopenings AS reopening
            INNER JOIN day_closings AS earlier
              ON earlier.id = reopening.day_closing_id
            WHERE reopening.trading_day_id = sale.trading_day_id
              AND sale.change_settled_at > earlier.closed_at
              AND sale.change_settled_at < reopening.reopened_at
          )
        GROUP BY sale.trading_day_id
      )
      SELECT
        day.id,
        day.business_date AS "businessDate",
        day.status,
        day.opening_float_cents AS "openingFloatCents",
        COALESCE(payment.cash_sales_cents, 0) AS "cashSalesCents",
        COALESCE(payment.online_sales_cents, 0) AS "onlineSalesCents",
        COALESCE(sale.tips_cents, 0) AS "tipsCents",
        COALESCE(movement.cash_in_cents, 0) AS "cashInCents",
        COALESCE(movement.cash_out_cents, 0) AS "cashOutCents",
        COALESCE(movement.cash_expenses_cents, 0) AS "cashExpensesCents",
        COALESCE(
          outstanding_change.outstanding_change_cents,
          0
        ) AS "outstandingChangeCents",
        latest_count.counted_cents AS "latestCountedCents",
        COALESCE(sale.order_count, 0) AS "orderCount",
        closing.variance_reason AS "varianceReason",
        (
          SELECT COUNT(*)
          FROM day_reopenings AS reopening
          WHERE reopening.trading_day_id = day.id
        ) AS "timesReopened"
      FROM selected_days AS day
      LEFT JOIN payment_totals AS payment
        ON payment.trading_day_id = day.id
      LEFT JOIN sale_totals AS sale
        ON sale.trading_day_id = day.id
      LEFT JOIN movement_totals AS movement
        ON movement.trading_day_id = day.id
      LEFT JOIN outstanding_change_totals AS outstanding_change
        ON outstanding_change.trading_day_id = day.id
      LEFT JOIN day_closings AS closing
        ON closing.trading_day_id = day.id
        -- A reopened day has older closings; only the current one counts.
        AND NOT EXISTS (
          SELECT 1
          FROM day_reopenings AS reopening
          WHERE reopening.day_closing_id = closing.id
        )
      LEFT JOIN LATERAL (
        SELECT counted_cents
        FROM cash_counts
        WHERE trading_day_id = day.id
        ORDER BY counted_at DESC, id DESC
        LIMIT 1
      ) AS latest_count ON TRUE
      ORDER BY day.business_date DESC, day.opened_at DESC, day.id DESC
    `);

    return rows.map((row) => {
      const reconciliation = calculateCashReconciliation({
        status: row.status,
        openingFloatCents: cents(row.openingFloatCents),
        payments: [
          {
            method: 'CASH',
            amountCents: databaseCents(row.cashSalesCents),
          },
          {
            method: 'ONLINE',
            amountCents: databaseCents(row.onlineSalesCents),
          },
        ],
        cashTipCents: [databaseCents(row.tipsCents)],
        cashInCents: databaseCents(row.cashInCents),
        cashOutCents: databaseCents(row.cashOutCents),
        cashExpensesCents: databaseCents(row.cashExpensesCents),
        outstandingChangeCents: databaseCents(
          row.outstandingChangeCents,
        ),
        latestCountedCents:
          row.latestCountedCents === null
            ? null
            : cents(row.latestCountedCents),
      });

      return {
        id: row.id,
        tradingDayId: row.id,
        date: toIsoDate(row.businessDate),
        storedStatus: row.status,
        status: row.status.toLowerCase() as 'open' | 'closed',
        openingFloatCents: cents(row.openingFloatCents),
        orderCount: databaseNumber(row.orderCount),
        ...reconciliation,
        varianceReason: row.varianceReason,
        timesReopened: databaseNumber(row.timesReopened),
      };
    });
  }

  private async loadProductSales(
    from?: string,
    to?: string,
    limit?: number,
  ): Promise<ProductSales[]> {
    const rangeSql =
      from === undefined || to === undefined
        ? Prisma.empty
        : Prisma.sql`day.business_date BETWEEN ${from}::date AND ${to}::date AND`;
    const limitSql =
      limit === undefined ? Prisma.empty : Prisma.sql`LIMIT ${limit}`;
    const rows = await this.prisma.$queryRaw<ProductAggregateRow[]>(Prisma.sql`
      SELECT
        product.id AS "productId",
        product.name AS "productName",
        SUM(line.quantity) AS "quantitySold",
        SUM(
          CASE
            WHEN variant.cup_inventory_item_id IS NULL THEN 0
            -- Older void lines did not copy the servings of the sale they
            -- reverse. Read them from that sale when no line there matches.
            ELSE line.quantity * COALESCE(
              (
                SELECT CASE
                  WHEN BOOL_OR(
                    reversed.packaging_servings_snapshot
                      = line.packaging_servings_snapshot
                  ) THEN line.packaging_servings_snapshot
                  ELSE MAX(reversed.packaging_servings_snapshot)
                END
                FROM sale_lines AS reversed
                WHERE sale.kind = 'VOID'
                  AND reversed.sale_id = sale.corrects_sale_id
                  AND reversed.product_variant_id = line.product_variant_id
              ),
              line.packaging_servings_snapshot
            )
          END
        ) AS "cupsSold",
        SUM(line.line_total_cents) AS "revenueCents"
      FROM sale_lines AS line
      INNER JOIN sales AS sale ON sale.id = line.sale_id
      INNER JOIN trading_days AS day ON day.id = sale.trading_day_id
      INNER JOIN product_variants AS variant
        ON variant.id = line.product_variant_id
      INNER JOIN products AS product ON product.id = variant.product_id
      WHERE ${rangeSql} sale.status = 'COMPLETED'
      GROUP BY product.id, product.name
      HAVING SUM(line.quantity) <> 0 OR SUM(line.line_total_cents) <> 0
      ORDER BY
        SUM(line.line_total_cents) DESC,
        product.name ASC,
        product.id ASC
      ${limitSql}
    `);

    return rows.map((row) => ({
      productId: row.productId,
      productName: row.productName,
      quantitySold: databaseNumber(row.quantitySold),
      cupsSold: databaseNumber(row.cupsSold),
      revenueCents: databaseCents(row.revenueCents),
    }));
  }

  /** A void has a negative quantity, so it takes its sale out again. */
  private async loadShotChanges(
    from: string,
    to: string,
  ): Promise<ShotChangeSales[] | null> {
    const rows = await this.prisma.$queryRaw<ShotChangeRow[]>(Prisma.sql`
      SELECT
        variant.id AS "productVariantId",
        product.name AS "productName",
        variant.name AS "size",
        COALESCE(SUM(line.quantity) FILTER (WHERE line.shot_change = -1), 0)
          AS "oneLess",
        COALESCE(SUM(line.quantity) FILTER (WHERE line.shot_change = 1), 0)
          AS "oneMore",
        COALESCE(SUM(line.quantity) FILTER (WHERE line.shot_change = 2), 0)
          AS "twoMore",
        SUM(line.quantity * line.shot_change) AS "shots"
      FROM sale_lines AS line
      INNER JOIN sales AS sale ON sale.id = line.sale_id
      INNER JOIN trading_days AS day ON day.id = sale.trading_day_id
      INNER JOIN product_variants AS variant
        ON variant.id = line.product_variant_id
      INNER JOIN products AS product ON product.id = variant.product_id
      WHERE day.business_date BETWEEN ${from}::date AND ${to}::date
        AND sale.status = 'COMPLETED'
        AND line.shot_change <> 0
      GROUP BY variant.id, product.name, variant.name, variant.sort_weight
      ORDER BY product.name ASC, variant.sort_weight ASC, variant.name ASC,
        variant.id ASC
    `);
    const changes = rows
      .map((row) => ({
        productVariantId: row.productVariantId,
        productName: row.productName,
        size: row.size,
        oneLess: databaseNumber(row.oneLess),
        oneMore: databaseNumber(row.oneMore),
        twoMore: databaseNumber(row.twoMore),
        shots: databaseNumber(row.shots),
      }))
      .filter(({ oneLess, oneMore, twoMore }) => oneLess || oneMore || twoMore);
    if (changes.length > 0) return changes;
    const shotItem = await this.prisma.inventoryItem.findFirst({
      where: HAS_SHOT_AMOUNT,
      select: { id: true },
    });
    return shotItem === null ? null : [];
  }
}

/**
 * A same-day void nets the order's money to zero on that day, so the order must
 * not count there either. A void on a later day leaves the first day as closed.
 */
const voidedOnOwnDaySql = Prisma.sql`EXISTS (
  SELECT 1
  FROM sales AS voiding
  WHERE voiding.kind = 'VOID'
    AND voiding.corrects_sale_id = sale.id
    AND voiding.trading_day_id = sale.trading_day_id
)`;

function orderHistoryCte(businessDayId?: string): Prisma.Sql {
  const dayScope =
    businessDayId === undefined
      ? Prisma.empty
      : Prisma.sql`AND sale.trading_day_id = ${businessDayId}::uuid`;

  return Prisma.sql`
    WITH order_history AS (
      SELECT
        sale.id,
        sale.client_generated_id,
        day.business_date AS business_day,
        sale.day_order_number,
        sale.status AS stored_status,
        sale.customer_name,
        sale.cashier_name_snapshot,
        sale.service_type,
        sale.subtotal_cents,
        sale.discount_cents,
        sale.total_cents,
        sale.cash_tip_cents,
        sale.cash_received_cents,
        sale.change_owed_cents,
        sale.change_settled_at,
        sale.completed_at,
        COALESCE(correction.has_correction, FALSE) AS has_correction,
        correction.void_reason,
        correction.voided_at,
        correction.voided_by_name,
        correction.tip_returned_cents,
        correction.change_returned_cents,
        EXISTS (
          SELECT 1
          FROM sale_payments AS payment
          WHERE payment.sale_id = sale.id
            AND payment.method = 'CASH'
        ) AS has_cash,
        EXISTS (
          SELECT 1
          FROM sale_payments AS payment
          WHERE payment.sale_id = sale.id
            AND payment.method = 'ONLINE'
        ) AS has_online
      FROM sales AS sale
      INNER JOIN trading_days AS day ON day.id = sale.trading_day_id
      LEFT JOIN LATERAL (
        SELECT
          TRUE AS has_correction,
          correcting_sale.void_reason,
          correcting_sale.recorded_at AS voided_at,
          correcting_sale.cashier_name_snapshot AS voided_by_name,
          -correcting_sale.cash_tip_cents AS tip_returned_cents,
          correcting_sale.change_returned_cents
        FROM sales AS correcting_sale
        WHERE correcting_sale.kind = 'VOID'
          AND correcting_sale.corrects_sale_id = sale.id
        ORDER BY correcting_sale.recorded_at DESC, correcting_sale.id DESC
        LIMIT 1
      ) AS correction ON TRUE
      WHERE sale.kind = 'PURCHASE'
        ${dayScope}
    )
  `;
}

function orderHistoryExpandedColumns(): Prisma.Sql {
  return Prisma.sql`
    history.id,
    history.client_generated_id AS "clientGeneratedId",
    history.business_day AS "businessDay",
    history.day_order_number AS "dayOrderNumber",
    history.stored_status AS "storedStatus",
    history.customer_name AS "customerName",
    history.cashier_name_snapshot AS "cashierNameSnapshot",
    history.service_type AS "serviceType",
    history.subtotal_cents AS "subtotalCents",
    history.discount_cents AS "discountCents",
    history.total_cents AS "totalCents",
    history.cash_tip_cents AS "cashTipCents",
    history.cash_received_cents AS "cashReceivedCents",
    history.change_owed_cents AS "changeOwedCents",
    history.change_settled_at AS "changeSettledAt",
    history.completed_at AS "completedAt",
    history.has_correction AS "hasCorrection",
    history.void_reason AS "voidReason",
    history.voided_at AS "voidedAt",
    history.voided_by_name AS "voidedByName",
    history.tip_returned_cents AS "tipReturnedCents",
    history.change_returned_cents AS "changeReturnedCents",
    history.has_cash AS "hasCash",
    history.has_online AS "hasOnline",
    COALESCE(
      (
        SELECT payment.amount_cents
        FROM sale_payments AS payment
        WHERE payment.sale_id = history.id
          AND payment.method = 'CASH'
      ),
      0
    ) AS "cashPortionCents",
    COALESCE(
      (
        SELECT payment.amount_cents
        FROM sale_payments AS payment
        WHERE payment.sale_id = history.id
          AND payment.method = 'ONLINE'
      ),
      0
    ) AS "onlinePortionCents",
    COALESCE(
      (
        SELECT jsonb_agg(
          jsonb_build_object(
            'id', line.id,
            'productName', line.product_name_snapshot,
            'size', line.variant_name_snapshot,
            'quantity', line.quantity,
            'preferences', line.preferences,
            'shotChange', line.shot_change,
            'servings', line.packaging_servings_snapshot,
            'preferenceNote', line.preference_note,
            'discountKind', line.discount_kind,
            'discountCents', line.discount_cents,
            'lineTotalCents', line.line_total_cents
          )
          ORDER BY line.id ASC
        )
        FROM sale_lines AS line
        WHERE line.sale_id = history.id
      ),
      '[]'::jsonb
    ) AS lines
  `;
}

function orderHistoryFilters(
  query: Pick<
    OrderHistoryListQuery,
    'status' | 'paymentMethod' | 'serviceType' | 'search'
  >,
  options: { matchWalkInNull?: boolean } = {},
): Prisma.Sql {
  const conditions: Prisma.Sql[] = [];

  if (query.status === 'Void') {
    conditions.push(Prisma.sql`has_correction`);
  } else if (query.status === 'Parked') {
    conditions.push(
      Prisma.sql`NOT has_correction AND stored_status = 'PARKED'`,
    );
  } else if (query.status === 'Completed') {
    conditions.push(
      Prisma.sql`NOT has_correction AND stored_status = 'COMPLETED'`,
    );
  }

  if (query.paymentMethod === 'Split') {
    conditions.push(Prisma.sql`has_cash AND has_online`);
  } else if (query.paymentMethod === 'Cash') {
    conditions.push(Prisma.sql`has_cash AND NOT has_online`);
  } else if (query.paymentMethod === 'Online') {
    conditions.push(Prisma.sql`has_online AND NOT has_cash`);
  }

  if (query.serviceType) {
    conditions.push(
      Prisma.sql`service_type = ${query.serviceType}::"ServiceType"`,
    );
  }

  if (query.search) {
    const nameMatch = Prisma.sql`customer_name ILIKE ${`%${query.search}%`}`;
    conditions.push(
      options.matchWalkInNull && query.search.toLowerCase() === 'walk-in'
        ? Prisma.sql`(${nameMatch} OR customer_name IS NULL)`
        : nameMatch,
    );
  }

  return conditions.length === 0
    ? Prisma.empty
    : Prisma.sql`WHERE ${Prisma.join(conditions, ' AND ')}`;
}

function orderHistoryOrderBy(
  sort: NonNullable<OrderHistoryListQuery['sort']>,
  direction: NonNullable<OrderHistoryListQuery['direction']>,
): Prisma.Sql {
  const sqlDirection =
    direction === 'asc' ? Prisma.sql`ASC` : Prisma.sql`DESC`;
  let selectedSort: Prisma.Sql;

  switch (sort) {
    case 'orderNumber':
      selectedSort = Prisma.sql`
        business_day ${sqlDirection},
        day_order_number ${sqlDirection}
      `;
      break;
    case 'status':
      selectedSort = Prisma.sql`
        CASE
          WHEN has_correction THEN 3
          WHEN stored_status = 'PARKED' THEN 1
          ELSE 2
        END ${sqlDirection}
      `;
      break;
    case 'total':
      selectedSort = Prisma.sql`total_cents ${sqlDirection}`;
      break;
    case 'completedAt':
      selectedSort = Prisma.sql`
        CASE
          WHEN completed_at IS NULL THEN 1
          ELSE 0
        END ASC,
        completed_at ${sqlDirection}
      `;
      break;
    case 'businessDay':
    default:
      selectedSort = Prisma.sql`business_day ${sqlDirection}`;
      break;
  }

  return Prisma.sql`
    ORDER BY
      ${selectedSort},
      business_day DESC,
      day_order_number DESC,
      id ASC
  `;
}

export function deriveOrderHistoryStatus(
  storedStatus: StoredOrderStatus,
  hasCorrection: boolean,
): OrderHistoryStatus {
  if (hasCorrection) return 'Void';
  return storedStatus === StoredOrderStatus.PARKED
    ? 'Parked'
    : 'Completed';
}

export function deriveOrderHistoryPaymentMethod(
  hasCash: boolean,
  hasOnline: boolean,
): OrderHistoryPaymentMethod | null {
  if (hasCash && hasOnline) return 'Split';
  if (hasCash) return 'Cash';
  if (hasOnline) return 'Online';
  return null;
}

function toOrderHistoryListItem(
  row: OrderHistoryListRow,
): OrderHistoryListItemWithVoid {
  const status = deriveOrderHistoryStatus(
    row.storedStatus,
    row.hasCorrection,
  );
  const isParked = status === 'Parked';

  return {
    id: row.id,
    businessDay: toIsoDate(row.businessDay),
    dayOrderNumber: row.dayOrderNumber,
    customerName: row.customerName,
    serviceType: SharedServiceType[row.serviceType],
    status,
    paymentMethod: deriveOrderHistoryPaymentMethod(
      row.hasCash,
      row.hasOnline,
    ),
    totalCents: cents(row.totalCents),
    tipCents: cents(row.cashTipCents),
    changeOwedCents: cents(row.changeOwedCents),
    changeSettled:
      isParked
        ? null
        : row.changeOwedCents === 0 || row.changeSettledAt !== null,
    completedAt: isParked ? null : toIsoTimestamp(row.completedAt),
    ...toVoidRecord(row),
  };
}

function toVoidRecord(row: OrderHistoryBaseRow): OrderVoidRecord {
  return {
    voidedAt: toIsoTimestamp(row.voidedAt),
    voidedByName: row.voidedByName,
    removedUnpaid:
      row.hasCorrection && row.storedStatus === StoredOrderStatus.PARKED,
  };
}

function toOrderHistoryDetail(
  row: OrderHistoryDetailRow,
): OrderHistoryDetailWithVoid {
  const status = deriveOrderHistoryStatus(
    row.storedStatus,
    row.hasCorrection,
  );
  const isParked = status === 'Parked';

  return {
    id: row.id,
    clientGeneratedId: row.clientGeneratedId,
    businessDay: toIsoDate(row.businessDay),
    dayOrderNumber: row.dayOrderNumber,
    customerName: row.customerName,
    status,
    serviceType: SharedServiceType[row.serviceType],
    paymentMethod: deriveOrderHistoryPaymentMethod(
      row.hasCash,
      row.hasOnline,
    ),
    lines: parseOrderHistoryLines(row.lines),
    subtotalCents: cents(row.subtotalCents),
    totalDiscountCents: cents(row.discountCents),
    totalCents: cents(row.totalCents),
    cashPortionCents: isParked
      ? null
      : databaseCents(row.cashPortionCents),
    onlinePortionCents: isParked
      ? null
      : databaseCents(row.onlinePortionCents),
    tipCents: cents(row.cashTipCents),
    cashReceivedCents:
      isParked || row.cashReceivedCents === null
        ? null
        : cents(row.cashReceivedCents),
    changeOwedCents: cents(row.changeOwedCents),
    changeSettledAt: isParked
      ? null
      : toIsoTimestamp(row.changeSettledAt),
    completedAt: isParked ? null : toIsoTimestamp(row.completedAt),
    voidReason: status === 'Void' ? row.voidReason : null,
    ...toVoidRecord(row),
    tipReturnedCents: tipReturned(row),
    cashBack: cashBack(row),
  };
}

function toStaffOrderLedgerOrder(
  row: StaffOrderLedgerRow,
): StaffOrderLedgerOrderWithVoid {
  const status = deriveOrderHistoryStatus(
    row.storedStatus,
    row.hasCorrection,
  );
  const isParked = status === 'Parked';
  const cashReceivedCents =
    isParked || row.cashReceivedCents === null
      ? null
      : cents(row.cashReceivedCents);
  const cashPortionCents = row.hasCash
    ? databaseCents(row.cashPortionCents)
    : null;

  return {
    id: row.id,
    clientGeneratedId: row.clientGeneratedId,
    dayOrderNumber: row.dayOrderNumber,
    customerName: row.customerName,
    serviceType: SharedServiceType[row.serviceType],
    cashierName: row.cashierNameSnapshot,
    status,
    paymentMethod: deriveOrderHistoryPaymentMethod(
      row.hasCash,
      row.hasOnline,
    ),
    completedAt: isParked ? null : toIsoTimestamp(row.completedAt),
    totalCents: cents(row.totalCents),
    lines: parseOrderHistoryLines(row.lines),
    cashPortionCents,
    onlinePortionCents: row.hasOnline
      ? databaseCents(row.onlinePortionCents)
      : null,
    cashReceivedCents,
    expectedChangeCents:
      cashReceivedCents === null || cashPortionCents === null
        ? null
        : cents(cashReceivedCents - cashPortionCents),
    voidReason: status === 'Void' ? row.voidReason : null,
    ...toVoidRecord(row),
    tipReturnedCents: tipReturned(row),
    cashBack: cashBack(row),
    changeOwedCents: cents(row.changeOwedCents),
    changeSettled: row.changeSettledAt !== null,
    changeSettledAt: toIsoTimestamp(row.changeSettledAt),
    tipCents: cents(row.cashTipCents),
  };
}

function cashBack(row: OrderHistoryDetailRow): VoidCashBack | null {
  if (row.tipReturnedCents === null || row.storedStatus === StoredOrderStatus.PARKED) {
    return null;
  }
  return calculateVoidCashBack({
    cashPaymentCents: databaseNumber(row.cashPortionCents),
    cashTipCents: row.tipReturnedCents,
    changeOwedCents: row.changeOwedCents,
    changeReturnedCents: row.changeReturnedCents,
  });
}

function tipReturned(row: OrderHistoryDetailRow): MoneyCents | null {
  return row.tipReturnedCents === null ? null : cents(row.tipReturnedCents);
}

function parseOrderHistoryLines(value: unknown): OrderHistoryLine[] {
  if (!Array.isArray(value)) {
    throw new TypeError('Order history lines must be an array');
  }

  return value.map((item: unknown) => {
    if (!isDatabaseOrderHistoryLine(item)) {
      throw new TypeError('Order history line has an invalid shape');
    }
    return {
      id: item.id,
      productName: item.productName,
      size: item.size,
      quantity: item.quantity,
      preferences: item.preferences,
      shotChange: item.shotChange,
      servings: item.servings,
      preferenceNote: item.preferenceNote,
      discountKind: SharedLineDiscountKind[item.discountKind],
      discountCents: cents(item.discountCents),
      lineTotalCents: cents(item.lineTotalCents),
    };
  });
}

function isDatabaseOrderHistoryLine(
  value: unknown,
): value is DatabaseOrderHistoryLine {
  if (typeof value !== 'object' || value === null) return false;
  const line = value as Record<string, unknown>;
  return (
    typeof line.id === 'string' &&
    typeof line.productName === 'string' &&
    typeof line.size === 'string' &&
    Number.isSafeInteger(line.quantity) &&
    (line.discountKind === 'NONE' ||
      line.discountKind === 'PWD' ||
      line.discountKind === 'SENIOR') &&
    Array.isArray(line.preferences) &&
    line.preferences.every(
      (preference) =>
        typeof preference === 'string' &&
        Object.values(SharedLinePreference).includes(
          preference as SharedLinePreference,
        ),
    ) &&
    Number.isSafeInteger(line.shotChange) &&
    Number.isSafeInteger(line.servings) &&
    (typeof line.preferenceNote === 'string' ||
      line.preferenceNote === null) &&
    Number.isSafeInteger(line.discountCents) &&
    Number.isSafeInteger(line.lineTotalCents)
  );
}

export function assertValidRange(from: string, to: string): void {
  if (!isIsoDate(from) || !isIsoDate(to)) {
    throw new BadRequestException(
      'from and to must be valid dates in YYYY-MM-DD format',
    );
  }
  if (from > to) {
    throw new BadRequestException('from must be on or before to');
  }
}

export function averageCents(
  grossSalesCents: MoneyCents,
  orderCount: number,
): MoneyCents {
  if (!Number.isSafeInteger(orderCount) || orderCount < 0) {
    throw new TypeError('Order count must be a non-negative safe integer');
  }
  if (orderCount === 0) return cents(0);

  const quotient = Math.trunc(grossSalesCents / orderCount);
  const remainder = grossSalesCents % orderCount;
  const doubledRemainder = Math.abs(remainder) * 2;
  if (doubledRemainder < orderCount) return cents(quotient);
  if (doubledRemainder === orderCount && remainder < 0) {
    return cents(quotient);
  }

  return cents(quotient + Math.sign(remainder));
}

export function formatCsvMoney(value: MoneyCents): string {
  const sign = value < 0 ? '-' : '';
  const absolute = Math.abs(value);
  const pesos = Math.trunc(absolute / 100);
  const centavos = absolute % 100;
  return `${sign}${pesos}.${centavos.toString().padStart(2, '0')}`;
}

function formatNullableCsvMoney(value: MoneyCents | null): string {
  return value === null ? '' : formatCsvMoney(value);
}

// Free text typed by staff. Quoted per RFC 4180, and a leading formula
// character is defused so a spreadsheet shows the text instead of running it.
export function formatCsvText(value: string | null): string {
  if (value === null || value === '') return '';
  const text = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(text) || text !== value
    ? `"${text.replace(/"/g, '""')}"`
    : text;
}

function databaseNumber(value: DatabaseInteger): number {
  const converted = typeof value === 'bigint' ? Number(value) : value;
  if (!Number.isSafeInteger(converted)) {
    throw new RangeError('Reporting aggregate exceeds the safe integer range');
  }
  return converted;
}

function databaseCents(value: DatabaseInteger): MoneyCents {
  return cents(databaseNumber(value));
}

function isIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return (
    !Number.isNaN(parsed.getTime()) &&
    parsed.toISOString().slice(0, ISO_DATE_LENGTH) === value
  );
}

function toIsoDate(value: Date): string {
  return value.toISOString().slice(0, ISO_DATE_LENGTH);
}

function toIsoTimestamp(value: Date): string;
function toIsoTimestamp(value: Date | null): string | null;
function toIsoTimestamp(value: Date | null): string | null {
  return value?.toISOString() ?? null;
}
