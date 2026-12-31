import { Prisma, StockCountPhase } from '@prisma/client';
import type { StoredCountLine, StoredSuggestion } from './saved-count-line';

export interface NewestCountedLine extends StoredCountLine, StoredSuggestion {
  id: string;
  inventoryItemId: string;
  phase: StockCountPhase;
  businessDate: Date;
  cutOffAt: Date;
}

/** An estimate after more days without a count is worth nothing. */
const OLDEST_START_DAYS = 31;

export function oldestStart(businessDate: Date): Date {
  const oldest = new Date(businessDate);
  oldest.setUTCDate(oldest.getUTCDate() - OLDEST_START_DAYS);
  return oldest;
}

const utcTimestamp = (value: Date) =>
  Prisma.sql`${value.toISOString()}::timestamp`;
const utcDate = (value: Date) =>
  Prisma.sql`${value.toISOString().slice(0, 10)}::date`;

const NEEDED_ANSWERS = {
  ANY: Prisma.empty,
  STORAGE: Prisma.sql`AND line.storage_quarters IS NOT NULL`,
  COUNTER_AND_STORAGE: Prisma.sql`
    AND line.storage_quarters IS NOT NULL
    AND line.quantity IS NOT NULL`,
  // Every answer that the count asked for, also of an item counted by level.
  ALL_ASKED: Prisma.sql`
    AND line.storage_quarters IS NOT NULL
    AND (
      line.level IS NOT NULL
      OR (
        line.quantity IS NOT NULL
        AND (line.open_one_measured IS NOT TRUE OR line.open_level IS NOT NULL)
      )
    )`,
};

/**
 * The newest line with the needed answers for each item. Counts that were
 * corrected are left out. The business day decides before the time does: a
 * count can be added to an earlier day that was opened again.
 */
export function newestCountedLines(
  client: Pick<Prisma.TransactionClient, '$queryRaw'>,
  scope: {
    locationId: string | null;
    itemIds: string[];
    businessDate: { upTo: Date } | { before: Date };
    since?: Date;
    cutOffBefore?: Date;
    /** Leaves out the closing counts of this day, for a count that replaces them. */
    notClosingOf?: Date;
    needs: keyof typeof NEEDED_ANSWERS;
  },
): Promise<NewestCountedLine[]> {
  const dateScope =
    'upTo' in scope.businessDate
      ? Prisma.sql`stock_count.business_date <= ${utcDate(scope.businessDate.upTo)}`
      : Prisma.sql`stock_count.business_date < ${utcDate(scope.businessDate.before)}`;
  const sinceScope = scope.since
    ? Prisma.sql`AND stock_count.business_date >= ${utcDate(scope.since)}`
    : Prisma.empty;
  const cutOffScope = scope.cutOffBefore
    ? Prisma.sql`AND stock_count.cut_off_at < ${utcTimestamp(scope.cutOffBefore)}`
    : Prisma.empty;
  const closingScope = scope.notClosingOf
    ? Prisma.sql`AND NOT (stock_count.phase = 'CLOSE' AND stock_count.business_date = ${utcDate(scope.notClosingOf)})`
    : Prisma.empty;

  return client.$queryRaw<NewestCountedLine[]>(Prisma.sql`
    SELECT DISTINCT ON (line.inventory_item_id)
      line.id AS "id",
      line.inventory_item_id AS "inventoryItemId",
      line.quantity AS "quantity",
      line.level::text AS "level",
      line.open_level::text AS "openLevel",
      line.storage_quarters AS "storageQuarters",
      line.storage_by_pack AS "storageByPack",
      line.open_one_measured AS "openOneMeasured",
      line.base_unit::text AS "baseUnit",
      line.full_size AS "fullSize",
      line.pack_name AS "packName",
      line.pack_size AS "packSize",
      line.accepted_counter_parts AS "acceptedCounterParts",
      line.accepted_full_size AS "acceptedFullSize",
      line.suggestion_response::text AS "suggestionResponse",
      line.suggested_quantity AS "suggestedQuantity",
      line.suggested_level::text AS "suggestedLevel",
      stock_count.phase::text AS "phase",
      stock_count.business_date AS "businessDate",
      stock_count.cut_off_at AS "cutOffAt"
    FROM stock_count_lines AS line
    INNER JOIN stock_counts AS stock_count
      ON stock_count.id = line.stock_count_id
    WHERE line.inventory_item_id = ANY(${scope.itemIds}::uuid[])
      AND stock_count.location_id IS NOT DISTINCT FROM ${scope.locationId}::uuid
      AND ${dateScope}
      ${sinceScope}
      ${cutOffScope}
      ${closingScope}
      ${NEEDED_ANSWERS[scope.needs]}
      AND NOT EXISTS (
        SELECT 1
        FROM stock_counts AS correction
        WHERE correction.corrects_stock_count_id = stock_count.id
      )
    ORDER BY
      line.inventory_item_id,
      stock_count.business_date DESC,
      stock_count.cut_off_at DESC,
      stock_count.phase DESC,
      stock_count.recorded_at DESC
  `);
}
