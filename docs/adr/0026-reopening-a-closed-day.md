# ADR 0026: An administrator can reopen a closed day

- **Status:** Accepted by the owner on 2026-12-28
- **Date:** 2026-12-28
- **Supersedes:** the no-reopen rule of ADR 0004 §4 and ADR 0006 §4.
- **Extends:** ADR 0001 (append-only records) and ADR 0024 (closing rules).

## Context

A day is sometimes closed before everything was entered, for example an expense
found the next morning. The earlier rule was to append a new cash count, which
cannot add the expense itself. The owner wants the day corrected where it
belongs, with a record of who opened it again and why.

## Decision

### Who, when and why

- `POST /trading-day/:id/reopen` is for administrators only. The server checks
  the role on the route and again in the user table. The person comes from the
  session, never from the request.
- A reason of 1 to 255 characters is required, on one line. It needs at least
  one visible character. Line breaks, control characters and characters that
  change the reading direction are refused. Staff can read it on the open day.
- Each reopening is one row in `day_reopenings`: the day, the closing it set
  aside, the user, their name at that time, the reason and the time. Database
  triggers refuse every update, delete and truncate of it.
- The daily figures, the dashboard and the CSV show how often each day was
  reopened (`timesReopened`). A day that closes without a difference after a
  reopening therefore still stands out.
- A repeated request with the same id returns the first result.

### Every closing is kept

- `day_closings` holds one row for each closing, numbered within its day by
  `closing_number`. Reopening does not touch the closing row, its lines or its
  cash count. Triggers refuse changes to a closing that was set aside:
  to its row, its lines and its cash count. They also refuse new lines for it.
- The triggers guard against mistakes in the application. They are not an access
  rule.
- The current closing is the one without a reopening. While the day is open
  again there is none.
- Two unique indexes keep this true: one closing for each number of a day, and
  one reopening for each closing.
- `GET /trading-day/:id/closings` gives an administrator every closing with its
  figures and lines, and the reopening that followed it.

### One open day

- Reopening is refused while another day is open, and the refusal names that day.
- It takes the day's row lock, as closing and saving on that day do. Opening a
  new day has no row to lock. There the unique index for one open day per
  location decides, so only one of the two can win.

### A reopened day is an open day

- Orders, payments, voids, cash entries and counts work as on any open day, for
  staff too. Closing it again runs the same code, so every rule of ADR 0024
  applies with fresh figures. The seven-day limit is for opening a new day and
  does not apply.
- `GET /trading-day/current` returns `reopening` with the name, reason and time,
  so every till can show that an earlier day is open.
- A closing request may name the `businessDate` on the screen. If another day is
  open by then, it is refused with `code: OTHER_DAY_OPEN`. Without this, a till
  could close the reopened day with the cash count of another day. A reopened day
  does not close without the date, and gives the same answer. Any other day still
  closes without it, for a page that was loaded before this change.
- A new cash entry, expense or GCash swap may name the `businessDate` on the
  screen too. If another day is open, it is refused with `409`,
  `code: OTHER_DAY_OPEN` and `openBusinessDate`, and nothing is saved. Without
  the date, the entry goes into the day that is open, for a page that was loaded
  before this change. A repeated request still returns the stored entry, also
  when another day is open by then. A correction names its entry, which has its
  day, so it takes no date.
- A closing request also names the reopening that its screen saw, in
  `reopeningId` from the closing summary: null for a day that was never reopened.
  When that has changed, or is missing on a reopened day, the answer has the same
  code. Without this, figures from before a reopening could close the day again
  when nothing else had changed.
- The closing summary has `closingCountCutOffAt`, the time that the closing count
  goes up to. On a reopened day the page names that time, because a correction says
  what was there then.
- `countAgain` in the closing summary says that the closing count is from before the
  reopening, whether a new count is still possible (ADR 0030), and with
  `correctedSince` if the count was corrected after the reopening. The page then
  points to the closing count. It is null once the day was counted again. Then
  `isCountedAgain` is true, and the page says to close the day now. Closing works in
  every case.
- A late retry of the first closing request returns that first closing. It does
  not close the day again.

### Change paid while the day was closed

Change owed on this day may have been paid from a later day's drawer, which
recorded it as cash out (ADR 0006 §2). The reopened day still held that cash
when it closed. So change stays outstanding when it was paid between a closing
and the reopening that followed. Voiding the order after that does not hand the
change back again, so it stays outstanding then too.

### What readers see

| Reader | While reopened | After closing again |
|---|---|---|
| Reports and CSV | Status Open, no counted cash, no variance, times reopened | The current closing's count and reason, times reopened |
| Latest closing | The most recent other closed day | The new closing, if no later day is closed |
| Cup and lid comparison | Live figures | Stored with the new closing |
| Journal | Not a closed day: no new or changed deposit for it | A closed day with the new sales |
| Suggested pay | Live sales, as for any open day | The new sales |

### What does not follow by itself

Saved journal deposits, saved pay entries, and payslips that were printed or
sent keep their amounts. `savedFromThisDay` in the closings response counts the
deposits and pay entries for that date, so the screen can warn before reopening.

## Alternatives

- **Move the old closing to an archive table.** Rejected: it deletes the
  original row, and a copy has to be trusted.
- **Adjustment records on a closed day.** Rejected by the owner: harder to read
  for one shop than the day itself put right.

## Consequences

- While an earlier day is open, today cannot be. Sales taken then belong to the
  earlier day. Reopen before the shop opens or after it closes.
- An application version from before this change lists a day twice in reports
  once it has two closings. Before releasing an older version, check
  `day_reopenings`.
- The migration adds a column and a table, and replaces the unique index on the day
  in `day_closings` with one on the day and the closing number. No row changes.
- That older version cannot close a reopened day: the closing number is taken.
- Test clean-up must switch off the triggers for its own transaction.

## Revisit triggers

- Days are reopened often: look at why closing comes too early.
- Payslips are stored in the database: decide whether an issued one blocks
  reopening.
