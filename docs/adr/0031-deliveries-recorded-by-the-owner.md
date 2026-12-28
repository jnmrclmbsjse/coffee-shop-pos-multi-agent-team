# ADR 0031: Deliveries recorded by the owner

- **Status:** Proposed
- **Date:** 2026-12-28
- **Extends:** ADR 0001 (append-only records), ADR 0006 §5 (cup and lid
  comparison) and ADR 0021 (correcting stock entries).

## Context

Staff should not stop serving to count boxes. The owner can record the same
delivery from the supplier's receipt. Then two people can record one delivery,
from two devices, and it would count twice.

After a day closed, no screen showed a delivery of an item that is not compared
with sales.

## Decision

### Who recorded an entry

- An entry saved with an administrator's login, with no staff member chosen,
  stores that login's display name in `recordedByNameSnapshot`. The staff
  member stays empty.
- An entry saved with a till login, with no staff member chosen, still has no
  name. The till login is shared, so its name would not say who it was.
- Old rows are not changed. They show "no name given".

### A likely repeat

- The client may send `seenDeliveryIds`: the deliveries of that item on the open
  day that the person has seen. When there is another one in use, nothing is
  saved and the answer is 409 `LIKELY_REPEAT` with those deliveries. The second
  yes sends their ids.
- The server decides, not the list on the screen, which can be a minute old. A
  delivery that arrives while the question is open is asked about too.
- A retry with the same `clientGeneratedId` returns the saved entry. It is never
  a repeat.
- The owner's page and the POS both ask, with the same window. It names the
  person of the earlier delivery. Without `seenDeliveryIds` there is no question,
  so a page loaded before this change still saves.
- A correction is not asked about, also when it turns an entry into a delivery of
  an item that already has one. This is accepted: the day's deliveries are in the
  list on the same page, and a wrong correction can be corrected again.
- Recording an entry now locks the business day, as a correction already did.
  Two deliveries cannot pass the check together, and none can land after closing
  has read the cup and lid figures.

### The day that the person sees

- The client may send `businessDate`, the open day that was on its screen when the
  person began the entry. The list can load another day before the save, so the day
  on the screen at that moment is not enough. When another day is open, nothing is saved and the answer is 409 with `code: OTHER_DAY_OPEN` and
  the open date, as for closing a day. The page loads the new day, keeps what was
  typed and asks for a check.
- The search for the `clientGeneratedId` comes first, so a retry of a saved entry
  returns that entry, also after the day changed.
- A correction does not send it. It names its entry, and an entry of a closed day
  is refused.

### Limits

- One entry is at most 1,000,000, so that a typing mistake is refused. Older rows
  above it stay readable and can be corrected to a lower amount.

### Packs

- Only the total is stored. The words "4 packs of 50" go in the reason.
- The correction window reads those words back and opens in packs, but only when
  they give exactly the saved amount. Otherwise it opens in the total. It never
  guesses.
- A correction writes the pack words again for the new amount, and keeps what the
  person typed next to them. A new total, or 0, removes them. Pack words that a
  person typed look the same, so they are treated the same.
- The window compares the pack words in the reason, as it is now, with the
  amount. When they do not match, a warning under the amount says so. It does not
  stop the save.
- Only the name of the item's own pack, or a common one such as box or case, is
  read as packs. A note such as "3 out of 50 cracked" or "1 bottle of 750 ml" is
  not. Any other name counts only at the start, and only when it gives exactly
  the amount, because the owner can rename a pack.
- The owner can fix every entry in packs. An item without a pack size takes the
  size from the reason, or starts empty. The POS offers packs only when the item
  or the reason gives a size.

### History

- `GET /inventory/movements/history` is for administrators only. It returns
  every day, newest first, 25 entries a page.
- One result is one correction chain: the entry in use, with the ones it
  replaced. A filter also finds a chain when only an older entry matches.
- `canCorrect` follows the day's state now. When a closed day is opened again,
  its entries can be corrected again.

## Consequences

- No migration. With 20,000 entries the history query took 36 ms without a new
  index.
- The pack words are text, so a person can still save words that do not match the
  amount.
- The history shows all locations. A second branch needs a location filter.
