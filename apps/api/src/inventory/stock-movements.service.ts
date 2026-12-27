import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type {
  StockMovementList,
  StockMovementListItem,
} from '@coffee-shop/shared';
import { MovementType as SharedMovementType } from '@coffee-shop/shared';
import {
  MovementType,
  Prisma,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import {
  OpenTradingDay,
  TradingDayService,
} from '../trading-day/trading-day.service';
import { CreateStockMovementDto } from './inventory.dto';
import { saveOnce } from './stock-save-replay';

const movementInclude = {
  inventoryItem: {
    select: { name: true },
  },
  correctedBy: {
    select: { id: true },
  },
} satisfies Prisma.StockMovementInclude;

type StockMovementRecord = Prisma.StockMovementGetPayload<{
  include: typeof movementInclude;
}>;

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

  create(input: CreateStockMovementDto): Promise<StockMovementListItem> {
    return this.saveMovement(input, null);
  }

  /**
   * Appends a row with the corrected values in full and links it to the row it
   * replaces, as ADR 0015 does for cash. Nothing is edited or deleted.
   */
  correct(
    correctsStockMovementId: string,
    input: CreateStockMovementDto,
  ): Promise<StockMovementListItem> {
    return this.saveMovement(input, correctsStockMovementId);
  }

  private async saveMovement(
    input: CreateStockMovementDto,
    correctsStockMovementId: string | null,
  ): Promise<StockMovementListItem> {
    const movement = await saveOnce(
      input.clientGeneratedId,
      (clientGeneratedId) =>
        this.prisma.stockMovement.findUnique({
          where: { clientGeneratedId },
          include: movementInclude,
        }),
      (stored) =>
        stored.correctsStockMovementId === correctsStockMovementId &&
        stored.inventoryItemId === input.inventoryItemId &&
        stored.type === (input.type as MovementType) &&
        stored.quantity === input.quantity &&
        stored.recordedByStaffMemberId ===
          (input.recordedByStaffMemberId ?? null) &&
        stored.reason === (input.reason?.trim() || null),
      () => this.save(input, correctsStockMovementId),
    );
    return this.toListItem(movement);
  }

  private async save(
    input: CreateStockMovementDto,
    correctsStockMovementId: string | null,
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
      const target =
        correctsStockMovementId === null
          ? null
          : await this.lockCorrectionTarget(
              transaction,
              correctsStockMovementId,
              openDay,
            );
      const [item, recorder] = await Promise.all([
        transaction.inventoryItem.findFirst({
          where: {
            id: input.inventoryItemId,
            // An item switched off since then can still have its entry fixed.
            ...(input.inventoryItemId === target?.inventoryItemId
              ? {}
              : { active: true }),
          },
          select: { id: true },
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
      ]);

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

      return transaction.stockMovement.create({
        data: {
          clientGeneratedId: input.clientGeneratedId ?? null,
          locationId: openDay.locationId,
          businessDate: openDay.businessDate,
          inventoryItemId: item.id,
          type: input.type as MovementType,
          quantity: input.quantity,
          recordedByStaffMemberId: recorder?.id ?? null,
          recordedByNameSnapshot: recorder?.displayName ?? null,
          reason: input.reason?.trim() || null,
          correctsStockMovementId,
        },
        include: movementInclude,
      });
    });
  }

  /**
   * Closing a day stores its cup and lid figures. The lock keeps a correction
   * from landing after they are read, and makes two corrections of one row wait
   * for each other.
   */
  private async lockCorrectionTarget(
    transaction: Prisma.TransactionClient,
    id: string,
    openDay: OpenTradingDay,
  ): Promise<{ inventoryItemId: string }> {
    const lockedDays = await transaction.$queryRaw<{ id: string }[]>(
      Prisma.sql`SELECT "id" FROM "trading_days" WHERE "id" = ${openDay.id}::uuid AND "status" = 'OPEN' FOR UPDATE`,
    );
    const target = await transaction.stockMovement.findUnique({
      where: { id },
      select: {
        inventoryItemId: true,
        businessDate: true,
        locationId: true,
        correctedBy: { select: { id: true } },
      },
    });
    if (target === null) {
      throw new NotFoundException('Stock movement was not found');
    }
    if (
      lockedDays.length === 0 ||
      target.locationId !== openDay.locationId ||
      target.businessDate.getTime() !== openDay.businessDate.getTime()
    ) {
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
      recordedByStaffMemberId: movement.recordedByStaffMemberId,
      recordedByNameSnapshot: movement.recordedByNameSnapshot,
      reason: movement.reason,
      recordedAt: movement.recordedAt.toISOString(),
      correctsStockMovementId: movement.correctsStockMovementId ?? null,
      correctedByStockMovementId: movement.correctedBy?.id ?? null,
    };
  }
}
