# ADR 0030: Stock guide: counting the counter and the storage

- **Status:** Proposed
- **Date:** 2026-12-28
- **Extends:** ADR 0001 (append-only records) and ADR 0021 (corrections).
- **Replaces:** the cup and lid formula of ADR 0006 §5. Also lifts its "never a
  recipe" limit and the "no recipe" non-goal of ADR 0001: recipes come in a
  later step of the stock guide, with their own decision.

## Context

An item has one count, and staff count what is at the counter. Cups taken from
storage during the day then look like extra cups, so the comparison with sales
shows a gap that is not there.

The comparison also takes the whole business day, although a closing count is
often made before the last sale.

## Decision

### Two answers for each item

- A count line has two answers: the counter (`quantity` or `level`, as before)
  and the storage (`storage_quarters`).
- **Blank is not zero.** An item with one answer is half counted. It has no
  total and no gap. Staff can still submit, and storage can be counted first.
- Storage is a whole number of quarters: 100 cups are 400, 2¾ packs are 11. It is
  exact, with no decimals and no rounding. An item counted by number takes whole
  pieces only. A "how full" item takes unopened packs in quarter steps.
- The total is counter plus storage. A "how full" item has no total until items
  have a size.
- The database refuses a negative amount, and part of a piece.
- A correction can change one answer of one item. Every other answer comes along
  from the count it corrects. The item note belongs to the counter answer.
- Cups and lids that are compared with sales are never filled from the last
  closing count. A copied number would hide the gap that the count must show.
  Staff can still repeat their last storage number with one tap, item by item.
  - **Amended 2026-12-28.** The opening count also has one button that fills the
    storage of every item from its last count, except cups and lids. It fills
    only untouched empty boxes. Storage seldom changes overnight. The closing
    count has no such button: it stays item by item.
    - An amount is filled only when it was counted on or after the day of the
      last closing count, and before the day of this count. An older amount would
      count as today's. Staff can still use it for one item, with its date beside
      it. Without a closing count there is no button.
    - A correction does not fill an item with a saved storage answer.
    - **Known limits:** a delivery, wastage or refill of the counter after the
      last count is not in the filled amount. When the last closing count is
      itself old, because later days closed without one, its amounts are still
      filled. The page shows from which day they are and asks staff to change
      them.

Changed 2026-12-30: staff type the number of sealed packs of a "how full" item.
The buttons for a quarter more and a quarter less are only on items that are stored
by the pack, because a sealed bottle is whole and a case can be partly empty. A part
such as 2.5 can still be typed, and saved quarters do not change.

### The cut-off time

- A count has a cut-off time, `cut_off_at`: when it was first saved. A correction
  keeps the time of the count it corrects, because it says what was there then.
  So answers added later also count for that time, and the page says so.
- A repeated save gives back the first count with its first time.
- Older counts got the time of the first count in their chain.

### Expected and actual

```
expected = starting total + deliveries - wastage - sold, after the starting
           point and up to the cut-off of the closing count
actual   = counter + storage in the closing count
gap      = actual - expected, empty when either one is unknown
```

- **Starting point:** the opening count of the day, when both places were counted
  and it came before the closing count. Otherwise the newest earlier count with
  both. Without one there is no expected number. A count without storage is never
  a starting point.
- A sale counts at the time it was completed, a delivery or wastage entry at the
  time it was first recorded. A sale after the closing count belongs to the next
  day.
- A cancelled sale is left out, unless it was cancelled on a later business day.
  A later cancellation does not change an earlier day.

### The change from the old formula

- The old formula (counter only, whole business day) stays for every day before
  the location's first storage answer for a compared item (a cup or a lid). Those
  days keep their figures, and the shop keeps its check on the day of the
  release. A storage answer for milk alone does not end the cup check.
- From that answer on, a blank storage answer means half counted.
  Comparing the counter alone after that would bring the false gaps back.

### A count belongs to one business day

- Saving a count or a correction locks its business day first, then checks that
  the day is still open. Closing the day takes the same lock before it reads the
  figures. So the closing figures include the count, or the count is refused.
- The day is the first and only lock that is taken before anything else waits.
- The page sends the day it shows (`businessDate`). When another day is open,
  the count is refused with 409 `OTHER_DAY_OPEN` and nothing is saved. A page
  that was left open overnight then cannot save on the wrong day. An older page
  sends no day and counts for the open day, as before.
- The lookup of the save id comes before both checks. A retry of a saved count
  gets that count back, also after the day closed.
