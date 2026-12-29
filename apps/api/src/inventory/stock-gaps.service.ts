import { Injectable } from '@nestjs/common';
import { countedPieces, stockGap } from '@coffee-shop/shared';
import type {
  LaterStockChange,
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
import { reopeningCountedAfter } from './count-again';
import { firstShown } from './expected-amounts.service';
import {
  PackagingReconciliationService,
  type PackagingReconciliationTradingDay,
} from './packaging-reconciliation.service';
import { linePieces, savedLineSelect } from './saved-count-line';
import {
  latestStockCountCorrection,
  replacedStockCounts,
} from './stock-changes';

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
type GapLine = GapCount['lines'][number];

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

/** The count and what it corrects, the first one first. */
function versionsOf(count: GapCount, counts: GapCount[]): GapCount[] {
  const versions = [count];
  while (versions[0]!.correctsStockCountId !== null) {
    const corrected = versions[0]!.correctsStockCountId;
    versions.unshift(counts.find(({ id }) => id === corrected)!);
  }
  return versions;
}

const savedGap = (line: GapLine) =>
  stockGap(linePieces(line).totalQty, line.expectedQuantity);

/**
 * The corrected amounts beside the expected number of the first save. A
 * correction saves the expected number of its own moment. Without this, sending
 * the same amount again would hide what was entered in between.
 */
function linesAtCount(count: GapCount, counts: GapCount[]): GapLine[] {
  const versions = versionsOf(count, counts);
  return count.lines.map((line) => {
    const first = versions
      .flatMap(({ lines }) => lines)
      .find(
        ({ inventoryItemId, expectedQuantity }) =>
          inventoryItemId === line.inventoryItemId && expectedQuantity !== null,
      );
    if (
      !first ||
      line.expectedQuantity === null ||
      line.expectedQuantity === first.expectedQuantity
    ) {
      return line;
    }
    const atCount = { ...line, expectedQuantity: first.expectedQuantity };
    return line.gapReason === null && savedGap(atCount) === savedGap(first)
      ? {
          ...atCount,
          gapReason: first.gapReason,
          gapReasonNotes: first.gapReasonNotes,
        }
      : atCount;
  });
}

/** By item, as saved with the counts. An item without a gap is left out. */
function largestGaps(lines: GapLine[]): Map<string, number> {
  const gaps = new Map<string, number>();
  for (const line of lines) {
    const gap = savedGap(line);
    const largest = gaps.get(line.inventoryItemId) ?? 0;
    if (gap !== null && Math.abs(gap) > Math.abs(largest)) {
      gaps.set(line.inventoryItemId, gap);
    }
  }
  return gaps;
}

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
        await this.toGapCount(day, opening, counts, closingRows, (line, row) => {
          const now = expected.get(row.inventoryItemId) ?? null;
          return { expectedQty: line?.expectedQuantity ?? now, now };
        }),
      );
    }
    if (closing !== null) {
      result.push(
        await this.toGapCount(day, closing, counts, closingRows, (line, row) => ({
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
        where: { tradingDayId: id },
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
    const isCounted = (phase: StockCountPhase, after?: Date, before?: Date) =>
      saved.some(
        (count) =>
          count.phase === phase &&
          (!after || count.cutOffAt > after) &&
          (!before || count.cutOffAt < before),
      );
    return [
      ...[StockCountPhase.OPEN, StockCountPhase.CLOSE].flatMap((phase) => {
        const seen = shown.filter((row) => row.phase === phase);
        return seen.length === 0 || isCounted(phase)
          ? []
          : [{ phase: toPhase(phase), items: seen.map(toSeenItem) }];
      }),
      ...reopenings
        .filter(
          ({ reopenedAt, shownCountAgain }, index) =>
            shownCountAgain.length > 0 &&
            !isCounted(
              StockCountPhase.CLOSE,
              reopenedAt,
              reopenings[index + 1]?.reopenedAt,
            ),
        )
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
    dayCounts: GapCount[],
    comparedRows: PackagingReconciliationRow[],
    expectedFor: (
      line: GapLine | undefined,
      row: PackagingReconciliationRow,
    ) => { expectedQty: number | null; now: number | null },
  ): Promise<StockGapCount> {
    const lines = new Map(
      linesAtCount(count, dayCounts).map((line) => [line.inventoryItemId, line]),
    );
    const moved = new Map<string, { savedQty: number; nowQty: number }>();
    for (const row of comparedRows) {
      const line = lines.get(row.inventoryItemId);
      const savedQty = line?.expectedQuantity ?? null;
      const { now: nowQty } = expectedFor(line, row);
      if (savedQty !== null && nowQty !== null && savedQty !== nowQty) {
        moved.set(row.inventoryItemId, { savedQty, nowQty });
      }
    }
    const [items, first, laterChanges, reopening] = await Promise.all([
      this.prisma.inventoryItem.findMany({
        where: { id: { in: comparedRows.map((row) => row.inventoryItemId) } },
        select: { id: true, size: true, unit: true, createdAt: true },
      }),
      firstShown(this.prisma, day, count),
      moved.size === 0
        ? new Map<string, LaterStockChange>()
        : this.reconciliation.getLaterChanges(
            day,
            {
              phase: count.phase,
              cutOffAt: count.cutOffAt,
              recordedAt: versionsOf(count, dayCounts)[0]!.recordedAt,
            },
            moved,
          ),
      count.phase === StockCountPhase.CLOSE
        ? reopeningCountedAfter(this.prisma, day, count.cutOffAt)
        : null,
    ]);
    const itemById = new Map(items.map((item) => [item.id, item]));
    const earlierGaps = largestGaps(
      replacedStockCounts(dayCounts, count.phase).flatMap((replaced) =>
        linesAtCount(replaced, dayCounts),
      ),
    );

    return {
      phase: toPhase(count.phase),
      submittedByNameSnapshot: count.submittedByNameSnapshot,
      recordedAt: count.recordedAt.toISOString(),
      isCountAgain: reopening !== null,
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
        const { expectedQty } = expectedFor(line, row);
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
            firstExpectedQty:
              shown === undefined ||
              savedExpected === null ||
              shown.expectedQuantity === savedExpected
                ? null
                : shown.expectedQuantity,
            laterExpectedQty: moved.get(row.inventoryItemId)?.nowQty ?? null,
            laterChange: laterChanges.get(row.inventoryItemId) ?? null,
            earlierCountGapQty: earlierGaps.get(row.inventoryItemId) ?? null,
          },
        ];
      }),
    };
  }
}
