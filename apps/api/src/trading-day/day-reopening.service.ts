import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { TradingDayStatus as SharedTradingDayStatus } from '@coffee-shop/shared';
import type { DayClosingHistory, DayReopening } from '@coffee-shop/shared';
import { Prisma, Role, TradingDayStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import {
  dayClosingInclude,
  dayReopeningInclude,
  toDateOnly,
  toDayClosing,
  toDayReopening,
} from './day-closing.mapper';
import { readableDate } from './shop-date';
import { ReopenBusinessDayDto } from './trading-day.dto';

/** Tells the admin screen which refusal it received. */
export const ReopenRefusal = {
  OTHER_DAY_OPEN: 'OTHER_DAY_OPEN',
  DAY_ALREADY_OPEN: 'DAY_ALREADY_OPEN',
  NO_CLOSING_RECORD: 'NO_CLOSING_RECORD',
} as const;

const MAX_REASON_LENGTH = 255;

@Injectable()
export class DayReopeningService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Opens a closed day again and records who did it and why. The closing keeps
   * its own row; closing the day again stores a new one (ADR 0026).
   */
  async reopen(
    tradingDayId: string,
    input: ReopenBusinessDayDto,
    userId: string,
  ): Promise<DayReopening> {
    const reason = input.reason?.trim() ?? '';
    if (reason.length === 0 || reason.length > MAX_REASON_LENGTH) {
      throw new BadRequestException(
        `reason must have 1 to ${MAX_REASON_LENGTH} characters`,
      );
    }

    try {
      return await this.prisma.$transaction(async (transaction) => {
        const user = await transaction.user.findUnique({
          where: { id: userId },
          select: { displayName: true, role: true, isActive: true },
        });
        if (user === null || !user.isActive || user.role !== Role.ADMIN) {
          throw new ForbiddenException('Only an admin can reopen a day');
        }

        // The lock that closing this day and saving on it also take.
        await transaction.$queryRaw(
          Prisma.sql`SELECT "id" FROM "trading_days" WHERE "id" = ${tradingDayId}::uuid FOR UPDATE`,
        );
        const replay = await this.findReplay(
          input.clientGeneratedId,
          tradingDayId,
          transaction,
        );
        if (replay !== null) return replay;

        const day = await transaction.tradingDay.findUnique({
          where: { id: tradingDayId },
          select: { businessDate: true, status: true },
        });
        if (day === null) {
          throw new NotFoundException('Business day not found');
        }
        if (day.status === TradingDayStatus.OPEN) {
          throw new ConflictException({
            code: ReopenRefusal.DAY_ALREADY_OPEN,
            message: `${readableDate(toDateOnly(day.businessDate))} is already open.`,
          });
        }
        await this.requireNoOpenDay(transaction);

        const closing = await transaction.dayClosing.findFirst({
          where: { tradingDayId, reopening: { is: null } },
          orderBy: { closingNumber: 'desc' },
          select: { id: true },
        });
        if (closing === null) {
          throw new ConflictException({
            code: ReopenRefusal.NO_CLOSING_RECORD,
            message:
              'This day has no closing record, so it cannot be reopened.',
          });
        }

        await transaction.tradingDay.update({
          where: { id: tradingDayId },
          data: {
            status: TradingDayStatus.OPEN,
            closedAt: null,
            closedByStaffMemberId: null,
          },
        });
        return toDayReopening(
          await transaction.dayReopening.create({
            data: {
              id: input.clientGeneratedId,
              tradingDayId,
              dayClosingId: closing.id,
              reopenedByUserId: userId,
              reopenedByNameSnapshot: user.displayName,
              reason,
              reopenedAt: new Date(),
            },
            include: dayReopeningInclude,
          }),
        );
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        // The database allows one open day, so another day won the race.
        await this.findReplay(input.clientGeneratedId, tradingDayId);
        await this.requireNoOpenDay();
      }
      throw error;
    }
  }

  async closingHistory(tradingDayId: string): Promise<DayClosingHistory> {
    const day = await this.prisma.tradingDay.findUnique({
      where: { id: tradingDayId },
      select: {
        businessDate: true,
        status: true,
        dayClosings: {
          orderBy: { closingNumber: 'asc' },
          include: {
            ...dayClosingInclude,
            reopening: { include: dayReopeningInclude },
          },
        },
      },
    });
    if (day === null) throw new NotFoundException('Business day not found');

    const [journalDeposits, payEntries] = await Promise.all([
      this.prisma.journalDeposit.count({
        where: { businessDate: day.businessDate },
      }),
      this.prisma.staffCompensationEntry.count({
        where: { workDate: day.businessDate },
      }),
    ]);

    return {
      tradingDayId,
      businessDate: toDateOnly(day.businessDate),
      status: day.status as SharedTradingDayStatus,
      closings: day.dayClosings.map((closing) => ({
        ...toDayClosing(closing),
        closingNumber: closing.closingNumber,
        reopening:
          closing.reopening === null ? null : toDayReopening(closing.reopening),
      })),
      savedFromThisDay: { journalDeposits, payEntries },
    };
  }

  private async findReplay(
    clientGeneratedId: string,
    tradingDayId: string,
    client: Prisma.TransactionClient | PrismaService = this.prisma,
  ): Promise<DayReopening | null> {
    const existing = await client.dayReopening.findUnique({
      where: { id: clientGeneratedId },
      include: dayReopeningInclude,
    });
    if (existing === null) return null;
    if (existing.tradingDayId !== tradingDayId) {
      throw new ConflictException(
        'This request id was already used to reopen another day.',
      );
    }
    return toDayReopening(existing);
  }

  private async requireNoOpenDay(
    client: Prisma.TransactionClient | PrismaService = this.prisma,
  ): Promise<void> {
    const openDay = await client.tradingDay.findFirst({
      where: { status: TradingDayStatus.OPEN },
      select: { businessDate: true },
    });
    if (openDay === null) return;
    const openBusinessDate = toDateOnly(openDay.businessDate);
    throw new ConflictException({
      code: ReopenRefusal.OTHER_DAY_OPEN,
      message: `Close ${readableDate(openBusinessDate)} first. Only one day can be open at a time.`,
      openBusinessDate,
    });
  }
}
