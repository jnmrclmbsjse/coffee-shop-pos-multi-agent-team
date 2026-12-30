import {
  OrderStatus,
  Prisma,
  SaleKind,
  StockCountPhase,
} from '@prisma/client';
import { lateClosingEnds } from '../trading-day/shop-date';

/**
 * What changed the stock between two counts (ADR 0030). The same rules of time
 * count for cups and lids and for ingredients.
 */

type Client = Pick<
  Prisma.TransactionClient,
  'tradingDay' | 'dayClosing' | 'stockCount' | 'stockMovement' | 'saleLine'
>;

export const movementSelect = {
  id: true,
  businessDate: true,
  inventoryItemId: true,
  type: true,
  quantity: true,
  baseUnit: true,
  recordedAt: true,
  correctsStockMovementId: true,
} satisfies Prisma.StockMovementSelect;

export type MovementRecord = Prisma.StockMovementGetPayload<{
  select: typeof movementSelect;
}>;

export const saleLineSelect = {
  quantity: true,
  packagingServingsSnapshot: true,
  productVariant: {
    select: {
      cupInventoryItemId: true,
      lidInventoryItemId: true,
    },
  },
} satisfies Prisma.SaleLineSelect;

export type SaleLineRecord = Prisma.SaleLineGetPayload<{
  select: typeof saleLineSelect;
}>;

const datedSaleLineSelect = {
  ...saleLineSelect,
  productVariantId: true,
  productNameSnapshot: true,
  shotChange: true,
  sale: {
    select: {
      completedAt: true,
      tradingDay: { select: { businessDate: true } },
    },
  },
} satisfies Prisma.SaleLineSelect;

type DatedSaleLine = Prisma.SaleLineGetPayload<{
  select: typeof datedSaleLineSelect;
}>;

/** When a business day ended, to place entries that were added to it later. */
interface DayEnd {
  firstClosedAt: Date | null;
  nextDayOpenedAt: Date | null;
  closingCutOffAt: Date | null;
}

interface CorrectableStockCount {
  id: string;
  phase: StockCountPhase;
  recordedAt: Date;
  correctsStockCountId: string | null;
}

/** The newest version of each count of a phase, the newest count first. */
function correctedStockCounts<T extends CorrectableStockCount>(
  counts: T[],
  phase: StockCountPhase,
): T[] {
  const phaseCounts = counts.filter((count) => count.phase === phase);
  const correctedIds = new Set(
    phaseCounts.flatMap((count) =>
      count.correctsStockCountId === null
        ? []
        : [count.correctsStockCountId],
    ),
  );
  const chainLeaves = phaseCounts.filter(
    (count) => !correctedIds.has(count.id),
  );

  chainLeaves.sort(
    (left, right) =>
      right.recordedAt.getTime() - left.recordedAt.getTime() ||
      right.id.localeCompare(left.id),
  );
  return chainLeaves;
}

export function latestStockCountCorrection<
  T extends CorrectableStockCount,
>(counts: T[], phase: StockCountPhase): T | null {
  return correctedStockCounts(counts, phase)[0] || null;
}

/** The counts of a phase that a new count, not a correction, replaced. */
export const replacedStockCounts = <T extends CorrectableStockCount>(
  counts: T[],
  phase: StockCountPhase,
): T[] => correctedStockCounts(counts, phase).slice(1);

/**
 * The newest row of each entry. A correction is recorded later than the entry
 * it replaces, but it happened when the first entry was recorded.
 */
export function effectiveMovements(movements: MovementRecord[]): MovementRecord[] {
  const byId = new Map(movements.map((movement) => [movement.id, movement]));
  const correctedIds = new Set(
    movements.map(({ correctsStockMovementId }) => correctsStockMovementId),
  );
  return movements
    .filter(({ id }) => !correctedIds.has(id))
    .map((newest) => {
      let first = newest;
      while (first.correctsStockMovementId !== null) {
        first = byId.get(first.correctsStockMovementId)!;
      }
      return { ...newest, recordedAt: first.recordedAt };
    });
}

function earliest(...times: (Date | null)[]): Date | null {
  const known = times.filter((time) => time !== null);
  return known.length === 0
    ? null
    : new Date(Math.min(...known.map((time) => time.getTime())));
}

/**
 * An entry added after its day was over, because the day was opened again, is
 * about something that happened before that day's closing count.
 */
function happenedAt(
  recordedAt: Date,
  dayOverAt: Date | null,
  day: DayEnd | undefined,
): Date {
  if (dayOverAt === null || recordedAt <= dayOverAt) return recordedAt;
  return day?.closingCutOffAt ?? dayOverAt;
}

/**
 * A day that is opened again the same evening can still sell a drink after its
 * closing count. The next morning a sale for it is one that was forgotten.
 */
function salesEndAt(
  { businessDate }: { businessDate: Date },
  day: DayEnd | undefined,
): Date | null {
  const firstClosedAt = day?.firstClosedAt ?? null;
  const eveningEndsAt = lateClosingEnds(businessDate);
  return earliest(
    day?.nextDayOpenedAt ?? null,
    firstClosedAt && firstClosedAt > eveningEndsAt
      ? firstClosedAt
      : firstClosedAt && eveningEndsAt,
  );
}

/**
 * Completed sales, without the ones cancelled by the end of this business
 * day. A later cancellation must not change an earlier day.
 */
