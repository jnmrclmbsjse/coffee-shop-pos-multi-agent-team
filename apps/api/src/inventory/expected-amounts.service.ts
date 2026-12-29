import {
  BadRequestException,
  ConflictException,
  Injectable,
} from '@nestjs/common';
import { countedPieces, STORAGE_QUARTERS_PER_UNIT } from '@coffee-shop/shared';
import type {
  ExpectedAmounts,
  ExpectedAmountsInput,
} from '@coffee-shop/shared';
import { CountMethod, Prisma, StockCountPhase } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import {
  type OpenTradingDay,
  TradingDayService,
} from '../trading-day/trading-day.service';
import { requireCountAgain, reopeningCountedAfter } from './count-again';
import { lockOpenDay, newCutOff, refuseOtherDay } from './counted-day';
import { PackagingReconciliationService } from './packaging-reconciliation.service';

/** Well under Prisma's 5 seconds for a transaction: tills wait for the day. */
const LONGEST_CALCULATION_MS = 1500;

export interface ExpectedForCount {
  expected: Map<string, number | null>;
  firstTotals: Map<string, number>;
}

/** The count can still be saved, without its expected numbers. */
export class ExpectedNotWorkedOut extends Error {}

/** What was entered first, for items whose number was shown. */
export async function firstShown(
  client: Pick<
    Prisma.TransactionClient,
    | 'dayReopening'
    | 'shownCountAgainAmount'
    | 'shownExpectedAmount'
    | 'stockCount'
    | 'tradingDay'
  >,
  day: Pick<OpenTradingDay, 'id' | 'locationId' | 'businessDate'>,
  { phase, cutOffAt }: { phase: StockCountPhase; cutOffAt: Date },
): Promise<
  Map<string, { total: number; expectedQuantity: number; shownAt: Date }>
> {
  const select = {
    inventoryItemId: true,
    quantity: true,
    storageQuarters: true,
    expectedQuantity: true,
    shownAt: true,
  } as const;
  const reopening =
    phase === StockCountPhase.CLOSE
      ? await reopeningCountedAfter(client, day, cutOffAt)
      : null;
  const shown = reopening
    ? await client.shownCountAgainAmount.findMany({
        where: { dayReopeningId: reopening.id },
        select,
      })
    : await client.shownExpectedAmount.findMany({
        where: { tradingDayId: day.id, phase },
        select,
      });
  return new Map(
    shown.map(({ inventoryItemId, expectedQuantity, shownAt, ...answers }) => [
      inventoryItemId,
      { total: countedPieces(answers), expectedQuantity, shownAt },
    ]),
  );
}

/**
 * The expected number of a cup or lid, for staff who answered both places.
 * The first answers are kept, so asking with made-up ones leaves a trace
 * (ADR 0035).
 */
