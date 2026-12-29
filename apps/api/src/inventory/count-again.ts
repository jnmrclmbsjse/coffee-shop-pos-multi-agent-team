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

const newestReopeningBetween = (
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
    orderBy: { reopenedAt: 'desc' },
    select: { id: true, reopenedAt: true },
  });

/**
 * The newest reopening before a closing count of this time, when it makes that
 * count a new one (ADR 0030). Null when no closing count was there before it.
 */
export async function reopeningCountedAfter(
  client: Client,
  day: Day,
  cutOffAt: Date,
): Promise<{ id: string; reopenedAt: Date } | null> {
  // An ordinary day needs only this question.
  if (!(await newestReopeningBetween(client, day, null, cutOffAt))) return null;
  const earlier = await client.stockCount.findFirst({
    where: { ...closingCounts(day), cutOffAt: { lt: cutOffAt } },
    orderBy: { cutOffAt: 'desc' },
    select: { cutOffAt: true },
  });
  if (earlier === null) return null;
  return newestReopeningBetween(client, day, earlier.cutOffAt, cutOffAt);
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
  const reopening = await reopeningCountedAfter(client, day, new Date());
  if (reopening === null) return null;
  const [nextDay, correction] = await Promise.all([
    nextDayOf(client, day),
    client.stockCount.findFirst({
      where: {
        ...closingCounts(day),
        correctsStockCountId: { not: null },
        recordedAt: { gt: reopening.reopenedAt },
      },
      select: { id: true },
    }),
  ]);
  return {
    reopeningId: reopening.id,
    laterBusinessDate: nextDay?.businessDate.toISOString().slice(0, 10) ?? null,
    correctedSince: correction !== null,
  };
}

const newerCountSaved = (phase: StockCountPhase = StockCountPhase.CLOSE) =>
  new ConflictException({
    code: 'NEWER_COUNT_SAVED',
    message: `Someone saved a newer ${phase === StockCountPhase.OPEN ? 'opening' : 'closing'} count. This count was not saved.`,
  });

/** Refuses a count that would replace one that its page did not show. */
export async function refuseUnseenCount(
  client: Client,
  { locationId, businessDate }: Day,
  phase: StockCountPhase,
  seenStockCountId: string | null,
): Promise<void> {
  // The same one as on the count sheet.
  const newest = await client.stockCount.findFirst({
    where: { locationId, businessDate, phase },
    orderBy: [{ recordedAt: 'desc' }, { id: 'desc' }],
    select: { id: true },
  });
  if (newest !== null && newest.id !== seenStockCountId) {
    throw newerCountSaved(phase);
  }
}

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
  if (current === null) throw newerCountSaved();
  if (current.id !== reopeningId) {
    throw new ConflictException({
      code: 'DAY_OPENED_AGAIN',
      message:
        'The day was closed and opened again. This count was not saved.',
    });
  }
}

/**
 * For a page that does not know that a reopened day already has a closing count.
 * A missed day that is opened late can still be counted twice.
 */
export async function refuseSecondCountAfterLaterDay(
  client: Client,
  day: Day,
): Promise<void> {
  const [reopening, saved] = await Promise.all([
    newestReopeningBetween(client, day, null, new Date()),
    client.stockCount.findFirst({
      where: closingCounts(day),
      select: { id: true },
    }),
  ]);
  if (reopening !== null && saved !== null) {
    await refuseAfterLaterDay(client, day);
  }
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
    (await newestReopeningBetween(client, day, cutOffAt, newest.cutOffAt))
  ) {
    throw newerCountSaved();
  }
}
