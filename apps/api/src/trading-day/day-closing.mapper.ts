import { cents } from '@coffee-shop/shared';
import type { DayClosing, DayReopening } from '@coffee-shop/shared';
import type { Prisma } from '@prisma/client';
import { differencesOnly } from '../inventory/closing-packaging';

export const dayClosingInclude = {
  lines: {
    orderBy: [{ itemNameSnapshot: 'asc' }, { inventoryItemId: 'asc' }],
    include: { inventoryItem: { select: { size: true } } },
  },
} satisfies Prisma.DayClosingInclude;

export const dayReopeningInclude = {
  tradingDay: { select: { businessDate: true } },
} satisfies Prisma.DayReopeningInclude;

type DayClosingRecord = Prisma.DayClosingGetPayload<{
  include: typeof dayClosingInclude;
}>;
type DayReopeningRecord = Prisma.DayReopeningGetPayload<{
  include: typeof dayReopeningInclude;
}>;

export function toDateOnly(value: Date): string {
  return value.toISOString().slice(0, 10);
}

/** With every amount, so for an administrator alone. */
export function toDayClosing(record: DayClosingRecord): DayClosing {
  return {
    id: record.id,
    tradingDayId: record.tradingDayId,
    cashCountId: record.cashCountId,
    openingFloatCents: cents(record.openingFloatCents),
    cashSalesCents: cents(record.cashSalesCents),
    onlineSalesCents: cents(record.onlineSalesCents),
    cashTipsCents: cents(record.cashTipsCents),
    cashInCents: cents(record.cashInCents),
    cashOutCents: cents(record.cashOutCents),
    cashExpensesCents: cents(record.cashExpensesCents),
    outstandingChangeCents: cents(record.outstandingChangeCents),
    expectedCashCents: cents(record.expectedCashCents),
    actualCashCents: cents(record.actualCashCents),
    varianceCents: cents(record.varianceCents),
    varianceReason: record.varianceReason,
    closedByStaffMemberId: record.closedByStaffMemberId,
    closedByNameSnapshot: record.closedByNameSnapshot,
    closedAt: record.closedAt.toISOString(),
    lines: record.lines.map((line) => ({
      id: line.id,
      dayClosingId: line.dayClosingId,
      inventoryItemId: line.inventoryItemId,
      itemNameSnapshot: line.itemNameSnapshot,
      size: line.inventoryItem.size,
      expectedQty: line.expectedQty,
      actualQty: line.actualQty,
      varianceQty: line.varianceQty,
    })),
  };
}

/** For the till: staff get only the differences in cups and lids. */
export function toStaffDayClosing(record: DayClosingRecord): DayClosing {
  const closing = toDayClosing(record);
  return { ...closing, lines: differencesOnly(closing.lines) };
}

export function toDayReopening(record: DayReopeningRecord): DayReopening {
  return {
    id: record.id,
    tradingDayId: record.tradingDayId,
    businessDate: toDateOnly(record.tradingDay.businessDate),
    dayClosingId: record.dayClosingId,
    reopenedByUserId: record.reopenedByUserId,
    reopenedByName: record.reopenedByNameSnapshot,
    reason: record.reason,
    reopenedAt: record.reopenedAt.toISOString(),
  };
}
