import { ConflictException } from '@nestjs/common';
import type { CountAgain } from '@coffee-shop/shared';
import { Prisma, StockCountPhase } from '@prisma/client';
import { readableDate } from './readable-date';

type Client = Pick<
  Prisma.TransactionClient,
  'dayReopening' | 'stockCount' | 'tradingDay'
>;

interface Day {
  id: string;
  locationId: string | null;
  businessDate: Date;
}

const closingCounts = ({ locationId, businessDate }: Day) => ({
  locationId,
  businessDate,
  phase: StockCountPhase.CLOSE,
});

const firstReopeningBetween = (
  client: Client,
  day: Day,
  after: Date | null,
  before: Date,
) =>
  client.dayReopening.findFirst({
    where: {
      tradingDayId: day.id,
      reopenedAt: { lt: before, ...(after && { gt: after }) },
    },
    orderBy: { reopenedAt: 'asc' },
    select: { id: true },
  });

/**
 * The reopening that makes a closing count of this time a new count (ADR 0030).
 * Null when no closing count was there before the day was opened again.
 */
export async function reopeningCountedAfter(
  client: Client,
  day: Day,
  cutOffAt: Date,
): Promise<string | null> {
  // An ordinary day needs only this question.
  if (!(await firstReopeningBetween(client, day, null, cutOffAt))) return null;
  const earlier = await client.stockCount.findFirst({
    where: { ...closingCounts(day), cutOffAt: { lt: cutOffAt } },
    orderBy: { cutOffAt: 'desc' },
    select: { cutOffAt: true },
  });
  if (earlier === null) return null;
  const reopening = await firstReopeningBetween(
    client,
    day,
    earlier.cutOffAt,
    cutOffAt,
  );
  return reopening?.id ?? null;
}

const nextDayOf = (client: Client, { locationId, businessDate }: Day) =>
  client.tradingDay.findFirst({
    where: { locationId, businessDate: { gt: businessDate } },
    orderBy: { businessDate: 'asc' },
    select: { businessDate: true },
  });

/** If staff can count again now, and what stands in the way. */
export async function countAgainNow(
  client: Client,
  day: Day,
): Promise<CountAgain | null> {
  const reopeningId = await reopeningCountedAfter(client, day, new Date());
  if (reopeningId === null) return null;
  const nextDay = await nextDayOf(client, day);
  return {
    reopeningId,
    laterBusinessDate: nextDay?.businessDate.toISOString().slice(0, 10) ?? null,
  };
}

const newerCountSaved = () =>
  new ConflictException({
    code: 'NEWER_COUNT_SAVED',
    message: 'Someone saved a newer closing count. This count was not saved.',
  });

async function refuseAfterLaterDay(client: Client, day: Day): Promise<void> {
  const nextDay = await nextDayOf(client, day);
  if (nextDay === null) return;
  throw new ConflictException({
    code: 'LATER_DAY_OPENED',
    message: `${readableDate(nextDay.businessDate)} was already opened, so what is there now is not the stock of ${readableDate(day.businessDate)}. This count was not saved. You can only correct the saved closing count.`,
  });
}

/** Refuses a new count when it would not be one of what is there now. */
export async function requireCountAgain(
  client: Client,
  day: Day,
  reopeningId: string,
): Promise<void> {
  await refuseAfterLaterDay(client, day);
  const current = await reopeningCountedAfter(client, day, new Date());
  if (current !== reopeningId) throw newerCountSaved();
}

/** For a page that does not know that the day already has a closing count. */
export async function refuseSecondCountAfterLaterDay(
  client: Client,
  day: Day,
): Promise<void> {
  const saved = await client.stockCount.findFirst({
    where: closingCounts(day),
    select: { id: true },
  });
  if (saved !== null) await refuseAfterLaterDay(client, day);
}

/** A correction of a count that a new count has replaced since. */
export async function refuseCorrectionOfReplaced(
  client: Client,
  day: Day,
  cutOffAt: Date,
): Promise<void> {
  const newest = await client.stockCount.findFirst({
    where: { ...closingCounts(day), cutOffAt: { gt: cutOffAt } },
    orderBy: { cutOffAt: 'desc' },
    select: { cutOffAt: true },
  });
  if (
    newest !== null &&
    (await firstReopeningBetween(client, day, cutOffAt, newest.cutOffAt))
  ) {
    throw newerCountSaved();
  }
}
