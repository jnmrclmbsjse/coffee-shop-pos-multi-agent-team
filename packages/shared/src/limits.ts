import { addMoney, cents, type CashReconciliation, type MoneyCents } from './money.js';

/** The largest number that a database column for amounts and quantities holds. */
export const MAX_DATABASE_INTEGER = 2_147_483_647;

/** A name in an index must stay short: the database refuses a very long one. */
export const MAX_NAME_LENGTH = 255;

/** ₱1,000,000.00 for one amount that a person enters, such as an expense. */
export const MAX_AMOUNT_CENTS = cents(100_000_000);
/** What the items of one order come to before discounts. */
export const MAX_ORDER_CENTS = MAX_AMOUNT_CENTS;
/** One payment, cash received, cash tip or change owed of an order. */
export const MAX_ORDER_PAYMENT_CENTS = MAX_AMOUNT_CENTS;
/**
 * ₱10,000,000.00 into the drawer, out of the drawer or online on one day. With a
 * float and a count of one amount each, every figure of a closing can be saved.
 */
export const MAX_DAY_CENTS = cents(1_000_000_000);

export const MAX_LINE_QUANTITY = 500;

/** One count or one par level of an item. */
export const MAX_STOCK_COUNT = 1_000_000;

/** Tells a page that a day would hold more than `MAX_DAY_CENTS`. */
export const DAY_TOTAL_TOO_LARGE = 'DAY_TOTAL_TOO_LARGE';

const PESOS = new Intl.NumberFormat('en-PH', { minimumFractionDigits: 2 });

export const pesosInText = (amountCents: number): string =>
  `₱${PESOS.format(amountCents / 100)}`;

export function atMostMoney(what: string, largest = MAX_AMOUNT_CENTS): string {
  return `${what} can be at most ${pesosInText(largest)}.`;
}

export function atMostPieces(what: string, largest = MAX_STOCK_COUNT): string {
  return `${what} can be at most ${largest.toLocaleString('en-PH')}.`;
}

/**
 * The most that a correction can have. An entry from before the limit keeps its
 * amount when only its words change.
 */
export function largestCorrection(replacedCents: number): MoneyCents {
  return cents(Math.max(MAX_AMOUNT_CENTS, replacedCents));
}

export type DayMoney = Pick<
  CashReconciliation,
  | 'cashSalesCents'
  | 'onlineSalesCents'
  | 'tipsCents'
  | 'cashInCents'
  | 'cashOutCents'
  | 'cashExpensesCents'
  | 'outstandingChangeCents'
>;

const above = (value: number) => cents(Math.max(0, value));
const below = (value: number) => cents(Math.max(0, -value));

/** Refunds of earlier days can make the sales of a day less than zero. */
function daySides(day: DayMoney): [what: string, total: MoneyCents][] {
  return [
    [
      'The money into the drawer on one day',
      addMoney(
        above(day.cashSalesCents),
        above(day.tipsCents),
        day.cashInCents,
        day.outstandingChangeCents,
      ),
    ],
    [
      'The money out of the drawer on one day',
      addMoney(
        below(day.cashSalesCents),
        below(day.tipsCents),
        day.cashOutCents,
        day.cashExpensesCents,
      ),
    ],
    ['The online sales of one day', cents(Math.abs(day.onlineSalesCents))],
  ];
}

/**
 * Why this change does not fit in the day, or null. A change that makes a total
 * smaller always fits, so a day from before the limit can be put right.
 */
export function dayTotalProblem(
  before: DayMoney,
  change: Partial<DayMoney>,
): string | null {
  const after = { ...before };
  for (const key of Object.keys(change) as (keyof DayMoney)[]) {
    after[key] = addMoney(before[key], change[key]!);
  }
  const totalsBefore = daySides(before);
  const tooLarge = daySides(after).find(
    ([, total], side) =>
      total > MAX_DAY_CENTS && total > totalsBefore[side]![1],
  );
  return tooLarge
    ? `${atMostMoney(tooLarge[0], MAX_DAY_CENTS)} Check this amount and the other entries of the day.`
    : null;
}
