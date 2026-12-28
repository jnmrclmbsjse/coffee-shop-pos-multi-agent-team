import { Injectable } from '@nestjs/common';
import {
  expectedStockParts,
  stockGapParts,
  stockPieces,
  toStockParts,
} from '@coffee-shop/shared';
import type {
  PackagingReconciliationRow,
  StockPlacesCount,
} from '@coffee-shop/shared';
import {
  CountMethod,
  MovementType,
  OrderStatus,
  Prisma,
  SaleKind,
  StockBaseUnit,
  StockCountPhase,
  TradingDayStatus,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { lateClosingEnds } from '../trading-day/shop-date';
import { newestCountedLines } from './newest-counted-lines';
import { linePieces, savedLineSelect } from './saved-count-line';

export interface PackagingReconciliationTradingDay {
  id: string;
  locationId: string | null;
  businessDate: Date;
}

type PackagingReconciliationClient =
  | PrismaService
  | Prisma.TransactionClient;

const countSelect = {
  id: true,
  phase: true,
  recordedAt: true,
  cutOffAt: true,
  correctsStockCountId: true,
  lines: {
    select: {
      inventoryItemId: true,
      ...savedLineSelect,
    },
  },
} satisfies Prisma.StockCountSelect;

type CountRecord = Prisma.StockCountGetPayload<{
  select: typeof countSelect;
}>;

const movementSelect = {
  id: true,
  businessDate: true,
  inventoryItemId: true,
  type: true,
  quantity: true,
  baseUnit: true,
  recordedAt: true,
  correctsStockMovementId: true,
} satisfies Prisma.StockMovementSelect;

type MovementRecord = Prisma.StockMovementGetPayload<{
  select: typeof movementSelect;
}>;

const saleLineSelect = {
  quantity: true,
  packagingServingsSnapshot: true,
  productVariant: {
    select: {
      cupInventoryItemId: true,
      lidInventoryItemId: true,
    },
  },
} satisfies Prisma.SaleLineSelect;

type SaleLineRecord = Prisma.SaleLineGetPayload<{
  select: typeof saleLineSelect;
}>;

/** The amount an item starts from, and when it was counted. */
interface StartingPoint {
  qty: number;
  phase: StockCountPhase;
  businessDate: Date;
  cutOffAt: Date;
}

interface StockChanges {
  deliveriesQty: number;
  wastageQty: number;
  soldQty: number;
}

const pieceParts = (pieces: number | null) =>
  pieces === null ? null : toStockParts(pieces);

function expectedPieces(
  startingQty: number | null,
  { deliveriesQty, wastageQty, soldQty }: StockChanges,
): number | null {
  return stockPieces(
    expectedStockParts({
      startingParts: pieceParts(startingQty),
      newStockParts: toStockParts(deliveriesQty),
      wastageParts: toStockParts(wastageQty),
      usedParts: toStockParts(soldQty),
    }),
  );
}

const gapInPieces = (actualQty: number | null, expectedQty: number | null) =>
  stockPieces(stockGapParts(pieceParts(actualQty), pieceParts(expectedQty)));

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

export function latestStockCountCorrection<
  T extends CorrectableStockCount,
>(counts: T[], phase: StockCountPhase): T | null {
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
  return chainLeaves[0] || null;
}

/**
 * The newest row of each entry. A correction is recorded later than the entry
 * it replaces, but it happened when the first entry was recorded.
 */
function effectiveMovements(movements: MovementRecord[]): MovementRecord[] {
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
 * Compares what should be left of each cup and lid with what was counted
 * (ADR 0030). It is worked out from the counts, deliveries, wastage and sales
 * each time. LEVEL items have no number to compare.
 */
@Injectable()
export class PackagingReconciliationService {
  constructor(private readonly prisma: PrismaService) {}

  /** The figures as the records are now. Closing a day saves these. */
  getForTradingDay(
    tradingDay: PackagingReconciliationTradingDay,
    client: PackagingReconciliationClient = this.prisma,
  ): Promise<PackagingReconciliationRow[]> {
    return this.compare(tradingDay, client, []);
  }

  /**
   * What should be there at one moment, for a count that staff make then. Null
   * without a starting point.
   */
  async getExpectedAt(
    tradingDay: PackagingReconciliationTradingDay,
    count: { phase: StockCountPhase; cutOffAt: Date },
    itemIds: string[],
    client: PackagingReconciliationClient = this.prisma,
  ): Promise<Map<string, number | null>> {
    if (itemIds.length === 0) return new Map();
    const { locationId, businessDate } = tradingDay;
    const openings =
      count.phase === StockCountPhase.OPEN
        ? []
        : await client.stockCount.findMany({
            where: { locationId, businessDate, phase: StockCountPhase.OPEN },
            select: countSelect,
          });
    const starts = await this.startingPoints(
      tradingDay,
      itemIds,
      latestStockCountCorrection(openings, StockCountPhase.OPEN),
      count.cutOffAt,
      client,
    );
    const changes = await this.changesSince(
      tradingDay,
      starts,
      count.cutOffAt,
      client,
    );
    return new Map(
      itemIds.map((id) => {
        const start = starts.get(id);
        return [
          id,
          start === undefined
            ? null
            : expectedPieces(start.qty, changes.get(id)!),
        ];
      }),
    );
  }

  private async compare(
    tradingDay: PackagingReconciliationTradingDay,
    client: PackagingReconciliationClient,
    savedItemIds: string[],
  ): Promise<PackagingReconciliationRow[]> {
    // An item stays in the report of a closed day after it is no longer compared.
    const comparedItem = {
      OR: [
        { reconciled: true, countMethod: CountMethod.QUANTITY },
        { id: { in: savedItemIds } },
      ],
    } satisfies Prisma.InventoryItemWhereInput;
    const { locationId, businessDate } = tradingDay;
    const [counts, movements, saleLines, storageCount] = await Promise.all([
      client.stockCount.findMany({
        where: {
          locationId,
          businessDate,
          phase: {
            in: [StockCountPhase.OPEN, StockCountPhase.CLOSE],
          },
        },
        select: countSelect,
      }),
      client.stockMovement.findMany({
        where: { locationId, businessDate },
        select: movementSelect,
      }),
      client.saleLine.findMany({
        where: {
          sale: {
            tradingDayId: tradingDay.id,
            ...this.soldBy(businessDate),
          },
        },
        select: saleLineSelect,
      }),
      client.stockCount.findFirst({
        where: {
          locationId,
          businessDate: { lte: businessDate },
          lines: {
            some: {
              storageQuarters: { not: null },
              inventoryItem: comparedItem,
            },
          },
        },
        select: { id: true },
      }),
    ]);
    const dayMovements = effectiveMovements(movements);

    const participatingItemIds = new Set<string>();
    for (const count of counts) {
      for (const line of count.lines) {
        participatingItemIds.add(line.inventoryItemId);
      }
    }
    for (const movement of dayMovements) {
      participatingItemIds.add(movement.inventoryItemId);
    }
    for (const line of saleLines) {
      if (line.productVariant.cupInventoryItemId !== null) {
        participatingItemIds.add(
          line.productVariant.cupInventoryItemId,
        );
      }
      if (line.productVariant.lidInventoryItemId !== null) {
        participatingItemIds.add(
          line.productVariant.lidInventoryItemId,
        );
      }
    }

    const items = await client.inventoryItem.findMany({
      where: {
        AND: [
          comparedItem,
          {
            OR: [
              { active: true },
              { id: { in: [...participatingItemIds, ...savedItemIds] } },
            ],
          },
        ],
      },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      select: { id: true, name: true },
    });

    if (items.length === 0) return [];

    const itemIds = items.map((item) => item.id);
    const opening = latestStockCountCorrection(counts, StockCountPhase.OPEN);
    const closing = latestStockCountCorrection(counts, StockCountPhase.CLOSE);
    const openingCounts = this.placesCounts(opening);
    const closingCounts = this.placesCounts(closing);

    // Until the shop first counts cups or lids in storage, a day compares the counter only, as
    // it did before. After that a blank storage box means "half counted".
    const countsStorage = storageCount !== null;
    const starts = countsStorage
      ? await this.startingPoints(
          tradingDay,
          itemIds,
          opening,
          closing?.cutOffAt ?? null,
          client,
        )
      : new Map<string, StartingPoint>();
    const changesSinceStart = await this.changesSince(
      tradingDay,
      starts,
      closing?.cutOffAt ?? null,
      client,
    );
    const dayChanges = this.stockChanges(itemIds, dayMovements, saleLines);

    return items.map((item) => {
      const openingCount = openingCounts.get(item.id) ?? null;
      const closingCount = closingCounts.get(item.id) ?? null;
      const start = starts.get(item.id) ?? null;
      const changes = changesSinceStart.get(item.id) ?? dayChanges.get(item.id)!;
      const compared = (count: StockPlacesCount | null) =>
        (countsStorage ? count?.totalQty : count?.counterQty) ?? null;
      const openingQty = compared(openingCount);
      const actualQty = compared(closingCount);
      const expectedQty = expectedPieces(
        countsStorage ? (start?.qty ?? null) : openingQty,
        changes,
      );

      return {
        inventoryItemId: item.id,
        itemName: item.name,
        basis: countsStorage
          ? ('COUNTER_AND_STORAGE' as const)
          : ('COUNTER_ONLY' as const),
        openingCount,
        closingCount,
        startingPoint:
          start === null
            ? null
            : {
                qty: start.qty,
                phase:
                  start.phase === StockCountPhase.OPEN
                    ? ('open' as const)
                    : ('close' as const),
                businessDate: start.businessDate.toISOString().slice(0, 10),
              },
        openingQty,
        ...changes,
        expectedQty,
        actualQty,
        varianceQty: gapInPieces(actualQty, expectedQty),
      };
    });
  }

  /**
   * The rows for a report. A closed day shows the expected, actual and gap that
   * its newest closing saved. An open day, also one opened again, has the
   * figures of now (ADR 0026).
   */
  async getReportForTradingDay(
    tradingDay: PackagingReconciliationTradingDay,
  ): Promise<PackagingReconciliationRow[]> {
    const closing = await this.prisma.dayClosing.findFirst({
      where: {
        tradingDayId: tradingDay.id,
        tradingDay: { status: TradingDayStatus.CLOSED },
      },
      orderBy: { closedAt: 'desc' },
      select: {
        lines: {
          select: {
            inventoryItemId: true,
            expectedQty: true,
            actualQty: true,
            varianceQty: true,
          },
        },
      },
    });
    const saved = new Map(
      closing?.lines.map(({ inventoryItemId, ...figures }) => [
        inventoryItemId,
        figures,
      ]),
    );
    const rows = await this.compare(tradingDay, this.prisma, [...saved.keys()]);
    return rows.map((row) => ({ ...row, ...saved.get(row.inventoryItemId) }));
  }

  /**
   * Completed sales, without the ones cancelled by the end of this business
   * day. A later cancellation must not change an earlier day.
   */
  private soldBy(businessDate: Date): Prisma.SaleWhereInput {
    return {
      status: OrderStatus.COMPLETED,
      kind: SaleKind.PURCHASE,
      corrections: {
        none: {
          kind: SaleKind.VOID,
          tradingDay: { businessDate: { lte: businessDate } },
        },
      },
    };
  }

  /**
   * The opening count, when both places were counted before `endsAt`, the time
   * of the count that is compared.
   * Otherwise the newest count of an earlier day with both.
   */
  private async startingPoints(
    tradingDay: PackagingReconciliationTradingDay,
    itemIds: string[],
    opening: CountRecord | null,
    endsAt: Date | null,
    client: PackagingReconciliationClient,
  ): Promise<Map<string, StartingPoint>> {
    const starts = new Map<string, StartingPoint>();
    if (
      opening !== null &&
      (endsAt === null || opening.cutOffAt < endsAt)
    ) {
      for (const line of opening.lines) {
        const qty = linePieces(line).totalQty;
        if (qty === null) continue;
        starts.set(line.inventoryItemId, {
          qty,
          phase: StockCountPhase.OPEN,
          businessDate: tradingDay.businessDate,
          cutOffAt: opening.cutOffAt,
        });
      }
    }

    const missingIds = itemIds.filter((id) => !starts.has(id));
    if (missingIds.length === 0) return starts;
    const earlierLines = await newestCountedLines(client, {
      locationId: tradingDay.locationId,
      itemIds: missingIds,
      businessDate: { before: tradingDay.businessDate },
      cutOffBefore: endsAt ?? undefined,
      needs: 'COUNTER_AND_STORAGE',
    });
    for (const line of earlierLines) {
      const qty = linePieces(line).totalQty;
      if (qty === null) continue;
      starts.set(line.inventoryItemId, {
        qty,
        phase: line.phase,
        businessDate: line.businessDate,
        cutOffAt: line.cutOffAt,
      });
    }
    return starts;
  }

  /** Deliveries, wastage and sales after each item's start, up to `endsAt`. */
  private async changesSince(
    tradingDay: PackagingReconciliationTradingDay,
    starts: Map<string, StartingPoint>,
    endsAt: Date | null,
    client: PackagingReconciliationClient,
  ): Promise<Map<string, StockChanges>> {
    // Items counted in the same count share one start.
    const groups = new Map<number, { start: StartingPoint; ids: string[] }>();
    for (const [itemId, start] of starts) {
      const key = start.cutOffAt.getTime();
      const group = groups.get(key) ?? { start, ids: [] };
      group.ids.push(itemId);
      groups.set(key, group);
    }

    const changes = new Map<string, StockChanges>();
    for (const { start, ids } of groups.values()) {
      const businessDate = {
        gte: start.businessDate,
        lte: tradingDay.businessDate,
      };
      const [movements, saleLines, dayEnds] = await Promise.all([
        client.stockMovement.findMany({
          where: { locationId: tradingDay.locationId, businessDate },
          select: movementSelect,
        }),
        client.saleLine.findMany({
          where: {
            sale: {
              ...this.soldBy(tradingDay.businessDate),
              completedAt: { gt: start.cutOffAt },
              tradingDay: { locationId: tradingDay.locationId, businessDate },
            },
            OR: [
              { productVariant: { cupInventoryItemId: { in: ids } } },
              { productVariant: { lidInventoryItemId: { in: ids } } },
            ],
          },
          select: {
            ...saleLineSelect,
            sale: {
              select: {
                completedAt: true,
                tradingDay: { select: { businessDate: true } },
              },
            },
          },
        }),
        this.dayEnds(tradingDay.locationId, businessDate, client),
      ]);
      const inWindow = (time: Date) =>
        time > start.cutOffAt && (endsAt === null || time <= endsAt);

      const movementsInWindow = effectiveMovements(movements).filter(
        (movement) => {
          const day = dayEnds.get(movement.businessDate.getTime());
          const dayOverAt = earliest(
            day?.firstClosedAt ?? null,
            day?.nextDayOpenedAt ?? null,
          );
          return inWindow(happenedAt(movement.recordedAt, dayOverAt, day));
        },
      );
      const saleLinesInWindow = saleLines.filter(({ sale }) => {
        const day = dayEnds.get(sale.tradingDay.businessDate.getTime());
        return inWindow(
          happenedAt(sale.completedAt!, salesEndAt(sale.tradingDay, day), day),
        );
      });
      for (const [itemId, change] of this.stockChanges(
        ids,
        movementsInWindow,
        saleLinesInWindow,
      )) {
        changes.set(itemId, change);
      }
    }
    return changes;
  }

  private async dayEnds(
    locationId: string | null,
    businessDate: { gte: Date; lte: Date },
    client: PackagingReconciliationClient,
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

  private stockChanges(
    itemIds: string[],
    movements: MovementRecord[],
    saleLines: SaleLineRecord[],
  ): Map<string, StockChanges> {
    const changes = new Map<string, StockChanges>(
      itemIds.map((id) => [
        id,
        { deliveriesQty: 0, wastageQty: 0, soldQty: 0 },
      ]),
    );
    const add = (
      itemId: string | null,
      kind: keyof StockChanges,
      quantity: number,
    ) => {
      const change = itemId === null ? undefined : changes.get(itemId);
      if (change !== undefined) change[kind] += quantity;
    };

    for (const { inventoryItemId, type, quantity, baseUnit } of movements) {
      // From before the item was compared: 24,000 ml are not 24,000 cups.
      if (baseUnit && baseUnit !== StockBaseUnit.PIECE) continue;
      add(
        inventoryItemId,
        type === MovementType.DELIVERY ? 'deliveriesQty' : 'wastageQty',
        quantity,
      );
    }
    for (const line of saleLines) {
      const packagingQuantity =
        line.quantity * line.packagingServingsSnapshot;
      add(
        line.productVariant.cupInventoryItemId,
        'soldQty',
        packagingQuantity,
      );
      add(
        line.productVariant.lidInventoryItemId,
        'soldQty',
        packagingQuantity,
      );
    }
    return changes;
  }

  private placesCounts(
    count: CountRecord | null,
  ): Map<string, StockPlacesCount> {
    return new Map(
      count?.lines.map((line) => [
        line.inventoryItemId,
        linePieces(line),
      ]),
    );
  }
}
