import { Injectable } from '@nestjs/common';
import {
  expectedStockParts,
  stockGapParts,
  stockPieces,
  toStockParts,
} from '@coffee-shop/shared';
import type {
  LaterStockChange,
  PackagingReconciliationRow,
  StockPlacesCount,
} from '@coffee-shop/shared';
import {
  CountMethod,
  MovementType,
  Prisma,
  StockBaseUnit,
  StockCountPhase,
  TradingDayStatus,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import type { SinceFullCountOf } from './half-counts';
import { newestCountedLines } from './newest-counted-lines';
import { linePieces, savedLineSelect, storablePieces } from './saved-count-line';
import {
  effectiveMovements,
  latestStockCountCorrection,
  type MovementRecord,
  movementSelect,
  readStockChanges,
  type SaleLineRecord,
  saleLineSelect,
  soldBy,
} from './stock-changes';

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
      id: true,
      inventoryItemId: true,
      ...savedLineSelect,
    },
  },
} satisfies Prisma.StockCountSelect;

type CountRecord = Prisma.StockCountGetPayload<{
  select: typeof countSelect;
}>;

/** The amount an item starts from, and when it was counted. */
interface StartingPoint {
  countLineId: string;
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
  return storablePieces(
    stockPieces(
      expectedStockParts({
        startingParts: pieceParts(startingQty),
        newStockParts: toStockParts(deliveriesQty),
        wastageParts: toStockParts(wastageQty),
        usedParts: toStockParts(soldQty),
      }),
    ),
  );
}

