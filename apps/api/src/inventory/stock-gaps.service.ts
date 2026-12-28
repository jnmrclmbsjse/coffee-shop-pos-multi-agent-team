import { Injectable } from '@nestjs/common';
import { countedPieces, stockGap } from '@coffee-shop/shared';
import type {
  PackagingReconciliationRow,
  StockGapCount,
  StockGapReason,
  StockGapRow,
  StockGapSeen,
  StockGapsReport,
} from '@coffee-shop/shared';
import { Prisma, StockCountPhase } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { TradingDayService } from '../trading-day/trading-day.service';
import { firstShown } from './expected-amounts.service';
import {
  PackagingReconciliationService,
  type PackagingReconciliationTradingDay,
} from './packaging-reconciliation.service';
import { linePieces, savedLineSelect } from './saved-count-line';
import { latestStockCountCorrection } from './stock-changes';

const gapCountSelect = {
  id: true,
  phase: true,
  recordedAt: true,
  cutOffAt: true,
  correctsStockCountId: true,
  submittedByNameSnapshot: true,
  lines: {
    select: {
      inventoryItemId: true,
      ...savedLineSelect,
      expectedQuantity: true,
      firstTotalQuantity: true,
      gapReason: true,
      gapReasonNotes: true,
    },
  },
} satisfies Prisma.StockCountSelect;

type GapCount = Prisma.StockCountGetPayload<{ select: typeof gapCountSelect }>;

const NOT_COUNTED = { counterQty: null, storageQty: null, totalQty: null };

const toPhase = (phase: StockCountPhase): StockGapSeen['phase'] =>
  phase === StockCountPhase.OPEN ? 'open' : 'close';

const seenOrder = [
  { shownAt: 'asc' as const },
  { inventoryItem: { name: 'asc' as const } },
];
const seenSelect = {
  quantity: true,
  storageQuarters: true,
  expectedQuantity: true,
  shownAt: true,
  inventoryItem: { select: { id: true, name: true, size: true } },
} satisfies Prisma.ShownCountAgainAmountSelect;

const toSeenItem = (
  row: Prisma.ShownCountAgainAmountGetPayload<{ select: typeof seenSelect }>,
) => ({
  inventoryItemId: row.inventoryItem.id,
  itemName: row.inventoryItem.name,
  size: row.inventoryItem.size,
  firstQty: countedPieces(row),
  expectedQty: row.expectedQuantity,
  seenAt: row.shownAt.toISOString(),
});

