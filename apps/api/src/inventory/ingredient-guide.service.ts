import { Injectable, Logger } from '@nestjs/common';
import {
  guideSizes,
  type GuideStart,
  type IngredientLine,
  ingredientLine,
  ingredientsOfDrinks,
  recipeOn,
  recipeUnit,
  RecipeUse,
} from '@coffee-shop/shared';
import type {
  CountMethod as SharedCountMethod,
  DrinkUse,
  GuideItem,
  GuideMovement,
  RecipeItem,
  RecipeVersion,
  SavedCount,
  StockBaseUnit,
} from '@coffee-shop/shared';
import { MovementType, Prisma, StockCountPhase } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import {
  ingredientSelect,
  RecipesService,
  toIngredient,
} from '../recipes/recipes.service';
import {
  newestCountedLines,
  type NewestCountedLine,
} from './newest-counted-lines';
import {
  savedLineSelect,
  type StoredCountLine,
  toSavedLine,
} from './saved-count-line';
import {
  latestStockCountCorrection,
  stockChangesBetween,
} from './stock-changes';

/** Staff wait for the answer of Close Day, so this gives up before they do. */
const LONGEST_WAIT_MS = 2000;
const LONGEST_SAVE_MS = 5000;

/** An estimate after more days without a count is worth nothing. */
const OLDEST_START_DAYS = 31;

const guideCountSelect = {
  id: true,
  phase: true,
  recordedAt: true,
  cutOffAt: true,
  correctsStockCountId: true,
  lines: { select: { id: true, inventoryItemId: true, ...savedLineSelect } },
} satisfies Prisma.StockCountSelect;

type GuideCount = Prisma.StockCountGetPayload<{
  select: typeof guideCountSelect;
}>;

interface GuideDay {
  locationId: string | null;
  businessDate: Date;
}

interface Ingredient {
  id: string;
  name: string;
  active: boolean;
  item: GuideItem;
}

/** The items and recipes as they are when the day is closed. */
interface Catalogue {
  ingredients: Ingredient[];
  recipeItems: Map<string, RecipeItem>;
  inRecipe: Set<string>;
  versionsOf: Map<string, RecipeVersion[]>;
  otherSizesOf: Map<string, RecipeVersion[][]>;
}

/** The exact amount that the next start goes on with, by count line. */
type CarriedOn = Map<
  string,
  {
    counterParts: number;
    fullSize: number;
    baseUnit: string | null;
    packSize: number | null;
    drinks: string[];
  }
>;

type GuideLineData =
  Prisma.IngredientGuideLineCreateManyIngredientGuideInput & {
    stockCountLineId: string | null;
    baseUnit: string | null;
    fullSize: number | null;
    packSize: number | null;
    drinks: string[];
    isGap: boolean | null;
    carriedCounterParts: number | null;
  };

interface ChangesSinceCount {
  movementsOf: Map<string, GuideMovement[]>;
  usesOf: Map<string, DrinkUse[]>;
  withoutList: string[];
}

/**
 * What should have been left of each ingredient, worked out once when a day is
 * closed (ADR 0038). Only the owner sees it. Staff do nothing for it.
 */
@Injectable()
export class IngredientGuideService {
  private readonly logger = new Logger(IngredientGuideService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly recipes: RecipesService,
  ) {}

  /**
   * Never throws: the day is closed already. Without saved figures, the owner's
   * report says so for that day. A repeated request to close saves them once.
   */
  async saveForClosing(dayClosingId: string): Promise<void> {
    try {
      await this.prisma.$transaction(
        (transaction) => this.save(transaction, dayClosingId),
        {
          isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
          maxWait: LONGEST_WAIT_MS,
          timeout: LONGEST_SAVE_MS,
        },
      );
    } catch (error) {
      const isSavedByOther =
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002';
      if (isSavedByOther) return;
      this.logger.error(
        `The ingredient figures of day closing ${dayClosingId} were not saved`,
        error instanceof Error ? error.stack : String(error),
      );
    }
  }

