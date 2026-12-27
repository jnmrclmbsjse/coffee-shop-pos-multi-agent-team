# ADR 0033: Item sizes and exact stock amounts

- **Status:** Proposed
- **Date:** 2026-12-28
- **Extends:** ADR 0001 (append-only records) and the stock guide decision on
  counting the counter and the storage.

## Context

A target is compared with the counter only. Half a bag open and two sealed bags
in storage then looks like too little stock. The two cannot be added up, because
the app does not know what a full bag or a sealed pack holds.

The stock guide also needs exact amounts. A third of a bottle or a quarter of a
pack has no exact decimal, and a small error would return every night.

## Decision

### Sizes of a stock item

- An item can have a base unit (piece, ml or g), the size of a full one, and an
  unopened pack with a name and a size. Sizes are whole base units, from 1 to
  1,000,000.
- For a counted item, the owner also chooses whether storage is counted by piece
  or by pack, and whether staff say how full the open one is.
- A how-full item always counts unopened packs in storage and always measures the
  open one. The two switches have no effect on it, so changing how a new item is
  counted never makes its sizes invalid.
- "Buy more when storage is below" is a whole number of pieces or packs, the same
  as storage is counted. When that changes, or the count method, the limit is
  cleared unless a new one is sent with the change.
- **Items that are compared with sales (cups and lids) are counted in pieces**, at
  the counter and in storage. They cannot be stored by pack, measured in ml or g,
  or hold more than 1. Turning the comparison on checks the sizes already saved.
- **Everything is optional.** An item without sizes works as before. The app says
  which size is missing and never guesses one, for example that a pack holds the
  same as a full one.
- A counted item with no size counts as 1 each, so cups and lids need no setup.
- The API and the form use one shared list of rules (`itemSizeProblems`). The
  database has CHECK rules for the same limits.
- A caller that does not send sizes keeps the saved ones.
- Saving an item locks its row, then checks the sizes together. The second of two
  saves is checked against the first, and is refused in plain words if the two do
  not fit.

### Exact amounts

- Amounts are whole 240ths of a base unit. Every level (thirds, quarters and an
  eighth for "Low"), a quarter of a pack and a tenth of a unit are whole numbers.
- The largest exact amount is 37,529,996,894,754 base units. Past it the
  calculation gives no rounded number. That one item then has the reason
  `AMOUNT_TOO_LARGE`, and the rest of a list still loads.
- Halfway between two levels, or two pieces, the lower one is shown.

### Suggestion

- New stock goes to storage, in whole packs or pieces. Part of a pack goes to the
  counter as far as it fits in the open one.
- Sales and wastage come from the counter first. When it cannot cover them, whole
  packs leave storage. An entry does not say where the wasted stock was. The total
  is always right, but the split is off when a sealed pack was spoiled and the
  counter still had that much.
- A pack that is larger than the open one leaves its rest in storage, in quarters.
- "Looks right" keeps the exact amount behind the suggestion for the next start,
  plus the storage that staff counted. When the expected number is below zero,
  staff confirm "Empty", so the next start is zero. The record keeps the real
  number.

### Refill and buy

- Refill: the counter is below the target and storage has some. A how-full item
  needs a refill only when the open one is empty. Nobody tops up a half bag.
- Buy: counter and storage together are below the target, or storage is below the
  owner's limit.
- An item can need both: refill with what storage has, and buy the rest.

### When a size changes after a count

- **A past total never changes.** It is read with the sizes and the storage unit
  that are saved on its count line.
- **As a starting point, and against the target, a count is read with today's
  sizes.** A full one stays a full one and 3 packs stay 3 packs, so a new size
  does not make a gap.
- **The unit of the storage answer is the one it was counted in.** 100 pieces stay
  100 pieces after a switch to counting by pack.
- The exact amount of an accepted suggestion belongs to the old size. After a
  change of the full size, the start is the level that staff saw.
- When storage changes from pieces to packs, the next suggestion shows the quarter
  packs that fit. The few pieces left over are added to the counter, so the total
  stays exact.

## Consequences

- A count line must save its sizes and its storage unit before any screen shows
  amounts of earlier days.
- An older app version ignores the new columns, and items it saves stay valid.
