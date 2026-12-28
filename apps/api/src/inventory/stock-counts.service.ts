import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
} from '@nestjs/common';
import type {
  CountedBoxes,
  CountSheet,
  CountSheetItem,
  InventoryStaffOption,
  SubmittedStockCount,
} from '@coffee-shop/shared';
import {
  countedTotal,
  CountMethod as SharedCountMethod,
  reasonsForGap,
  stockGap,
  StockGapReason as SharedStockGapReason,
  StockLevel as SharedStockLevel,
  STORAGE_QUARTERS_PER_UNIT,
} from '@coffee-shop/shared';
import {
  CountMethod,
  Prisma,
  type StockCountLine,
  StockCountPhase as PrismaStockCountPhase,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import {
  OpenTradingDay,
  TradingDayService,
} from '../trading-day/trading-day.service';
import { newCutOff, refuseOtherDay } from './counted-day';
import {
  type ExpectedForCount,
  ExpectedAmountsService,
  ExpectedNotWorkedOut,
} from './expected-amounts.service';
import {
  SubmitStockCountDto,
  SubmitStockCountLineDto,
} from './inventory.dto';
import { newestCountedLines } from './newest-counted-lines';
import { saveOnce } from './stock-save-replay';

const submittedCountInclude = {
  lines: {
    include: {
      inventoryItem: {
        select: { name: true, reconciled: true },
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

type CountLineValues = Pick<
  StockCountLine,
  | 'inventoryItemId'
  | 'quantity'
  | 'level'
  | 'storageQuarters'
  | 'notes'
  | 'expectedQuantity'
  | 'firstTotalQuantity'
  | 'gapReason'
  | 'gapReasonNotes'
>;

/** What is kept about the gap of a line that staff answered (ADR 0035). */
function gapValues(
  counted: CountedBoxes,
  given: SubmitStockCountLineDto,
  earlier: CountLineValues | undefined,
  { expected, firstTotals }: ExpectedForCount,
) {
  const total = countedTotal(counted);
  const expectedQuantity =
    total === null ? null : (expected.get(given.inventoryItemId) ?? null);
  const gap = stockGap(total, expectedQuantity);
  const earlierTotal = earlier ? countedTotal(earlier) : null;
  const earlierExpected = earlier?.expectedQuantity ?? null;
  // The saved count showed the number, so its total came before the number.
  const firstTotalQuantity =
    earlier?.firstTotalQuantity ??
    (earlierExpected === null ? null : earlierTotal) ??
    firstTotals.get(given.inventoryItemId) ??
    null;
  const isSameGap = gap === stockGap(earlierTotal, earlierExpected);
  const answer =
    given.gapReason === undefined && earlier && isSameGap ? earlier : given;
  // A sale during the count can turn "short" into "over".
  const fits = reasonsForGap(gap).some((reason) => reason === answer.gapReason);
  return {
    expectedQuantity,
    firstTotalQuantity,
    gapReason: (fits && answer.gapReason) || null,
    gapReasonNotes: (fits && answer.gapReasonNotes) || null,
  };
}

/**
 * The lines to store. Readers use only the latest count in a chain, so a
 * correction brings along every answer it does not give: whole items, and the
 * counter or the storage of an item. The note belongs to the counter.
 */
function linesToStore(
  input: SubmitStockCountLineDto[],
  correctedLines: CountLineValues[],
  shown: ExpectedForCount,
): CountLineValues[] {
  const corrected = new Map(
    correctedLines.map((line) => [line.inventoryItemId, line]),
  );
  const given = input.map((line) => {
    const earlier = corrected.get(line.inventoryItemId);
    corrected.delete(line.inventoryItemId);
    const countsCounter =
      line.quantity !== undefined || line.level !== undefined;
    const counted = {
      quantity: line.quantity ?? earlier?.quantity ?? null,
      level: line.level ?? earlier?.level ?? null,
      storageQuarters: line.storageQuarters ?? earlier?.storageQuarters ?? null,
    };
    return {
      inventoryItemId: line.inventoryItemId,
      ...counted,
      notes: line.notes ?? (countsCounter ? null : (earlier?.notes ?? null)),
      ...gapValues(counted, line, earlier, shown),
    };
  });
  return [...given, ...corrected.values()];
}

function isSameCount(
  stored: ReplayedStockCountRecord,
  input: SubmitStockCountDto,
): boolean {
  const expected = new Map(
    linesToStore(input.lines, stored.corrects?.lines ?? [], {
      // As it was then: a sale since the first try does not make this another count.
      expected: new Map(
        stored.lines.map((line) => [
          line.inventoryItemId,
          line.expectedQuantity,
        ]),
      ),
      firstTotals: new Map(),
    }).map((line) => [line.inventoryItemId, line]),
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
        line.quantity === match.quantity &&
        line.level === match.level &&
        line.storageQuarters === match.storageQuarters &&
        line.notes === match.notes &&
        line.gapReason === match.gapReason &&
        line.gapReasonNotes === match.gapReasonNotes
      );
    })
  );
}

@Injectable()
export class StockCountsService {
  private readonly logger = new Logger(StockCountsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly tradingDayService: TradingDayService,
    private readonly expectedAmounts: ExpectedAmountsService,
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

  /** The count matters more than its comparison. */
  private async save(
    input: SubmitStockCountDto,
  ): Promise<SubmittedStockCountRecord> {
    try {
      return await this.saveCount(input, true);
    } catch (error) {
      if (!(error instanceof ExpectedNotWorkedOut)) throw error;
      this.logger.error(error.message, error.cause);
      return this.saveCount(input, false);
    }
  }

  private async saveCount(
    input: SubmitStockCountDto,
    withExpected: boolean,
  ): Promise<SubmittedStockCountRecord> {
    const openDay = await this.requireOpenDay();
    this.validateLineValues(input);

    return this.prisma.$transaction(async (transaction) => {
      await this.lockDay(transaction, openDay, input.businessDate);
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
            line.level !== undefined) ||
          (item.countMethod === CountMethod.LEVEL &&
            line.quantity !== undefined)
        ) {
          throw new BadRequestException(
            `Count value does not match the count method for inventory item ${line.inventoryItemId}`,
          );
        }
        if (
          item.countMethod === CountMethod.QUANTITY &&
          (line.storageQuarters ?? 0) % STORAGE_QUARTERS_PER_UNIT !== 0
        ) {
          throw new BadRequestException(
            `Storage must be a whole number for inventory item ${line.inventoryItemId}`,
          );
        }
      }

      // "Record another count" names the count it corrects. Corrections are new
      // records, never edits (ADR 0001). The link must stay inside the current
      // day, location, and phase, and only the latest count in a chain may be
      // corrected: correcting an older one would fork the chain.
      let correctsStockCountId: string | null = null;
      let correctedLines: CountLineValues[] = [];
      let cutOffAt: Date;
      if (input.correctsStockCountId) {
        const [target, existingCorrection] = await Promise.all([
          transaction.stockCount.findFirst({
            where: { id: input.correctsStockCountId },
            select: {
              id: true,
              businessDate: true,
              locationId: true,
              phase: true,
              cutOffAt: true,
              lines: {
                select: {
                  inventoryItemId: true,
                  quantity: true,
                  level: true,
                  storageQuarters: true,
                  notes: true,
                  expectedQuantity: true,
                  firstTotalQuantity: true,
                  gapReason: true,
                  gapReasonNotes: true,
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
        correctedLines = target.lines;
        cutOffAt = target.cutOffAt;
      } else {
        cutOffAt = await newCutOff(transaction, openDay);
      }
      const shown = withExpected
        ? await this.expectedAmounts.forCount(
            transaction,
            openDay,
            { phase: this.toPrismaPhase(input.phase), cutOffAt },
            items
              .filter(
                (item) =>
                  item.reconciled && item.countMethod === CountMethod.QUANTITY,
              )
              .map((item) => item.id),
          )
        : {
            // A correction keeps the time of its count, so also its numbers.
            expected: new Map(
              correctedLines.map((line) => [
                line.inventoryItemId,
                line.expectedQuantity,
              ]),
            ),
            firstTotals: new Map<string, number>(),
          };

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
          cutOffAt,
          lines: { create: linesToStore(input.lines, correctedLines, shown) },
        },
        include: submittedCountInclude,
      });
    }).catch((error: unknown) => this.rethrowCorrectionConflict(error));
  }

  /**
   * Closing a day takes the same lock before it reads the cup and lid figures.
   * So those figures include this count, or this count is refused.
   */
  private async lockDay(
    transaction: Prisma.TransactionClient,
    openDay: OpenTradingDay,
    countedDate: string | undefined,
  ): Promise<void> {
    const lockedDays = await transaction.$queryRaw<{ id: string }[]>(
      Prisma.sql`SELECT "id" FROM "trading_days" WHERE "id" = ${openDay.id}::uuid AND "status" = 'OPEN' FOR UPDATE`,
    );
    if (lockedDays.length === 0) {
      throw new ConflictException(
        'The business day was just closed. This count was not saved.',
      );
    }
    refuseOtherDay(openDay, countedDate);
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
          reconciled: true,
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
    const lastStorage = new Map(
      (
        await newestCountedLines(this.prisma, {
          locationId: openDay.locationId,
          itemIds: items.map((item) => item.id),
          businessDate: { upTo: openDay.businessDate },
          fullOnly: false,
        })
      ).map((line) => [line.inventoryItemId, line]),
    );

    return {
      businessDay: this.tradingDayService.toResponse(openDay),
      phase,
      items: items.map((item) => ({
        ...this.toSheetItem(item),
        lastStorageQuarters: lastStorage.get(item.id)?.storageQuarters ?? null,
        lastStorageDate:
          lastStorage.get(item.id)?.businessDate.toISOString().slice(0, 10) ??
          null,
      })),
      submittedCount:
        submittedCount === null
          ? null
          : this.toSubmittedCount(submittedCount),
      lastClosingCount:
        lastClosingCount === null
          ? null
          : this.toSubmittedCount({
              ...lastClosingCount,
              // For a cup or lid this is close to the expected number, which
              // staff must not see before they count (ADR 0035).
              lines: lastClosingCount.lines.filter(
                (line) => !line.inventoryItem.reconciled,
              ),
            }),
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
      const hasStorage = (line.storageQuarters ?? null) !== null;
      if ((hasQuantity && hasLevel) || !(hasQuantity || hasLevel || hasStorage)) {
        throw new BadRequestException(
          `Exactly one count value, a storage amount, or both are required for inventory item ${line.inventoryItemId}`,
        );
      }
      if (
        hasStorage &&
        (!Number.isInteger(line.storageQuarters) || line.storageQuarters! < 0)
      ) {
        throw new BadRequestException(
          'Storage must be a whole number of quarters, zero or greater',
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
      if (line.gapReason === SharedStockGapReason.OTHER && !line.gapReasonNotes) {
        throw new BadRequestException(
          'The reason "Other" needs a few words: gapReasonNotes',
        );
      }
      if (line.gapReasonNotes && !line.gapReason) {
        throw new BadRequestException('gapReasonNotes needs a gapReason');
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
    reconciled: boolean;
    categoryId: string;
    category: { name: string };
  }): Omit<CountSheetItem, 'lastStorageQuarters' | 'lastStorageDate'> {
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
      cutOffAt: count.cutOffAt.toISOString(),
      lines: count.lines.map((line) => ({
        inventoryItemId: line.inventoryItemId,
        itemName: line.inventoryItem.name,
        quantity: line.quantity,
        level: line.level as SharedStockLevel | null,
        storageQuarters: line.storageQuarters,
        totalQuantity: countedTotal(line),
        notes: line.notes,
        expectedQuantity: line.expectedQuantity,
        gapReason: line.gapReason as SharedStockGapReason | null,
        gapReasonNotes: line.gapReasonNotes,
        numberShown: line.firstTotalQuantity !== null,
      })),
    };
  }
}
