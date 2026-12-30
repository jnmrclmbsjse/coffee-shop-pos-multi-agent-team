import {
  completedCount,
  type PlaceChanges,
  placesAfter,
  type SizedItem,
  type StockPlaces,
} from '@coffee-shop/shared';
import type { Prisma } from '@prisma/client';
import { oldestStart } from './newest-counted-lines';
import { savedLineSelect, toAnswers } from './saved-count-line';

/** What happened to an item after its last full count, up to one moment. */
export interface SinceFullCount extends PlaceChanges {
  countLineId: string;
  startingParts: number;
  /** Sold without a recipe, so there can be less. */
  drinks: string[];
}

export interface ExpectedStock extends StockPlaces {
  mayBeTooHighFor: string[];
}

export type SinceFullCountAt = (endsAt: Date) => Map<string, SinceFullCount>;

/** The items of one count share a moment, so it is worked out once. */
export function remembered(sinceFullCount: SinceFullCountAt): SinceFullCountAt {
  const known = new Map<number, Map<string, SinceFullCount>>();
  return (endsAt) => {
    const since = known.get(endsAt.getTime()) ?? sinceFullCount(endsAt);
    known.set(endsAt.getTime(), since);
    return since;
  };
}

const countedLineSelect = {
  id: true,
  inventoryItemId: true,
  stockCount: { select: { cutOffAt: true } },
  ...savedLineSelect,
} satisfies Prisma.StockCountLineSelect;

type CountedLine = Prisma.StockCountLineGetPayload<{
  select: typeof countedLineSelect;
}>;

/** Every counted line of these items, in the order of `newestCountedLines`. */
export async function readCountedLines(
  client: Pick<Prisma.TransactionClient, 'stockCountLine'>,
  { locationId, businessDate }: { locationId: string | null; businessDate: Date },
  itemIds: string[],
): Promise<Map<string, CountedLine[]>> {
  const lines = await client.stockCountLine.findMany({
    where: {
      inventoryItemId: { in: itemIds },
      stockCount: {
        locationId,
        businessDate: { gte: oldestStart(businessDate), lte: businessDate },
        corrections: { none: {} },
      },
    },
    orderBy: [
      { stockCount: { businessDate: 'asc' } },
      { stockCount: { cutOffAt: 'asc' } },
      { stockCount: { phase: 'asc' } },
      { stockCount: { recordedAt: 'asc' } },
    ],
    select: countedLineSelect,
  });
  const linesOf = new Map(itemIds.map((id): [string, CountedLine[]] => [id, []]));
  for (const line of lines) linesOf.get(line.inventoryItemId)!.push(line);
  return linesOf;
}

const NO_CHANGES = { newStockParts: 0, wastageParts: 0, usedParts: 0 };

const between = (from: PlaceChanges, to: PlaceChanges): PlaceChanges => ({
  newStockParts: to.newStockParts - from.newStockParts,
  wastageParts: to.wastageParts - from.wastageParts,
  usedParts: to.usedParts - from.usedParts,
});

/**
 * What should be at the counter and in storage now (ADR 0041). Each half count is
 * completed at its own cut-off, and is then the start. Null when it is not known.
 */
export function expectedPlaces(
  itemId: string,
  item: SizedItem,
  lines: CountedLine[],
  sinceFullCount: SinceFullCountAt,
  now: Date,
): ExpectedStock | null {
  const upToNow = sinceFullCount(now).get(itemId);
  const from = lines.findIndex(({ id }) => id === upToNow?.countLineId);
  if (!upToNow || from < 0) return null;
  const { startingParts, drinks } = upToNow;
  const start = completedCount(item, toAnswers(lines[from]!), {
    counterParts: 0,
    storageParts: 0,
    openedParts: 0,
  });
  if (!start) return null;
  // The exact amount at the counter, not only the level that staff chose.
  let places: StockPlaces = {
    counterParts: startingParts - start.storageParts,
    storageParts: start.storageParts,
  };
  let changes: PlaceChanges = NO_CHANGES;
  for (const line of lines.slice(from + 1)) {
    const upTo = sinceFullCount(line.stockCount.cutOffAt).get(itemId);
    const expected = upTo && placesAfter(item, places, between(changes, upTo));
    const completed = expected && completedCount(item, toAnswers(line), expected);
    if (!completed) return null;
    places = completed;
    changes = upTo;
  }
  const left = placesAfter(item, places, between(changes, upToNow));
  return left && { ...left, mayBeTooHighFor: drinks };
}
