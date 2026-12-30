import { Injectable, Logger } from '@nestjs/common';
import {
  estimatedNeed,
  guideSizes,
  NO_ITEM_SIZES,
  toStockParts,
} from '@coffee-shop/shared';
import type {
  RestockStatusResult,
  RestockStatusRow,
  SizedItem,
  StockEstimate,
} from '@coffee-shop/shared';
import {
  CountMethod,
  type ParLevel,
  type Prisma,
  StockCountPhase,
  TradingDayStatus,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import type { OpenTradingDay } from '../trading-day/trading-day.service';
import { newCutOff } from './counted-day';
import { IngredientGuideService } from './ingredient-guide.service';
import { PackagingReconciliationService } from './packaging-reconciliation.service';
import { readAtOneMoment } from './query-time-limit';
import { RestockService, totalStockStatus } from './restock.service';

/** What the last count did not say about an item. */
type NotCounted = Pick<StockEstimate, 'notCountedOn' | 'missingPlace'>;

interface ExpectedTotal {
  parts: number;
  mayBeTooHighFor: string[];
}

/**
 * The owner's list of what to buy. An item that staff forgot to count gets an
 * estimate from its last full count (ADR 0041). It is only an answer: nothing is
 * saved, and the item stays "not counted".
 */
@Injectable()
export class BuyListService {
  private readonly logger = new Logger(BuyListService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly restock: RestockService,
    private readonly guide: IngredientGuideService,
    private readonly packaging: PackagingReconciliationService,
  ) {}

  async getBuyList(): Promise<RestockStatusResult> {
    const result = await this.restock.getBuyList();
    try {
      return { ...result, rows: await this.withEstimates(result.rows) };
    } catch (error) {
      // Without estimates, the list is what it was before there were any.
      this.logger.error(
        'The Buy list has no estimates',
        error instanceof Error ? error.stack : String(error),
      );
      return result;
    }
  }

  private async withEstimates(
    rows: RestockStatusRow[],
  ): Promise<RestockStatusRow[]> {
    const day = await this.restock.newestDay();
    if (day === null) return rows;
    return readAtOneMoment(this.prisma, async (client) => {
      const dueOn = await lastCountDue(client, day);
      const missed = new Map<string, NotCounted>();
      for (const row of rows) {
        const notCounted = dueOn && notCountedOf(row, dueOn);
        if (notCounted) missed.set(row.inventoryItemId, notCounted);
      }
      if (missed.size === 0) return rows;

      const items = await client.inventoryItem.findMany({
        where: { id: { in: [...missed.keys()] } },
        select: {
          id: true,
          reconciled: true,
          countMethod: true,
          parLevels: { where: { dayType: day.dayType } },
        },
      });
      const expected = await this.expectedTotals(client, day, items);
      const parOf = new Map(items.map(({ id, parLevels }) => [id, parLevels[0]]));
      return rows.map((row) => {
        const notCounted = missed.get(row.inventoryItemId);
        const total = expected.get(row.inventoryItemId);
        return notCounted && total
          ? {
              ...row,
              estimate: toEstimate(
                row,
                notCounted,
                total,
                parOf.get(row.inventoryItemId) ?? null,
              ),
            }
          : row;
      });
    });
  }

  /** Counter and storage together, as they should be now. */
  private async expectedTotals(
    client: Prisma.TransactionClient,
    day: OpenTradingDay,
    items: { id: string; reconciled: boolean; countMethod: CountMethod }[],
  ): Promise<Map<string, ExpectedTotal>> {
    const cutOffAt = await newCutOff(client, day);
    const isCompared = (item: (typeof items)[number]) =>
      item.reconciled && item.countMethod === CountMethod.QUANTITY;
    const cups = await this.packaging.getExpectedAt(
      day,
      { phase: StockCountPhase.CLOSE, cutOffAt },
      items.filter(isCompared).map(({ id }) => id),
      client,
    );
    const ingredients = await this.guide.expectedAt(
      client,
      day,
      cutOffAt,
      items.filter((item) => !isCompared(item)).map(({ id }) => id),
    );
    const totals = new Map<string, ExpectedTotal>();
    for (const [id, pieces] of cups) {
      if (pieces === null) continue;
      totals.set(id, { parts: toStockParts(pieces), mayBeTooHighFor: [] });
    }
    for (const [id, { line }] of ingredients) {
      if (line.expectedParts === null) continue;
      totals.set(id, { parts: line.expectedParts, mayBeTooHighFor: line.drinks });
    }
    return totals;
  }
}

/**
 * The newest day whose closing count was due: a day that is closed, or an open
 * one that already has its closing count.
 */
async function lastCountDue(
  client: Prisma.TransactionClient,
  { locationId, businessDate }: OpenTradingDay,
): Promise<string | null> {
  const upTo = { locationId, businessDate: { lte: businessDate } };
  const newestFirst = {
    orderBy: { businessDate: 'desc' },
    select: { businessDate: true },
  } as const;
  const [closedDay, closingCount] = await Promise.all([
    client.tradingDay.findFirst({
      where: { ...upTo, status: TradingDayStatus.CLOSED },
      ...newestFirst,
    }),
    client.stockCount.findFirst({
      where: { ...upTo, phase: StockCountPhase.CLOSE },
      ...newestFirst,
    }),
  ]);
  const dates = [closedDay, closingCount].flatMap((found) =>
    found === null ? [] : [found.businessDate.toISOString().slice(0, 10)],
  );
  return dates.sort().at(-1) ?? null;
}

/** Null for an item that was counted when it should have been: that always wins. */
function notCountedOf(
  row: RestockStatusRow,
  dueOn: string,
): NotCounted | null {
  // Never counted, so there is nothing to work from.
  if (row.countedOn === undefined) return null;
  const isInTime =
    row.countedOn > dueOn ||
    (row.countedOn === dueOn && row.countedPhase === 'close');
  if (!isInTime) return { notCountedOn: dueOn, missingPlace: null };
  // Half a count that already says what to buy is still a real count.
  if (row.reason !== 'HALF_COUNTED' || row.buy) return null;
  return {
    notCountedOn: row.countedOn,
    missingPlace: row.storageQuarters == null ? 'STORAGE' : 'COUNTER',
  };
}

const sizesOfRow = (row: RestockStatusRow): SizedItem => ({
  ...NO_ITEM_SIZES,
  countMethod: row.countMethod,
  baseUnit: row.baseUnit ?? null,
  fullSize: row.fullSize ?? null,
  packName: row.packName ?? null,
  packSize: row.packSize ?? null,
  storageByPack: row.storageByPack ?? false,
  openOneMeasured: row.openOneMeasured ?? false,
  buyWhenStorageBelow: row.buyWhenStorageBelow ?? null,
});

/** Null when the total says nothing about buying: there is no target. */
function toEstimate(
  row: RestockStatusRow,
  notCounted: NotCounted,
  { parts, mayBeTooHighFor }: ExpectedTotal,
  par: ParLevel | null,
): StockEstimate | null {
  const item = sizesOfRow(row);
  const need =
    guideSizes(item) &&
    estimatedNeed(item, parts, { parQty: row.par, parLevel: row.parLevel });
  if (!need) return null;
  const left = Math.max(0, parts);
  return {
    ...notCounted,
    parts: left,
    mayBeTooHighFor,
    buy: need.buy
      ? {
          ...need.buy,
          status: need.belowTarget ? totalStockStatus(left, item, par) : 'LOW',
        }
      : // The total cannot tell that storage is over the limit again.
        need.storageLimitNotChecked && row.buyReason === 'STORAGE_LOW'
        ? (row.buy ?? null)
        : null,
    storageLimitNotChecked: need.storageLimitNotChecked,
  };
}
