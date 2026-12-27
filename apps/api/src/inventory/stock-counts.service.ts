import {
  BadRequestException,
  ConflictException,
  Injectable,
} from '@nestjs/common';
import type {
  CountSheet,
  CountSheetItem,
  InventoryStaffOption,
  SubmittedStockCount,
} from '@coffee-shop/shared';
import {
  CountMethod as SharedCountMethod,
  StockLevel as SharedStockLevel,
} from '@coffee-shop/shared';
import {
  CountMethod,
  Prisma,
  StockCountPhase as PrismaStockCountPhase,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import {
  OpenTradingDay,
  TradingDayService,
} from '../trading-day/trading-day.service';
import { SubmitStockCountDto } from './inventory.dto';
import { saveOnce } from './stock-save-replay';

const submittedCountInclude = {
  lines: {
    include: {
      inventoryItem: {
        select: { name: true },
      },
    },
  },
} satisfies Prisma.StockCountInclude;

// A retry is compared with what the first try sent. For a correction that means
// telling its own lines from the ones carried over from the corrected count.
const replayedCountInclude = {
  ...submittedCountInclude,
  corrects: { select: { lines: true } },
} satisfies Prisma.StockCountInclude;

type ReplayedStockCountRecord = Prisma.StockCountGetPayload<{
  include: typeof replayedCountInclude;
}>;

type SubmittedStockCountRecord = Prisma.StockCountGetPayload<{
  include: typeof submittedCountInclude;
}>;

/**
 * The opening sheet holds critical items, plus every cup and lid compared with
 * sales: the comparison has no starting point without an opening count.
 */
const openingSheetItem = {
  OR: [{ critical: true }, { reconciled: true }],
} satisfies Prisma.InventoryItemWhereInput;

function isSameCount(
  stored: ReplayedStockCountRecord,
  input: SubmitStockCountDto,
): boolean {
  // What this request would store: its own lines, then the untouched lines of
  // the count it corrects.
  const expected = new Map(
    [...(stored.corrects?.lines ?? []), ...input.lines].map((line) => [
      line.inventoryItemId,
      line,
    ]),
  );
  return (
    stored.phase ===
      (input.phase === 'open'
        ? PrismaStockCountPhase.OPEN
        : PrismaStockCountPhase.CLOSE) &&
    stored.submittedByStaffMemberId === input.submittedByStaffMemberId &&
    stored.shiftLeadStaffMemberId === (input.shiftLeadStaffMemberId ?? null) &&
    stored.correctsStockCountId === (input.correctsStockCountId ?? null) &&
    stored.notes === (input.notes ?? null) &&
    stored.lines.length === expected.size &&
    stored.lines.every((line) => {
      const match = expected.get(line.inventoryItemId);
      return (
        match !== undefined &&
        line.quantity === (match.quantity ?? null) &&
        line.level === (match.level ?? null) &&
        line.notes === (match.notes ?? null)
      );
    })
  );
}

@Injectable()
export class StockCountsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tradingDayService: TradingDayService,
  ) {}

  openingSheet(): Promise<CountSheet> {
    return this.sheet('open');
  }

  closingSheet(): Promise<CountSheet> {
    return this.sheet('close');
  }

  async listActiveStaff(): Promise<InventoryStaffOption[]> {
    const staff = await this.prisma.staffMember.findMany({
      where: { isActive: true },
      orderBy: { displayName: 'asc' },
      select: { id: true, displayName: true },
    });

    return staff;
  }

  async submit(input: SubmitStockCountDto): Promise<SubmittedStockCount> {
    const count = await saveOnce(
      input.clientGeneratedId,
      (clientGeneratedId) =>
        this.prisma.stockCount.findUnique({
          where: { clientGeneratedId },
          include: replayedCountInclude,
        }),
      (stored) => isSameCount(stored, input),
      () => this.save(input),
    );
    return this.toSubmittedCount(count);
  }

  private async save(
    input: SubmitStockCountDto,
  ): Promise<SubmittedStockCountRecord> {
    const openDay = await this.requireOpenDay();
    this.validateLineValues(input);

    return this.prisma.$transaction(async (transaction) => {
      const [submitter, shiftLead, items] = await Promise.all([
        transaction.staffMember.findFirst({
          where: {
            id: input.submittedByStaffMemberId,
            isActive: true,
          },
          select: { id: true, displayName: true },
        }),
        input.shiftLeadStaffMemberId
          ? transaction.staffMember.findFirst({
              where: {
                id: input.shiftLeadStaffMemberId,
                isActive: true,
              },
              select: { id: true, displayName: true },
            })
          : Promise.resolve(null),
        transaction.inventoryItem.findMany({
          where: {
            id: { in: input.lines.map((line) => line.inventoryItemId) },
          },
          select: {
            id: true,
            active: true,
            critical: true,
            reconciled: true,
            countMethod: true,
          },
        }),
      ]);

      if (submitter === null) {
        throw new BadRequestException(
          'submittedByStaffMemberId must reference an active staff member',
        );
      }
      if (input.shiftLeadStaffMemberId && shiftLead === null) {
        throw new BadRequestException(
          'shiftLeadStaffMemberId must reference an active staff member',
        );
      }

      const itemById = new Map(items.map((item) => [item.id, item]));
      for (const line of input.lines) {
        const item = itemById.get(line.inventoryItemId);
        if (
          item === undefined ||
          !item.active ||
          (input.phase === 'open' && !item.critical && !item.reconciled)
        ) {
          throw new BadRequestException(
            `Inventory item ${line.inventoryItemId} is not on the ${input.phase} count sheet`,
          );
        }
        if (
          (item.countMethod === CountMethod.QUANTITY &&
            line.quantity === undefined) ||
          (item.countMethod === CountMethod.LEVEL &&
            line.level === undefined)
        ) {
          throw new BadRequestException(
            `Count value does not match the count method for inventory item ${line.inventoryItemId}`,
          );
        }
      }

      // "Record another count" names the count it corrects. Corrections are new
      // records, never edits (ADR 0001). The link must stay inside the current
      // day, location, and phase, and only the latest count in a chain may be
      // corrected: correcting an older one would fork the chain.
      let correctsStockCountId: string | null = null;
      let carriedLines: Prisma.StockCountLineUncheckedCreateWithoutStockCountInput[] =
        [];
      if (input.correctsStockCountId) {
        const [target, existingCorrection] = await Promise.all([
          transaction.stockCount.findFirst({
            where: { id: input.correctsStockCountId },
            select: {
              id: true,
              businessDate: true,
              locationId: true,
              phase: true,
              lines: {
                select: {
                  inventoryItemId: true,
                  quantity: true,
                  level: true,
                  notes: true,
                },
              },
            },
          }),
          transaction.stockCount.findFirst({
            where: { correctsStockCountId: input.correctsStockCountId },
            select: { id: true },
          }),
        ]);
        if (
          target === null ||
          target.businessDate.getTime() !== openDay.businessDate.getTime() ||
          target.locationId !== openDay.locationId ||
          target.phase !== this.toPrismaPhase(input.phase)
        ) {
          throw new BadRequestException(
            `correctsStockCountId must reference a ${input.phase} count for the current business day`,
          );
        }
        if (existingCorrection !== null) {
          throw new BadRequestException(
            'That count has already been corrected. Correct the latest count instead.',
          );
        }
        correctsStockCountId = target.id;
        // Readers use only the latest count in a chain, so an item left out of
        // the correction must come along or it would read as never counted.
        carriedLines = target.lines.filter(
          (line) => !itemById.has(line.inventoryItemId),
        );
      }

      return transaction.stockCount.create({
        data: {
          clientGeneratedId: input.clientGeneratedId ?? null,
          locationId: openDay.locationId,
          businessDate: openDay.businessDate,
          phase: this.toPrismaPhase(input.phase),
          submittedByStaffMemberId: submitter.id,
          submittedByNameSnapshot: submitter.displayName,
          shiftLeadStaffMemberId: shiftLead?.id ?? null,
          shiftLeadNameSnapshot: shiftLead?.displayName ?? null,
          notes: input.notes ?? null,
          correctsStockCountId,
          lines: {
            create: [
              ...input.lines.map((line) => ({
                inventoryItemId: line.inventoryItemId,
                quantity: line.quantity ?? null,
                level: line.level ?? null,
                notes: line.notes ?? null,
              })),
              ...carriedLines,
            ],
          },
        },
        include: submittedCountInclude,
      });
    }).catch((error: unknown) => this.rethrowCorrectionConflict(error));
  }

  private async sheet(phase: 'open' | 'close'): Promise<CountSheet> {
    const openDay = await this.tradingDayService.findCurrentOpenDay();
    if (openDay === null) {
      return {
        businessDay: this.tradingDayService.toResponse(null),
        phase,
        items: [],
        submittedCount: null,
        lastClosingCount: null,
      };
    }

    const [items, submittedCount, lastClosingCount] = await Promise.all([
      this.prisma.inventoryItem.findMany({
        where: {
          active: true,
          ...(phase === 'open' ? openingSheetItem : {}),
        },
        // Category first so the sheet can be rendered in category groups;
        // the previous ordering is preserved within each group.
        orderBy:
          phase === 'open'
            ? [
                { category: { sortWeight: 'asc' } },
                { category: { name: 'asc' } },
                { name: 'asc' },
              ]
            : [
                { category: { sortWeight: 'asc' } },
                { category: { name: 'asc' } },
                { critical: 'desc' },
                { name: 'asc' },
              ],
        select: {
          id: true,
          name: true,
          size: true,
          unit: true,
          countMethod: true,
          critical: true,
          categoryId: true,
          category: { select: { name: true } },
        },
      }),
      this.prisma.stockCount.findFirst({
        where: {
          locationId: openDay.locationId,
          businessDate: openDay.businessDate,
          phase: this.toPrismaPhase(phase),
        },
        orderBy: [{ recordedAt: 'desc' }, { id: 'desc' }],
        include: submittedCountInclude,
      }),
      phase === 'open'
        ? this.prisma.stockCount.findFirst({
            where: {
              locationId: openDay.locationId,
              phase: PrismaStockCountPhase.CLOSE,
            },
            orderBy: [
              { businessDate: 'desc' },
              { recordedAt: 'desc' },
              { id: 'desc' },
            ],
            include: submittedCountInclude,
          })
        : Promise.resolve(null),
    ]);

    return {
      businessDay: this.tradingDayService.toResponse(openDay),
      phase,
      items: items.map((item) => this.toSheetItem(item)),
      submittedCount:
        submittedCount === null
          ? null
          : this.toSubmittedCount(submittedCount),
      lastClosingCount:
        lastClosingCount === null
          ? null
          : this.toSubmittedCount(lastClosingCount),
    };
  }

  private validateLineValues(input: SubmitStockCountDto): void {
    if (input.lines.length === 0) {
      throw new BadRequestException('At least one count line is required');
    }

    const itemIds = new Set<string>();
    for (const line of input.lines) {
      if (itemIds.has(line.inventoryItemId)) {
        throw new BadRequestException(
          `Inventory item ${line.inventoryItemId} appears more than once`,
        );
      }
      itemIds.add(line.inventoryItemId);

      const hasQuantity = line.quantity !== undefined;
      const hasLevel = line.level !== undefined;
      if (hasQuantity === hasLevel) {
        throw new BadRequestException(
          `Exactly one count value is required for inventory item ${line.inventoryItemId}`,
        );
      }
      if (
        hasQuantity &&
        (!Number.isInteger(line.quantity) || line.quantity! < 0)
      ) {
        throw new BadRequestException(
          'Count quantities must be whole numbers zero or greater',
        );
      }
      if (
        hasLevel &&
        !Object.values(SharedStockLevel).includes(line.level!)
      ) {
        throw new BadRequestException('Count level is invalid');
      }
    }
  }

  private async requireOpenDay(): Promise<OpenTradingDay> {
    const day = await this.tradingDayService.findCurrentOpenDay();
    if (day === null) {
      throw new ConflictException('No business day is open');
    }
    return day;
  }

  private toPrismaPhase(
    phase: 'open' | 'close',
  ): PrismaStockCountPhase {
    return phase === 'open'
      ? PrismaStockCountPhase.OPEN
      : PrismaStockCountPhase.CLOSE;
  }

  private toSheetItem(item: {
    id: string;
    name: string;
    size: string | null;
    unit: string;
    countMethod: CountMethod;
    critical: boolean;
    categoryId: string;
    category: { name: string };
  }): CountSheetItem {
    const { category, ...rest } = item;
    return {
      ...rest,
      countMethod: item.countMethod as SharedCountMethod,
      categoryName: category.name,
    };
  }

  // The unique index on corrects_stock_count_id is the real guarantee that a
  // count is corrected at most once. The pre-check inside submit only gives the
  // common case a clear message; a concurrent correction that slips past it is
  // refused by the database and lands here, getting the same 400 rather than a
  // 500. Any other unique violation is not a correction conflict and is left
  // untouched.
  private rethrowCorrectionConflict(error: unknown): never {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002' &&
      /corrects_stock_count_id|correctsStockCountId/.test(
        String(error.meta?.target ?? ''),
      )
    ) {
      throw new BadRequestException(
        'That count has already been corrected. Correct the latest count instead.',
      );
    }
    throw error;
  }

  private toSubmittedCount(
    count: SubmittedStockCountRecord,
  ): SubmittedStockCount {
    return {
      id: count.id,
      locationId: count.locationId,
      businessDate: count.businessDate.toISOString().slice(0, 10),
      phase:
        count.phase === PrismaStockCountPhase.OPEN ? 'open' : 'close',
      submittedByStaffMemberId: count.submittedByStaffMemberId,
      submittedByNameSnapshot: count.submittedByNameSnapshot,
      shiftLeadStaffMemberId: count.shiftLeadStaffMemberId,
      shiftLeadNameSnapshot: count.shiftLeadNameSnapshot,
      notes: count.notes,
      recordedAt: count.recordedAt.toISOString(),
      lines: count.lines.map((line) => ({
        inventoryItemId: line.inventoryItemId,
        itemName: line.inventoryItem.name,
        quantity: line.quantity,
        level: line.level as SharedStockLevel | null,
        notes: line.notes,
      })),
    };
  }
}
