# ADR 0038: The guide for ingredients runs quietly beside the count

- **Status:** Proposed
- **Date:** 2026-12-28
- **Extends:** ADR 0030 (counter and storage, the expected number), ADR 0033 (exact
  amounts), ADR 0035 (gaps in cups and lids) and ADR 0036 (recipes).

## Context

Sizes, recipes and exact amounts are there. So the app can work out how much of
each ingredient should be left. Before staff see a suggestion, the owner must be
able to trust it. For some weeks the guide works beside the count, and only the
owner sees it. Staff screens and staff answers do not change.

A day must also keep its figures (AC7). Items have no history of their sizes and
units, so an earlier day cannot be worked out again later.

## Decision

### What is compared

- Every active item that is not a cup or lid, and each inactive one that was still
  counted. Cups and lids keep their own check (ADR 0030 and 0035).
- Expected = starting point + new stock − wastage − sales × recipes, up to the
  cut-off of the closing count. The rules for times, corrections and cancelled
  sales are the ones of the cup check. Both now read them from one file,
  `stock-changes.ts`.
- Each sale uses the recipe of its own business date (ADR 0036).

### When the figures are saved

- **Right after Close Day, in the same request, in a transaction of its own.** A
  count can only be saved or corrected while its day is open. So at closing, every
  correction is known, and one record holds the whole day.
- It never stops the closing. The day is closed first. The guide waits at most 1
  second for a connection and works for at most 4 seconds. One query may take 2
  seconds, and the last one can still run when the time is over. So the longest wait
  is 7 seconds. An error goes to the log.
- Sales, new stock and wastage are read once, from the oldest starting point. The
  number of queries does not grow with the number of starting points.
- A failed save is not silent. The database marks each new closing with
  `keeps_ingredient_guide`, without help from the app. Marked, but no figures: the
  owner reads "The figures of this day could not be saved". Days that were closed
  before this version are not marked, and say so.
- Each closing has one record. A repeated or parallel request saves nothing twice.
  A repeated request does fill in a record that is missing.
- Rows are only added. The report reads them and works nothing out again. A row
  keeps the name, unit and sizes, each part of the sum, and the counted amount.
- Database CHECK rules keep the sum right. They also refuse a gap without two
  numbers, and a missing number without a reason.
- An open day has no figures yet.
- **A day that was opened again (ADR 0026)** has no figures until it is closed
  again. That closing gets a record of its own, and the owner sees the newest one.
  - A closing that was opened again gets no record any more, also not from a
    repeated request. The day may be half changed by then. The record is made from
    one moment (`REPEATABLE READ`), and that moment also shows if the closing was
    opened again. So it does not take the lock for closing, which would hold up a
    till.
  - An exact amount goes on only from an earlier day, never from an earlier closing
    of the same day. The morning is worked out again.
  - When staff counted again (ADR 0030), the record compares with that newest closing
    count, and the next day starts from it. The earlier closing count of the day is
    never a start for it.
  - Later days that are already closed keep their figures.

### Where a day starts during the quiet run

- From the newest count with every asked answer: the counter, the open one where it
  is measured, and storage. That is this morning's opening for a critical item,
  else an earlier closing. An old line without storage is never a start.
- **When the count agrees with the guide, the exact expected amount goes on.** 60 g
  from a full bag still looks full. If each day started at "full" again, the 60 g
  would be lost every day. After ten such days the guide says 400 g, not 940 g.
- **When there is a gap, the next day starts from the level that staff chose.** So
  one gap is reported once, not every day again.
- The exact amount is saved as `carried_counter_parts`, with the size of a full one.
  This is the same kind of pair as `accepted_counter_parts` and `accepted_full_size` on a
  count line (ADR 0033). When staff can press "Looks right", the guide reads the
  pair of the count line first. The rest stays.
  One difference: the saved amount can be below zero, when staff counted a pack more
  in storage than the exact total allows. Together with storage it never is.
- It is used only while unit, full size and pack size are the same. After a change
  the level counts: a full bottle stays a full bottle, and the change itself makes no
  gap. One case still does, once: new stock that was saved with the old pack size
  after the last count. It was saved as 720 ml, and the 2 cans are counted as 800 ml.
  The next count is right again.
