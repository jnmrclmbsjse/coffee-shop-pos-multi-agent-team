import { ConflictException } from '@nestjs/common';
import {
  addMoney,
  calculateCashReconciliation,
  type CashReconciliation,
  type CashReconciliationInput,
  cents,
  DAY_TOTAL_TOO_LARGE,
  type DayMoney,
  dayTotalProblem,
  MAX_AMOUNT_CENTS,
  MAX_DATABASE_INTEGER,
  MAX_DAY_CENTS,
  moneyOutOfDrawer,
  pesosInText,
} from '@coffee-shop/shared';
import { CashMovementKind, Prisma, SaleKind } from '@prisma/client';

type DayCash = Omit<
  CashReconciliationInput,
  'status' | 'openingFloatCents' | 'latestCountedCents'
>;

/** What the payments and the drawer entries of a day add up to. */
export async function readDayCash(
  client: Pick<
    Prisma.TransactionClient,
    'salePayment' | 'sale' | 'cashMovement' | 'dayReopening'
  >,
  tradingDayId: string,
): Promise<DayCash> {
  const [payments, sales, movements, reopenings] = await Promise.all([
    client.salePayment.findMany({
      where: { sale: { tradingDayId } },
      select: { method: true, amountCents: true },
    }),
    client.sale.findMany({
      where: { tradingDayId },
      select: {
        cashTipCents: true,
        changeOwedCents: true,
        changeSettledAt: true,
        corrections: {
          where: { kind: SaleKind.VOID, tradingDayId },
          select: { id: true },
        },
      },
    }),
    client.cashMovement.findMany({
      where: { tradingDayId, amendedBy: { is: null } },
      select: { kind: true, amountCents: true },
    }),
    client.dayReopening.findMany({
      where: { tradingDayId },
      select: {
        reopenedAt: true,
        dayClosing: { select: { closedAt: true } },
      },
    }),
  ]);

  // While this day was closed, its owed change was paid from the drawer of
  // another day, which recorded it as cash out. This day still held it.
  const paidWhileClosed = (settledAt: Date) =>
    reopenings.some(
      ({ dayClosing, reopenedAt }) =>
        settledAt > dayClosing.closedAt && settledAt < reopenedAt,
    );

  const movementTotal = (kind: CashMovementKind) =>
    addMoney(
      ...movements
        .filter((movement) => movement.kind === kind)
        .map((movement) => cents(movement.amountCents)),
    );

  return {
    payments: payments.map((payment) => ({
      method: payment.method,
      amountCents: cents(payment.amountCents),
    })),
    cashTipCents: sales.map((sale) => cents(sale.cashTipCents)),
    cashInCents: movementTotal(CashMovementKind.CASH_IN),
    cashOutCents: movementTotal(CashMovementKind.CASH_OUT),
    cashExpensesCents: movementTotal(CashMovementKind.EXPENSE),
    outstandingChangeCents: addMoney(
      ...sales
        .filter((sale) =>
          sale.changeSettledAt === null
            ? sale.corrections.length === 0
            : paidWhileClosed(sale.changeSettledAt),
        )
        .map((sale) => cents(sale.changeOwedCents)),
    ),
  };
}

const COLUMN: Record<CashMovementKind, keyof DayMoney> = {
  CASH_IN: 'cashInCents',
  CASH_OUT: 'cashOutCents',
  EXPENSE: 'cashExpensesCents',
};

/** What an entry changes in its day, and what the one it replaces gives back. */
export function movementChange(
  added: { kind: CashMovementKind; amountCents: number },
  replaced?: { kind: CashMovementKind; amountCents: number },
): Partial<DayMoney> {
  const change: Partial<DayMoney> = {
    [COLUMN[added.kind]]: cents(added.amountCents),
  };
  if (replaced) {
    const column = COLUMN[replaced.kind];
    change[column] = addMoney(
      change[column] ?? cents(0),
      cents(-replaced.amountCents),
    );
  }
  return change;
}

