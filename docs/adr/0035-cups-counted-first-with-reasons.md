# ADR 0035: Cups and lids are counted first, with reasons for a gap

- **Status:** Proposed
- **Date:** 2026-12-28
- **Extends:** ADR 0030 (counter and storage, the expected number), ADR 0021
  (corrections) and ADR 0001 (append-only records).

## Context

Cups and lids are compared with sales. The owner saw the gap later in a report,
when nobody remembered the reason. Staff know it at the moment they count.

A person who sees the expected number before counting can repeat it. Then the
count says nothing. So the number has to come after the count.

## Decision

### The expected number comes after both answers

- The count sheet does not have the number, and does not say that it exists.
- The page asks for it with its own request, `POST
  /inventory/counts/expected-amounts`. The request names the counter and the
  storage answer of each item. Without both, it is refused.
- The page asks when staff leave the box, never while they type.
- Only items that are compared with sales have an expected number. It is the one
  calculation of the cup check, `PackagingReconciliationService`.
- The opening count works the same way. Once a count is saved, a request for that
  count uses its cut-off time. So asking about a saved opening count in the
  evening does not give the number for the evening. Without a saved opening
  count it does. The owner sees that (see "The first answers are kept").
- An item that is not compared any more gets no number. The other items of the
  request still get theirs.
- Last night's total of a cup or lid is not on the opening sheet any more,
  because it is close to the expected number. The last storage number stays: ADR
  0030 allows one tap to repeat it.

### The Close Day screen

- For a cup or lid that is not counted yet, the answer of `GET
  /trading-day/current/closing-summary` has no expected number, and none of the
  figures it is made of. It says `expectedAfterCount`, and the page shows "shown
  after the count". This includes an item that a saved count skipped, or counted
  in one place only.
- "No opening count" stays for an item that has no expected number at all.
- The last column says only "needs count". The columns before it say which count
  is missing, and the table fits an iPad without sideways scrolling.
- On a day that still compares the counter only (ADR 0030), the counter is the
  whole count.
- The last closed day (`GET /trading-day/latest-closing`, and the answer of `POST
  /trading-day/close`) gives staff only the difference: "Short 2", "No
  difference". Last night's total is nearly the next opening number.
- What closing the day saves, the owner's report and the cash do not change.

### Restock, and items with sizes (ADR 0033)

- Restock shows what was counted, never the expected number. A cup or lid whose
  newest count is not from the open day has no numbers there, and no amount to
  refill or buy: last night's total is nearly the next opening number. It is listed
  under "Cannot tell yet" until staff count it. So the list of cups to buy is
  there after the closing count, until the day is closed.
- Only `GET /inventory/buy-list`, for administrators, keeps those numbers. Restock hides them from an administrator too, because the counter iPad is shared.
- After closing, the owner still sees which cups and lids are below their target, in
  "Restock needs" of the daily inventory report.
- A saved cup or lid is always read in pieces, with the sizes on its count line. A
  delivery by pack is saved in pieces and counts for the expected number.
- An item can have been stored by pack before the owner had it compared. A
  correction that keeps that storage answer also keeps the size of that pack. The
  count page does not take those packs for a number of cups: staff count storage
  again to see the difference.

### The first answers are kept

- Before the server answers, it saves the two answers in
  `shown_expected_amounts`: one row for each day, count (opening or closing) and
  item. The first one stays. A reload, "Start again", another device or a direct
  request does not replace it.
- A new closing count on a day that was opened again (ADR 0030) is a new first
  look. Its answers go to `shown_count_again_amounts`, one row for each reopening and
  item. Those of the first closing count stay as they are.
- Nothing is kept when there was no number to show, or when the saved count
  already shows the number of that item: a later guess is not a first count.
- When staff saw a number and nobody saved that count, the owner's report says so
  with the time: "Opening number seen 6:02 pm, no opening count saved". Only the
  report shows this. The Dashboard does not.
- The saved count line copies that first total (`first_total_quantity`). The
  owner sees it, with its time, when it is different from the saved count. Staff
  can change a count at any time: a second look is often right.
- **Amended 2026-12-29.** The owner's table also gives the first expected number
  when the saved one is different: "Expected was 379 when staff first saw it."

### The count screen does not move

- In the storage step, each cup or lid has one line of a fixed height from the
  start. It says what is missing, then "Checking…", then the difference. When a
  number arrives late, the next row stays under the finger of the person who
  counts.
- In the counter step, only an item with a storage answer has the line. Storage
  cannot change in that step, so the line never appears or goes away there.
- The reasons never open because a number arrives. They open after a tap on
  "Choose a reason", "Next" or "Go back". "Next" and "Go back" go to a gap without
  a reason and open its list only.
- A chosen reason closes the list, so each gap takes two taps: "Next" and the
  reason. "Other" keeps the list open, because it needs words. A reason chosen
  with the arrow keys keeps it open too. A chosen reason can be changed or removed.
