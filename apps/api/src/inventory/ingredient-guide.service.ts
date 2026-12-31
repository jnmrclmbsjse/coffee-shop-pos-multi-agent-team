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
  SoldDrink,
  StockBaseUnit,
} from '@coffee-shop/shared';
import {
  MovementType,
  Prisma,
  StockCountPhase,
  SuggestionResponse,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import {
  ingredientSelect,
  RecipesService,
  toIngredient,
} from '../recipes/recipes.service';
import type { SinceFullCountOf } from './half-counts';
import {
  newestCountedLines,
  type NewestCountedLine,
  oldestStart,
} from './newest-counted-lines';
import {
  savedLineSelect,
  type StoredCountLine,
  type StoredSuggestion,
  suggestionSelect,
  toAnswers,
} from './saved-count-line';
import {
  latestStockCountCorrection,
  readStockChanges,
  type StockChanges,
} from './stock-changes';

/**
 * Staff wait for the answer of Close Day. After the time for the whole save, a
 * query that is running still ends by itself, so the three together are the
 * longest wait: 7 seconds.
 */
const LONGEST_WAIT_MS = 1000;
const LONGEST_SAVE_MS = 4000;
const LONGEST_QUERY_MS = 2000;

const guideCountSelect = {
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
      ...suggestionSelect,
    },
  },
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
  /** The sizes of products that use no ingredients on this day. */
  markedSizes: Set<string>;
  /** Their names, when no other product has the same name now. */
  markedNames: Set<string>;
}

