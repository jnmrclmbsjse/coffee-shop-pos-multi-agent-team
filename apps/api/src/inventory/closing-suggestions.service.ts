import { Injectable } from '@nestjs/common';
import type { ClosingSuggestions } from '@coffee-shop/shared';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import {
  type OpenTradingDay,
  TradingDayService,
} from '../trading-day/trading-day.service';
import { newCutOff } from './counted-day';
import {
  type ComparedIngredient,
  IngredientGuideService,
} from './ingredient-guide.service';
import { readAtOneMoment, withinTime } from './query-time-limit';

/** A count holds the business day, and cups and lids take their time too. */
const LONGEST_FOR_COUNT_MS = 1500;

/** The count can still be saved, without what the app suggested. */
export class SuggestionsNotWorkedOut extends Error {}

/**
 * What should be at the counter at closing, for staff to check (ADR 0041). They
 * get the answer to choose and never an amount, a recipe or a storage number.
 */
@Injectable()
export class ClosingSuggestionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tradingDayService: TradingDayService,
    private readonly guide: IngredientGuideService,
  ) {}

  async list(): Promise<ClosingSuggestions> {
    const openDay = await this.tradingDayService.findCurrentOpenDay();
    if (openDay === null) return { businessDate: null, items: [] };
    const found = await readAtOneMoment(this.prisma, async (client) => {
      const items = await client.inventoryItem.findMany({
        where: { active: true, reconciled: false, suggestAtClosing: true },
        select: { id: true },
      });
      return this.guide.expectedAt(
        client,
        openDay,
        await newCutOff(client, openDay),
        items.map(({ id }) => id),
      );
    });
    return {
      businessDate: openDay.businessDate.toISOString().slice(0, 10),
      items: [...found.values()].map(({ id, line }) => ({
        inventoryItemId: id,
        suggestion: line.suggestion && {
          quantity: line.suggestion.quantity,
          level: line.suggestion.level,
        },
        reason: line.reason,
        mayBeTooHighFor: line.suggestion === null ? [] : line.drinks,
      })),
    };
  }

  /**
   * The suggestions again, at the cut-off of a count that is being saved. Also for
   * an item that was switched off since: staff did see its suggestion.
   */
  async forCount(
    client: Prisma.TransactionClient,
    openDay: OpenTradingDay,
    cutOffAt: Date,
    itemIds: string[],
  ): Promise<Map<string, ComparedIngredient>> {
    if (itemIds.length === 0) return new Map();
    try {
      return await withinTime(client, LONGEST_FOR_COUNT_MS, () =>
        this.guide.expectedAt(client, openDay, cutOffAt, itemIds),
      );
    } catch (error) {
      throw new SuggestionsNotWorkedOut('No suggestions for this count', {
        cause: error,
      });
    }
  }
}
