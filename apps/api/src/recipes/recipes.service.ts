import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  completeLines,
  type CountMethod as SharedCountMethod,
  type ProductRecipe,
  RECIPE_AMOUNT_MESSAGE,
  recipeAmountParts,
  type RecipeIngredient,
  recipeItem,
  recipeItemProblem,
  type RecipeLine,
  recipeStartDate,
  type RecipeTask,
  RecipeUse,
  type RecipeVersion,
  type SavedRecipe,
  type StockBaseUnit,
  takesShots,
  usableAmountParts,
} from '@coffee-shop/shared';
import { Prisma } from '@prisma/client';
import { saveOnce } from '../inventory/stock-save-replay';
import { PrismaService } from '../prisma/prisma.service';
import { shopDate } from '../reporting/reporting.service';
import { HAS_SHOT_AMOUNT } from './has-shot-amount';
import type { SaveRecipeDto, SaveRecipeLineDto } from './recipes.dto';

export const ingredientSelect = {
  id: true,
  name: true,
  active: true,
  countMethod: true,
  reconciled: true,
  baseUnit: true,
  fullSize: true,
  packName: true,
  packSize: true,
  storageByPack: true,
  openOneMeasured: true,
  buyWhenStorageBelow: true,
  shotParts: true,
  _count: { select: { cupProductVariants: true, lidProductVariants: true } },
} satisfies Prisma.InventoryItemSelect;

const saveInclude = {
  versions: { include: { lines: true } },
} satisfies Prisma.RecipeSaveInclude;

const allSizes = {
  orderBy: [{ sortWeight: 'asc' }, { name: 'asc' }],
  select: { id: true, name: true, active: true },
} satisfies Prisma.Product$variantsArgs;

type SavedRow = Prisma.RecipeSaveGetPayload<{ include: typeof saveInclude }>;
type LineRow = Omit<
  Prisma.RecipeLineGetPayload<object>,
  'id' | 'recipeVersionId'
>;

const isoDate = (date: Date) => date.toISOString().slice(0, 10);

export function toIngredient(
  row: Prisma.InventoryItemGetPayload<{ select: typeof ingredientSelect }>,
): RecipeIngredient {
  const { cupProductVariants, lidProductVariants } = row._count;
  return {
    id: row.id,
    name: row.name,
    active: row.active,
    ...recipeItem(
      {
        ...row,
        countMethod: row.countMethod as SharedCountMethod,
        baseUnit: row.baseUnit as StockBaseUnit | null,
      },
      row.reconciled || cupProductVariants + lidProductVariants > 0,
    ),
  };
}

function toLine(row: LineRow): RecipeLine {
  const { inventoryItemId } = row;
  const use = row.use as RecipeUse;
  // The database keeps the amount and its unit together with AMOUNT.
  return use === RecipeUse.AMOUNT
    ? {
        inventoryItemId,
        use,
        amountParts: row.amountParts!,
        unit: row.baseUnit as StockBaseUnit,
      }
    : { inventoryItemId, use };
}

/** The same text for the same recipe, whatever the order it was sent in. */
function contentOf(
  productId: string,
  usesNoIngredients: boolean,
  sizes: { sizeId: string; lines: LineRow[] }[],
): string {
  const lines = sizes.flatMap(({ sizeId, lines }) => [
    sizeId,
    ...lines.map((line) =>
      [
        sizeId,
        line.inventoryItemId,
        line.use,
        line.amountParts,
        line.baseUnit,
      ].join(' '),
    ),
  ]);
  return [productId, usesNoIngredients, ...lines.sort()].join('\n').toLowerCase();
}

/**
 * "Uses no ingredients" is about the whole product. So it also holds for a size
 * that was off at that save, or came later. The next save ends it for them too.
 * Both lists are newest first.
 */
function withMarks(
  ofSize: RecipeVersion[],
  ofProduct: Omit<RecipeVersion, 'lines'>[],
): RecipeVersion[] {
  const known = new Map(ofSize.map((version) => [version.number, version]));
  return ofProduct.flatMap((save, index) => {
    const isMarkOrEnd =
      save.usesNoIngredients || ofProduct[index + 1]?.usesNoIngredients;
    return known.get(save.number) ?? (isMarkOrEnd ? { ...save, lines: [] } : []);
  });
}