- For half a second after "Next" or "Go back" opened a list, the page ignores
  taps in the form. For half a second after a choice, it ignores taps in the item
  list. So a double tap does not choose a reason or skip a gap.
- One message above the list says that numbers did not load, or that there are
  none yet. Its room is always there.

### What the count line keeps

- `expected_quantity`: worked out again while saving. When a sale or a delivery
  moved it during the count, the saved gap uses the new number, and the page says
  so after saving. The browser's number is never used.
- Working it out has a limit of 1.5 seconds, because tills wait for the same day
  row. When it fails or takes longer, the count is saved in a second transaction
  with the same client id, without its number and reasons. A correction then keeps
  the numbers of the count that it corrects.
- `gap_reason` and `gap_reason_notes`. The reasons are a fixed list, and a reason
  must fit "short" or "over". "Other" needs a few words.
- The gap itself is not stored. It is counted minus expected.
- Any difference asks for a reason. **Saving is always allowed**, also without a
  reason, and also when the number could not be loaded. The window before saving
  lists the differences without a reason.
- When the number did not reach staff, the screen and the owner's table say "Not
  asked. The number did not load.", never "No reason given". A kept first answer
  shows that the number was shown. An answer that arrived after staff had already
  submitted counts as shown.
- A reason that does not fit the final gap is left out, and the count is saved.
- A half counted item has no gap and no reason. Staff do not get its number.

### Corrections

- An item that the correction does not name keeps everything.
- The first value stays. For a count that was saved with its expected number, the
  saved total is the first value when no other one exists, because the saved
  count shows the number.
- When the gap stays the same, the reason stays. When it changes, the reason is
  removed and the page asks again.
- A reason can be added or removed alone, without counting again.

### Saving once

- The comparison of a repeated save includes the reason and its words. The same
  save with another reason is a different request, as for a changed amount.

### The owner's table

- `GET /inventory/gaps?businessDate=` is for the owner only. It gives the newest
  opening and closing count of a day: counted, expected, gap, reason, words, and
  the first value.
- A skipped item is "Not counted" or "Half counted", never zero. Its expected
  number is an estimate.
- The table shows what the count saved. When a later record moves the expected
  number, the new number is beside it. The older table, "Cup and lid
  reconciliation", keeps following ADR 0030.
- **Amended 2026-12-29.** The alert about missing cups (`GET /alerts/cups`) also uses
  the new number when there is one. The table keeps the saved number because the
  reason and the first value of staff belong to it.
- A gap at the count never leaves the alert only because something was entered or
  changed later. A forgotten sale explains a missing cup, but so does a sale that did
  not happen, wastage changed from 1 to 2, or a delivery changed from 50 to 49. The
  records cannot tell which it is, so the owner hears of it:
  - The gap is the same or larger with the new number: the alert is as strong as
    before.
  - The gap is smaller, or the other way round: the alert is as strong, with the gap
    at the count beside it. After a new count of the same day, that can be the gap of
    an earlier count. Then the alert also gives the gap at the new count, or says
    that it had none.
  - The gap is gone: a quiet line says what the gap was and what was changed later,
    and asks the owner to check that change. It does not say that the change is
    right. A quiet line alone puts no warning mark on the panel.
  This holds for opening and closing counts, and for days that were never opened
  again.
- The alert names the change (`laterChange`) only when the records show it for
  certain. The server works the number out twice, with what was recorded when the
  count was saved and with what is recorded now. The first one must be the saved
  number, and only one of these may differ: sales, deliveries or wastage.
- A new count of the same day (ADR 0030) does not hide the gap of the count that it
  replaces. The table and the alert show it (`earlierCountGapQty`).
- A correction saves the expected number of its own moment. The table and the alert
  compare the corrected amount with the number of the first save. So sending the same
  amount again hides nothing, and an amount that staff counted wrong can still be put
  right.

## What this does and does not prevent

- It prevents reading the number in the count screen or in its network answers
  before both answers are given.
- It does not prevent asking with made-up answers. Those answers then stay as the
  first value, where the owner sees them.
- The first value does not say who typed it, because the shop shares one login
  on the counter device. It also does not show intent: a typing mistake looks the same.
- The number can still be worked out from the sales and the last count.
- It does not prevent an entry that makes a gap go away before the count is saved.
  Staff can type 378, see that 379 are expected, enter 1 as wastage and save without
  a gap. That is right when a cup was really thrown away. The alert says nothing
  about it. The owner's table does: it keeps the first expected number.
- Staff see the figures of the closing count that they saved themselves, until the
  day is closed. A person who remembers them knows nearly the next opening number.

## Consequences

- An older page sends no reason. Its counts are saved with the expected number
  and without a reason. Older counts have neither, and the table says "Not
  asked".
- An older server does not know the new request. The page then says that the
  numbers did not load, and staff can submit. When it refuses the reasons, the
  page sends the count once more without them and says so.
- An older app version leaves the reasons out of a correction. The reason stays
  when the gap stays.
- The database only gets new columns, one type and one table.
