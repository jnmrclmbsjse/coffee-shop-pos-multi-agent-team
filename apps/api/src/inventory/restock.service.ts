import { Injectable } from '@nestjs/common';
import type {
  RestockAnswer,
  RestockBuyTask,
  RestockStatus,
  RestockStatusResult,
  RestockStatusRow,
  RestockTask,
  SavedCount,
  SizedItem,
  StockTarget,
} from '@coffee-shop/shared';
import {
  CountMethod as SharedCountMethod,
  nearestStockLevel,
  PARTS_PER_BASE_UNIT,
  restockNeed,
  savedLineCount,
  StockBaseUnit as SharedBaseUnit,
  StockLevel as SharedStockLevel,
  storageIsLow,
} from '@coffee-shop/shared';
import {
  CountMethod,
  Prisma,
  StockCountPhase,
  StockLevel,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import type { OpenTradingDay } from '../trading-day/trading-day.service';
import { TradingDayService } from '../trading-day/trading-day.service';
import { newestCountedLines } from './newest-counted-lines';
import { toSavedLine } from './saved-count-line';
import { latestStockCountCorrection } from './stock-changes';

interface QuantityBands {
  parQty: number | null;
  lowThreshold: number | null;
  urgentThreshold: number | null;
}

const levelStatus: Record<StockLevel, RestockStatus> = {
  EMPTY: 'URGENT',
  LOW: 'URGENT',
  QUARTER: 'LOW',
  ONE_THIRD: 'LOW',
  HALF: 'BELOW_PAR',
  TWO_THIRDS: 'BELOW_PAR',
  THREE_QUARTERS: 'ENOUGH',
  FULL: 'ENOUGH',
};

// Natural ordering of the level scale, fullest last. Used to compare a counted
// level against the configured par level for the day type.
const levelRank: Record<StockLevel, number> = {
  EMPTY: 0,
  LOW: 1,
  QUARTER: 2,
  ONE_THIRD: 3,
  HALF: 4,
  TWO_THIRDS: 5,
  THREE_QUARTERS: 6,
  FULL: 7,
};

const statusRank: Record<RestockStatus, number> = {
  URGENT: 0,
  LOW: 1,
  BELOW_PAR: 2,
  ENOUGH: 3,
};

export function quantityRestockStatus(
  counted: number,
  bands: QuantityBands | null,
): RestockStatus {
  if (bands === null) return 'ENOUGH';
  if (
    bands.urgentThreshold !== null &&
    counted <= bands.urgentThreshold
  ) {
    return 'URGENT';
  }
  if (
    bands.lowThreshold !== null &&
    counted <= bands.lowThreshold
  ) {
    return 'LOW';
  }
  if (bands.parQty !== null && counted < bands.parQty) {
    return 'BELOW_PAR';
  }
  return 'ENOUGH';
}

export function levelRestockStatus(
  level: StockLevel,
  parLevel: StockLevel | null = null,
): RestockStatus {
  const status = levelStatus[level];
  // Without a configured par level the fixed band mapping is all we have.
  if (parLevel === null) return status;
  // At or above par is never a restock need, however low the fixed band reads.
  if (levelRank[level] >= levelRank[parLevel]) return 'ENOUGH';
  // Below par keeps the absolute urgency of the band, but can never read as
  // ENOUGH — that would hide a genuine shortfall against a FULL par.
  return status === 'ENOUGH' ? 'BELOW_PAR' : status;
}

/** The more pressing of the two. Null counts as nothing to do. */
function worse(
  first: RestockStatus | null,
  second: RestockStatus | null,
): RestockStatus {
  const [status] = [first ?? 'ENOUGH', second ?? 'ENOUGH'].sort(
    (left, right) => statusRank[left] - statusRank[right],
  ) as [RestockStatus, RestockStatus];
  return status;
}

const restockLineInclude = {
  inventoryItem: { include: { parLevels: true } },
} satisfies Prisma.StockCountLineInclude;

const restockCountInclude = {
  lines: { include: restockLineInclude },
} satisfies Prisma.StockCountInclude;

type RestockLineRecord = Prisma.StockCountLineGetPayload<{
  include: typeof restockLineInclude;
}>;
type RestockItemRecord = RestockLineRecord['inventoryItem'];

interface RestockCount {
  id: string;
  phase: StockCountPhase;
  businessDate: Date;
  recordedAt: Date;
  cutOffAt: Date;
}

@Injectable()
export class RestockService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tradingDayService: TradingDayService,
  ) {}

  /** For the counter, which staff and the owner share. */
  getStatus(): Promise<RestockStatusResult> {
    return this.newestStatus({ hidesUncountedCups: true });
  }

  /** For the owner only: it has the numbers that Restock hides. */
  getBuyList(): Promise<RestockStatusResult> {
    return this.newestStatus({ hidesUncountedCups: false });
  }

  /**
   * What to refill and buy now, also between two business days. An item that the
   * latest count left out comes from its own last count.
   */
  private async newestStatus({
    hidesUncountedCups,
  }: {
    hidesUncountedCups: boolean;
  }): Promise<RestockStatusResult> {
    const openDay = await this.tradingDayService.findCurrentOpenDay();
    const day = openDay ?? (await this.lastDay());
    if (day === null) return this.emptyResult();

    const { count, rows } = await this.rowsForDay(day);
    const items = await this.prisma.inventoryItem.findMany({
      where: { active: true },
      include: { parLevels: true },
    });
    const activeIds = new Set(items.map(({ id }) => id));
    const comparedIds = new Set(
      items
        .filter(
          (item) =>
            item.reconciled && item.countMethod === CountMethod.QUANTITY,
        )
        .map(({ id }) => id),
    );
    const current = rows.filter((row) => activeIds.has(row.inventoryItemId));
    for (const row of current) activeIds.delete(row.inventoryItemId);
    const earlier = await this.earlierLines(day, [...activeIds]);
    const newestCount =
      count ??
      earlier
        .map(({ stockCount }) => stockCount)
        .sort(
          (left, right) =>
            right.businessDate.getTime() - left.businessDate.getTime() ||
            right.cutOffAt.getTime() - left.cutOffAt.getTime(),
        )[0] ??
      null;

    for (const line of earlier) activeIds.delete(line.inventoryItemId);
    const neverCounted = items
      .filter(({ id }) => newestCount !== null && activeIds.has(id))
      .map((item) => neverCountedRow(item, day))
      .filter(
        (row) =>
          row.par !== null ||
          row.parLevel !== null ||
          row.buyWhenStorageBelow != null,
      );

    const newestRows = [
      ...current,
      ...earlier.map((line) => this.toRow(line, line.stockCount, day)),
    ];
    const today = openDay?.businessDate.toISOString().slice(0, 10);
    return {
      ...this.toResult(newestCount, [
        ...newestRows.map((row) =>
          hidesUncountedCups &&
          comparedIds.has(row.inventoryItemId) &&
          row.countedOn !== today
            ? withoutNumbers(row)
            : row,
        ),
        ...neverCounted,
      ]),
      businessDay: this.tradingDayService.toResponse(openDay),
    };
  }

  /** The open day, or between two days the last one. */
  async newestDay(): Promise<OpenTradingDay | null> {
    return (
      (await this.tradingDayService.findCurrentOpenDay()) ?? this.lastDay()
    );
  }

  /** The latest count of one day, for the report of that day. */
  async getStatusForDay(day: OpenTradingDay): Promise<RestockStatusResult> {
    const { count, rows } = await this.rowsForDay(day);
    return {
      // The report has no place for an item without an answer at the counter.
      ...this.toResult(
        count,
        rows.filter((row) => row.quantity !== null || row.level !== null),
      ),
      businessDay: this.tradingDayService.toResponse(day),
    };
  }

  private async rowsForDay(
    day: OpenTradingDay,
  ): Promise<{ count: RestockCount | null; rows: RestockStatusRow[] }> {
    const counts = await this.prisma.stockCount.findMany({
      where: {
        locationId: day.locationId,
        businessDate: day.businessDate,
        phase: {
          in: [StockCountPhase.OPEN, StockCountPhase.CLOSE],
        },
      },
      include: restockCountInclude,
    });
    const count =
      latestStockCountCorrection(counts, StockCountPhase.CLOSE) ??
      latestStockCountCorrection(counts, StockCountPhase.OPEN);
    return {
      count,
      rows: count?.lines.map((line) => this.toRow(line, count, day)) ?? [],
    };
  }

  private async earlierLines(day: OpenTradingDay, itemIds: string[]) {
    const newest = await newestCountedLines(this.prisma, {
      locationId: day.locationId,
      itemIds,
      businessDate: { upTo: day.businessDate },
      needs: 'ANY',
    });
    return this.prisma.stockCountLine.findMany({
      where: { id: { in: newest.map(({ id }) => id) } },
      include: { ...restockLineInclude, stockCount: true },
    });
  }

  /** The shop has no location rows yet, as in TradingDayService. */
  private lastDay(): Promise<OpenTradingDay | null> {
    return this.prisma.tradingDay.findFirst({
      where: { locationId: null },
      orderBy: { businessDate: 'desc' },
      select: {
        id: true,
        locationId: true,
        businessDate: true,
        dayType: true,
        openingFloatCents: true,
        openedAt: true,
        openedByStaffMember: { select: { displayName: true } },
      },
    });
  }

  private toResult(
    count: RestockCount | null,
    rows: RestockStatusRow[],
  ): Omit<RestockStatusResult, 'businessDay'> {
    rows.sort((left, right) => {
      const byStatus = statusRank[left.status] - statusRank[right.status];
      if (byStatus !== 0) return byStatus;
      if (left.critical !== right.critical) {
        return left.critical ? -1 : 1;
      }
      return left.itemName.localeCompare(right.itemName);
    });
    return {
      hasCount: count !== null,
      selectedPhase: count === null ? null : toPhase(count.phase),
      selectedCountId: count?.id ?? null,
      selectedCountRecordedAt: count?.recordedAt.toISOString() ?? null,
      rows,
    };
  }

  private emptyResult(): RestockStatusResult {
    return {
      businessDay: this.tradingDayService.toResponse(null),
      ...this.toResult(null, []),
    };
  }

  private toRow(
    line: RestockLineRecord,
    count: RestockCount,
    day: OpenTradingDay,
  ): RestockStatusRow {
    const item = line.inventoryItem;
    const par = parOf(item, day);
    const isLevel = item.countMethod === CountMethod.LEVEL;
    const sizes = toSizedItem(item);
    const saved = toSavedLine(line);
    const counted: SavedCount = {
      ...saved,
      storageByPack: line.storageByPack ?? false,
      openOneMeasured: line.openOneMeasured ?? false,
    };
    const target: StockTarget | null = par && {
      parQty: par.parQty,
      parLevel: par.parLevel as SharedStockLevel | null,
    };
    const answer = restockNeed(sizes, counted, target);
    const refill = refillTask(answer, line, par);
    const buy = buyTask(answer, sizes, counted, par);
    const hasTarget = (isLevel ? par?.parLevel : par?.parQty) != null;
    const mayHaveOpenOne =
      line.openLevel === null &&
      (item.openOneMeasured || counted.openOneMeasured);
    const isOut =
      counterIsEmpty(line) && line.storageQuarters === 0 && !mayHaveOpenOne;

    return {
      ...itemPart(item, par),
      quantity: line.quantity,
      level: line.level as SharedStockLevel | null,
      openLevel: line.openLevel as SharedStockLevel | null,
      storageQuarters: line.storageQuarters,
      countedByPack: isLevel || counted.storageByPack,
      totalQuantity: line.quantity === null ? null : savedLineCount(saved),
      countedOn: count.businessDate.toISOString().slice(0, 10),
      countedPhase: toPhase(count.phase),
      refill,
      buy,
      buyReason:
        buy &&
        (shortageStatus(answer, sizes, par) ? 'BELOW_TARGET' : 'STORAGE_LOW'),
      reason: answer.reason,
      status:
        !hasTarget && isOut
          ? 'URGENT'
          : answer.status === 'NONE' || !hasTarget
            ? worse(counterStatus(line, par), buy?.status ?? null)
            : worse(refill?.status ?? null, buy?.status ?? null),
      notes: line.notes,
    };
  }
}