export function soldBy(
  businessDate: Date,
  knownAt?: Date,
): Prisma.SaleWhereInput {
  return {
    status: OrderStatus.COMPLETED,
    kind: SaleKind.PURCHASE,
    corrections: {
      none: {
        kind: SaleKind.VOID,
        tradingDay: { businessDate: { lte: businessDate } },
        ...(knownAt && { recordedAt: { lte: knownAt } }),
      },
    },
  };
}

async function dayEnds(
  locationId: string | null,
  businessDate: { gte: Date; lte: Date },
  client: Client,
): Promise<Map<number, DayEnd>> {
  const [days, dayAfter, closings, counts] = await Promise.all([
    client.tradingDay.findMany({
      where: { locationId, businessDate },
      orderBy: { businessDate: 'asc' },
      select: { id: true, businessDate: true, openedAt: true },
    }),
    client.tradingDay.findFirst({
      where: { locationId, businessDate: { gt: businessDate.lte } },
      orderBy: { businessDate: 'asc' },
      select: { openedAt: true },
    }),
    client.dayClosing.findMany({
      where: { tradingDay: { locationId, businessDate } },
      select: { tradingDayId: true, closedAt: true },
    }),
    client.stockCount.findMany({
      where: { locationId, businessDate, phase: StockCountPhase.CLOSE },
      select: {
        id: true,
        phase: true,
        businessDate: true,
        recordedAt: true,
        cutOffAt: true,
        correctsStockCountId: true,
      },
    }),
  ]);

  return new Map(
    days.map((day, index) => {
      const time = day.businessDate.getTime();
      const closingCount = latestStockCountCorrection(
        counts.filter((count) => count.businessDate.getTime() === time),
        StockCountPhase.CLOSE,
      );
      return [
        time,
        {
          firstClosedAt: earliest(
            ...closings
              .filter(({ tradingDayId }) => tradingDayId === day.id)
              .map(({ closedAt }) => closedAt),
          ),
          nextDayOpenedAt: (days[index + 1] ?? dayAfter)?.openedAt ?? null,
          closingCutOffAt: closingCount?.cutOffAt ?? null,
        },
      ];
    }),
  );
}

/** The time from which something counts: the cut-off of a count. */
export interface ChangesStart {
  businessDate: Date;
  cutOffAt: Date;
}

export interface StockChanges {
  movements: MovementRecord[];
  saleLines: DatedSaleLine[];
}

/**
 * Reads everything up to the end of the day once, from the oldest of `starts`.
 * The answer gives the deliveries, wastage and sold drinks after one start, up to
 * `endsAt`, or up to the end of the day without it. With `knownAt`, everything is
 * as it was recorded at that moment.
 */
export async function readStockChanges(
  client: Client,
  {
    tradingDay: { locationId, businessDate: lastDate },
    starts,
    saleLines: whereSaleLine = {},
    knownAt,
  }: {
    tradingDay: { locationId: string | null; businessDate: Date };
    starts: ChangesStart[];
    saleLines?: Prisma.SaleLineWhereInput;
    knownAt?: Date;
  },
): Promise<(start: ChangesStart, endsAt: Date | null) => StockChanges> {
  if (starts.length === 0) throw new Error('Stock changes need a start');
  const businessDate = {
    gte: earliest(...starts.map((start) => start.businessDate))!,
    lte: lastDate,
  };
  const [movements, saleLines, ends] = await Promise.all([
    client.stockMovement.findMany({
      where: {
        locationId,
        businessDate,
        ...(knownAt && { recordedAt: { lte: knownAt } }),
      },
      select: movementSelect,
    }),
    client.saleLine.findMany({
      where: {
        sale: {
          ...soldBy(lastDate, knownAt),
          completedAt: {
            gt: earliest(...starts.map((start) => start.cutOffAt))!,
            lte: knownAt,
          },
          tradingDay: { locationId, businessDate },
        },
        ...whereSaleLine,
      },
      select: datedSaleLineSelect,
    }),
    dayEnds(locationId, businessDate, client),
  ]);
  const movedAt = effectiveMovements(movements).map((movement) => {
    const day = ends.get(movement.businessDate.getTime());
    const dayOverAt = earliest(
      day?.firstClosedAt ?? null,
      day?.nextDayOpenedAt ?? null,
    );
    return { movement, time: happenedAt(movement.recordedAt, dayOverAt, day) };
  });
  const soldAt = saleLines.map((line) => {
    const day = ends.get(line.sale.tradingDay.businessDate.getTime());
    const dayOverAt = salesEndAt(line.sale.tradingDay, day);
    return { line, time: happenedAt(line.sale.completedAt!, dayOverAt, day) };
  });

  return (start, endsAt) => {
    const inWindow = (date: Date, time: Date) =>
      date >= start.businessDate &&
      time > start.cutOffAt &&
      (endsAt === null || time <= endsAt);
    return {
      movements: movedAt
        .filter(({ movement, time }) => inWindow(movement.businessDate, time))
        .map(({ movement }) => movement),
      saleLines: soldAt
        .filter(
          ({ line: { sale }, time }) =>
            sale.completedAt! > start.cutOffAt &&
            inWindow(sale.tradingDay.businessDate, time),
        )
        .map(({ line }) => line),
    };
  };
}
