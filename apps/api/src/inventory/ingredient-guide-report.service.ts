import { Injectable } from '@nestjs/common';
import type {
  GuideAnswers,
  GuideDayResult,
  GuideDayState,
  IngredientGuideReport,
  IngredientGuideRow,
  NoGuideReason,
  StockBaseUnit,
  StockLevel,
  SuggestionResponse,
} from '@coffee-shop/shared';
import { Prisma, StockCountPhase, TradingDayStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { TradingDayService } from '../trading-day/trading-day.service';

const DAYS_SHOWN = 7;

const guideLineInclude = {
  stockCountLine: {
    select: {
      quantity: true,
      level: true,
      openLevel: true,
      storageQuarters: true,
      storageByPack: true,
      openOneMeasured: true,
      suggestionResponse: true,
      suggestedQuantity: true,
      suggestedLevel: true,
    },
  },
} satisfies Prisma.IngredientGuideLineInclude;

type GuideLine = Prisma.IngredientGuideLineGetPayload<{
  include: typeof guideLineInclude;
}>;

const closingSelect = {
  keepsIngredientGuide: true,
  ingredientGuide: {
    select: {
      lines: {
        orderBy: [{ itemNameSnapshot: 'asc' }, { id: 'asc' }],
        include: guideLineInclude,
      },
    },
  },
} satisfies Prisma.DayClosingSelect;

type Closing = Prisma.DayClosingGetPayload<{ select: typeof closingSelect }>;

/** Reads what was saved. Nothing is worked out again (ADR 0038). */
@Injectable()
export class IngredientGuideReportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tradingDayService: TradingDayService,
  ) {}

  async getForDate(businessDate: string): Promise<IngredientGuideReport> {
    const day = await this.tradingDayService.findByBusinessDate(businessDate);
    if (day === null) {
      return { businessDate, state: 'NO_DAY', rows: [], days: [] };
    }
    return this.getForDay(day);
  }

  async getForDay(day: {
    id: string;
    locationId: string | null;
    businessDate: Date;
  }): Promise<IngredientGuideReport> {
    const newestFirst = await this.prisma.tradingDay.findMany({
      where: {
        locationId: day.locationId,
        businessDate: { lte: day.businessDate },
        status: TradingDayStatus.CLOSED,
        dayClosings: { some: {} },
      },
      orderBy: { businessDate: 'desc' },
      take: DAYS_SHOWN,
      select: {
        id: true,
        businessDate: true,
        // The latest closing of a day that was opened again is the valid one.
        dayClosings: {
          orderBy: { closingNumber: 'desc' },
          take: 1,
          select: closingSelect,
        },
      },
    });
    const days = newestFirst.reverse().map(({ id, businessDate, dayClosings: [closing] }) => ({
      id,
      businessDate: isoDate(businessDate),
      state: stateOf(closing!),
      lines: closing!.ingredientGuide?.lines ?? [],
    }));
    const shown = days.find(({ id }) => id === day.id);

    const recentOf = new Map<string, GuideDayResult[]>();
    for (const { businessDate, lines } of days) {
      for (const line of lines) {
        if (line.phase !== StockCountPhase.CLOSE) continue;
        recentOf.set(line.inventoryItemId, [
          ...(recentOf.get(line.inventoryItemId) ?? []),
          toDayResult(businessDate, line),
        ]);
      }
    }
    const openingOf = new Map(
      shown?.lines
        .filter(({ phase }) => phase === StockCountPhase.OPEN)
        .map((line) => [line.inventoryItemId, line]),
    );
    return {
      businessDate: isoDate(day.businessDate),
      state: shown?.state ?? 'DAY_OPEN',
      rows: (shown?.lines ?? [])
        .filter(({ phase }) => phase === StockCountPhase.CLOSE)
        .map((line) =>
          toRow(
            line,
            openingOf.get(line.inventoryItemId),
            recentOf.get(line.inventoryItemId)!,
          ),
        ),
      days: days.map(({ businessDate, state }) => ({ businessDate, state })),
    };
  }
}

const NO_ANSWERS = {
  quantity: null,
  level: null,
  openLevel: null,
  openOneMeasured: null,
  storageQuarters: null,
};