/**
 * Last night's cups are nearly the number that staff must not see before they
 * count (ADR 0035). The amounts to refill and buy would give it away too.
 */
const withoutNumbers = (row: RestockStatusRow): RestockStatusRow => ({
  ...row,
  quantity: null,
  storageQuarters: null,
  totalQuantity: null,
  refill: null,
  buy: null,
  buyReason: null,
  reason: 'COUNT_FIRST',
  status: 'ENOUGH',
  notes: null,
});

const parOf = (item: RestockItemRecord, day: OpenTradingDay) =>
  item.parLevels.find(({ dayType }) => dayType === day.dayType) ?? null;

/** What a row says about the item itself, whatever was counted. */
function itemPart(item: RestockItemRecord, par: RestockPar | null) {
  const isLevel = item.countMethod === CountMethod.LEVEL;
  return {
    inventoryItemId: item.id,
    itemName: item.name,
    critical: item.critical,
    size: item.size,
    unit: item.unit,
    ...toSizedItem(item),
    countMethod: isLevel ? SharedCountMethod.LEVEL : SharedCountMethod.QUANTITY,
    par: isLevel ? null : (par?.parQty ?? null),
    parLevel: isLevel
      ? ((par?.parLevel ?? null) as SharedStockLevel | null)
      : null,
  };
}

