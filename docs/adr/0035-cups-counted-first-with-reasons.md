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
  count uses its cut-off time. So asking about the opening count in the evening
  does not give the number for the evening.
- Last night's total of a cup or lid is not on the opening sheet any more,
  because it is close to the expected number. The last storage number stays: ADR
  0030 allows one tap to repeat it.

### The first answers are kept

- Before the server answers, it saves the two answers in
  `shown_expected_amounts`: one row for each day, count (opening or closing) and
  item. The first one stays. A reload, "Start again", another device or a direct
  request does not replace it.
- Nothing is kept when there was no number to show.
- The saved count line copies that first total (`first_total_quantity`). The
  owner sees it when it is different from the saved count. Staff can change a
  count at any time: a second look is often right.

### What the count line keeps

- `expected_quantity`: worked out again while saving. When a sale or a delivery
  moved it during the count, the saved gap uses the new number, and the page says
  so after saving. The browser's number is never used.
- `gap_reason` and `gap_reason_notes`. The reasons are a fixed list, and a reason
  must fit "short" or "over". "Other" needs a few words.
- The gap itself is not stored. It is counted minus expected.
- Any difference asks for a reason. **Saving is always allowed**, also without a
  reason, and also when the number could not be loaded. The window before saving
  lists the gaps without a reason.
- A reason that does not fit the final gap is left out, and the count is saved.
- A half counted item has no gap and no reason. Staff do not get its number.

### Corrections

- An item that the correction does not name keeps everything.
- The first value stays. For a count that was saved with its expected number, the
  saved total is the first value when no other one exists, because the saved
  count shows the number.
- When the gap stays the same, the reason stays. When it changes, the reason is
  removed and the page asks again.
- A reason can be added alone, without counting again.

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

## What this does and does not prevent

- It prevents reading the number in the count screen or in its network answers
  before both answers are given.
- It does not prevent asking with made-up answers. Those answers then stay as the
  first value, where the owner sees them.
- The first value does not say who typed it, because the shop shares one login
  on the counter device. It also does not show intent: a typing mistake looks the same.
- The number can still be worked out from the sales and the last count.
- The close screen (`/pos/close`) shows the expected cups at any time, also
  before the closing count. Its answer, `GET
  /trading-day/current/closing-summary`, has the number too. This decision does
  not change that screen. Until it does, the number can be read there first.

## Consequences

- An older page sends no reason. Its counts are saved with the expected number
  and without a reason. Older counts have neither, and the table says "Not
  asked".
- An older server does not know the new request. The page then says that the
  number could not be loaded, and staff can submit.
- An older app version leaves the reasons out of a correction. The reason stays
  when the gap stays.
- The database only gets new columns, one type and one table.
