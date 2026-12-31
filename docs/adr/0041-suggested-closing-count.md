# ADR 0041: Staff check a suggested count at closing

- **Status:** Proposed
- **Date:** 2026-12-31
- **Extends:** ADR 0030 (counter and storage), ADR 0033 (exact amounts, the accepted
  pair) and ADR 0038 (the guide for ingredients).

## Context

The app knows how much of each ingredient should be left. ADR 0038 kept that from
staff for some weeks, so that the owner could learn to trust it first. **The owner
ended that quiet run early, on 31 December 2026.** Two conditions came with it:

- It must be clear that a suggestion is a suggestion.
- The owner wants to see what was suggested beside what was saved. And when staff
  forgot an item, the owner still wants to know what to buy.

So recipes and sizes can still be wrong when staff see the first suggestions. The
rules below keep the count honest in that case.

## Decision

### What protects the count

- **Nothing is filled in.** An item with a suggestion is "not counted" until staff
  tap. "N left", Next and the window before submitting treat it like any other.
- There is no button that accepts everything.
- The suggested choice has a dashed edge and the word "Suggested". A chosen one has
  a solid edge, a colour and a tick. Screen readers hear "Suggested" too.
- "May be too high" stands beside a suggestion while a product without a recipe was
  sold. The name of the product stands only in the owner's report and Buy list.
- Storage is never suggested, and "Looks right" never answers it.
- Cups and lids never have a suggestion, for the reason in ADR 0035: staff count
  them without knowing.
- The owner can switch it off for one item (`suggest_at_closing`, on at the start).
- After 7 closings in a row with the suggested answer, the report asks the owner to
  look at the item. The same answer can never show a wrong recipe.

### What staff see

- Only the new closing count of the open day has suggestions, also when a reopened
  day is counted again. An opening count and a correction have none.
- `GET /inventory/counts/closing-suggestions` is for staff and administrators. It
  gives a level, a whole number, or both for milk. It never gives an exact amount, a
  recipe or money. Below zero is Empty or 0.
- It loads beside the count. The row keeps room for it from the start, so nothing
  moves. When it fails, the room stays empty and staff count as before.
- The words take one line above the item, and "Looks right" stands with "Note". So a
  closing count of 16 items still fits two screens of the iPad.
- It loads once for each count. Sales go on, so the save works it out again.
- No suggestion says why only when somebody can do something: no size, or no count
  with storage yet. An item that is in no recipe says nothing.
- An answer stays on the device with the suggestion that was on the screen. When an
  accepted suggestion is another one after a reload, that answer is cleared and the
  row says "New suggestion: about half. Look and answer again." A changed answer
  stays.

### What is saved

- The page sends only the answer and `suggestionResponse`: `ACCEPTED` or `CHANGED`.
  It cannot send an amount. The server refuses the field in an opening count, in a
  correction and without a counter answer.
- **Choosing the suggested answer by hand is accepting it.** Otherwise a barista who
  taps "Two-thirds" and not "Looks right" would lose the exact amount every night,
  and the guide would say 940 g where 400 g is left.
- The server works the suggestion out itself, at the cut-off of the count, and
  stores it on the line: `suggested_quantity` and `suggested_level`. This happens for
  a changed answer too. It is history. A later recipe or size does not change it.
- For an accepted answer it also stores the exact amount and the full size, the pair
  from ADR 0033. A changed answer stores no pair.
- No response means that staff saw no suggestion: it did not load, or they answered
  before it came.

**When a sale comes between the tap and the save,** the suggestion on the screen and
the one at the cut-off can differ. Then:

- the answer stays what staff tapped,
- the exact amount and the stored suggestion are the ones at the cut-off: what staff
  confirmed, minus what was sold since.

So the sale is not lost and there is no false gap. The report says both: "Same as
suggested: three-quarters. After the last sales, the suggestion was half."

**When the suggestion at the cut-off is higher than the answer,** no pair is stored. A
sale was cancelled, a delivery came or the size was corrected between the tap and the
save. Nobody confirmed that higher amount. The two are compared as answers, so a small
difference inside one level does not count. The line keeps the response and the
suggestion, and the next day starts from what staff answered.

**When the suggestions cannot be worked out** within 1.5 seconds, the count is saved
without them. It keeps the response, with no amounts.

A repeated request with the same id saves nothing twice, and a different response
under that id is refused. A correction of only the storage keeps the pair, the
response and the suggestion. A corrected counter answer drops all three.

The database refuses a stored suggestion without a response. It does allow a pair
without one: after a return to an older version, a correction copies only the pair.

### The guide after an accepted suggestion

- The next day starts from the pair on the count line. Without it, from the amount
  that ADR 0038 carries on, and else from the level. After a changed answer, and after
  an answer that was lower than the suggestion at the cut-off, it always starts from
  what staff chose, also when that is within one step.
- The pair is used only with the same unit and pack size. After another full size,
  the level counts, as in ADR 0038.
- The counted amount is then the pair plus the counted storage. So accepting shows no
  gap at the counter. A difference in storage still shows.
- An expected amount below zero is stored as zero in the pair. The day record keeps
  the real number.

### Suggested against saved, for the owner

One line under "Counted" in the daily inventory report, and no second column:

| What happened | Words |
|---|---|
| Accepted | Same as suggested |
| Accepted, and sales came after | Same as suggested: three-quarters. After the last sales, the suggestion was half. |
| Accepted, and the suggestion was higher at the save | Same as suggested: half. When it was saved, the suggestion was higher: three-quarters. The next day starts from half. |
| Another answer | Suggested: three-quarters. Staff chose half. |
| Another answer, and the suggestion is the same by now | Staff chose half. After the last sales, the suggestion was half too. |
| Another answer, and the suggestion is not known | Staff chose another answer. The suggestion was not saved. |
| 7 closings in a row | Same as suggested for 7 closings. |

The words are "Same as suggested", because that is true for a tap on "Looks right" and
for the same answer chosen by hand. The app does not keep which of the two it was. The
staff page says "Suggestion accepted" to the person who just did it.

"Expected" stays what should be there in total, counter and storage. "Suggested" is
only the counter answer that staff were offered.

### An estimate for an item that nobody counted

The owner's Buy list and Dashboard put such an item under "Not counted". Now they
work from the expected amount, when there is one.

- An item gets an estimate when its newest count is older than the newest closing
  that was due, or when only its counter or only its storage was counted.
- Under the target it is in "Buy", with the badge "Estimate", the day it was not
  counted and the amount that should be left. Else it is in "Probably enough", never
  in the plain list.
- **A real full count always wins.** So does half a count that already says to buy.
- No size, no recipe, no target or no full count in the last 31 days: no estimate.
  The item stays under "Not counted".
- "May be too high" stands on it while a product without a recipe was sold.
- Cups and lids get one too, from their own check. Only the owner sees it. Restock for
  staff has no estimate and no expected number.
- **Nothing is saved.** The item stays "not counted" in the next count, in the report
  and in the reminders.
- When the estimate fails, the list is what it was before.

**One rule for the amount.** It starts from the last full count and goes through each
later count of the item, in order of time, up to now.

1. Between two counts, new stock goes to storage. Sales and wastage come from the
   counter. When the counter runs out, whole packs leave storage.
2. Half a count is completed at its own cut-off: the place that staff counted as they
   saw it, the other place as expected at that moment. From there on it is the start.
3. More at the counter than expected came out of storage, so it is taken off the
   expected storage. A difference that is only the rounding of the counter answer
   (one step of that answer) leaves storage as it is. The other way round, for items
   counted in numbers: less in storage than expected went to the counter. Milk with 6
   at the counter and 12 in storage, 5 used and 7 counted in storage: 6 and 7.
4. By the recipes a new pack can be open while it is still closed. The counted place
   can show that, and then the pack goes back to storage. Beans of 1,000 g with one bag
   in storage, 1,020 g sold and "Low" counted: 125 g and one bag, not 125 g. This gives
   more than the recipes say, so it may be a quarter of a pack more at most (12
   cups of a sleeve of 50). The answers at the start and now can each be an eighth off,
   which is half the largest step between two levels. 1,250 g sold and "Empty" counted:
   one bag is left. 1,300 g sold: none is left.

So what staff did count is kept for the nights after it too. For half a count it is
the first fact in the row: "Counter: Empty (counted) · Storage not counted on 31 Dec ·
Expected in total: about 2 bottles left".

**The storage limit.** The total is compared with the target. The limit "buy when
storage is below" needs the storage alone:

| The newest count of the item | What the limit is checked against |
|---|---|
| Has its storage, and no count was missed since | The counted storage, with the changes since |
| Has its storage, and a count was missed since, counted by how full it is | The same. Nobody fills a bag, so only whole packs leave storage |
| Has its storage, and a count was missed since, counted in numbers | The same for "Buy". It is enough only when storage still reaches the limit after the counter was filled up to its target |
| Has no storage | The most that can be there: the last counted storage with the deliveries since, or the total when that is less. Under the limit: "Buy". For a how-full item, storage is at least the total minus one full, and that can say "enough" |

When this gives no answer, the row says "Cannot check your storage limit. Count the
storage." When the last count was under the limit and there is still something to buy,
it says "Storage was below your limit on 29 Dec".

**Where the amount is too low.** Staff open a bag or a bottle early and count only the
storage. The counter is then still the old one. So the item says "Buy" too early, not
too late, and the next full count ends it.

**Where the amount is too high.** Cartons or cups that vanish from storage without a
wastage entry look like a refill when only the storage was counted. The estimate has
them at the counter until the next full count. The difference of cups and lids that
staff and the owner see is not affected: it compares counts of both places (ADR 0030),
and never uses this estimate.

## Consequences

- An accepted suggestion is weaker evidence than a count. A barista can tap without
  looking. The report shows which answers were accepted, and nothing more can be known.
- A wrong recipe is hidden for as long as staff accept. The 7 closings, the switch and
  a changed answer are the ways out.
- The suggestion for the counter assumes that storage is what was last counted. When
  a pack was opened, the level follows the rules of ADR 0038. Whoever refilled from
  storage without that sees a suggestion that is too low, and chooses another answer.
- Sales or stock that are entered later for an earlier day that is open again are not
  in the pair. "Count again" is the way to correct that.
- When the figures of a closing could not be saved (ADR 0038), the names behind "may
  be too high" are lost for an accepted item. The amount itself is not.
- An older version of the app after a rollback ignores the new columns and shows no
  suggestion. A page that is newer than the server sends the count again without the
  response.
- A closing count can take longer to save. One try waits up to 1.5 seconds for the
  suggestions and up to 1.5 seconds for the cups, so about 3 seconds at most. That is
  under the 5 seconds that a transaction may take. After a time-out the save tries
  again without that part, in a new transaction with its own cut-off. So a result
  from the first try is not used again.