/** The recipes of the drinks (ADR 0036). Saves are only added. */
@Injectable()
export class RecipesService {
  constructor(private readonly prisma: PrismaService) {}

  async listIngredients(): Promise<RecipeIngredient[]> {
    const rows = await this.prisma.inventoryItem.findMany({
      select: ingredientSelect,
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
    });
    return rows.map(toIngredient);
  }

  async listTasks(): Promise<RecipeTask[]> {
    const [products, ingredients] = await Promise.all([
      this.prisma.product.findMany({
        where: { active: true, variants: { some: { active: true } } },
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        select: { id: true, name: true, variants: allSizes },
      }),
      this.listIngredients(),
    ]);
    const items = new Map(ingredients.map((item) => [item.id, item]));
    const versions = await this.versionsOf(
      products.flatMap(({ variants }) => variants.map(({ id }) => id)),
      { newestOnly: true },
    );

    return products.map(({ id, name, variants }) => {
      const lists = this.sizesOf(variants, versions).map(({ lines }) => lines ?? []);
      const usesNoIngredients = variants.some(
        (size) => versions.get(size.id)?.[0]?.usesNoIngredients,
      );
      return {
        productId: id,
        productName: name,
        usesNoIngredients,
        noList: !usesNoIngredients && lists.some((lines) => lines.length === 0),
        amountMissing: lists.flat().some((line) => {
          const item = items.get(line.inventoryItemId)!;
          return (
            line.use !== RecipeUse.NOT_USED &&
            // The size of a cup or lid subtracts it, so no amount is needed.
            !item.isPackaging &&
            usableAmountParts(line, item) === null
          );
        }),
        canCopy: lists.some((lines) => lines.length > 0),
      };
    });
  }

  async get(productId: string, now = new Date()): Promise<ProductRecipe> {
    const [product, nextStartsOn] = await Promise.all([
      this.prisma.product.findUnique({
        where: { id: productId },
        select: {
          name: true,
          variants: allSizes,
          recipeSaves: { orderBy: { number: 'desc' }, take: 1 },
        },
      }),
      this.nextStartDate(this.prisma, now),
    ]);
    if (product === null) throw new NotFoundException('Product not found');

    const newest = product.recipeSaves[0];
    const versions = await this.versionsOf(
      product.variants.map(({ id }) => id),
      { newestOnly: true },
    );
    return {
      productId,
      productName: product.name,
      number: newest?.number ?? 0,
      saveId: newest?.id ?? null,
      startsOn: newest ? isoDate(newest.startsOn) : null,
      nextStartsOn,
      usesNoIngredients: newest?.usesNoIngredients ?? false,
      sizes: this.sizesOf(product.variants, versions),
    };
  }

  /**
   * The active sizes of one drink with their newest lines, or null without a
   * recipe. Give all sizes: one that is off can know a newer ingredient.
   */
  private sizesOf(
    sizes: { id: string; name: string; active: boolean }[],
    versions: Map<string, RecipeVersion[]>,
  ): ProductRecipe['sizes'] {
    const newest = sizes.flatMap(({ id }) => versions.get(id)?.[0] ?? []);
    return sizes
      .filter(({ active }) => active)
      .map(({ id, name }) => {
        const version = versions.get(id)?.[0];
        return { id, name, lines: version ? completeLines(version, newest) : null };
      });
  }

  /**
   * The versions of each size, newest first. A size without one is left out.
   * With `validOn`, only what had started by that business date.
   */
  async versionsOf(
    sizeIds: string[],
    { newestOnly = false, validOn }: { newestOnly?: boolean; validOn?: Date } = {},
    client: Pick<Prisma.TransactionClient, 'productVariant'> = this.prisma,
  ): Promise<Map<string, RecipeVersion[]>> {
    const started = validOn && { startsOn: { lte: validOn } };
    const sizes = await client.productVariant.findMany({
      where: {
        id: { in: sizeIds },
        product: { recipeSaves: { some: {} } },
      },
      select: {
        id: true,
        product: {
          select: {
            recipeSaves: {
              where: started,
              orderBy: { number: 'desc' },
              select: { number: true, startsOn: true, usesNoIngredients: true },
            },
          },
        },
        recipeVersions: {
          where: started && { recipeSave: started },
          orderBy: { recipeSave: { number: 'desc' } },
          take: newestOnly ? 1 : undefined,
          select: {
            recipeSave: { select: { number: true } },
            lines: { orderBy: [{ inventoryItem: { name: 'asc' } }, { id: 'asc' }] },
          },
        },
      },
    });
    return new Map(
      sizes.flatMap(({ id, product, recipeVersions }) => {
        const saves = product.recipeSaves.map((save) => ({
          ...save,
          startsOn: isoDate(save.startsOn),
        }));
        const ofSize = recipeVersions.map(({ recipeSave: { number }, lines }) => ({
          ...saves.find((save) => save.number === number)!,
          lines: lines.map(toLine),
        }));
        const versions = withMarks(ofSize, saves);
        return versions.length > 0 ? [[id, versions] as const] : [];
      }),
    );
  }

