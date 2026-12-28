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
