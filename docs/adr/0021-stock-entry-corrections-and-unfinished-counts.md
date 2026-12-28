# ADR 0021: Correcting stock entries, and keeping unfinished counts

- **Status:** Proposed
- **Date:** 2026-12-28
- **Extends:** ADR 0001 (append-only records), ADR 0006 §5 (cup and lid
  comparison) and ADR 0015 (corrections replace, they are not signed amounts).

## Context

A delivery typed as 500 instead of 50 could not be fixed. The entry was
permanent, and a wastage entry of 450 would have hidden the mistake as a loss.

A long count lived only in the page. A reload, an expired sign-in or a look at
another screen lost it.

## Decision

### Correcting a delivery or wastage entry

- A correction is a new `StockMovement` with the full corrected values and
  `correctsStockMovementId`, the row it replaces. Nothing is edited or deleted.
- The link is unique, so a row is corrected once and corrections form a chain. A
  row counts only when no other row corrects it. **Every total must leave out rows
  that have `correctedBy`.** Today that is the cup and lid comparison only.
- Item, type, quantity and reason can all change. Quantity 0 means the entry
  should not count.
- Only an entry of the open business day can be corrected. Closing a day stores
  its cup and lid figures, so the correction locks the day first.
- `POST /inventory/movements/:id/corrections` has the same access rule as
  recording an entry, and saves once per `clientGeneratedId`.

### Unfinished counts

- The browser keeps one unfinished opening count and one closing count in local
  storage, until it is submitted, deleted by staff, or its day is over.
- It includes the save id, so a retry after a reload still saves once.
- It stays after sign-out, so the next person can finish it. That person is then
  the submitter, not the one who started. A login without a staff member does
  not tell who it is, so staff choose the submitter again.
- When staff come back and another count was saved in the meantime, they choose
  between correcting that count and deleting the unfinished one. A page that
  stays open does not notice another device's first count: its submit is then a
  second count, as before this change.
  - **Amended 2026-12-29.** One case does notice: two devices that count again on
    a day that was opened again (ADR 0030). The second submit is refused, its
    numbers stay on the device, and staff choose as above. A normal second count
    is still saved without a warning.
  - An unfinished new count from before the day was closed and opened once more also
    waits for staff. When they use it, it goes on as a new count and corrects nothing.
  - "Use unfinished count" only opens the numbers. The page says that nothing is saved
    until staff submit.
- Values of a day that is over are not stored for the next day, unless staff
  change or submit them again.

## Consequences

- An app version from before this change counts a corrected entry and its
  correction. Before releasing an older version, check for corrected entries on
  the open day.
- An unfinished count stays on its device. Another iPad does not show it.
- An entry of a closed day still cannot be corrected, as for cash (ADR 0015 §4).