  private async save(
    transaction: Prisma.TransactionClient,
    dayClosingId: string,
  ): Promise<void> {
    // Prisma stops waiting after its timeout, but the query would go on.
    await transaction.$executeRaw(
      Prisma.sql`SELECT set_config('statement_timeout', ${String(LONGEST_SAVE_MS)}, true)`,
    );
    const { keepsIngredientGuide, ingredientGuide, tradingDay } =
      await transaction.dayClosing.findUniqueOrThrow({
        where: { id: dayClosingId },
        select: {
          keepsIngredientGuide: true,
          ingredientGuide: { select: { id: true } },
          tradingDay: { select: { locationId: true, businessDate: true } },
        },
      });
    if (!keepsIngredientGuide || ingredientGuide !== null) return;

    const lines = await this.workOut(transaction, tradingDay);
    await transaction.ingredientGuide.create({
      data: {
        dayClosingId,
        locationId: tradingDay.locationId,
        lines: { createMany: { data: lines } },
      },
    });
  }

  private async workOut(
    client: Prisma.TransactionClient,
    day: GuideDay,
  ): Promise<GuideLineData[]> {
    const { locationId, businessDate } = day;
    const counts = await client.stockCount.findMany({
      where: { locationId, businessDate },
      select: guideCountSelect,
    });
    const closing = latestStockCountCorrection(counts, StockCountPhase.CLOSE);
    const opening = latestStockCountCorrection(counts, StockCountPhase.OPEN);
    const catalogue = await this.loadCatalogue(client, businessDate);
    const counted = new Set(
      closing?.lines.map(({ inventoryItemId }) => inventoryItemId),
    );
    const ingredients = catalogue.ingredients.filter(
      ({ id, active }) => active || counted.has(id),
    );

    // The morning has its own gap, and the day starts from there.
    const morning =
      opening !== null &&
      (closing === null || opening.cutOffAt < closing.cutOffAt)
        ? await this.compare(client, day, catalogue, ingredients, {
            phase: StockCountPhase.OPEN,
            count: opening,
            carriedOn: new Map(),
          })
        : [];
    const openingLines = morning.filter(({ isGap }) => isGap !== null);
    const evening = await this.compare(client, day, catalogue, ingredients, {
      phase: StockCountPhase.CLOSE,
      count: closing,
      carriedOn: toCarriedOn(openingLines),
    });
    return [...openingLines, ...evening];
  }

  private async loadCatalogue(
    client: Prisma.TransactionClient,
    businessDate: Date,
  ): Promise<Catalogue> {
    const [items, sizes] = await Promise.all([
      client.inventoryItem.findMany({
        select: { ...ingredientSelect, unit: true, size: true },
      }),
      client.productVariant.findMany({ select: { id: true, productId: true } }),
    ]);
    const versionsOf = await this.recipes.versionsOf(
      sizes.map(({ id }) => id),
      {},
      client,
    );
    const sizesOfProduct = new Map<string, string[]>();
    for (const { id, productId } of sizes) {
      sizesOfProduct.set(productId, [
        ...(sizesOfProduct.get(productId) ?? []),
        id,
      ]);
    }
    const date = isoDate(businessDate);
    const recipeItems = new Map(items.map((row) => [row.id, toIngredient(row)]));
    return {
      recipeItems,
      ingredients: items
        .filter(({ id }) => !recipeItems.get(id)!.isPackaging)
        .map((row) => ({
          id: row.id,
          name: row.size ? `${row.name} · ${row.size}` : row.name,
          active: row.active,
          item: {
            unit: row.unit,
            countMethod: row.countMethod as SharedCountMethod,
            baseUnit: row.baseUnit as StockBaseUnit | null,
            fullSize: row.fullSize,
            packName: row.packName,
            packSize: row.packSize,
            storageByPack: row.storageByPack,
            openOneMeasured: row.openOneMeasured,
            buyWhenStorageBelow: row.buyWhenStorageBelow,
          },
        })),
      inRecipe: new Set(
        [...versionsOf.values()].flatMap((versions) =>
          (recipeOn(versions, date)?.lines ?? [])
            .filter(({ use }) => use !== RecipeUse.NOT_USED)
            .map(({ inventoryItemId }) => inventoryItemId),
        ),
      ),
      versionsOf,
      otherSizesOf: new Map(
        sizes.map(({ id, productId }) => [
          id,
          sizesOfProduct
            .get(productId)!
            .filter((other) => other !== id)
            .map((other) => versionsOf.get(other) ?? []),
        ]),
      ),
    };
  }