const neverCountedRow = (
  item: RestockItemRecord,
  day: OpenTradingDay,
): RestockStatusRow => ({
  ...itemPart(item, parOf(item, day)),
  quantity: null,
  level: null,
  openLevel: null,
  storageQuarters: null,
  totalQuantity: null,
  refill: null,
  buy: null,
  buyReason: null,
  reason: 'NOT_COUNTED_YET',
  status: 'ENOUGH',
  notes: null,
});

const toPhase = (phase: StockCountPhase) =>
  phase === StockCountPhase.CLOSE ? ('close' as const) : ('open' as const);

function toSizedItem(item: RestockItemRecord): SizedItem {
  return {
    countMethod: item.countMethod as SharedCountMethod,
    baseUnit: item.baseUnit as SharedBaseUnit | null,
    fullSize: item.fullSize,
    packName: item.packName,
    packSize: item.packSize,
    storageByPack: item.storageByPack,
    openOneMeasured: item.openOneMeasured,
    buyWhenStorageBelow: item.buyWhenStorageBelow,
  };
}

type RestockPar = RestockItemRecord['parLevels'][number];

/** The counter alone against its target. */
function counterStatus(
  { quantity, level }: Pick<RestockLineRecord, 'quantity' | 'level'>,
  par: RestockPar | null,
): RestockStatus | null {
  if (level !== null) return levelRestockStatus(level, par?.parLevel ?? null);
  return quantity === null ? null : quantityRestockStatus(quantity, par);
}