  /**
   * Whether the recipe of this business date uses an item with a coffee shot
   * amount. Staff can then choose fewer or extra shots (ADR 0039). Every tap on
   * a drink asks this, so it reads one version of each size and no older ones.
   */
  async takesShots(
    productVariantId: string,
    businessDate: Date,
    client: Pick<
      Prisma.TransactionClient,
      'inventoryItem' | 'productVariant'
    > = this.prisma,
  ): Promise<boolean> {
    const shotItems = await client.inventoryItem.findMany({
      where: HAS_SHOT_AMOUNT,
      select: { id: true },
    });
    if (shotItems.length === 0) return false;
    const sizes = await client.productVariant.findMany({
      where: { product: { variants: { some: { id: productVariantId } } } },
      select: { id: true },
    });
    const versions = await this.versionsOf(
      sizes.map(({ id }) => id),
      { newestOnly: true, validOn: businessDate },
      client,
    );
    const { [productVariantId]: ofSize = [], ...otherSizes } =
      Object.fromEntries(versions);
    return takesShots(
      isoDate(businessDate),
      ofSize,
      Object.values(otherSizes),
      new Set(shotItems.map(({ id }) => id)),
    );
  }

  async save(
    productId: string,
    input: SaveRecipeDto,
    savedByUserId: string,
    now = new Date(),
  ): Promise<SavedRecipe> {
    const sizes = input.sizes.map(({ sizeId, lines }) => ({
      sizeId,
      lines: lines.map((line) => this.toRow(line)),
    }));
    const { usesNoIngredients } = input;
    if (usesNoIngredients && sizes.some(({ lines }) => lines.length > 0)) {
      throw new BadRequestException({
        message:
          'A product that uses no ingredients cannot have a recipe. Remove its ingredients first.',
        reason: 'USES_NO_INGREDIENTS',
      });
    }
    const content = contentOf(productId, usesNoIngredients, sizes);

    const saved = await saveOnce<SavedRow, SavedRow>(
      input.clientGeneratedId,
      (clientGeneratedId) =>
        this.prisma.recipeSave.findUnique({
          where: { clientGeneratedId },
          include: saveInclude,
        }),
      (stored) =>
        content ===
        contentOf(
          stored.productId,
          stored.usesNoIngredients,
          stored.versions.map(({ productVariantId, lines }) => ({
            sizeId: productVariantId,
            lines,
          })),
        ),
      () =>
        this.prisma.$transaction(async (tx) => {
          // Two owners who save the same drink take turns.
          const locked = await tx.$queryRaw<unknown[]>(
            Prisma.sql`SELECT "id" FROM "products" WHERE "id" = ${productId}::uuid FOR UPDATE`,
          );
          if (locked.length === 0) {
            throw new NotFoundException('Product not found');
          }
          const number = await this.nextNumber(tx, productId, input);
          await this.requireAllActiveSizes(tx, productId, input);
          await this.requireUsableItems(tx, sizes.flatMap(({ lines }) => lines));

          return tx.recipeSave.create({
            data: {
              clientGeneratedId: input.clientGeneratedId,
              productId,
              number,
              startsOn: new Date(await this.nextStartDate(tx, now)),
              usesNoIngredients,
              savedByUserId,
              versions: {
                create: sizes.map(({ sizeId, lines }) => ({
                  productVariantId: sizeId,
                  lines: { create: lines },
                })),
              },
            },
            include: saveInclude,
          });
        }),
    );
    return {
      id: saved.id,
      number: saved.number,
      startsOn: isoDate(saved.startsOn),
    };
  }