  /** Every ingredient, or for an opening count the ones that it has. */
  private async compare(
    client: Prisma.TransactionClient,
    day: GuideDay,
    catalogue: Catalogue,
    ingredients: Ingredient[],
    {
      phase,
      count,
      carriedOn,
    }: {
      phase: StockCountPhase;
      count: GuideCount | null;
      carriedOn: CarriedOn;
    },
  ): Promise<GuideLineData[]> {
    const countLines = new Map(
      count?.lines.map((line) => [line.inventoryItemId, line]),
    );
    const compared =
      phase === StockCountPhase.OPEN
        ? ingredients.filter(({ id }) => countLines.has(id))
        : ingredients;
    const startLines = await newestCountedLines(client, {
      locationId: day.locationId,
      itemIds: compared.map(({ id }) => id),
      businessDate: { upTo: day.businessDate },
      since: daysBefore(day.businessDate, OLDEST_START_DAYS),
      cutOffBefore: count?.cutOffAt,
      needs: 'ALL_ASKED',
    });
    const carried = new Map([
      ...(await this.loadCarriedOn(client, startLines)),
      ...carriedOn,
    ]);
    const startOf = new Map(
      startLines.map((line) => [line.inventoryItemId, line]),
    );
    const changesOf = await this.changesAfter(
      client,
      day,
      catalogue,
      startLines,
      count?.cutOffAt ?? null,
    );

    return compared.map(({ id, name, item }) => {
      const startLine = startOf.get(id);
      const countLine = countLines.get(id);
      const changes = startLine && changesOf.get(countTime(startLine))!;
      const line = ingredientLine(item, {
        isInRecipe: catalogue.inRecipe.has(id),
        start: startLine ? toStart(item, startLine, carried) : null,
        movements: changes?.movementsOf.get(id) ?? [],
        uses: changes?.usesOf.get(id) ?? [],
        withoutList: changes?.withoutList ?? [],
        counted: countLine ? toAnswers(countLine) : null,
      });
      return toData(line, {
        phase,
        id,
        name,
        item,
        countLineId: countLine?.id ?? null,
        startedOn: startLine?.businessDate ?? null,
      });
    });
  }

  private async loadCarriedOn(
    client: Prisma.TransactionClient,
    startLines: NewestCountedLine[],
  ): Promise<CarriedOn> {
    // The newest record of a count line comes last, so it is the one that stays.
    const lines = await client.ingredientGuideLine.findMany({
      where: { stockCountLineId: { in: startLines.map(({ id }) => id) } },
      orderBy: { ingredientGuide: { recordedAt: 'asc' } },
      select: {
        stockCountLineId: true,
        carriedCounterParts: true,
        fullSize: true,
        baseUnit: true,
        packSize: true,
        drinks: true,
      },
    });
    const newest = new Map(lines.map((line) => [line.stockCountLineId, line]));
    return toCarriedOn([...newest.values()]);
  }

  /** What happened after each starting point. Items of one count share it. */
  private async changesAfter(
    client: Prisma.TransactionClient,
    day: GuideDay,
    { versionsOf, otherSizesOf, recipeItems }: Catalogue,
    startLines: NewestCountedLine[],
    endsAt: Date | null,
  ): Promise<Map<string, ChangesSinceCount>> {
    const starts = new Map(startLines.map((line) => [countTime(line), line]));
    const changes = new Map<string, ChangesSinceCount>();
    for (const [key, start] of starts) {
      const { movements, saleLines } = await stockChangesBetween(client, {
        tradingDay: day,
        start,
        endsAt,
      });
      const movementsOf = new Map<string, GuideMovement[]>();
      for (const { inventoryItemId, type, quantity, baseUnit } of movements) {
        movementsOf.set(inventoryItemId, [
          ...(movementsOf.get(inventoryItemId) ?? []),
          {
            isNewStock: type === MovementType.DELIVERY,
            quantity,
            baseUnit: baseUnit as StockBaseUnit | null,
          },
        ]);
      }
      const drinks = saleLines.map((line) => ({
        productName: line.productNameSnapshot,
        businessDate: isoDate(line.sale.tradingDay.businessDate),
        quantity: line.quantity,
        servings: line.packagingServingsSnapshot,
        versions: versionsOf.get(line.productVariantId) ?? [],
        otherSizes: otherSizesOf.get(line.productVariantId)!,
      }));
      changes.set(key, {
        movementsOf,
        ...ingredientsOfDrinks(drinks, recipeItems),
      });
    }
    return changes;
  }
}

