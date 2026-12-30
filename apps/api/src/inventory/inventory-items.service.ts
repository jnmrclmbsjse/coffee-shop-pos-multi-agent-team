import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  CountMethod as SharedCountMethod,
  DayType as SharedDayType,
  itemSizeProblems,
  NO_ITEM_SIZES,
  StockLevel as SharedStockLevel,
} from '@coffee-shop/shared';
import type {
  InventoryItem,
  InventoryItemOption,
  ItemSizeRulesInput,
  ParLevel,
  StockBaseUnit as SharedStockBaseUnit,
  StockItemSizes,
} from '@coffee-shop/shared';
import { CountMethod, DayType, Prisma, StockLevel } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import type {
  CreateInventoryItemDto,
  InventoryItemListQueryDto,
  UpdateInventoryItemDto,
  UpsertParLevelDto,
} from './inventory.dto';

const inventoryItemInclude = {
  category: true,
  parLevels: { orderBy: { dayType: 'asc' } },
} satisfies Prisma.InventoryItemInclude;

type InventoryItemRecord = Prisma.InventoryItemGetPayload<{
  include: typeof inventoryItemInclude;
}>;

// Values that were not sent keep the saved one, so an older caller that does not
// know sizes never changes them.
function mergeSizes(
  saved: Readonly<StockItemSizes>,
  sent: Partial<StockItemSizes>,
): StockItemSizes {
  const keep = <T>(value: T | undefined, otherwise: T): T =>
    value === undefined ? otherwise : value;
  return {
    baseUnit: keep(sent.baseUnit, saved.baseUnit),
    fullSize: keep(sent.fullSize, saved.fullSize),
    packName: keep(sent.packName, saved.packName),
    packSize: keep(sent.packSize, saved.packSize),
    storageByPack: keep(sent.storageByPack, saved.storageByPack),
    openOneMeasured: keep(sent.openOneMeasured, saved.openOneMeasured),
    buyWhenStorageBelow: keep(
      sent.buyWhenStorageBelow,
      saved.buyWhenStorageBelow,
    ),
    shotParts: keep(sent.shotParts, saved.shotParts),
  };
}

@Injectable()
export class InventoryItemsService {
  constructor(private readonly prisma: PrismaService) {}

  listActive(): Promise<InventoryItemOption[]> {
    return this.prisma.inventoryItem.findMany({
      where: { active: true },
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
    });
  }

  async list(query: InventoryItemListQueryDto): Promise<InventoryItem[]> {
    const records = await this.prisma.inventoryItem.findMany({
      where: {
        ...(query.search
          ? { name: { contains: query.search, mode: 'insensitive' } }
          : {}),
        ...(query.categoryId ? { categoryId: query.categoryId } : {}),
        ...(query.countMethod
          ? { countMethod: query.countMethod as CountMethod }
          : {}),
        ...(query.reconciled === undefined
          ? {}
          : { reconciled: query.reconciled }),
        ...(query.critical === undefined
          ? {}
          : { critical: query.critical }),
        ...(query.active === undefined ? {} : { active: query.active }),
      },
      include: inventoryItemInclude,
      orderBy: [
        { category: { sortWeight: 'asc' } },
        { category: { name: 'asc' } },
        { name: 'asc' },
      ],
    });
    return records.map((record) => this.toInventoryItem(record));
  }

  async get(id: string): Promise<InventoryItem> {
    const item = await this.findItem(id);
    if (!item) {
      throw new NotFoundException('Stock item not found');
    }
    return this.toInventoryItem(item);
  }

