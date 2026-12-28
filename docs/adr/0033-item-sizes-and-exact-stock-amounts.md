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
  database has CHECK rules for the same limits. **The rule for cups and lids is
  only in the shared list**: no CHECK stops a direct database change that stores a
  cup by pack.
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
- A delivery that is not a whole number of quarter packs can show the open one
  lower than it is, because storage is kept in quarters. The total stays right.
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
- An item can need both: refill with what storage has, and buy the rest. So each
  list has its own amount and its own state. The state of the row is the worse of
  the two.
- To buy, amounts are rounded up to whole packs when the pack size is known, else
  to whole ones. The larger shortage, of the target or of the owner's limit, is
  rounded once, at the end.
- A refill is only what the counter needs, in whole ones when the pack divides
  into them: one carton and not a case. It is never more than storage has.
- The owner's low and urgent limits only rank an item that is already in a list.
  A how-full item to refill is always urgent: its open one is empty.
- **When the total cannot be worked out, the app says why and does not guess.**
  Reasons: no size, half counted, the open one was not asked for, or numbers that
  are too large. The state of the row then comes from the counter alone, as
  before.
- **Three answers need no size**, so an item that has run out is never missing from
  the lists. They need a target:
  - counter and storage empty: buy, urgent. Without a pack size there is no number.
  - counter empty, storage has some packs: refill, urgent. Nobody knows if the
    packs reach the target, so the reason stays and the page says "The app cannot
    tell yet if you must also buy more."
  - counter alone at or above the target: enough. Storage may be uncounted, unless
    the owner set a limit for it. A limit that cannot be checked is never "enough".
- A counted item with storage in single items needs no size at all. Counter,
  storage, target and limit are then all in cartons, and so is the amount to buy.
- Storage below the owner's limit needs no total either. That item is listed under
  Buy, with the text "Storage is below the owner's limit." `buyReason` says if the
  target or the limit put it there, because "not enough in the shop" is not true
  for the limit.
- An item without a target is not in Refill or Buy, unless the limit puts it there.
  Its state comes from the counter, so an empty how-full item is still marked
  urgent. A counted item is marked urgent when counter and storage are both 0.
- The owner's Buy list (`GET /inventory/buy-list`) is the same calculation, and also shows cups and lids that Restock hides (ADR 0035).
- The Buy list does not say to use storage first, because that can read as "do not
  buy yet". The Refill row says "Also on the Buy list."
- Restock uses the newest count of each item and shows its date, also after the
  day is closed. It uses the targets for the day type of the open day, or else of
  the last day. Cups and lids are different: see ADR 0035.

### What a count line saves

- The sizes at the time of the count, the unit storage was counted in, and whether
  the open one was asked for. The total of a saved count is always read with
  these.
- How full the open one is, beside the number of full ones.
- The exact amount of an accepted suggestion, together with the full size it was
  worked out with. The columns are there. Nothing writes them until suggestions
  are built.
- A correction uses today's sizes for the items it changes, and copies the saved
  ones for the others. A storage answer that is kept also keeps its unit.
- When the count method changed after the count, a correction ignores the earlier
  line of that item. A level and a number cannot be on one line.
- An item that is compared with sales is never saved as "asked for the open one",
  also when an older page sends it.
- Lines from before this change have none of it. They are read one by one, as
  before.
- A page from before the change does not name a unit. Its storage answers are
  single pieces.
- When the owner turns on "Ask how full the open one is" after a count, that count
  has no answer for it. Staff did nothing wrong, so the app says that the next
  count will ask. A count that asked and got no answer is half counted.

### Deliveries and wastage by pack

- The form turns packs into the exact amount in pieces, ml or g. The entry saves
  that amount and its unit. Without a unit, the amount is in the item's own unit,
  as before.
- A unit that is not the item's base unit is refused, so a page from before a
  change cannot save a wrong amount. A correction of the same item keeps the unit.
- One entry is at most 100,000,000 ml or g, or 1,000,000 of anything else. 84 cases
  of 12,000 ml are a normal delivery.
- An amount in ml or g is shown in the item's own unit when it divides: 24 cartons,
  not 24,000 ml. This uses today's size. The saved amount never changes, but after
  a size change the list can show another number than the text in its reason.
- An entry in ml or g is left out of the cup and lid comparison, when the item is
  compared with sales later. It is not a number of cups.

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

- Restock lists fewer items than before, and shows "Cannot tell yet" until storage
  is counted and the owner has entered the sizes that are needed.
- The daily report of an earlier day still compares its count with today's targets
  and sizes. Targets have no history.
- An older app version ignores the new columns, and items it saves stay valid.
