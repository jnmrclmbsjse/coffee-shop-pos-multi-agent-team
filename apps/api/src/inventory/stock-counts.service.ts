import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
} from '@nestjs/common';
import type {
  CountSheet,
  CountSheetItem,
  InventoryStaffOption,
  SubmittedStockCount,
} from '@coffee-shop/shared';
import {
  CountMethod as SharedCountMethod,
  isHigherAnswer,
  reasonsForGap,
  stockGap,
  StockGapReason as SharedStockGapReason,
  savedLineCount,
  StockBaseUnit as SharedBaseUnit,
  StockLevel as SharedStockLevel,
  STORAGE_QUARTERS_PER_UNIT,
  SuggestionResponse as SharedSuggestionResponse,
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
import {
  countAgainNow,
  refuseCorrectionOfReplaced,
  refuseSecondCountAfterLaterDay,
  refuseUnseenCount,
  requireCountAgain,
} from './count-again';
import {
  ClosingSuggestionsService,
  SuggestionsNotWorkedOut,
} from './closing-suggestions.service';
import { lockOpenDay, newCutOff, refuseOtherDay } from './counted-day';
import {
  type ExpectedForCount,
  ExpectedAmountsService,
  ExpectedNotWorkedOut,
} from './expected-amounts.service';
import type { ComparedIngredient } from './ingredient-guide.service';
import {
  SubmitStockCountDto,
  SubmitStockCountLineDto,
} from './inventory.dto';
import {
  newestCountedLines,
  type NewestCountedLine,
} from './newest-counted-lines';
import {
  linePieces,
  savedLineSelect,
  type StoredCountLine,
  type StoredSuggestion,
  suggestionSelect,
  toSavedLine,
} from './saved-count-line';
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

const itemSizesSelect = {
  baseUnit: true,
  fullSize: true,
  packName: true,
  packSize: true,
  storageByPack: true,
  openOneMeasured: true,
  buyWhenStorageBelow: true,
} satisfies Prisma.InventoryItemSelect;

const countedItemSelect = {
  id: true,
  active: true,
  critical: true,
  reconciled: true,
  countMethod: true,
  ...itemSizesSelect,
} satisfies Prisma.InventoryItemSelect;

type CountedItem = Prisma.InventoryItemGetPayload<{
  select: typeof countedItemSelect;
}>;

const gapSelect = {
  expectedQuantity: true,
  firstTotalQuantity: true,
  gapReason: true,
  gapReasonNotes: true,
} satisfies Prisma.StockCountLineSelect;

type GapValues = Prisma.StockCountLineGetPayload<{ select: typeof gapSelect }>;

const correctedLineSelect = {
  inventoryItemId: true,
  ...savedLineSelect,
  ...suggestionSelect,
  notes: true,
  ...gapSelect,
} satisfies Prisma.StockCountLineSelect;

type CountLineValues = Prisma.StockCountLineGetPayload<{
  select: typeof correctedLineSelect;
}>;

type CountLineAnswers = Pick<
  CountLineValues,
  | 'inventoryItemId'
  | 'quantity'
  | 'level'
  | 'openLevel'
  | 'storageQuarters'
  | 'storageByPack'
  | 'notes'
>;

/** What is kept about the gap of a line that staff answered (ADR 0035). */
function gapValues(
  counted: StoredCountLine,
  given: SubmitStockCountLineDto,
  earlier: (StoredCountLine & GapValues) | undefined,
  { expected, firstTotals }: ExpectedForCount,
): GapValues {
  const expectedNow = expected.get(given.inventoryItemId) ?? null;
  // Only cups and lids have a number, so only they are read in pieces.
  const total = expectedNow === null ? null : linePieces(counted).totalQty;
  const expectedQuantity = total === null ? null : expectedNow;
  const gap = stockGap(total, expectedQuantity);
  const earlierExpected = earlier?.expectedQuantity ?? null;
  const earlierTotal =
    earlier && earlierExpected !== null ? linePieces(earlier).totalQty : null;
  // The saved count showed the number, so its total came before the number.
  const firstTotalQuantity =
    earlier?.firstTotalQuantity ??
    earlierTotal ??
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

const countsCounter = (line: SubmitStockCountLineDto) =>
  line.quantity !== undefined ||
  line.level !== undefined ||
  (line.openLevel ?? null) !== null;

const NO_SUGGESTION: StoredSuggestion = {
  acceptedCounterParts: null,
  acceptedFullSize: null,
  suggestionResponse: null,
  suggestedQuantity: null,
  suggestedLevel: null,
};

/**
 * What is kept about the suggestion that staff saw (ADR 0041). All amounts are of
 * the cut-off of this count, so a sale between the tap and the save is in them.
 * The answer stays as staff gave it. A suggestion that is higher by now, after a
 * cancelled sale or another size, is not what they confirmed: no exact amount.
 */
function suggestionValues(
  given: SubmitStockCountLineDto,
  earlier: (StoredCountLine & StoredSuggestion) | undefined,
  item: CountedItem,
  suggested: ComparedIngredient | undefined,
): StoredSuggestion {
  if (!countsCounter(given)) {
    if (earlier === undefined) return NO_SUGGESTION;
    const isSameSize =
      earlier.baseUnit === item.baseUnit && earlier.packSize === item.packSize;
    return {
      suggestionResponse: earlier.suggestionResponse,
      suggestedQuantity: earlier.suggestedQuantity,
      suggestedLevel: earlier.suggestedLevel,
      // This line gets the sizes of today, and the exact amount has the old ones.
      acceptedCounterParts: isSameSize ? earlier.acceptedCounterParts : null,
      acceptedFullSize: isSameSize ? earlier.acceptedFullSize : null,
    };
  }
  // A cup or lid never has a suggestion, also when it became one since.
  if (!given.suggestionResponse || item.reconciled) return NO_SUGGESTION;
  const suggestion = suggested?.line.suggestion ?? null;
  const isConfirmed =
    given.suggestionResponse === SharedSuggestionResponse.ACCEPTED &&
    suggestion !== null &&
    !isHigherAnswer(suggestion, {
      quantity: given.quantity ?? null,
      level: given.level ?? given.openLevel ?? null,
    });
  return {
    suggestionResponse: given.suggestionResponse,
    suggestedQuantity: suggestion?.quantity ?? null,
    suggestedLevel: suggestion?.level ?? null,
    ...(isConfirmed
      ? {
          acceptedCounterParts: BigInt(suggestion.counterParts),
          acceptedFullSize: suggested!.item.fullSize ?? 1,
        }
      : { acceptedCounterParts: null, acceptedFullSize: null }),
  };
}

/**
 * What a correction can bring along. An answer by the other count method, or an
 * open one that is not asked for, does not fit beside the new answer.
 */
function keptAnswers<Line extends CountLineAnswers>(
  earlier: Line | undefined,
  // No method: the stored line has no counter answer, so nothing was kept.
  method: CountMethod | null,
  keepsOpenOne: boolean,
): Line | undefined {
  if (earlier === undefined) return undefined;
  const isOtherMethod =
    (earlier.quantity !== null && method !== CountMethod.QUANTITY) ||
    (earlier.level !== null && method !== CountMethod.LEVEL) ||
    // Pieces in storage are not the packs of a how-full item.
    (earlier.storageByPack === false && method === CountMethod.LEVEL);
  if (isOtherMethod) return undefined;
  return keepsOpenOne ? earlier : { ...earlier, openLevel: null };
}

/**
 * The answers to store. Readers use only the latest count in a chain, so a
 * correction brings along every answer it does not give: whole items, and the
 * counter or the storage of an item. The note belongs to the counter.
 */
function mergeAnswers(
  line: SubmitStockCountLineDto,
  earlier: CountLineAnswers | undefined,
): CountLineAnswers {
  const answersStorage = (line.storageQuarters ?? null) !== null;
  const keepsStorage = !answersStorage && earlier?.storageQuarters != null;
  return {
    inventoryItemId: line.inventoryItemId,
    quantity: line.quantity ?? earlier?.quantity ?? null,
    level: line.level ?? earlier?.level ?? null,
    openLevel: line.openLevel ?? earlier?.openLevel ?? null,
    storageQuarters: line.storageQuarters ?? earlier?.storageQuarters ?? null,
    // The unit goes with the answer: 100 pieces must never become 100 packs.
    storageByPack: keepsStorage
      ? (earlier.storageByPack ?? false)
      : (line.storageByPack ?? false),
    notes: line.notes ?? (countsCounter(line) ? null : (earlier?.notes ?? null)),
  };
}

/**
 * The lines to store, with the sizes they are counted with. A line that a
 * correction does not touch keeps the sizes of the count it comes from.
 */
function linesToStore(
  input: SubmitStockCountLineDto[],
  correctedLines: CountLineValues[],
  items: Map<string, CountedItem>,
  shown: ExpectedForCount,
  suggested: Map<string, ComparedIngredient>,
): CountLineValues[] {
  const corrected = new Map(
    correctedLines.map((line) => [line.inventoryItemId, line]),
  );
  const given = input.map((line): CountLineValues => {
    const item = items.get(line.inventoryItemId)!;
    const earlier = keptAnswers(
      corrected.get(line.inventoryItemId),
      item.countMethod,
      !item.reconciled,
    );
    corrected.delete(line.inventoryItemId);
    const answers = mergeAnswers(line, earlier);
    const isLevel = item.countMethod === CountMethod.LEVEL;
    // Packs from before a cup was counted by piece hold what they held then.
    const pack =
      item.reconciled && answers.storageByPack ? (earlier ?? item) : item;
    const counted = {
      ...answers,
      storageByPack: isLevel || answers.storageByPack,
      // Today's question decides: a page or a count from before it was switched
      // off must not leave the item without a total.
      openOneMeasured:
        isLevel ||
        answers.openLevel !== null ||
        (item.openOneMeasured &&
          (line.openLevel !== undefined ||
            (earlier?.openOneMeasured ?? false))),
      baseUnit: pack.baseUnit,
      fullSize: item.fullSize,
      packName: pack.packName,
      packSize: pack.packSize,
    };
    return {
      ...counted,
      ...suggestionValues(line, earlier, item, suggested.get(item.id)),
      ...gapValues(counted, line, earlier, shown),
    };
  });
  return [...given, ...corrected.values()];
}

/** Not compared when the count kept none: the item is a cup or lid by now. */
const isSameResponse = (
  stored: StoredSuggestion,
  given: SubmitStockCountLineDto | undefined,
): boolean =>
  given === undefined ||
  !countsCounter(given) ||
  stored.suggestionResponse === null ||
  stored.suggestionResponse === (given.suggestionResponse ?? null);

function isSameCount(
  stored: ReplayedStockCountRecord,
  input: SubmitStockCountDto,
): boolean {
  const expected = new Map<
    string,
    CountLineAnswers & Pick<GapValues, 'gapReason' | 'gapReasonNotes'>
  >(
    stored.corrects?.lines.map((line) => [line.inventoryItemId, line]),
  );
  const storedById = new Map(
    stored.lines.map((line) => [line.inventoryItemId, line]),
  );
  const corrected = new Map(
    stored.corrects?.lines.map((line) => [line.inventoryItemId, line]),
  );
  // As it was then: a sale since the first try does not make this another count.
  const shown = {
    expected: new Map(
      stored.lines.map((line) => [line.inventoryItemId, line.expectedQuantity]),
    ),
    firstTotals: new Map<string, number>(),
  };
  const givenById = new Map(
    input.lines.map((line) => [line.inventoryItemId, line]),
  );
  for (const line of input.lines) {
    const saved = storedById.get(line.inventoryItemId);
    let method: CountMethod | null = null;
    if (saved?.level != null) method = CountMethod.LEVEL;
    else if (saved?.quantity != null) method = CountMethod.QUANTITY;
    const earlier = keptAnswers(
      corrected.get(line.inventoryItemId),
      method,
      saved?.openOneMeasured !== false,
    );
    expected.set(line.inventoryItemId, {
      ...mergeAnswers(line, earlier),
      ...(saved
        ? gapValues(saved, line, earlier, shown)
        : { gapReason: null, gapReasonNotes: null }),
    });
  }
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
        line.openLevel === match.openLevel &&
        line.storageQuarters === match.storageQuarters &&
        // Only a counted item can be stored in either unit.
        (line.quantity === null ||
          line.storageQuarters === null ||
          (line.storageByPack ?? false) === (match.storageByPack ?? false)) &&
        line.notes === match.notes &&
        isSameResponse(line, givenById.get(line.inventoryItemId)) &&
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
    private readonly suggestions: ClosingSuggestionsService,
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

  /** The count matters more than its comparison, and more than a suggestion. */
  private async save(
    input: SubmitStockCountDto,
  ): Promise<SubmittedStockCountRecord> {
    const worksOut = { expected: true, suggestions: true };
    for (;;) {
      try {
        return await this.saveCount(input, worksOut);
      } catch (error) {
        if (error instanceof ExpectedNotWorkedOut) worksOut.expected = false;
        else if (error instanceof SuggestionsNotWorkedOut) {
          worksOut.suggestions = false;
        } else throw error;
        this.logger.error(error.message, error.cause);
      }
    }
  }

  private async saveCount(
    input: SubmitStockCountDto,
    worksOut: { expected: boolean; suggestions: boolean },
  ): Promise<SubmittedStockCountRecord> {
    const openDay = await this.requireOpenDay();
    this.validateLineValues(input);

    return this.prisma.$transaction(async (transaction) => {
      await this.lockDay(transaction, openDay, input.businessDate);
      if (!input.reopeningId && input.seenStockCountId !== undefined) {
        await refuseUnseenCount(
          transaction,
          openDay,
          this.toPrismaPhase(input.phase),
          input.seenStockCountId,
        );
      }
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
          select: countedItemSelect,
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
          !line.storageByPack &&
          (line.storageQuarters ?? 0) % STORAGE_QUARTERS_PER_UNIT !== 0
        ) {
          throw new BadRequestException(
            `Storage must be a whole number for inventory item ${line.inventoryItemId}`,
          );
        }
        if (item.reconciled && line.storageByPack) {
          throw new BadRequestException(
            `Cups and lids are counted by piece in storage. Reload this page for inventory item ${line.inventoryItemId}`,
          );
        }
        if (
          (line.openLevel ?? null) !== null &&
          (item.reconciled || item.countMethod === CountMethod.LEVEL)
        ) {
          throw new BadRequestException(
            `How full the open one is cannot be saved for inventory item ${line.inventoryItemId}`,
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
              lines: { select: correctedLineSelect },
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
        if (input.phase === 'close') {
          await refuseCorrectionOfReplaced(
            transaction,
            openDay,
            target.cutOffAt,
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
        if (input.reopeningId) {
          await requireCountAgain(transaction, openDay, input.reopeningId);
        } else if (input.phase === 'close') {
          await refuseSecondCountAfterLaterDay(transaction, openDay);
        }
        cutOffAt = await newCutOff(transaction, openDay);
      }
      const shown = worksOut.expected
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

      const suggested = worksOut.suggestions
        ? await this.suggestions.forCount(
            transaction,
            openDay,
            cutOffAt,
            input.lines
              .filter((line) => line.suggestionResponse)
              .map((line) => line.inventoryItemId),
          )
        : new Map<string, ComparedIngredient>();

      const lines = linesToStore(
        input.lines,
        correctedLines,
        itemById,
        shown,
        suggested,
      );
      const openAlone = lines.find(
        (line) => line.openLevel !== null && line.quantity === null,
      );
      if (openAlone !== undefined) {
        throw new BadRequestException(
          `Count the full ones too, or enter 0, for inventory item ${openAlone.inventoryItemId}`,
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
          cutOffAt,
          lines: { create: lines },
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
    await lockOpenDay(
      transaction,
      openDay,
      'The business day was just closed. This count was not saved.',
    );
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
        countAgain: null,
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
          suggestAtClosing: true,
          recipeLines: { select: { id: true }, take: 1 },
          ...itemSizesSelect,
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
          needs: 'STORAGE',
        })
      ).map((line) => [line.inventoryItemId, line]),
    );

    return {
      businessDay: this.tradingDayService.toResponse(openDay),
      phase,
      items: items.map((item) => ({
        ...this.toSheetItem(item),
        // The page keeps room for the suggestion, so only where one can come.
        suggestAtClosing:
          phase === 'close' &&
          item.suggestAtClosing &&
          !item.reconciled &&
          item.recipeLines.length > 0,
        ...this.lastStorageOf(item, lastStorage.get(item.id)),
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
      countAgain:
        phase === 'close' ? await countAgainNow(this.prisma, openDay) : null,
    };
  }

  private validateLineValues(input: SubmitStockCountDto): void {
    if (input.lines.length === 0) {
      throw new BadRequestException('At least one count line is required');
    }
    if (
      input.reopeningId &&
      (input.phase === 'open' || input.correctsStockCountId)
    ) {
      throw new BadRequestException(
        'reopeningId is only for a new closing count, not for an opening count or a correction',
      );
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
      const hasOpenLevel = (line.openLevel ?? null) !== null;
      const hasStorage = (line.storageQuarters ?? null) !== null;
      if (
        (hasQuantity && hasLevel) ||
        !(hasQuantity || hasLevel || hasOpenLevel || hasStorage)
      ) {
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
      if (
        line.suggestionResponse &&
        (input.phase === 'open' ||
          input.correctsStockCountId ||
          !countsCounter(line))
      ) {
        throw new BadRequestException(
          'suggestionResponse is only for a counter answer of a new closing count',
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

  /** An answer in another unit than today's would be a wrong hint. */
  private lastStorageOf(
    item: { countMethod: CountMethod; storageByPack: boolean },
    line: NewestCountedLine | undefined,
  ): Pick<
    CountSheetItem,
    'lastStorageQuarters' | 'lastStoragePackQuarters' | 'lastStorageDate'
  > {
    const isLevel = item.countMethod === CountMethod.LEVEL;
    if (
      line === undefined ||
      (!isLevel && (line.storageByPack ?? false) !== item.storageByPack)
    ) {
      return {
        lastStorageQuarters: null,
        lastStoragePackQuarters: null,
        lastStorageDate: null,
      };
    }
    const byPack = !isLevel && item.storageByPack;
    return {
      lastStorageQuarters: byPack ? null : line.storageQuarters,
      lastStoragePackQuarters: byPack ? line.storageQuarters : null,
      lastStorageDate: line.businessDate.toISOString().slice(0, 10),
    };
  }

  private toSheetItem(
    item: {
      id: string;
      name: string;
      size: string | null;
      unit: string;
      countMethod: CountMethod;
      critical: boolean;
      reconciled: boolean;
      categoryId: string;
      category: { name: string };
    } & Pick<CountedItem, keyof typeof itemSizesSelect>,
  ): Omit<
    CountSheetItem,
    'lastStorageQuarters' | 'lastStoragePackQuarters' | 'lastStorageDate'
  > {
    const { category, ...rest } = item;
    return {
      ...rest,
      countMethod: item.countMethod as SharedCountMethod,
      baseUnit: item.baseUnit as SharedBaseUnit | null,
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
        openLevel: line.openLevel as SharedStockLevel | null,
        storageQuarters: line.storageQuarters,
        storageByPack: line.storageByPack,
        totalQuantity:
          line.quantity === null ? null : savedLineCount(toSavedLine(line)),
        notes: line.notes,
        expectedQuantity: line.expectedQuantity,
        gapReason: line.gapReason as SharedStockGapReason | null,
        gapReasonNotes: line.gapReasonNotes,
        numberShown: line.firstTotalQuantity !== null,
      })),
    };
  }
}