const isoDate = (date: Date) => date.toISOString().slice(0, 10);

function daysBefore(date: Date, days: number): Date {
  const earlier = new Date(date);
  earlier.setUTCDate(earlier.getUTCDate() - days);
  return earlier;
}

const countTime = ({ businessDate, cutOffAt }: NewestCountedLine) =>
  `${isoDate(businessDate)} ${cutOffAt.toISOString()}`;

function toAnswers(line: StoredCountLine): SavedCount {
  const { quantity, level, storageQuarters } = toSavedLine(line);
  return {
    quantity,
    level,
    storageQuarters,
    storageByPack: line.storageByPack ?? false,
    openOneMeasured: line.openOneMeasured ?? false,
  };
}

/**
 * The newest full count. When the count agreed with the guide, the exact amount
 * goes on: a bag that lost 60 g still looks full.
 */
function toStart(
  item: GuideItem,
  line: NewestCountedLine,
  carriedOn: CarriedOn,
): GuideStart {
  const carried = carriedOn.get(line.id);
  // 940 g are not 940 ml, and the exact amount belongs to storage in that pack.
  const isSameSize =
    carried?.baseUnit === recipeUnit(item) && carried.packSize === item.packSize;
  return {
    ...toAnswers(line),
    accepted: carried && isSameSize ? carried : null,
    drinks: carried?.drinks ?? [],
  };
}

function toCarriedOn(
  lines: (Pick<
    GuideLineData,
    'stockCountLineId' | 'fullSize' | 'baseUnit' | 'packSize' | 'drinks'
  > & { carriedCounterParts: number | bigint | null })[],
): CarriedOn {
  return new Map(
    lines.flatMap((line) =>
      line.carriedCounterParts === null
        ? []
        : [
            [
              line.stockCountLineId!,
              {
                counterParts: Number(line.carriedCounterParts),
                fullSize: line.fullSize!,
                baseUnit: line.baseUnit,
                packSize: line.packSize,
                drinks: line.drinks,
              },
            ] as const,
          ],
    ),
  );
}

function toData(
  line: IngredientLine,
  {
    phase,
    id,
    name,
    item,
    countLineId,
    startedOn,
  }: {
    phase: StockCountPhase;
    id: string;
    name: string;
    item: GuideItem;
    countLineId: string | null;
    startedOn: Date | null;
  },
): GuideLineData {
  const sizes = guideSizes(item);
  return {
    phase,
    inventoryItemId: id,
    itemNameSnapshot: name,
    stockCountLineId: countLineId,
    unit: item.unit,
    baseUnit: recipeUnit(item),
    fullSize: sizes?.fullSize ?? item.fullSize,
    packName: item.packName,
    packSize: item.packSize,
    storageByPack: sizes?.storageByPack ?? item.storageByPack,
    startingParts: line.startingParts,
    startedOn: line.expectedParts === null ? null : startedOn,
    newStockParts: line.newStockParts,
    wastageParts: line.wastageParts,
    usedParts: line.usedParts,
    expectedParts: line.expectedParts,
    noNumberReason: line.reason,
    drinks: line.drinks,
    suggestedQuantity: line.suggestion?.quantity ?? null,
    suggestedLevel: line.suggestion?.level ?? null,
    suggestedStorageQuarters: line.suggestion?.storageQuarters ?? null,
    countedParts: line.countedParts,
    isGap: line.isGap,
    carriedCounterParts: line.carriedCounterParts,
  };
}