/** Counted, expected, gap and reason of each cup and lid, for the owner. */
@Injectable()
export class StockGapsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tradingDayService: TradingDayService,
    private readonly reconciliation: PackagingReconciliationService,
  ) {}

  async getForDate(businessDate: string): Promise<StockGapsReport> {
    const day = await this.tradingDayService.findByBusinessDate(businessDate);
    if (day === null) return { businessDate, counts: [], seenWithoutCount: [] };
    const [counts, seenWithoutCount] = await Promise.all([
      this.getForDay(day),
      this.getSeenWithoutCount(day),
    ]);
    return { businessDate, counts, seenWithoutCount };
  }

  /** The newest opening and closing count of a day, when there is one. */
  async getForDay(
    day: PackagingReconciliationTradingDay,
  ): Promise<StockGapCount[]> {
    const { locationId, businessDate } = day;
    const [closingRows, counts] = await Promise.all([
      this.reconciliation.getReportForTradingDay(day),
      this.prisma.stockCount.findMany({
        where: { locationId, businessDate },
        select: gapCountSelect,
      }),
    ]);
    const comparesStorage = closingRows.some(
      (row) => row.basis === 'COUNTER_AND_STORAGE',
    );
    const opening = latestStockCountCorrection(counts, StockCountPhase.OPEN);
    const closing = latestStockCountCorrection(counts, StockCountPhase.CLOSE);
    const result: StockGapCount[] = [];
    // Before storage was counted, an opening count was compared with nothing.
    if (opening !== null && comparesStorage) {
      const expected = await this.reconciliation.getExpectedAt(
        day,
        opening,
        closingRows.map((row) => row.inventoryItemId),
      );
      result.push(
        await this.toGapCount(day, opening, closingRows, (line, row) => {
          const now = expected.get(row.inventoryItemId) ?? null;
          return { expectedQty: line?.expectedQuantity ?? now, now };
        }),
      );
    }
    if (closing !== null) {
      result.push(
        await this.toGapCount(day, closing, closingRows, (line, row) => ({
          expectedQty: line?.expectedQuantity ?? row.expectedQty,
          now: row.expectedQty,
        })),
      );
    }
    return result;
  }

  /**
   * The numbers that staff saw for an opening or closing count that nobody
   * saved, also when they began to count again. Without this, the owner would
   * never know.
   */
  async getSeenWithoutCount({
    id,
    locationId,
    businessDate,
  }: PackagingReconciliationTradingDay): Promise<StockGapSeen[]> {
    const [shown, reopenings, saved] = await Promise.all([
      this.prisma.shownExpectedAmount.findMany({
        where: { tradingDayId: id },
        orderBy: seenOrder,
        select: { phase: true, ...seenSelect },
      }),
      this.prisma.dayReopening.findMany({
        where: { tradingDayId: id, shownCountAgain: { some: {} } },
        orderBy: { reopenedAt: 'asc' },
        select: {
          reopenedAt: true,
          shownCountAgain: { orderBy: seenOrder, select: seenSelect },
        },
      }),
      this.prisma.stockCount.findMany({
        where: { locationId, businessDate },
        select: { phase: true, cutOffAt: true },
      }),
    ]);
    const isCounted = (phase: StockCountPhase, after?: Date) =>
      saved.some(
        (count) => count.phase === phase && (!after || count.cutOffAt > after),
      );
    return [
      ...[StockCountPhase.OPEN, StockCountPhase.CLOSE].flatMap((phase) => {
        const seen = shown.filter((row) => row.phase === phase);
        return seen.length === 0 || isCounted(phase)
          ? []
          : [{ phase: toPhase(phase), items: seen.map(toSeenItem) }];
      }),
      ...reopenings
        .filter(({ reopenedAt }) => !isCounted(StockCountPhase.CLOSE, reopenedAt))
        .map(({ shownCountAgain }) => ({
          phase: 'close' as const,
          isCountAgain: true,
          items: shownCountAgain.map(toSeenItem),
        })),
    ];
  }

  private async toGapCount(
    day: PackagingReconciliationTradingDay,
    count: GapCount,
    comparedRows: PackagingReconciliationRow[],
    expectedFor: (
      line: GapCount['lines'][number] | undefined,
      row: PackagingReconciliationRow,
    ) => { expectedQty: number | null; now: number | null },
  ): Promise<StockGapCount> {
    const [items, first] = await Promise.all([
      this.prisma.inventoryItem.findMany({
        where: { id: { in: comparedRows.map((row) => row.inventoryItemId) } },
        select: { id: true, size: true, unit: true, createdAt: true },
      }),
      firstShown(this.prisma, day, count),
    ]);
    const itemById = new Map(items.map((item) => [item.id, item]));
    const lines = new Map(
      count.lines.map((line) => [line.inventoryItemId, line]),
    );

    return {
      phase: toPhase(count.phase),
      submittedByNameSnapshot: count.submittedByNameSnapshot,
      recordedAt: count.recordedAt.toISOString(),
      rows: comparedRows.flatMap((row): StockGapRow[] => {
        const item = itemById.get(row.inventoryItemId)!;
        const line = lines.get(row.inventoryItemId);
        // An item added later was not skipped by this count.
        if (line === undefined && item.createdAt > count.recordedAt) return [];
        const { counterQty, storageQty, totalQty } = line
          ? linePieces(line)
          : NOT_COUNTED;
        const comparesCounterOnly = row.basis === 'COUNTER_ONLY';
        const countedQty = comparesCounterOnly
          ? counterQty
          : totalQty;
        const { expectedQty, now } = expectedFor(line, row);
        const isBlank = counterQty === null && storageQty === null;
        const isHalf = !isBlank && countedQty === null;
        const savedExpected = line?.expectedQuantity ?? null;
        const shown = first.get(row.inventoryItemId);
        const firstQty = line?.firstTotalQuantity ?? shown?.total ?? null;
        // The number did not reach staff, or it was lost while saving.
        const numberNotLoaded =
          countedQty !== null &&
          (savedExpected === null) !== (firstQty === null);
        return [
          {
            inventoryItemId: row.inventoryItemId,
            itemName: row.itemName,
            size: item.size,
            unit: item.unit,
            state: isBlank
              ? 'NOT_COUNTED'
              : isHalf
                ? 'HALF_COUNTED'
                : 'COUNTED',
            missingPlace: !isHalf
              ? null
              : counterQty === null
                ? 'COUNTER'
                : 'STORAGE',
            countedQty,
            expectedQty,
            gapQty: stockGap(countedQty, expectedQty),
            reasonAsked: savedExpected !== null && firstQty !== null,
            reason: (line?.gapReason ?? null) as StockGapReason | null,
            reasonNotes: line?.gapReasonNotes ?? null,
            numberNotLoaded,
            firstQty,
            firstSeenAt: shown?.shownAt.toISOString() ?? null,
            laterExpectedQty:
              savedExpected !== null && now !== null && now !== savedExpected
                ? now
                : null,
          },
        ];
      }),
    };
  }
}
