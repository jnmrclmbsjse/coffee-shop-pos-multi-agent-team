import { ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { OpenTradingDay } from '../trading-day/trading-day.service';
import { readableDate } from './readable-date';

/** Closing a day takes the same lock, so nothing can be added after a close. */
export async function lockOpenDay(
  transaction: Prisma.TransactionClient,
  openDay: OpenTradingDay,
  closedMessage: string,
): Promise<void> {
  const locked = await transaction.$queryRaw<unknown[]>(
    Prisma.sql`SELECT "id" FROM "trading_days" WHERE "id" = ${openDay.id}::uuid AND "status" = 'OPEN' FOR UPDATE`,
  );
  if (locked.length === 0) throw new ConflictException(closedMessage);
}

/** The page sends the day it shows. An older page sends none. */
export function refuseOtherDay(
  openDay: OpenTradingDay,
  countedDate: string | undefined,
): void {
  const openBusinessDate = openDay.businessDate.toISOString().slice(0, 10);
  if (countedDate && countedDate !== openBusinessDate) {
    throw new ConflictException({
      code: 'OTHER_DAY_OPEN',
      message: `The open day is now ${readableDate(openDay.businessDate)}. Check that your numbers are for that day before you save this count.`,
      openBusinessDate,
    });
  }
}

/**
 * Now, or the start of the next day when this day was opened again after
 * that one began. Its count still comes before everything of the next day.
 */
export async function newCutOff(
  client: Pick<Prisma.TransactionClient, 'tradingDay'>,
  openDay: OpenTradingDay,
): Promise<Date> {
  const nextDay = await client.tradingDay.findFirst({
    where: {
      locationId: openDay.locationId,
      businessDate: { gt: openDay.businessDate },
    },
    orderBy: { businessDate: 'asc' },
    select: { openedAt: true },
  });
  const now = new Date();
  return nextDay !== null && nextDay.openedAt < now ? nextDay.openedAt : now;
}