  private toRow(line: SaveRecipeLineDto): LineRow {
    const { inventoryItemId, use, amount, unit } = line;
    if (use !== RecipeUse.AMOUNT) {
      if (amount !== undefined || unit !== undefined) {
        throw new BadRequestException({
          message: 'An amount can only be sent for an ingredient that has one',
          reason: 'AMOUNT_NOT_EXPECTED',
          inventoryItemId,
        });
      }
      return { inventoryItemId, use, amountParts: null, baseUnit: null };
    }
    const amountParts = recipeAmountParts(amount!);
    if (amountParts === null) {
      throw new BadRequestException({
        message: RECIPE_AMOUNT_MESSAGE,
        reason: 'NOT_A_VALID_AMOUNT',
        inventoryItemId,
      });
    }
    return { inventoryItemId, use, amountParts, baseUnit: unit! };
  }

  private async nextNumber(
    tx: Prisma.TransactionClient,
    productId: string,
    { basedOnNumber }: SaveRecipeDto,
  ): Promise<number> {
    const { _max } = await tx.recipeSave.aggregate({
      where: { productId },
      _max: { number: true },
    });
    const newest = _max.number ?? 0;
    if (newest !== basedOnNumber) {
      throw new ConflictException({
        message:
          'This recipe was saved on another screen after you opened it. Nothing was saved now.',
        reason: 'RECIPE_CHANGED',
      });
    }
    return newest + 1;
  }

  private async requireAllActiveSizes(
    tx: Prisma.TransactionClient,
    productId: string,
    input: SaveRecipeDto,
  ): Promise<void> {
    // A size cannot be removed or switched off until this is saved.
    const active = await tx.$queryRaw<{ id: string }[]>(
      Prisma.sql`SELECT "id" FROM "product_variants" WHERE "product_id" = ${productId}::uuid AND "active" FOR SHARE`,
    );
    const sent = new Set(input.sizes.map(({ sizeId }) => sizeId.toLowerCase()));
    if (sent.size !== active.length || active.some(({ id }) => !sent.has(id))) {
      throw new ConflictException({
        message: 'The sizes of this drink changed. Nothing was saved.',
        reason: 'SIZES_CHANGED',
      });
    }
  }

  private async requireUsableItems(
    tx: Prisma.TransactionClient,
    lines: LineRow[],
  ): Promise<void> {
    const ids = [
      ...new Set(lines.map((line) => line.inventoryItemId.toLowerCase())),
    ].sort();
    if (ids.length === 0) return;
    // The unit of an item cannot change until this is saved.
    await tx.$queryRaw(
      Prisma.sql`SELECT "id" FROM "inventory_items" WHERE "id" IN (${Prisma.join(
        ids.map((id) => Prisma.sql`${id}::uuid`),
      )}) ORDER BY "id" FOR SHARE`,
    );
    const rows = await tx.inventoryItem.findMany({
      where: { id: { in: ids } },
      select: ingredientSelect,
    });
    const items = new Map(rows.map((row) => [row.id, toIngredient(row)]));

    for (const { inventoryItemId, baseUnit } of lines) {
      const item = items.get(inventoryItemId.toLowerCase());
      const refuse = (reason: string, message: string) =>
        new BadRequestException({ message, reason, inventoryItemId });
      if (item === undefined) {
        throw refuse(
          'ITEM_NOT_FOUND',
          'One of the ingredients is no longer a stock item. Remove it from the recipe.',
        );
      }
      const problem = recipeItemProblem(item);
      if (problem === 'PACKAGING') {
        throw refuse(
          problem,
          `${item.name} is a cup or lid, or is compared with sales. It cannot be in a recipe, because it would be subtracted twice.`,
        );
      }
      if (problem === 'SIZE_MISSING') {
        throw refuse(
          problem,
          `${item.name} has no size yet. Enter its size first.`,
        );
      }
      if (baseUnit !== null && baseUnit !== item.unit) {
        throw refuse(
          'UNIT_CHANGED',
          `${item.name} is measured in another unit now. Check its amounts and save again.`,
        );
      }
    }
  }

  private async nextStartDate(
    client: Prisma.TransactionClient,
    now: Date,
  ): Promise<string> {
    const newest = await client.tradingDay.findFirst({
      orderBy: { businessDate: 'desc' },
      select: { businessDate: true },
    });
    return recipeStartDate({
      today: shopDate(now),
      newestBusinessDate: newest && isoDate(newest.businessDate),
    });
  }
}