const gapInPieces = (actualQty: number | null, expectedQty: number | null) =>
  storablePieces(
    stockPieces(stockGapParts(pieceParts(actualQty), pieceParts(expectedQty))),
  );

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
    const figures = await this.figuresAt(tradingDay, count, itemIds, client);
    return new Map(
      itemIds.map((id) => [id, figures.get(id)?.expectedQty ?? null]),
    );
  }

  /**
   * For the owner's estimates: each cup and lid since its last full count before
   * `now`, up to any moment after that count.
   */
  async sinceFullCount(
    client: PackagingReconciliationClient,
    tradingDay: PackagingReconciliationTradingDay,
    now: Date,
    itemIds: string[],
  ): Promise<SinceFullCountOf> {
    if (itemIds.length === 0) return () => null;
    const starts = await this.startsOf(
      tradingDay,
      { phase: StockCountPhase.CLOSE, cutOffAt: now },
      itemIds,
      client,
    );
    const changesAt = await this.readChanges(tradingDay, starts, client);
    return (itemId, endsAt) => {
      const start = starts.get(itemId);
      const changes = changesAt(endsAt, itemId).get(itemId);
      if (!start || !changes) return null;
      return {
        countLineId: start.countLineId,
        startingParts: toStockParts(start.qty),
        newStockParts: toStockParts(changes.deliveriesQty),
        wastageParts: toStockParts(changes.wastageQty),
        usedParts: toStockParts(changes.soldQty),
        drinks: [],
      };
    };
  }

  /**
   * What moved the expected number of a count after it was saved. An item is left
   * out when that is not one kind of entry, or when the figures of then do not
   * give the number that the count saved.
   */
  async getLaterChanges(
    tradingDay: PackagingReconciliationTradingDay,
    count: { phase: StockCountPhase; cutOffAt: Date; recordedAt: Date },
    moved: Map<string, { savedQty: number; nowQty: number }>,
  ): Promise<Map<string, LaterStockChange>> {
    const itemIds = [...moved.keys()];
    const [then, now] = await Promise.all(
      [count.recordedAt, undefined].map((knownAt) =>
        this.figuresAt(tradingDay, count, itemIds, this.prisma, knownAt),
      ),
    );
    const changes = new Map<string, LaterStockChange>();
    for (const [id, { savedQty, nowQty }] of moved) {
      const before = then!.get(id);
      const after = now!.get(id);
      if (before?.expectedQty !== savedQty || after?.expectedQty !== nowQty) {
        continue;
      }
      const sold = after.soldQty - before.soldQty;
      const kinds = [
        sold > 0 && 'SALE_ENTERED',
        sold < 0 && 'SALE_VOIDED',
        after.deliveriesQty !== before.deliveriesQty && 'DELIVERY',
        after.wastageQty !== before.wastageQty && 'WASTAGE',
      ].filter((kind) => kind !== false) as LaterStockChange[];
      if (kinds.length === 1) changes.set(id, kinds[0]!);
    }
    return changes;
  }

  /** An item without a starting point is left out. */
  private async figuresAt(
    tradingDay: PackagingReconciliationTradingDay,
    count: { phase: StockCountPhase; cutOffAt: Date },
    itemIds: string[],
    client: PackagingReconciliationClient,
    knownAt?: Date,
  ): Promise<Map<string, StockChanges & { expectedQty: number | null }>> {
    if (itemIds.length === 0) return new Map();
    const starts = await this.startsOf(tradingDay, count, itemIds, client);
    const changesAt = await this.readChanges(
      tradingDay,
      starts,
      client,
      knownAt,
    );
    const changes = changesAt(count.cutOffAt);
    return new Map(
      [...starts].map(([id, { qty }]) => {
        const change = changes.get(id)!;
        return [id, { ...change, expectedQty: expectedPieces(qty, change) }];
      }),
    );
  }

  private async startsOf(
    tradingDay: PackagingReconciliationTradingDay,
    count: { phase: StockCountPhase; cutOffAt: Date },
    itemIds: string[],
    client: PackagingReconciliationClient,
  ): Promise<Map<string, StartingPoint>> {
    const { locationId, businessDate } = tradingDay;
    const openings =
      count.phase === StockCountPhase.OPEN
        ? []
        : await client.stockCount.findMany({
            where: { locationId, businessDate, phase: StockCountPhase.OPEN },
            select: countSelect,
          });
    return this.startingPoints(
      tradingDay,
      itemIds,
      latestStockCountCorrection(openings, StockCountPhase.OPEN),
      count.cutOffAt,
      client,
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
            ...soldBy(businessDate),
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
    const changesAt = await this.readChanges(tradingDay, starts, client);
    const changesSinceStart = changesAt(closing?.cutOffAt ?? null);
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
        const { totalQty: qty } = linePieces(line);
        if (qty === null) continue;
        starts.set(line.inventoryItemId, {
          countLineId: line.id,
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
      const { totalQty: qty } = linePieces(line);
      if (qty === null) continue;
      starts.set(line.inventoryItemId, {
        countLineId: line.id,
        qty,
        phase: line.phase,
        businessDate: line.businessDate,
        cutOffAt: line.cutOffAt,
      });
    }
    return starts;
  }

  /** Deliveries, wastage and sales after each item's start, up to one moment. */
  private async readChanges(
    tradingDay: PackagingReconciliationTradingDay,
    starts: Map<string, StartingPoint>,
    client: PackagingReconciliationClient,
    knownAt?: Date,
  ): Promise<
    (endsAt: Date | null, itemId?: string) => Map<string, StockChanges>
  > {
    // Items counted in the same count share one start.
    const groups = new Map<number, { start: StartingPoint; ids: string[] }>();
    for (const [itemId, start] of starts) {
      const key = start.cutOffAt.getTime();
      const group = groups.get(key) ?? { start, ids: [] };
      group.ids.push(itemId);
      groups.set(key, group);
    }

    const changesOfGroups: {
      ids: string[];
      changesAt: (endsAt: Date | null) => Map<string, StockChanges>;
    }[] = [];
    for (const { start, ids } of groups.values()) {
      const changesAfter = await readStockChanges(client, {
        tradingDay,
        starts: [start],
        knownAt,
        saleLines: {
          OR: [
            { productVariant: { cupInventoryItemId: { in: ids } } },
            { productVariant: { lidInventoryItemId: { in: ids } } },
          ],
        },
      });
      const known = new Map<number | undefined, Map<string, StockChanges>>();
      const changesAt = (endsAt: Date | null) => {
        const time = endsAt?.getTime();
        let changes = known.get(time);
        if (!changes) {
          const { movements, saleLines } = changesAfter(start, endsAt);
          changes = this.stockChanges(ids, movements, saleLines);
          known.set(time, changes);
        }
        return changes;
      };
      changesOfGroups.push({ ids, changesAt });
    }
    return (endsAt, itemId) =>
      new Map(
        changesOfGroups
          .filter(({ ids }) => itemId === undefined || ids.includes(itemId))
          .flatMap(({ changesAt }) => [...changesAt(endsAt)]),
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
