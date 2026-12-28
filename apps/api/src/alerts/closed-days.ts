import { Injectable } from '@nestjs/common';
import type { MoneyCents } from '@coffee-shop/shared';
import { Prisma, TradingDayStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { ReportingService } from '../reporting/reporting.service';

export interface ClosedDay {
  businessDate: string;
  /** Null when nobody counted the cash. */
  varianceCents: MoneyCents | null;
}

/** The same rule as `ClosedDays`, for a query that names `trading_days` `day`. */
export const dayIsClosedSql = Prisma.sql`day.status = 'CLOSED'`;

/**
 * The one place that decides which days count as closed: by their state now,
 * each day once, with its newest cash count, like the Reports page. The state
 * decides, not the closing record, because a closing stays if a day is reopened.
 */
@Injectable()
export class ClosedDays {
  constructor(
    private readonly prisma: PrismaService,
    private readonly reporting: ReportingService,
  ) {}

  async latestDate(): Promise<string | null> {
    const day = await this.prisma.tradingDay.findFirst({
      where: { status: TradingDayStatus.CLOSED },
      orderBy: { businessDate: 'desc' },
      select: { businessDate: true },
    });
    return day?.businessDate.toISOString().slice(0, 10) ?? null;
  }

  /** Newest first. */
  async between(from: string, to: string): Promise<ClosedDay[]> {
    const { dailyReconciliation } = await this.reporting.getReport(from, to);
    const days = new Map<string, ClosedDay>();
    for (const day of dailyReconciliation) {
      if (day.status !== 'closed') continue;
      days.set(day.tradingDayId, {
        businessDate: day.date,
        varianceCents: day.varianceCents,
      });
    }
    return [...days.values()];
  }
}