  async create(input: CreateInventoryItemDto): Promise<InventoryItem> {
    await this.requireCategory(input.categoryId);
    this.validateReconciled(input.reconciled, input.countMethod);
    const sizes = mergeSizes(NO_ITEM_SIZES, input);
    this.requireValidSizes({
      ...sizes,
      countMethod: input.countMethod,
      reconciled: input.reconciled,
    });
    const id = randomUUID();
    try {
      const item = await this.prisma.inventoryItem.create({
        data: {
          id,
          sku: `INVENTORY-${id}`,
          categoryId: input.categoryId,
          name: input.name,
          unit: input.unit,
          size: input.size ?? null,
          countMethod: input.countMethod as CountMethod,
          critical: input.critical,
          reconciled: input.reconciled,
          active: input.active,
          suggestAtClosing: input.suggestAtClosing,
          ...sizes,
        },
        include: inventoryItemInclude,
      });
      return this.toInventoryItem(item);
    } catch (error: unknown) {
      this.rethrowConstraint(error);
    }
  }

  async update(
    id: string,
    input: UpdateInventoryItemDto,
  ): Promise<InventoryItem> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        // Sizes are checked together, so two saves at once must take turns.
        await tx.$queryRaw(
          Prisma.sql`SELECT "id" FROM "inventory_items" WHERE "id" = ${id}::uuid FOR UPDATE`,
        );
        const existing = await this.findItem(id, tx);
        if (!existing) {
          throw new NotFoundException('Stock item not found');
        }
        if (input.categoryId !== undefined) {
          await this.requireCategory(input.categoryId, tx);
        }
        const countMethod =
          (input.countMethod as CountMethod | undefined) ??
          existing.countMethod;
        const reconciled = input.reconciled ?? existing.reconciled;
        this.validateReconciled(reconciled, countMethod);
        if (countMethod !== existing.countMethod) {
          await this.requireNeverCounted(id, tx);
        }
        const sizes = this.changedSizes(existing, input, countMethod);
        this.requireValidSizes({ ...sizes, countMethod, reconciled });

