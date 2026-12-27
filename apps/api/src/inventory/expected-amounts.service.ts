import {
  BadRequestException,
  ConflictException,
  Injectable,
} from '@nestjs/common';
import { countedTotal, STORAGE_QUARTERS_PER_UNIT } from '@coffee-shop/shared';
import type { ExpectedAmounts, ExpectedAmountsInput } from '@coffee-shop/shared';
import { CountMethod, Prisma, StockCountPhase } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import {
  type OpenTradingDay,
  TradingDayService,
} from '../trading-day/trading-day.service';
import { newCutOff, refuseOtherDay } from './counted-day';
import { PackagingReconciliationService } from './packaging-reconciliation.service';

export interface ExpectedForCount {
  expected: Map<string, number | null>;
  firstTotals: Map<string, number>;
}

/** The totals that were entered first, for items whose number was shown. */
export async function firstShownTotals(
  client: Pick<Prisma.TransactionClient, 'shownExpectedAmount'>,
  tradingDayId: string,
  phase: StockCountPhase,
): Promise<Map<string, number>> {
  const shown = await client.shownExpectedAmount.findMany({
    where: { tradingDayId, phase },
    select: { inventoryItemId: true, quantity: true, storageQuarters: true },
  });
  return new Map(
    shown.map((answers) => [answers.inventoryItemId, countedTotal(answers)!]),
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
    const itemIds = input.lines.map((line) => line.inventoryItemId);
    await this.requireComparedItems(input);

    const phase =
      input.phase === 'open' ? StockCountPhase.OPEN : StockCountPhase.CLOSE;
    // A saved count can only be corrected, and a correction keeps its time.
    const savedCount = await this.prisma.stockCount.findFirst({
      where: {
        locationId: openDay.locationId,
        businessDate: openDay.businessDate,
        phase,
      },
      orderBy: [{ recordedAt: 'desc' }, { id: 'desc' }],
      select: { cutOffAt: true },
    });
    const cutOffAt =
      savedCount?.cutOffAt ?? (await newCutOff(this.prisma, openDay));
    const expected = await this.reconciliation.getExpectedAt(
      openDay,
      { phase, cutOffAt },
      itemIds,
    );

    // Before the answer: a number is never shown without its first answers.
    await this.prisma.shownExpectedAmount.createMany({
      data: input.lines.flatMap((line) => {
        const expectedQuantity = expected.get(line.inventoryItemId) ?? null;
        return expectedQuantity === null
          ? []
          : [
              {
                tradingDayId: openDay.id,
                phase,
                inventoryItemId: line.inventoryItemId,
                quantity: line.quantity,
                storageQuarters: line.storageQuarters,
                expectedQuantity,
              },
            ];
      }),
      skipDuplicates: true,
    });

    return {
      lines: itemIds.map((inventoryItemId) => ({
        inventoryItemId,
        expectedQuantity: expected.get(inventoryItemId) ?? null,
      })),
    };
  }

  /** What a count needs from here when it is saved, for the items it names. */
  async forCount(
    client: Prisma.TransactionClient,
    openDay: OpenTradingDay,
    count: { phase: StockCountPhase; cutOffAt: Date },
    itemIds: string[],
  ): Promise<ExpectedForCount> {
    return {
      expected: await this.reconciliation.getExpectedAt(
        openDay,
        count,
        itemIds,
        client,
      ),
      firstTotals: await firstShownTotals(client, openDay.id, count.phase),
    };
  }

  private async requireComparedItems(
    input: ExpectedAmountsInput,
  ): Promise<void> {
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
    const compared = await this.prisma.inventoryItem.count({
      where: {
        id: { in: [...itemIds] },
        active: true,
        reconciled: true,
        countMethod: CountMethod.QUANTITY,
      },
    });
    if (compared !== itemIds.size) {
      throw new BadRequestException(
        'Only cups and lids that are compared with sales have an expected number',
      );
    }
  }
}