/**
 * Refuses what would make the day too large to close. The caller holds the
 * day's row lock (FOR UPDATE), so that two saves cannot both take the last room.
 */
export async function requireRoomInDay(
  transaction: Prisma.TransactionClient,
  tradingDayId: string,
  change: Partial<DayMoney>,
): Promise<void> {
  const before = calculateCashReconciliation({
    ...(await readDayCash(transaction, tradingDayId)),
    status: 'OPEN',
    openingFloatCents: cents(0),
    latestCountedCents: null,
  });
  const problem = dayTotalProblem(before, change);
  if (problem !== null) {
    throw new ConflictException({
      message: problem,
      reason: DAY_TOTAL_TOO_LARGE,
    });
  }
}

const CORRECT_ENTRY =
  'Open Cash & Expenses and tap Amend beside every wrong amount. Then close the day.';
const VOID_ORDER =
  'Find every order with a wrong amount in Order History and void it. Then close the day.';

const CLOSING_FIGURES: [keyof CashReconciliation, string, string][] = [
  ['cashSalesCents', 'The cash sales of this day add up to', VOID_ORDER],
  ['onlineSalesCents', 'The online sales of this day add up to', VOID_ORDER],
  ['tipsCents', 'The cash tips of this day add up to', VOID_ORDER],
  [
    'cashInCents',
    'The cash added to the drawer on this day adds up to',
    CORRECT_ENTRY,
  ],
  [
    'cashOutCents',
    'The cash taken from the drawer on this day adds up to',
    CORRECT_ENTRY,
  ],
  ['cashExpensesCents', 'The expenses of this day add up to', CORRECT_ENTRY],
  [
    'outstandingChangeCents',
    'The change still owed on this day adds up to',
    VOID_ORDER,
  ],
  ['expectedCashCents', 'The expected cash of this day is', CORRECT_ENTRY],
  ['varianceCents', 'The discrepancy of this day is', CORRECT_ENTRY],
];

/**
 * The float of an open day has no correction, so cash out must bring the
 * expected cash down. One entry can be too small for that. The entries that the
 * text asks for always fit in the money out of the day.
 */
function takeOutFloat(
  cash: CashReconciliation,
  openingFloatCents: number,
): string | null {
  const tooMuch = (cash.expectedCashCents ?? 0) - MAX_DATABASE_INTEGER;
  const room = MAX_DAY_CENTS - moneyOutOfDrawer(cash);
  if (
    openingFloatCents <= MAX_AMOUNT_CENTS ||
    tooMuch <= 0 ||
    tooMuch > room
  ) {
    return null;
  }
  const amountCents = Math.min(MAX_AMOUNT_CENTS, room);
  const times = Math.min(
    Math.ceil(tooMuch / amountCents),
    Math.floor(room / amountCents),
  );
  return `If the float was typed wrong, open Cash & Expenses, tap Take cash from drawer, and enter ${amountCents / 100} with the reason "Wrong float". ${times > 1 ? `Do this ${times} times. ` : ''}Then close the day. The rest shows as short.`;
}

/** Only a day with entries from before the limits can have such a figure. */
export function requireClosable(
  cash: CashReconciliation,
  openingFloatCents: number,
): void {
  for (const [figure, what, whatToDo] of CLOSING_FIGURES) {
    const total = cash[figure] ?? 0;
    if (Math.abs(total) <= MAX_DATABASE_INTEGER) continue;
    const advice =
      (figure === 'expectedCashCents'
        ? takeOutFloat(cash, openingFloatCents)
        : null) ?? whatToDo;
    throw new ConflictException({
      message: `Not closed. ${what} ${total < 0 ? '−' : ''}${pesosInText(Math.abs(total))}, which is too much to save. ${advice}`,
      code: DAY_TOTAL_TOO_LARGE,
    });
  }
}
