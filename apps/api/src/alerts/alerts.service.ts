import { Injectable } from '@nestjs/common';
import {
  CASH_ALERT_DAYS,
  type CashAlert,
  type CupsAlert,
  daysWithoutSalary,
  JOURNAL_ALERT_MINIMUM_DAYS,
  type JournalAlert,
  type JournalAlertLedger,
  type PaydayAlert,
  SALARY_ALERT_DAYS,
  type SalaryAlert,
  shiftIsoDate,
  sumShortAndOver,
  upcomingPayday,
} from '@coffee-shop/shared';
import { CountMethod, Prisma } from '@prisma/client';
import { CompensationService } from '../compensation/compensation.service';
import { StockGapsService } from '../inventory/stock-gaps.service';
import { PrismaService } from '../prisma/prisma.service';
import { shopDate } from '../reporting/reporting.service';
import { SchedulingService } from '../scheduling/scheduling.service';
import { ClosedDays, dayIsClosedSql } from './closed-days';
import { cupsDay } from './cups-day';

@Injectable()
export class AlertsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly closedDays: ClosedDays,
    private readonly compensation: CompensationService,
    private readonly scheduling: SchedulingService,
    private readonly stockGaps: StockGapsService,
  ) {}

  async getCash(): Promise<CashAlert> {
    const recent = await this.recentClosedDays();
    if (!recent) return { lastClosedDay: null, recentDays: null };

    const { from, to, days } = recent;
    const [lastClosedDay] = days;
    if (!lastClosedDay) {
      throw new Error(`The sales report has no closed day for ${to}`);
    }

    return {
      lastClosedDay,
      recentDays: {
        from,
        to,
        ...sumShortAndOver(days.flatMap((day) => day.varianceCents ?? [])),
        uncountedDates: days
          .filter((day) => day.varianceCents === null)
          .map((day) => day.businessDate),
      },
    };
  }

  /** The gaps that the daily inventory report shows, for the days of `getCash`. */
  async getCups(): Promise<CupsAlert> {
    const recent = await this.recentClosedDays();
    if (!recent) return { days: [] };

    const [compared, comparesNow] = await Promise.all([
      this.comparedItems(recent),
      this.comparesCups(),
    ]);
    const days: CupsAlert['days'] = [];
    for (const [date, itemIds] of compared) {
      const day = cupsDay(
        await this.stockGaps.getForDate(date),
        itemIds,
        comparesNow,
      );
      if (day) days.push(day);
    }
    return { days };
  }

  getPayday(now = new Date()): PaydayAlert {
    return { payday: upcomingPayday(shopDate(now)) };
  }

  /** The 15 days before today, and today once its day is closed. */
  async getSalary(now = new Date()): Promise<SalaryAlert> {
    const to = shopDate(now);
    const from = shiftIsoDate(to, -SALARY_ALERT_DAYS);
    const [closedDays, records] = await Promise.all([
      this.closedDays.between(from, to),
      this.compensation.list({ from, to }),
    ]);
    const closedDates = [...new Set(closedDays.map((day) => day.businessDate))];
    return {
      days: daysWithoutSalary({
        closedDates,
        records,
        scheduled: await this.scheduling.getScheduledStaff(closedDates),
      }),
    };
  }

  /**
   * Counts the days `JournalService.getMissingDays` lists, for each ledger the
   * owner keeps day by day: it has a suggestion rule, or at least one deposit.
   * That method also adds up every sale since the ledger started, which is too
   * much work for each visit to the Dashboard.
   */
  async getJournal(now = new Date()): Promise<JournalAlert> {
    const ledgers = await this.prisma.$queryRaw<
      JournalAlertLedger[]
    >(Prisma.sql`
      SELECT
        ledger.id AS "ledgerId",
        ledger.name,
        COUNT(DISTINCT day.business_date)::int AS "daysNotRecorded"
      FROM journal_ledgers AS ledger
      INNER JOIN trading_days AS day
        ON ${dayIsClosedSql}
        AND day.business_date
          BETWEEN ledger.start_date AND ${shopDate(now)}::date
      WHERE (
          ledger.suggestion_kind <> 'NONE'
          OR EXISTS (
            SELECT 1
            FROM journal_deposits AS any_deposit
            WHERE any_deposit.ledger_id = ledger.id
          )
        )
        AND NOT EXISTS (
          SELECT 1
          FROM journal_deposits AS deposit
          WHERE deposit.ledger_id = ledger.id
            AND deposit.business_date = day.business_date
        )
      GROUP BY ledger.id
      HAVING COUNT(DISTINCT day.business_date) >= ${JOURNAL_ALERT_MINIMUM_DAYS}
      ORDER BY ledger.is_built_in DESC, ledger.name ASC
    `);
    return { ledgers };
  }

  /** The last closed day and the days before it. Null before the first one. */
  private async recentClosedDays() {
    const to = await this.closedDays.latestDate();
    if (!to) return null;
    const from = shiftIsoDate(to, 1 - CASH_ALERT_DAYS);
    return { from, to, days: await this.closedDays.between(from, to) };
  }

  /**
   * The cups and lids of each closed day. Close Day saves a line for every one
   * that it compares, counted or not. The item itself does not say since when it
   * is compared, and it can be replaced later.
   */
  private async comparedItems({
    from,
    to,
    days,
  }: {
    from: string;
    to: string;
    days: { businessDate: string }[];
  }): Promise<Map<string, Set<string>>> {
    const compared = new Map(
      days.map(({ businessDate }) => [businessDate, new Set<string>()]),
    );
    const lines = await this.prisma.dayClosingLine.findMany({
      where: {
        dayClosing: {
          // The newest closing, when a day was opened and closed again.
          reopening: { is: null },
          tradingDay: {
            businessDate: { gte: new Date(from), lte: new Date(to) },
          },
        },
      },
      select: {
        inventoryItemId: true,
        dayClosing: {
          select: { tradingDay: { select: { businessDate: true } } },
        },
      },
    });
    for (const { inventoryItemId, dayClosing } of lines) {
      const date = dayClosing.tradingDay.businessDate.toISOString().slice(0, 10);
      compared.get(date)?.add(inventoryItemId);
    }
    return compared;
  }

  private async comparesCups(): Promise<boolean> {
    const cup = await this.prisma.inventoryItem.findFirst({
      where: {
        active: true,
        reconciled: true,
        countMethod: CountMethod.QUANTITY,
      },
      select: { id: true },
    });
    return cup !== null;
  }
}