/** As the count kept it, never worked out again (ADR 0041). */
function suggestedOf({
  stockCountLine,
}: GuideLine): IngredientGuideRow['suggested'] {
  if (!stockCountLine?.suggestionResponse) return null;
  const { suggestedQuantity, suggestedLevel, quantity, level, openLevel } =
    stockCountLine;
  return {
    response: stockCountLine.suggestionResponse as SuggestionResponse,
    suggestion:
      suggestedQuantity === null && suggestedLevel === null
        ? null
        : {
            quantity: suggestedQuantity,
            level: suggestedLevel as StockLevel | null,
          },
    saved: { quantity, level: (level ?? openLevel) as StockLevel | null },
  };
}

const isoDate = (date: Date) => date.toISOString().slice(0, 10);

function stateOf({
  keepsIngredientGuide,
  ingredientGuide,
}: Closing): GuideDayState {
  if (ingredientGuide !== null) return 'SAVED';
  return keepsIngredientGuide ? 'NOT_SAVED' : 'BEFORE_GUIDE';
}

function gapPartsOf({ countedParts, expectedParts }: GuideLine): number | null {
  return countedParts === null || expectedParts === null
    ? null
    : Number(countedParts - expectedParts);
}

const sizesOf = (line: GuideLine) => ({
  unit: line.unit,
  baseUnit: line.baseUnit as StockBaseUnit | null,
  fullSize: line.fullSize,
  packName: line.packName,
  packSize: line.packSize,
});

function toDayResult(businessDate: string, line: GuideLine): GuideDayResult {
  return {
    businessDate,
    ...sizesOf(line),
    gapParts: gapPartsOf(line),
    isGap: line.isGap,
    mayBeTooHigh: line.expectedParts !== null && line.drinks.length > 0,
    suggestionResponse:
      (line.stockCountLine?.suggestionResponse as SuggestionResponse | null) ??
      null,
  };
}

function expectedOf(line: GuideLine): IngredientGuideRow['expected'] {
  return line.expectedParts === null
    ? null
    : {
        parts: Number(line.expectedParts),
        quantity: line.suggestedQuantity,
        level: line.suggestedLevel as StockLevel | null,
        storageQuarters: line.suggestedStorageQuarters!,
        storageByPack: line.storageByPack,
      };
}

function countState({
  stockCountLine,
}: GuideLine): Pick<IngredientGuideRow, 'state' | 'missingPlace'> {
  const { quantity, level, openLevel, openOneMeasured, storageQuarters } =
    stockCountLine ?? NO_ANSWERS;
  if ((quantity ?? level ?? openLevel ?? storageQuarters) === null) {
    return { state: 'NOT_COUNTED', missingPlace: null };
  }
  const isCounterDone =
    level !== null ||
    (quantity !== null && (!openOneMeasured || openLevel !== null));
  if (!isCounterDone) return { state: 'HALF_COUNTED', missingPlace: 'COUNTER' };
  return storageQuarters === null
    ? { state: 'HALF_COUNTED', missingPlace: 'STORAGE' }
    : { state: 'COUNTED', missingPlace: null };
}

function countedOf(line: GuideLine): GuideAnswers | null {
  if (countState(line).state !== 'COUNTED') return null;
  const { quantity, level, openLevel, storageQuarters, storageByPack } =
    line.stockCountLine!;
  return {
    parts: line.countedParts === null ? null : Number(line.countedParts),
    quantity,
    level: (level ?? openLevel) as StockLevel | null,
    storageQuarters: storageQuarters!,
    storageByPack: storageByPack ?? line.storageByPack,
  };
}

function toRow(
  line: GuideLine,
  opening: GuideLine | undefined,
  recent: GuideDayResult[],
): IngredientGuideRow {
  return {
    inventoryItemId: line.inventoryItemId,
    itemName: line.itemNameSnapshot,
    ...sizesOf(line),
    expected: expectedOf(line),
    reason: line.noNumberReason as NoGuideReason | null,
    drinks: line.drinks,
    counted: countedOf(line),
    ...countState(line),
    suggested: suggestedOf(line),
    gapParts: gapPartsOf(line),
    isGap: line.isGap,
    startedOn: line.startedOn && isoDate(line.startedOn),
    openingGapParts: opening ? gapPartsOf(opening) : null,
    openingIsGap: opening?.isGap ?? null,
    recent,
  };
}