- After the refusal, the page shows the sheet of the open day with the numbers
  that staff typed. The unfinished count on the device keeps the day they were
  typed for. The page names both days, also after a reload, until staff submit
  or start again. So numbers go to a new day only after staff saw that day named.

### Closed days, and days that are opened again

- Closing a day saves expected, actual and gap. While the day is closed, reports
  show the saved figures of its newest closing. An open day shows live figures,
  also when it was closed before and opened again (ADR 0026).
- An item in the saved figures stays in the report of that day, also when it is
  no longer compared.
- A second closing of the same day depends on ADR 0026. Until that is released,
  a day has one closing.
- The close screen always works the figures out from the records as they are now.
- An entry added after its day was over happened before that day's closing count.
  A day is over for deliveries and wastage once it was first closed. For sales
  it is over at the later of its first closing and 04:00 shop time on the next
  date, or when the next day began, if that was earlier. So the entry changes its
  own day, and the next day does not count it again.
  - **Amended 2026-12-28.** Before, only the next day ended a day for sales. A
    drink added to a reopened day the next morning, before the shop opened, then
    left a false gap in that day's cups. Until 04:00 a day that is opened again
    can still really sell a drink after its closing count.
  - **Amended 2026-12-29.** A drink that is really sold after 04:00 on a reopened
    day still counts as before the closing count that stands. A new closing count
    ends the false gap (see "Counting again"). Without one, the cups and lids of
    that day show one too many, and the next count of both places starts right.
- A first count that is added after the next day began gets the start of that day
  as its cut-off. It still comes before every count and sale of the next day.

### Counting again on a day that was opened again

Added 2026-12-29.

- A correction says what was there at the first count. After a reopening, staff may
  need to say what is there now. The closing count page then offers both. "Count
  again" is for a sale, a delivery or wastage that somebody entered since. That is
  always right, also for a forgotten drink: its cup was gone at both counts.
  "Correct this count" is only for a number that was wrong. When both are true, staff
  count again.
- A new count is a closing count of its own: every item, its own time, its own save
  id, and no `correctsStockCountId`. The request names the reopening
  (`reopeningId`), which the closing sheet gives in `countAgain`. The earlier counts
  stay as they are.
- Everything that compares goes by the newest closing count and its time: expected
  amounts, gaps, the cup and lid figures, the guide for ingredients, and the next
  day's start. A correction of the new count keeps the time of the new count. A
  count that a new count replaced can no longer be corrected.
- There is one new count for each reopening. After that only a correction is left,
  until the day is closed and opened again.
- A new count belongs to the newest reopening before it. When the day was opened
  again twice and counted only after the second time, the first answers are those
  from after the second time. A number that staff saw after the first one stays in the
  owner's report as seen without a count.
- **Closed and opened again during a new count:** the server refuses it with 409
  `DAY_OPENED_AGAIN`. The page keeps the numbers and asks if they are still right,
  before they go on as the new count of now.
- **A later day was already opened:** there is no new count, because what is there
  now is not the stock of the old day. The server refuses it with 409
  `LATER_DAY_OPENED`, also when an older page sends a second closing count without a
  reopening. Only the correction is left, and the page says why. A missed day that
  was never opened again takes a second closing count, as before.
- **Two devices count again:** the first one is saved. The second gets 409
  `NEWER_COUNT_SAVED` and nothing is saved. Its page keeps the numbers beside the
  saved count, and staff decide (ADR 0021).
- Closing never asks for a new count. Without one, the first count stands, as
  before.
- **Known limit:** the rule for late entries (above) also holds after the new count.
  A delivery or wastage after it, or a sale after 04:00, counts as before the new
  count. Count last, then close: the closing count page and the Close Day page say so.
  To count once more, the day is closed and opened again.
  - "Count again" is not offered a second time after the same reopening. The first
    answers are kept once for each reopening (`shown_count_again_amounts`), and a
    reopening between two counts is what makes the second one a new count. One more
    without a reopening needs a new place for its first answers and a new rule to
    tell it from a correction.

## Consequences

- "Record another count" is a correction, with the time of the first count. Used
  as a new count later in the day, it makes the sales in between look like a gap.
  The screen says which time the numbers are for.
- Release outside opening hours. If the first storage answer is in a closing
  count, that day has no gap, because its opening was not a full count.
- For a closed day the report now shows the saved figures. A day whose records
  changed after closing showed newly calculated ones before.
- An older app version does not know storage. It shows a line with only a storage
  answer as not counted, and a correction made with it loses the storage answers.
- Reports can say where an expected number started (`startingPoint`) and whether
  storage was part of it (`basis`).
- The restock status still compares the counter with the target.
