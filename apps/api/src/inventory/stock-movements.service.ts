import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type {
  StockMovementHistory,
  StockMovementLikelyRepeat,
  StockMovementList,
  StockMovementListItem,
} from '@coffee-shop/shared';
import {
  MovementType as SharedMovementType,
  StockBaseUnit as SharedBaseUnit,
} from '@coffee-shop/shared';
import {
  MovementType,
  Prisma,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import {
  OpenTradingDay,
  TradingDayService,
} from '../trading-day/trading-day.service';
import {
  CreateStockMovementDto,
  StockMovementHistoryQueryDto,
} from './inventory.dto';
import { readableDate } from './readable-date';
import { saveOnce } from './stock-save-replay';

const movementInclude = {
  inventoryItem: {
    select: { name: true },
  },
  correctedBy: {
    select: { id: true },
  },
} satisfies Prisma.StockMovementInclude;

// A retry of a correction can leave out the unit that it kept.
const replayedMovementInclude = {
  ...movementInclude,
  corrects: { select: { inventoryItemId: true, baseUnit: true } },
} satisfies Prisma.StockMovementInclude;

const HISTORY_PAGE_SIZE = 25;

type StockMovementRecord = Prisma.StockMovementGetPayload<{
  include: typeof movementInclude;
}>;

type MovementUnit = Pick<StockMovementRecord, 'inventoryItemId' | 'baseUnit'>;

/**
 * A page from before packs does not send the unit. When it corrects an amount in
 * ml, the new number is in ml too.
 */
function unitToStore(
  input: CreateStockMovementDto,
  corrected: MovementUnit | null,
): MovementUnit['baseUnit'] {
  if (input.baseUnit !== undefined) return input.baseUnit;
  return corrected?.inventoryItemId === input.inventoryItemId
    ? corrected.baseUnit
    : null;
}

@Injectable()
export class StockMovementsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tradingDayService: TradingDayService,
  ) {}

  async list(): Promise<StockMovementList> {
    const openDay = await this.tradingDayService.findCurrentOpenDay();
    if (openDay === null) {
      return {
        businessDay: this.tradingDayService.toResponse(null),
        movements: [],
      };
    }

    const movements = await this.prisma.stockMovement.findMany({
      where: {
        locationId: openDay.locationId,
        businessDate: openDay.businessDate,
      },
      orderBy: [{ recordedAt: 'desc' }, { id: 'desc' }],
      include: movementInclude,
    });

    return {
      businessDay: this.tradingDayService.toResponse(openDay),
      movements: movements.map((movement) =>
        this.toListItem(movement),
      ),
    };
  }

  /**
   * Every day, newest first. A corrected entry is not a result of its own: it
   * comes with the entry that replaced it. A filter also finds that entry when
   * only an older version matches, so a delivery first saved under the wrong
   * item can still be found there.
   */
  async history(
    query: StockMovementHistoryQueryDto,
  ): Promise<StockMovementHistory> {
    const filters = [
      ...(query.from
        ? [Prisma.sql`"business_date" >= ${query.from}::date`]
        : []),
      ...(query.to ? [Prisma.sql`"business_date" <= ${query.to}::date`] : []),
      ...(query.inventoryItemId
        ? [Prisma.sql`"inventory_item_id" = ${query.inventoryItemId}::uuid`]
        : []),
      ...(query.type
        ? [Prisma.sql`"type" = ${query.type}::"MovementType"`]
        : []),
    ];
    const found = Prisma.sql`
      WITH RECURSIVE "matched" AS (
        SELECT "id" FROM "stock_movements"
        ${filters.length > 0 ? Prisma.sql`WHERE ${Prisma.join(filters, ' AND ')}` : Prisma.empty}
        UNION
        SELECT "later"."id"
        FROM "stock_movements" AS "later"
        JOIN "matched" ON "later"."corrects_stock_movement_id" = "matched"."id"
      ), "found" AS (
        SELECT "entry".*
        FROM "stock_movements" AS "entry"
        JOIN "matched" ON "matched"."id" = "entry"."id"
        WHERE NOT EXISTS (
          SELECT 1 FROM "stock_movements" AS "later"
          WHERE "later"."corrects_stock_movement_id" = "entry"."id"
        )
      )`;
    const [counted] = await this.prisma.$queryRaw<{ total: number }[]>(
      Prisma.sql`${found} SELECT COUNT(*)::int AS "total" FROM "found"`,
    );
    const totalEntries = counted?.total ?? 0;
    const totalPages = Math.max(1, Math.ceil(totalEntries / HISTORY_PAGE_SIZE));
    const page = Math.min(query.page, totalPages);
    const rows = await this.prisma.$queryRaw<{ id: string }[]>(Prisma.sql`
      ${found}
      SELECT "id" FROM "found"
      ORDER BY "business_date" DESC, "recorded_at" DESC, "id" DESC
      LIMIT ${HISTORY_PAGE_SIZE} OFFSET ${(page - 1) * HISTORY_PAGE_SIZE}
    `);

    const [openDay, records] = await Promise.all([
      this.tradingDayService.findCurrentOpenDay(),
      this.withReplacedEntries(rows.map(({ id }) => id)),
    ]);
    const entries = rows.flatMap(({ id }) => {
      const [entry, ...replaced] = this.chainFrom(id, records);
      return entry === undefined
        ? []
        : [
            {
              ...this.toListItem(entry),
              canCorrect: openDay !== null && this.isOfDay(entry, openDay),
              replaced: replaced.map((record) => this.toListItem(record)),
            },
          ];
    });
    return {
      entries,
      page,
      pageSize: HISTORY_PAGE_SIZE,
      totalEntries,
      totalPages,
    };
  }

  /** `administratorId` is the login that saves, when it is not a till login. */
  create(
    input: CreateStockMovementDto,
    administratorId: string | null = null,
  ): Promise<StockMovementListItem> {
    return this.saveMovement(input, null, administratorId);
  }

  /**
   * Appends a row with the corrected values in full and links it to the row it
   * replaces, as ADR 0015 does for cash. Nothing is edited or deleted.
   */
  correct(
    correctsStockMovementId: string,
    input: CreateStockMovementDto,
    administratorId: string | null = null,
  ): Promise<StockMovementListItem> {
    return this.saveMovement(input, correctsStockMovementId, administratorId);
  }

  private async saveMovement(
    input: CreateStockMovementDto,
    correctsStockMovementId: string | null,
    administratorId: string | null,
  ): Promise<StockMovementListItem> {
    const movement = await saveOnce(
      input.clientGeneratedId,
      (clientGeneratedId) =>
        this.prisma.stockMovement.findUnique({
          where: { clientGeneratedId },
          include: replayedMovementInclude,
        }),
      (stored) =>
        stored.correctsStockMovementId === correctsStockMovementId &&
        stored.inventoryItemId === input.inventoryItemId &&
        stored.type === (input.type as MovementType) &&
        stored.quantity === input.quantity &&
        stored.baseUnit === unitToStore(input, stored.corrects) &&
        stored.recordedByStaffMemberId ===
          (input.recordedByStaffMemberId ?? null) &&
        stored.reason === (input.reason?.trim() || null),
      () => this.save(input, correctsStockMovementId, administratorId),
    );
    return this.toListItem(movement);
  }

  private async save(
    input: CreateStockMovementDto,
    correctsStockMovementId: string | null,
    administratorId: string | null,
  ): Promise<StockMovementRecord> {
    const openDay = await this.requireOpenDay();
    if (!Number.isInteger(input.quantity) || input.quantity < 0) {
      throw new BadRequestException(
        'Movement quantity must be a whole number zero or greater',
      );
    }
    if (
      !Object.values(SharedMovementType).includes(input.type)
    ) {
      throw new BadRequestException('Movement type is invalid');
    }

    return this.prisma.$transaction(async (transaction) => {
      const dayIsOpen = await this.lockOpenDay(transaction, openDay);
      if (correctsStockMovementId === null && !dayIsOpen) {
        throw new ConflictException('No business day is open');
      }
      // A correction names its entry, so it cannot land on another day.
      const openBusinessDate = openDay.businessDate.toISOString().slice(0, 10);
      if (
        correctsStockMovementId === null &&
        input.businessDate != null &&
        input.businessDate !== openBusinessDate
      ) {
        throw new ConflictException({
          code: 'OTHER_DAY_OPEN',
          message: `The open day is now ${readableDate(openDay.businessDate)}. Check that it is the right day before you save this entry.`,
          openBusinessDate,
        });
      }
      const target =
        correctsStockMovementId === null
          ? null
          : await this.findCorrectionTarget(
              transaction,
              correctsStockMovementId,
              dayIsOpen ? openDay : null,
            );
      const [item, recorder, administrator] = await Promise.all([
        transaction.inventoryItem.findFirst({
          where: {
            id: input.inventoryItemId,
            // An item switched off since then can still have its entry fixed.
            ...(input.inventoryItemId === target?.inventoryItemId
              ? {}
              : { active: true }),
          },
          select: { id: true, baseUnit: true },
        }),
        input.recordedByStaffMemberId
          ? transaction.staffMember.findFirst({
              where: {
                id: input.recordedByStaffMemberId,
                isActive: true,
              },
              select: { id: true, displayName: true },
            })
          : Promise.resolve(null),
        administratorId
          ? transaction.user.findUnique({
              where: { id: administratorId },
              select: { displayName: true },
            })
          : Promise.resolve(null),
      ]);

      const baseUnit = unitToStore(input, target);
      const keepsUnit =
        target?.inventoryItemId === item?.id && target?.baseUnit === baseUnit;
      if (
        item !== null &&
        baseUnit !== null &&
        baseUnit !== item.baseUnit &&
        !keepsUnit
      ) {
        throw new BadRequestException({
          message:
            'The owner changed the sizes of this item. Reload this page, then enter the amount again.',
          reason: 'UNIT_CHANGED',
        });
      }
      if (item === null) {
        throw new BadRequestException(
          'inventoryItemId must reference an active inventory item',
        );
      }
      if (input.recordedByStaffMemberId && recorder === null) {
        throw new BadRequestException(
          'recordedByStaffMemberId must reference an active staff member',
        );
      }
      if (correctsStockMovementId === null) {
        await this.refuseLikelyRepeat(transaction, input, openDay);
      }

      return transaction.stockMovement.create({
        data: {
          clientGeneratedId: input.clientGeneratedId ?? null,
          locationId: openDay.locationId,
          businessDate: openDay.businessDate,
          inventoryItemId: item.id,
          type: input.type as MovementType,
          quantity: input.quantity,
          baseUnit,
          recordedByStaffMemberId: recorder?.id ?? null,
          recordedByNameSnapshot:
            recorder?.displayName ?? administrator?.displayName ?? null,
          reason: input.reason?.trim() || null,
          correctsStockMovementId,
        },
        include: movementInclude,
      });
    });
  }

  /**
   * Closing a day stores its cup and lid figures. The lock keeps an entry from
   * landing after they are read. It also makes entries wait for each other, so
   * a row is corrected once and the repeat check sees every earlier delivery.
   */
  private async lockOpenDay(
    transaction: Prisma.TransactionClient,
    openDay: OpenTradingDay,
  ): Promise<boolean> {
    const lockedDays = await transaction.$queryRaw<{ id: string }[]>(
      Prisma.sql`SELECT "id" FROM "trading_days" WHERE "id" = ${openDay.id}::uuid AND "status" = 'OPEN' FOR UPDATE`,
    );
    return lockedDays.length > 0;
  }

  /** A page loaded before `seenDeliveryIds` existed cannot show the question. */
  private async refuseLikelyRepeat(
    transaction: Prisma.TransactionClient,
    input: CreateStockMovementDto,
    openDay: OpenTradingDay,
  ): Promise<void> {
    if (
      input.seenDeliveryIds == null ||
      input.type !== SharedMovementType.DELIVERY
    ) {
      return;
    }
    const deliveries = await transaction.stockMovement.findMany({
      where: {
        locationId: openDay.locationId,
        businessDate: openDay.businessDate,
        inventoryItemId: input.inventoryItemId,
        type: MovementType.DELIVERY,
        quantity: { gt: 0 },
        correctedBy: null,
      },
      orderBy: [{ recordedAt: 'desc' }, { id: 'desc' }],
      include: movementInclude,
    });
    const seen = new Set(input.seenDeliveryIds);
    if (deliveries.every(({ id }) => seen.has(id))) return;
    throw new ConflictException({
      message: 'This item already has a delivery on this business day',
      reason: 'LIKELY_REPEAT',
      repeats: deliveries.map((delivery) => this.toListItem(delivery)),
    } satisfies StockMovementLikelyRepeat & { message: string });
  }

  private async findCorrectionTarget(
    transaction: Prisma.TransactionClient,
    id: string,
    openDay: OpenTradingDay | null,
  ): Promise<MovementUnit> {
    const target = await transaction.stockMovement.findUnique({
      where: { id },
      select: {
        inventoryItemId: true,
        baseUnit: true,
        businessDate: true,
        locationId: true,
        correctedBy: { select: { id: true } },
      },
    });
    if (target === null) {
      throw new NotFoundException('Stock movement was not found');
    }
    if (openDay === null || !this.isOfDay(target, openDay)) {
      throw new ConflictException({
        message: 'This entry belongs to a closed business day',
        reason: 'ENTRY_DAY_CLOSED',
      });
    }
    if (target.correctedBy !== null) {
      throw new ConflictException({
        message: 'This entry was already corrected',
        reason: 'ALREADY_CORRECTED',
      });
    }
    return target;
  }

  private isOfDay(
    movement: { locationId: string | null; businessDate: Date },
    day: OpenTradingDay,
  ): boolean {
    return (
      movement.locationId === day.locationId &&
      movement.businessDate.getTime() === day.businessDate.getTime()
    );
  }

  /** The entries, and every older version of them, by id. */
  private async withReplacedEntries(
    ids: string[],
  ): Promise<Map<string, StockMovementRecord>> {
    const records = new Map<string, StockMovementRecord>();
    let wanted = ids;
    while (wanted.length > 0) {
      const next = await this.prisma.stockMovement.findMany({
        where: { id: { in: wanted } },
        include: movementInclude,
      });
      next.forEach((record) => records.set(record.id, record));
      wanted = next.flatMap(
        ({ correctsStockMovementId }) => correctsStockMovementId ?? [],
      );
    }
    return records;
  }

  /** The entry, then the ones it replaced, newest first. */
  private chainFrom(
    id: string,
    records: Map<string, StockMovementRecord>,
  ): StockMovementRecord[] {
    const chain: StockMovementRecord[] = [];
    let record = records.get(id);
    while (record !== undefined) {
      chain.push(record);
      record = records.get(record.correctsStockMovementId ?? '');
    }
    return chain;
  }

  private async requireOpenDay(): Promise<OpenTradingDay> {
    const day = await this.tradingDayService.findCurrentOpenDay();
    if (day === null) {
      throw new ConflictException('No business day is open');
    }
    return day;
  }

  private toListItem(
    movement: StockMovementRecord,
  ): StockMovementListItem {
    return {
      id: movement.id,
      locationId: movement.locationId,
      businessDate: movement.businessDate.toISOString().slice(0, 10),
      inventoryItemId: movement.inventoryItemId,
      itemName: movement.inventoryItem.name,
      type: movement.type as SharedMovementType,
      quantity: movement.quantity,
      baseUnit: movement.baseUnit as SharedBaseUnit | null,
      recordedByStaffMemberId: movement.recordedByStaffMemberId,
      recordedByNameSnapshot: movement.recordedByNameSnapshot,
      reason: movement.reason,
      recordedAt: movement.recordedAt.toISOString(),
      correctsStockMovementId: movement.correctsStockMovementId ?? null,
      correctedByStockMovementId: movement.correctedBy?.id ?? null,
    };
  }
}
