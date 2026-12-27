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
  as storage is counted.
- **Everything is optional.** An item without sizes works as before. The app says
  which size is missing and never guesses one, for example that a pack holds the
  same as a full one.
- A counted item with no size counts as 1 each, so cups and lids need no setup.
- The API and the form use one shared list of rules (`itemSizeProblems`). The
  database has CHECK rules for the same limits.
- A caller that does not send sizes keeps the saved ones.

### Exact amounts

- Amounts are whole 240ths of a base unit. Every level (thirds, quarters and an
  eighth for "Low"), a quarter of a pack and a tenth of a unit are whole numbers.
- The largest exact amount is 37,529,996,894,754 base units. Past it the
  calculation stops with an error and gives no rounded number.
- Halfway between two levels, the lower one is shown.

### Suggestion, refill and buy

- Storage stays as last counted while the counter covers the sales. Otherwise
  whole packs leave storage. When more than one how-full item would be open,
  packs go into storage.
- "Looks right" carries the exact amount behind the suggestion forward, plus the
  storage that staff counted. When the expected number is below zero, staff
  confirm "Empty", so the next start is zero. The record keeps the real number.
- Refill: the counter is below the target and storage has some. Buy: counter and
  storage together are below the target, or storage is below the owner's limit.
  An item can need both.

## Consequences

- Changing a size changes how a later count is read. Saved counts must keep the
  sizes that they used before any screen shows amounts of earlier days.
- An older app version ignores the new columns, and items it saves stay valid.
