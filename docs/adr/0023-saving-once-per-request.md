# ADR 0023: Saving once per request

- **Status:** Proposed
- **Date:** 2026-12-28
- **Extends:** ADR 0001 (replayable sale writes), ADR 0008 §6 (order creation),
  ADR 0015 §5 (cash movements), ADR 0018 (the Journal) and ADR 0014
  (compensation adjustments).

## Context

A browser that gets no reply cannot know whether its save arrived, so it has to
be able to send the save again. Orders, payments, voids, cash movements and stock
entries already carry an ID made by the browser. Order items, journal entries and
pay records did not.

Those records differ from stock and cash. A new item can join an equal line, so
it has no row of its own. Journal and pay records can be edited and deleted, so
the stored row may no longer match the request that made it.

## Decision

### Where the ID is kept

- **A record that never changes keeps the ID on its own row.** Stock entries and
  cash movements work this way. A repeat is compared with the row.
- **Every other save is remembered in `client_requests`:** the ID, the kind of
  save, a hash of its content and the record it made. The row is written in the
  same transaction as the save, so both exist or neither does. Its primary key
  makes two requests at the same moment wait for each other.

`saveOnce` decides both cases, so all of them answer alike.

### What the server answers

| The request | The answer |
|---|---|
| New ID | Saves, as usual |
| Same ID, same content | The record as it is now. Nothing is added, also after the day closed or the order was paid |
| Same ID, other content, or used for another kind of save | `409`, `reason: ALREADY_SAVED_DIFFERENTLY` |
| Same ID, but the record was deleted since | `409`, `reason: SAVED_ENTRY_REMOVED`. It is not made again |
| No ID | Saves, as before this change |

A save that was refused does not use up its ID.

### Names

- Journal and pay saves take `clientGeneratedId`, like stock and cash. A bulk
  catch-up takes one ID for the whole batch.
- Order items take `requestId`, because `clientGeneratedId` already names the
  order there. It applies to the first item, a further item, and one step up or
  down.
- **The first item has a `requestId` of its own.** The order ID is used again
  after the last item is removed (ADR 0008 §6), so it cannot tell a repeat from a
  new start. When an order has started and another tap tries to start it, the
  answer is `409`: the page then opens the order and adds the item to it.
- Changes that set a value, such as a quantity typed in the editor, need no ID.
  Sending them twice gives the same result.

### The ID is optional

A till can stay open across a release, and its page sends no ID. It keeps
working as before, without the protection. A cash movement always needed its ID,
and still does.

## Consequences

- One small row is kept per saved item, journal entry and pay record. Nothing
  removes them yet. They hold a hash, not amounts or names.
- Changing what a kind of save hashes makes a retry that crosses that release a
  `409` instead of a repeat. It is never saved twice.
- A new save that adds a record must take an ID and use one of the two ways
  above.
- The website sends the new fields only after the API that knows them is live,
  because the API refuses fields it does not know.
