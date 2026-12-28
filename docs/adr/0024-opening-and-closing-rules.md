# ADR 0024: Which date a day opens for, and what must be true to close it

- **Status:** Accepted by the owner on 2026-12-28
- **Date:** 2026-12-28
- **Extends:** ADR 0004 §4 and ADR 0006 §4 (opening and closing), ADR 0005 §2
  and ADR 0008 §6 (parked orders).

## Context

A parked order belongs to the day it was started on. Once that day closes, the
order can no longer be paid or removed. The closing screen also shows figures
that another till can change before the person confirms. The opening form
accepted any date.

## Decision

### Closing

- A day closes only when each of its orders is paid or removed. The refusal is
  `409` with `code: PARKED_ORDERS`, a message that names the orders, and
  `parkedOrders`: number, customer, service type, total and start time. Paying
  one of them changes the expected cash, so the message ends by asking the person
  to open the page again.
- The check runs under the trading-day row lock that starting and paying an
  order also take. An order on another till is either seen by the check or
  refused because the day has closed.
- The parked list and the check use the same filter (`unpaidOrderWhere`), so
  staff can always find the order that blocks the closing.
- Removing an order keeps a record. ADR 0008 §6 describes it.
- The request may carry `expectedCashCents`, the figure the person saw. If it is
  no longer right, the refusal is `409` with `code: EXPECTED_CASH_CHANGED` and
  the new `expectedCashCents`. A page loaded before this change does not send it
  and closes without the check.
- Unpaid orders are checked first, because paying one changes the expected cash.
- A repeated request with the same id still returns the stored closing.

### Opening

- Without a date, a day opens for today in Asia/Manila. The server's clock
  decides, not the till's.
- A date in the future is refused. So is a date more than seven days back. The
  refusal is `400` with `code: BUSINESS_DATE_OUT_OF_RANGE`, `earliestDate` and
  `latestDate`.

Why seven days back:

- Closing after midnight needs no earlier date. The day is already open and
  keeps its own date, however late it closes.
- A missed day does need one. The journal accepts a deposit only for a date that
  has a closed day, and suggested pay is worked out from closed days. The first
  version of this system held orders completed four days after their business
  day, so a limit of one or two days would be too short.
- A week leaves room for a day found missing at the weekly check, and still
  refuses a wrong month or year.

The limit applies only when a day is opened. A day that is already open can be
closed on any later date.

### Limits, so that a day can always close

A closing saves its totals. Two mistyped expenses could add up to more than the
database can hold, and then that day could not close. The limits are in
`packages/shared/src/limits.ts`, for the server and the pages.

| What | Most |
| --- | --- |
| Float, cash counted, one cash entry, one ready amount | ₱1,000,000.00 |
| Items of one order, before discounts | ₱1,000,000.00 |
| Money into the drawer on one day | ₱10,000,000.00 |
| Money out of the drawer on one day | ₱10,000,000.00 |
| Online sales of one day | ₱10,000,000.00 |
| One item in one order line | 500 |

- Money in is cash sales, tips, cash added and change still owed. Money out is
  cash taken, expenses, and refunds of an earlier day. The float is not part of
  either.
- The day totals are checked under the day's row lock, for an entry, a
  correction, a payment, a void and change that is handed over. The refusal is
  `409` with `reason: DAY_TOTAL_TOO_LARGE`. Its text names the page where the
  wrong amount is corrected or voided.
- A void of an order from an earlier day is checked with its payments, its tip
  and its unpaid change together.
- A change that makes a total smaller is always accepted. A correction can keep
  an amount from before the limits, but not raise it.
- A repeated request with the same id gets its stored answer first, also when it
  is over a limit.
- A day from before the limits can still hold totals that do not fit. Its closing
  is refused with `409`, `code: DAY_TOTAL_TOO_LARGE`, the total, and what to
  correct.
- The float of an open day has no correction. When an old float is the cause, the
  text asks for cash out with the reason "Wrong float", and how many times. An
  entry is at most ₱1,000,000.00, so a day with much money in can need up to ten.
  The rest of the wrong float shows as short.
- A sum of cups or lids that does not fit is saved as not known. It never stops a
  closing.

The database has no rules for these limits yet. The live data must be checked
first.

## Consequences

- Staff cannot leave an unpaid order for the next day. They remove it and enter
  it again.
- A day missed for more than a week needs a change to `MISSED_DAY_LIMIT`.
- A wrong date inside the last week is still accepted. The screen says so when
  the chosen date is not today.
- Days closed before this change can still hold unpaid orders. They stay in the
  order history as parked.

## Revisit triggers

- A tab must stay open across days: decide how an unpaid order moves to another
  day.
- The shop often enters days late: make the limit a setting.
- One day comes near ₱10,000,000.00. The totals of a closing then need larger
  columns.
