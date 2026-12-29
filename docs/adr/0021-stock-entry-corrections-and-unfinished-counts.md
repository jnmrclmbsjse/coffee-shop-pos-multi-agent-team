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
  between correcting that count and deleting the unfinished one.
  - **Amended 2026-12-29.** A page that stays open hears of the other count when
    staff submit. Before, its count replaced the other one without a warning. Now
    each opening and closing count says which saved count its page showed, or that
    it showed none (`seenStockCountId`). When there is a newer one, the server
    answers 409 `NEWER_COUNT_SAVED` and saves nothing. The numbers stay on the
    device, and staff choose as above.
  - The server looks while it holds the lock of the day. So one of two counts that
    arrive together is saved, and the other one hears of it. The same save sent
    again still gets its first answer.
  - A first count was made at another time than the saved one. So the page says for
    which time the numbers must be right before staff use them.
  - An older page does not say what it showed, and its count is saved as before.
    "Count again" (ADR 0030) names its reopening instead and gets the same answer.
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
- Release while the shop is closed. The website is uploaded before the API, and an
  older API refuses `seenStockCountId`. Until both are updated, no opening or closing
  count can be saved: the page keeps it and says that the system is being updated. So
  if the API goes back to an older version, the website must go back too.
- An entry of a closed day still cannot be corrected, as for cash (ADR 0015 §4).