const counterIsEmpty = ({
  quantity,
  openLevel,
}: Pick<RestockLineRecord, 'quantity' | 'openLevel'>) =>
  quantity === 0 && (openLevel ?? StockLevel.EMPTY) === StockLevel.EMPTY;

/** The owner's low and urgent limits only rank a row that is already listed. */
function refillTask(
  answer: RestockAnswer,
  line: RestockLineRecord,
  par: RestockPar | null,
): RestockTask | null {
  if (answer.status === 'NONE' || answer.refill === null) return null;
  return {
    ...answer.refill,
    // A how-full item is only refilled when its open one is empty.
    status:
      line.level !== null || counterIsEmpty(line)
        ? 'URGENT'
        : worse(counterStatus(line, par), 'BELOW_PAR'),
  };
}

function buyTask(
  answer: RestockAnswer,
  item: SizedItem,
  counted: SavedCount,
  par: RestockPar | null,
): RestockBuyTask | null {
  if (answer.buy === null) return null;
  return {
    ...answer.buy,
    status: worse(
      shortageStatus(answer, item, par),
      storageIsLow(item, counted) ? 'LOW' : null,
    ),
  };
}

/** Null when the owner's storage limit is the only reason to buy. */
function shortageStatus(
  answer: RestockAnswer,
  item: SizedItem,
  par: RestockPar | null,
): RestockStatus | null {
  if (answer.status === 'NONE') return null;
  if (answer.status === 'COUNTER_ONLY') {
    return answer.counterEmpty && answer.refill === null ? 'URGENT' : null;
  }
  return answer.belowTarget
    ? totalStockStatus(answer.totalParts, item, par)
    : null;
}

/** For counter and storage together, when they are below the target. */
export function totalStockStatus(
  totalParts: number,
  item: SizedItem,
  par: RestockPar | null,
): RestockStatus {
  if (totalParts === 0) return 'URGENT';
  const fullSize = item.fullSize ?? 1;
  const total =
    item.countMethod === SharedCountMethod.LEVEL
      ? {
          quantity: null,
          level: nearestStockLevel(totalParts, fullSize),
        }
      : {
          quantity: totalParts / (fullSize * PARTS_PER_BASE_UNIT),
          level: null,
        };
  return worse(counterStatus(total, par), 'BELOW_PAR');
}