/** What a saved guide says about a count line that is a start now. */
type CarriedOn = Map<
  string,
  {
    /** The exact amount to go on with. Null after a gap. */
    counterParts: number | null;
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

/** A count, or only a moment: then it has no lines. */
type ComparedMoment = Pick<GuideCount, 'phase' | 'cutOffAt' | 'lines'>;

/** One count, with the starting points of its items. */
interface Comparison {
  /** Null for a day without a closing count. */
  count: ComparedMoment | null;
  ingredients: Ingredient[];
  startLines: NewestCountedLine[];
  carriedOn: CarriedOn;
}

/** What should be left of one item, and what that was worked out from. */
export interface ComparedIngredient {
  phase: StockCountPhase;
  id: string;
  name: string;
  item: GuideItem;
  countLineId: string | null;
  startLine: NewestCountedLine | null;
  line: IngredientLine;
}

type ChangesOf = (
  start: NewestCountedLine,
  endsAt: Date | null,
) => ChangesSinceCount;

/**
 * What should have been left of each ingredient, worked out once when a day is
 * closed (ADR 0038). That is only for the owner. The same calculation gives staff
 * their suggestions at closing (ADR 0041), and the owner's Buy list its estimates.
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
      Prisma.sql`SELECT set_config('statement_timeout', ${String(LONGEST_QUERY_MS)}, true)`,
    );
    const { keepsIngredientGuide, ingredientGuide, reopening, tradingDay } =
      await transaction.dayClosing.findUniqueOrThrow({
        where: { id: dayClosingId },
        select: {
          keepsIngredientGuide: true,
          ingredientGuide: { select: { id: true } },
          reopening: { select: { id: true } },
          tradingDay: { select: { locationId: true, businessDate: true } },
        },
      });
    if (!keepsIngredientGuide || ingredientGuide !== null) return;
    // The day can change again, and its next closing saves its own figures. The
    // rest of this transaction sees the same moment, so it needs no lock.
    if (reopening !== null) return;

    const lines = await this.workOut(transaction, tradingDay);
    await transaction.ingredientGuide.create({
      data: {
        dayClosingId,
        locationId: tradingDay.locationId,
        lines: { createMany: { data: lines.map(toData) } },
      },
    });
  }

  /**
   * What should be left of these ingredients at one moment of the day, without a
   * count of that moment. Null is the end of the day. Packaging is left out, and
   * so is an item that is not active.
   */
  async expectedAt(
    client: Prisma.TransactionClient,
    day: GuideDay,
    cutOffAt: Date | null,
    itemIds: string[],
  ): Promise<Map<string, ComparedIngredient>> {
    if (itemIds.length === 0) return new Map();
    const evening = await this.eveningOf(client, day, cutOffAt, itemIds);
    return new Map(evening(cutOffAt).map((compared) => [compared.id, compared]));
  }

  /**
   * For the owner's estimates: each ingredient since its last full count before
   * `now`, up to any moment after that count.
   */
  async sinceFullCount(
    client: Prisma.TransactionClient,
    day: GuideDay,
    now: Date,
    itemIds: string[],
  ): Promise<SinceFullCountOf> {
    if (itemIds.length === 0) return () => null;
    const evening = await this.eveningOf(client, day, now, itemIds);
    return (itemId, endsAt) => {
      const [compared] = evening(endsAt, itemId);
      if (!compared?.startLine || compared.line.reason !== null) return null;
      return { countLineId: compared.startLine.id, ...compared.line };
    };
  }

  private async eveningOf(
    client: Prisma.TransactionClient,
    day: GuideDay,
    cutOffAt: Date | null,
    itemIds: string[],
  ): Promise<(endsAt: Date | null, itemId?: string) => ComparedIngredient[]> {
    const { locationId, businessDate } = day;
    const openings = await client.stockCount.findMany({
      where: { locationId, businessDate, phase: StockCountPhase.OPEN },
      select: guideCountSelect,
    });
    const momentAt = (endsAt: Date | null): ComparedMoment | null =>
      endsAt && { phase: StockCountPhase.CLOSE, cutOffAt: endsAt, lines: [] };
    const { eveningAt } = await this.compareDay(client, day, {
      opening: latestStockCountCorrection(openings, StockCountPhase.OPEN),
      closing: momentAt(cutOffAt),
      itemIds: new Set(itemIds),
    });
    return (endsAt, itemId) => eveningAt(momentAt(endsAt), itemId);
  }

  private async workOut(
    client: Prisma.TransactionClient,
    day: GuideDay,
  ): Promise<ComparedIngredient[]> {
    const { locationId, businessDate } = day;
    const counts = await client.stockCount.findMany({
      where: { locationId, businessDate },
      select: guideCountSelect,
    });
    const closing = latestStockCountCorrection(counts, StockCountPhase.CLOSE);
    const { morning, eveningAt } = await this.compareDay(client, day, {
      opening: latestStockCountCorrection(counts, StockCountPhase.OPEN),
      closing,
    });
    return [...morning, ...eveningAt(closing)];
  }

  private async compareDay(
    client: Prisma.TransactionClient,
    day: GuideDay,
    {
      opening,
      closing,
      itemIds,
    }: {
      opening: ComparedMoment | null;
      closing: ComparedMoment | null;
      /** Left out: every item. */
      itemIds?: Set<string>;
    },
  ): Promise<{
    morning: ComparedIngredient[];
    /** Every moment has the starting points of `closing`. No item: all of them. */
    eveningAt: (
      count: ComparedMoment | null,
      itemId?: string,
    ) => ComparedIngredient[];
  }> {
    const catalogue = await this.loadCatalogue(client, day.businessDate);
    const counted = new Set(
      closing?.lines.map(({ inventoryItemId }) => inventoryItemId),
    );
    const ingredients = catalogue.ingredients.filter(
      ({ id, active }) =>
        (active || counted.has(id)) && (!itemIds || itemIds.has(id)),
    );

    // The morning has its own gap, and the day starts from there.
    const hasMorning =
      opening !== null &&
      (closing === null || opening.cutOffAt < closing.cutOffAt);
    const morning = hasMorning
      ? await this.findStarts(client, day, opening, ingredients.filter(({ id }) =>
          opening.lines.some(({ inventoryItemId }) => inventoryItemId === id),
        ))
      : null;
    const evening = await this.findStarts(client, day, closing, ingredients);
    const changesOf = await this.readChanges(client, day, catalogue, [
      ...(morning === null ? [] : [morning]),
      evening,
    ]);

    const openingLines =
      morning === null
        ? []
        : this.compare(
            catalogue,
            changesOf,
            morning,
            await this.withoutMarkedNames(client, catalogue, morning.carriedOn),
          ).filter(({ line }) => line.isGap !== null);
    const carriedOn = await this.withoutMarkedNames(
      client,
      catalogue,
      new Map([
        ...evening.carriedOn,
        ...toCarriedOn(openingLines.map(toData)),
      ]),
    );
    return {
      morning: openingLines,
      eveningAt: (count, itemId) => {
        const asked = itemId
          ? ingredients.filter(({ id }) => id === itemId)
          : ingredients;
        return this.compare(
          catalogue,
          changesOf,
          { ...evening, count, ingredients: asked },
          carriedOn,
        );
      },
    };
  }

  private async loadCatalogue(
    client: Prisma.TransactionClient,
    businessDate: Date,
  ): Promise<Catalogue> {
    const [items, sizes] = await Promise.all([
      client.inventoryItem.findMany({
        select: { ...ingredientSelect, unit: true, size: true },
      }),
      client.productVariant.findMany({
        select: { id: true, productId: true, product: { select: { name: true } } },
      }),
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
    const isMarked = ({ id }: { id: string }) =>
      recipeOn(versionsOf.get(id) ?? [], date)?.usesNoIngredients === true;
    const markedSizes = new Set(sizes.filter(isMarked).map(({ id }) => id));
    const markedNames = new Set(
      sizes.filter(isMarked).map(({ product }) => product.name),
    );
    for (const { id, product } of sizes) {
      if (!markedSizes.has(id)) markedNames.delete(product.name);
    }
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
      markedSizes,
      markedNames,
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

  /**
   * Nothing was missing for a product that uses no ingredients, so its warning
   * goes. A saved warning has only a name, and two products can share one. So the
   * warning stays when another product was ever sold under that name. That looks
   * through all sales, so it runs only for a name that is in a warning.
   */
  private async withoutMarkedNames(
    client: Prisma.TransactionClient,
    { markedNames, markedSizes }: Catalogue,
    carriedOn: CarriedOn,
  ): Promise<CarriedOn> {
    const names = new Set(
      [...carriedOn.values()]
        .flatMap(({ drinks }) => drinks)
        .filter((name) => markedNames.has(name)),
    );
    if (names.size === 0) return carriedOn;
    const soldByOthers = await client.saleLine.groupBy({
      by: ['productNameSnapshot'],
      where: {
        productNameSnapshot: { in: [...names] },
        productVariantId: { notIn: [...markedSizes] },
      },
    });
    for (const { productNameSnapshot } of soldByOthers) {
      names.delete(productNameSnapshot);
    }
    return new Map(
      [...carriedOn].map(([lineId, carried]) => [
        lineId,
        { ...carried, drinks: carried.drinks.filter((name) => !names.has(name)) },
      ]),
    );
  }

  /** The newest full count of each item before the count that is compared. */
  private async findStarts(
    client: Prisma.TransactionClient,
    day: GuideDay,
    count: ComparedMoment | null,
    ingredients: Ingredient[],
  ): Promise<Comparison> {
    const startLines = await newestCountedLines(client, {
      locationId: day.locationId,
      itemIds: ingredients.map(({ id }) => id),
      businessDate: { upTo: day.businessDate },
      since: oldestStart(day.businessDate),
      cutOffBefore: count?.cutOffAt,
      // A new closing count replaces the earlier one, so the day still starts
      // before both.
      notClosingOf: day.businessDate,
      needs: 'ALL_ASKED',
    });
    return {
      count,
      ingredients,
      startLines,
      carriedOn: await this.loadCarriedOn(client, day, startLines),
    };
  }

  private compare(
    catalogue: Catalogue,
    changesOf: ChangesOf,
    { count, ingredients, startLines }: Comparison,
    carriedOn: CarriedOn,
  ): ComparedIngredient[] {
    const phase = count?.phase ?? StockCountPhase.CLOSE;
    const countLines = new Map(
      count?.lines.map((line) => [line.inventoryItemId, line]),
    );
    const startOf = new Map(
      startLines.map((line) => [line.inventoryItemId, line]),
    );
    const endsAt = count?.cutOffAt ?? null;

    return ingredients.map(({ id, name, item }) => {
      const startLine = startOf.get(id);
      const countLine = countLines.get(id);
      const changes = startLine && changesOf(startLine, endsAt);
      const line = ingredientLine(item, {
        isInRecipe: catalogue.inRecipe.has(id),
        start: startLine ? toStart(item, startLine, carriedOn) : null,
        movements: changes?.movementsOf.get(id) ?? [],
        uses: changes?.usesOf.get(id) ?? [],
        withoutList: changes?.withoutList ?? [],
        counted: countLine
          ? {
              ...toAnswers(countLine),
              accepted: acceptedAmount(item, countLine),
            }
          : null,
      });
      return {
        phase,
        id,
        name,
        item,
        countLineId: countLine?.id ?? null,
        startLine: startLine ?? null,
        line,
      };
    });
  }

  private async loadCarriedOn(
    client: Prisma.TransactionClient,
    { businessDate }: GuideDay,
    startLines: NewestCountedLine[],
  ): Promise<CarriedOn> {
    // The newest record of a count line comes last, so it is the one that stays.
    // This morning is worked out again now. An earlier closing of this day can
    // have an amount for it that is not right any more.
    const lines = await client.ingredientGuideLine.findMany({
      where: {
        stockCountLineId: { in: startLines.map(({ id }) => id) },
        ingredientGuide: {
          dayClosing: { tradingDay: { businessDate: { lt: businessDate } } },
        },
      },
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

  /**
   * What happened after each starting point. The database is read once for all of
   * them, and the items of one count share the answer.
   */
  private async readChanges(
    client: Prisma.TransactionClient,
    day: GuideDay,
    catalogue: Catalogue,
    comparisons: Comparison[],
  ): Promise<ChangesOf> {
    const starts = comparisons.flatMap(({ startLines }) => startLines);
    if (starts.length === 0) {
      return () => {
        throw new Error('No item has a starting point');
      };
    }
    const changesAfter = await readStockChanges(client, {
      tradingDay: day,
      starts,
    });
    const known = new Map<string, ChangesSinceCount>();
    return (start, endsAt) => {
      const key = `${countTime(start)} ${endsAt?.toISOString()}`;
      const changes =
        known.get(key) ?? toChanges(changesAfter(start, endsAt), catalogue);
      known.set(key, changes);
      return changes;
    };
  }
}

function toChanges(
  { movements, saleLines }: StockChanges,
  { versionsOf, otherSizesOf, recipeItems, markedSizes }: Catalogue,
): ChangesSinceCount {
  const movementsOf = new Map<string, GuideMovement[]>();
  for (const { inventoryItemId, type, quantity, baseUnit } of movements) {
    const ofItem = movementsOf.get(inventoryItemId) ?? [];
    ofItem.push({
      isNewStock: type === MovementType.DELIVERY,
      quantity,
      baseUnit: baseUnit as StockBaseUnit | null,
    });
    movementsOf.set(inventoryItemId, ofItem);
  }
  // The same drink with the same shots on the same day uses the same, so it is
  // looked up once.
  const drinks = new Map<string, SoldDrink>();
  for (const line of saleLines) {
    const businessDate = isoDate(line.sale.tradingDay.businessDate);
    const servings = line.packagingServingsSnapshot;
    const productName = line.productNameSnapshot;
    const { productVariantId, shotChange } = line;
    const key = [
      productVariantId,
      businessDate,
      servings,
      shotChange,
      productName,
    ].join();
    drinks.set(key, {
      productName,
      businessDate,
      quantity: (drinks.get(key)?.quantity ?? 0) + line.quantity,
      servings,
      shotChange,
      versions: versionsOf.get(productVariantId) ?? [],
      otherSizes: otherSizesOf.get(productVariantId)!,
      usesNoIngredientsNow: markedSizes.has(productVariantId),
    });
  }
  return { movementsOf, ...ingredientsOfDrinks([...drinks.values()], recipeItems) };
}

const isoDate = (date: Date) => date.toISOString().slice(0, 10);

const countTime = ({ businessDate, cutOffAt }: NewestCountedLine) =>
  `${isoDate(businessDate)} ${cutOffAt.toISOString()}`;

/**
 * The exact amount behind an accepted suggestion. Null when staff did not accept
 * one, or when the amount says nothing about the item as it is now: 940 g are not
 * 940 ml, and the exact amount belongs to storage in that pack.
 */
function acceptedAmount(
  item: GuideItem,
  line: StoredCountLine & StoredSuggestion,
): GuideStart['accepted'] {
  return line.acceptedCounterParts === null ||
    line.baseUnit !== item.baseUnit ||
    line.packSize !== item.packSize
    ? null
    : {
        counterParts: Number(line.acceptedCounterParts),
        fullSize: line.acceptedFullSize!,
      };
}

/**
 * The newest full count. An accepted suggestion goes on with its exact amount: a
 * bag that lost 60 g still looks full. Without a suggestion, that is the amount
 * of the guide when the count agreed with it. When staff did not confirm what was
 * suggested at the save, only their answer counts (ADR 0041).
 */
function toStart(
  item: GuideItem,
  line: NewestCountedLine,
  carriedOn: CarriedOn,
): GuideStart {
  const carried = carriedOn.get(line.id);
  const wasSuggested =
    line.suggestedQuantity !== null || line.suggestedLevel !== null;
  const goesOn =
    line.suggestionResponse !== SuggestionResponse.CHANGED &&
    !wasSuggested &&
    carried?.baseUnit === recipeUnit(item) &&
    carried.packSize === item.packSize &&
    carried.counterParts !== null;
  return {
    ...toAnswers(line),
    accepted:
      acceptedAmount(item, line) ??
      (goesOn
        ? { counterParts: carried.counterParts!, fullSize: carried.fullSize }
        : null),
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
    lines.map((line) => [
      line.stockCountLineId!,
      {
        counterParts:
          line.carriedCounterParts === null
            ? null
            : Number(line.carriedCounterParts),
        fullSize: line.fullSize ?? 1,
        baseUnit: line.baseUnit,
        packSize: line.packSize,
        drinks: line.drinks,
      },
    ]),
  );
}

function toData({
  phase,
  id,
  name,
  item,
  countLineId,
  startLine,
  line,
}: ComparedIngredient): GuideLineData {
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
    startedOn: line.expectedParts === null ? null : startLine!.businessDate,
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