@Injectable()
export class ExpectedAmountsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tradingDayService: TradingDayService,
    private readonly reconciliation: PackagingReconciliationService,
  ) {}

  async show(input: ExpectedAmountsInput): Promise<ExpectedAmounts> {
    const openDay = await this.tradingDayService.findCurrentOpenDay();
    if (openDay === null) {
      throw new ConflictException('No business day is open');
    }
    refuseOtherDay(openDay, input.businessDate);
    this.requireWholeAnswers(input);
    const itemIds = input.lines.map((line) => line.inventoryItemId);

    const phase =
      input.phase === 'open' ? StockCountPhase.OPEN : StockCountPhase.CLOSE;
    const { reopeningId } = input;
    if (reopeningId) {
      await requireCountAgain(this.prisma, openDay, reopeningId);
    }
    // A correction keeps the time of the saved count. Counting again does not.
    const savedCount = reopeningId
      ? null
      : await this.prisma.stockCount.findFirst({
          where: {
            locationId: openDay.locationId,
            businessDate: openDay.businessDate,
            phase,
          },
          orderBy: [{ recordedAt: 'desc' }, { id: 'desc' }],
          select: {
            cutOffAt: true,
            lines: {
              where: { expectedQuantity: { not: null } },
              select: { inventoryItemId: true },
            },
          },
        });
    const cutOffAt =
      savedCount?.cutOffAt ?? (await newCutOff(this.prisma, openDay));
    // The page may still show an item that is not compared any more. The other
    // items need their answer, so it gets none instead of a refusal.
    const compared = await this.prisma.inventoryItem.findMany({
      where: {
        id: { in: itemIds },
        active: true,
        reconciled: true,
        countMethod: CountMethod.QUANTITY,
      },
      select: { id: true },
    });
    const expected = await this.reconciliation.getExpectedAt(
      openDay,
      { phase, cutOffAt },
      compared.map((item) => item.id),
    );
    // The saved count shows these numbers, so its own total came first.
    const alreadyShown = new Set(
      savedCount?.lines.map((line) => line.inventoryItemId),
    );

    // Before the answer: a number is never shown without its first answers.
    await this.prisma.$transaction(async (transaction) => {
      await lockOpenDay(
        transaction,
        openDay,
        'The business day was just closed.',
      );
      const answers = input.lines.flatMap((line) => {
        const expectedQuantity = expected.get(line.inventoryItemId) ?? null;
        return expectedQuantity === null ||
          alreadyShown.has(line.inventoryItemId)
          ? []
          : [
              {
                inventoryItemId: line.inventoryItemId,
                quantity: line.quantity,
                storageQuarters: line.storageQuarters,
                expectedQuantity,
              },
            ];
      });
      if (reopeningId) {
        await transaction.shownCountAgainAmount.createMany({
          data: answers.map((answer) => ({
            ...answer,
            dayReopeningId: reopeningId,
          })),
          skipDuplicates: true,
        });
        return;
      }
      await transaction.shownExpectedAmount.createMany({
        data: answers.map((answer) => ({
          ...answer,
          tradingDayId: openDay.id,
          phase,
        })),
        skipDuplicates: true,
      });
    });

    return {
      lines: itemIds.map((inventoryItemId) => ({
        inventoryItemId,
        expectedQuantity: expected.get(inventoryItemId) ?? null,
      })),
    };
  }

  /**
   * What a count needs from here when it is saved, for the items it names.
   * Throws `ExpectedNotWorkedOut` when that fails or takes too long. The
   * transaction cannot be used after that.
   */
  async forCount(
    client: Prisma.TransactionClient,
    openDay: OpenTradingDay,
    count: { phase: StockCountPhase; cutOffAt: Date },
    itemIds: string[],
  ): Promise<ExpectedForCount> {
    let timer: NodeJS.Timeout | undefined;
    try {
      // The timer alone would leave a slow query running, and the day locked.
      await client.$executeRaw(
        Prisma.sql`SELECT set_config('statement_timeout', ${String(LONGEST_CALCULATION_MS)}, true)`,
      );
      const expected = await Promise.race([
        this.reconciliation.getExpectedAt(openDay, count, itemIds, client),
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(
            () => reject(new Error('It took too long')),
            LONGEST_CALCULATION_MS,
          );
        }),
      ]);
      const first = await firstShown(client, openDay, count);
      await client.$executeRaw(
        Prisma.sql`SET LOCAL statement_timeout TO DEFAULT`,
      );
      return {
        expected,
        firstTotals: new Map([...first].map(([id, { total }]) => [id, total])),
      };
    } catch (error) {
      throw new ExpectedNotWorkedOut('No expected numbers for this count', {
        cause: error,
      });
    } finally {
      clearTimeout(timer);
    }
  }

  private requireWholeAnswers(input: ExpectedAmountsInput): void {
    const itemIds = new Set(input.lines.map((line) => line.inventoryItemId));
    if (itemIds.size !== input.lines.length) {
      throw new BadRequestException('An inventory item appears more than once');
    }
    if (
      input.lines.some(
        (line) => line.storageQuarters % STORAGE_QUARTERS_PER_UNIT !== 0,
      )
    ) {
      throw new BadRequestException('Storage must be a whole number');
    }
  }
}