- An opening count is compared too. Its gap is a note on the row, "At opening".
  Without it, whatever went missing at night would disappear.
- A start older than 31 days is not used.

### What is a gap

- A difference of at least one step of the answer. The step is the distance to the
  farther of the two levels beside it: an eighth at Empty, Low and Quarter, a sixth
  at One-third, Half and Two-thirds, a quarter at Three-quarters and Full.
- An item counted by number has a step of one whole one. With an open one that is
  measured, it is the step of that level.
- When storage is counted in packs of more than one, the step is at least a quarter
  of a pack. A case with one carton taken out has no exact answer.
- A smaller difference is shown as "No clear difference (60 g more)".

### What the owner sees

- A table on the daily inventory report: expected, counted, the difference in
  bottles or bags and in ml or g, a note, and the last 7 closed days.
- Two gaps or more in 7 days, all in one direction, give the advice to check the
  recipe and the entries of wastage or new stock. A small mistake in a recipe shows
  only every few days, so more would hide it.
- **Not counted** is never zero. The expected amount is then an estimate, with the
  day of the last full count.
- **No number** always has a reason: a missing size, no full count yet, a missing
  amount in a recipe, a changed unit, or an entry in another unit.
- **May be too high** shows when a product without an ingredient list was sold, unless
  it is marked "uses no ingredients". It stays while the exact amount goes on, and
  ends after a new start. Products that every number shares are named once, above
  the table.
- `GET /inventory/ingredient-guide` is for administrators only.

### Products that use no ingredients

The owner decided on 28 December 2026: a product may be marked "uses no
ingredients", such as bread that is bought ready to sell.

- The mark is part of a recipe save (`recipe_saves.uses_no_ingredients`, default
  false). So it has a number, a start day and a person, and it is never changed, only
  followed by a next save. A marked save has no recipe lines; the server refuses them.
- A page that was opened before this release does not send the mark. The server then
  reads "not marked". It cannot remove a newer mark that way: the save names an older
  number, so it is refused (`RECIPE_CHANGED`, ADR 0036).
- **It starts like a recipe:** on the next business day that was not opened yet
  (ADR 0036). When today is already open, today's sales still make the amounts "may
  be too high" at closing. When today is not open yet, the mark counts from today.
- **Saved days do not change.** A past day keeps its "may be too high".
- From the start day, sales of the product change no amount and give no warning. Its
  sales on earlier days give no warning any more either, because they took nothing.
  So an item that was last counted before the mark is right too. What an old recipe
  used on an earlier day stays used.
- A warning that goes on with an exact amount stops too. It was saved with only the
  name of the product, and names are not unique. So it stops only when every product
  with that name is marked, active or not, and no other product was ever sold under
  it. In doubt it stays, until the next new start. This check looks through all sales,
  and only while a product is marked.
- The mark is for the whole product: also for a size that is off, or that is added
  later. When the mark is taken away, an old recipe does not come back.
- An unmarked product without a list keeps the warning. Nobody has to mark anything.
- It is about ingredients only. Cups and lids come from the size settings, and
  their check does not read recipes.
- One function decides this, `ingredientsOfDrinks` in `packages/shared`.

## Consequences

- Close Day answers a little later, because it waits for the guide. At worst that
  is 7 seconds. In a trial with 30 starting points and 250 sales a day for a month it
  took 1.2 seconds.
- If the server stops between the closing and the guide, that day has no figures.
  The next day still works, from the last count. Its exact amount is then lost, and
  it starts from the level that staff chose.
- After a return to an older version of the app, its closings say "could not be
  saved". That is true, and the counts are not touched.
- An older version of the app does not know the mark. It shows a marked product in
  "No ingredient list" (now "No recipe") again, and a recipe save there takes the mark away.
- The levels are rough. A difference below one step can be real, and the 7 days
  show whether it grows.
- Close Day reads all recipes, and at most a month of sales. With more branches this
  should be measured again.