        const item = await tx.inventoryItem.update({
          where: { id },
          data: {
            ...input,
            ...sizes,
            countMethod: input.countMethod as CountMethod | undefined,
          },
          include: inventoryItemInclude,
        });
        return this.toInventoryItem(item);
      });
    } catch (error: unknown) {
      this.rethrowConstraint(error);
    }
  }

  async remove(id: string): Promise<void> {
    const item = await this.prisma.inventoryItem.findUnique({
      where: { id },
      select: {
        id: true,
        _count: {
          select: {
            cupProductVariants: true,
            lidProductVariants: true,
            stockCountLines: true,
          },
        },
      },
    });
    if (!item) {
      throw new NotFoundException('Stock item not found');
    }

    const references = [
      ...(item._count.cupProductVariants > 0 ? ['CATALOG_CUP_MAPPING'] : []),
      ...(item._count.lidProductVariants > 0 ? ['CATALOG_LID_MAPPING'] : []),
      ...(item._count.stockCountLines > 0 ? ['STOCK_COUNT_LINE'] : []),
    ];
    if (references.length > 0) {
      throw this.referencedItemError(references);
    }

    try {
      await this.prisma.inventoryItem.delete({ where: { id } });
    } catch (error: unknown) {
      this.rethrowConstraint(error);
    }
  }

  async listParLevels(id: string): Promise<ParLevel[]> {
    await this.requireItem(id);
    const records = await this.prisma.parLevel.findMany({
      where: { inventoryItemId: id },
      orderBy: { dayType: 'asc' },
    });
    return records.map((record) => this.toParLevel(record));
  }

  async upsertParLevel(
    inventoryItemId: string,
    dayType: DayType,
    input: UpsertParLevelDto,
  ): Promise<ParLevel> {
    const item = await this.requireItem(inventoryItemId);
    const parQty = input.parQty ?? null;
    const parLevel = (input.parLevel as StockLevel | undefined) ?? null;
    const lowThreshold = input.lowThreshold ?? null;
    const urgentThreshold = input.urgentThreshold ?? null;
    this.validateParLevel(
      item.countMethod,
      parQty,
      parLevel,
      lowThreshold,
      urgentThreshold,
    );

    const record = await this.prisma.parLevel.upsert({
      where: {
        inventoryItemId_dayType: { inventoryItemId, dayType },
      },
      update: {
        parQty,
        parLevel,
        lowThreshold,
        urgentThreshold,
      },
      create: {
        inventoryItemId,
        dayType,
        parQty,
        parLevel,
        lowThreshold,
        urgentThreshold,
      },
    });
    return this.toParLevel(record);
  }

  // Saved counts hold a number or a level. Changing the method would leave them
  // in a form the item no longer uses.
  private async requireNeverCounted(
    id: string,
    tx: Prisma.TransactionClient,
  ): Promise<void> {
    const counted = await tx.stockCountLine.findFirst({
      where: { inventoryItemId: id },
      select: { id: true },
    });
    if (counted !== null) {
      throw new ConflictException({
        message:
          'This item already has counts, so how it is counted cannot change. Add a new stock item and make this one inactive.',
        field: 'countMethod',
        reason: 'COUNT_METHOD_IN_USE',
      });
    }
  }

  private async requireCategory(
    id: string,
    client: Prisma.TransactionClient = this.prisma,
  ): Promise<void> {
    const category = await client.stockCategory.findUnique({
      where: { id },
      select: { id: true },
    });
    if (!category) {
      throw new BadRequestException({
        message: 'Selected stock category does not exist',
        field: 'categoryId',
        reason: 'STOCK_CATEGORY_NOT_FOUND',
      });
    }
  }

  private async requireItem(
    id: string,
  ): Promise<{ id: string; countMethod: CountMethod }> {
    const item = await this.prisma.inventoryItem.findUnique({
      where: { id },
      select: { id: true, countMethod: true },
    });
    if (!item) {
      throw new NotFoundException('Stock item not found');
    }
    return item;
  }

  private findItem(
    id: string,
    client: Prisma.TransactionClient = this.prisma,
  ): Promise<InventoryItemRecord | null> {
    return client.inventoryItem.findUnique({
      where: { id },
      include: inventoryItemInclude,
    });
  }

  private sizesOf(record: InventoryItemRecord): StockItemSizes {
    return {
      baseUnit: record.baseUnit as SharedStockBaseUnit | null,
      fullSize: record.fullSize,
      packName: record.packName,
      packSize: record.packSize,
      storageByPack: record.storageByPack,
      openOneMeasured: record.openOneMeasured,
      buyWhenStorageBelow: record.buyWhenStorageBelow,
      shotParts: record.shotParts,
    };
  }

  // The limit is a number of pieces or packs, so it means something else once
  // storage is counted in another way.
  private changedSizes(
    existing: InventoryItemRecord,
    input: UpdateInventoryItemDto,
    countMethod: CountMethod,
  ): StockItemSizes {
    const sizes = mergeSizes(this.sizesOf(existing), input);
    // 4.5 g is not 4.5 ml. A page that does not know the amount cannot clear it.
    if (sizes.baseUnit !== existing.baseUnit && input.shotParts === undefined) {
      sizes.shotParts = null;
    }
    const countedAnotherWay =
      countMethod !== existing.countMethod ||
      (countMethod === CountMethod.QUANTITY &&
        sizes.storageByPack !== existing.storageByPack);
    return countedAnotherWay && input.buyWhenStorageBelow === undefined
      ? { ...sizes, buyWhenStorageBelow: null }
      : sizes;
  }

  private requireValidSizes(
    item: Omit<ItemSizeRulesInput, 'countMethod'> & {
      countMethod: CountMethod | SharedCountMethod;
    },
  ): void {
    const problem = itemSizeProblems({
      ...item,
      countMethod: item.countMethod as SharedCountMethod,
    })[0];
    if (problem) throw new BadRequestException(problem);
  }

  private validateReconciled(
    reconciled: boolean,
    countMethod: CountMethod | SharedCountMethod,
  ): void {
    if (reconciled && countMethod === CountMethod.LEVEL) {
      throw new BadRequestException({
        message:
          'Reconciled stock items must use the Quantity count method',
        field: 'countMethod',
        reason: 'RECONCILED_REQUIRES_QUANTITY',
      });
    }
  }

  private validateParLevel(
    countMethod: CountMethod,
    parQty: number | null,
    parLevel: StockLevel | null,
    lowThreshold: number | null,
    urgentThreshold: number | null,
  ): void {
    if (countMethod === CountMethod.LEVEL) {
      if (parQty !== null) {
        throw new BadRequestException({
          message: 'Quantity par is not valid for a Level-counted item',
          field: 'parQty',
          reason: 'PAR_COUNT_METHOD_MISMATCH',
        });
      }
      if (parLevel === null) {
        throw new BadRequestException({
          message: 'Level-counted items require a level target',
          field: 'parLevel',
          reason: 'PAR_VALUE_REQUIRED',
        });
      }
      if (lowThreshold !== null) {
        throw new BadRequestException({
          message: 'Low threshold is not valid for a Level-counted item',
          field: 'lowThreshold',
          reason: 'LEVEL_PAR_REJECTS_THRESHOLDS',
        });
      }
      if (urgentThreshold !== null) {
        throw new BadRequestException({
          message: 'Urgent threshold is not valid for a Level-counted item',
          field: 'urgentThreshold',
          reason: 'LEVEL_PAR_REJECTS_THRESHOLDS',
        });
      }
      return;
    }

    if (parLevel !== null) {
      throw new BadRequestException({
        message: 'Level target is not valid for a Quantity-counted item',
        field: 'parLevel',
        reason: 'PAR_COUNT_METHOD_MISMATCH',
      });
    }
    if (parQty === null) {
      throw new BadRequestException({
        message: 'Quantity-counted items require a quantity par',
        field: 'parQty',
        reason: 'PAR_VALUE_REQUIRED',
      });
    }
    if (urgentThreshold !== null && lowThreshold === null) {
      throw new BadRequestException({
        message: 'Urgent threshold requires a Low threshold',
        field: 'urgentThreshold',
        reason: 'URGENT_REQUIRES_LOW',
      });
    }
    if (lowThreshold !== null && lowThreshold > parQty) {
      throw new BadRequestException({
        message: 'Low threshold must be less than or equal to Par',
        field: 'lowThreshold',
        reason: 'LOW_EXCEEDS_PAR',
      });
    }
    if (
      urgentThreshold !== null &&
      lowThreshold !== null &&
      urgentThreshold > lowThreshold
    ) {
      throw new BadRequestException({
        message: 'Urgent threshold must be less than or equal to Low',
        field: 'urgentThreshold',
        reason: 'URGENT_EXCEEDS_LOW',
      });
    }
  }

  private referencedItemError(references: string[]): ConflictException {
    return new ConflictException({
      message:
        'This stock item cannot be deleted because it is referenced by existing records',
      reason: 'STOCK_ITEM_REFERENCED',
      references,
    });
  }

  private rethrowConstraint(error: unknown): never {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2003'
    ) {
      throw this.referencedItemError(['DATABASE_REFERENCE']);
    }
    throw error;
  }

  private toInventoryItem(record: InventoryItemRecord): InventoryItem {
    return {
      id: record.id,
      sku: record.sku,
      name: record.name,
      categoryId: record.categoryId,
      category: record.category,
      unit: record.unit,
      size: record.size,
      countMethod: record.countMethod as SharedCountMethod,
      critical: record.critical,
      reconciled: record.reconciled,
      active: record.active,
      suggestAtClosing: record.suggestAtClosing,
      ...this.sizesOf(record),
      parLevels: record.parLevels.map((parLevel) =>
        this.toParLevel(parLevel),
      ),
    };
  }

  private toParLevel(record: {
    id: string;
    inventoryItemId: string;
    dayType: DayType;
    parQty: number | null;
    parLevel: StockLevel | null;
    lowThreshold: number | null;
    urgentThreshold: number | null;
  }): ParLevel {
    return {
      ...record,
      dayType: record.dayType as SharedDayType,
      parLevel: record.parLevel as SharedStockLevel | null,
    };
  }
}
