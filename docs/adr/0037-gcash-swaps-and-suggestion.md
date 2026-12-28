# ADR 0037: GCash swaps and the suggestion from online sales

- **Status:** Proposed
- **Date:** 2026-12-28
- **Extends:** ADR 0018 (the Journal), ADR 0023 (saving once per request) and
  ADR 0032 (expense categories).
- **Extends:** ADR 0015, for the correction of a swap.

## Context

A customer gives cash and gets GCash, or sends GCash and gets cash. Staff wrote
this as "Cash in" or "Cash out" with free text. The drawer was right, but nothing
could tell a swap from coins for change. The owner then worked out by hand how
much GCash to move: online sales, corrected by the swaps of that day.

## Decision

### A swap is a cash movement with a purpose

`cash_movements` gets `purpose`: `ORDINARY` (the default), `GCASH_SENT` or
`GCASH_RECEIVED`.

| What the customer gives | Kind | Purpose | The drawer | Our GCash |
|---|---|---|---|---|
| Cash | `CASH_IN` | `GCASH_SENT` | up | down |
| GCash | `CASH_OUT` | `GCASH_RECEIVED` | down | up |

- The kind still decides the drawer, so expected cash, closing and reports need no
  new rule. A swap is never a sale and never an expense.
- One check in the database allows only these pairs. An expense is always
  `ORDINARY`. The server gives `400`, `GCASH_PURPOSE_NOT_ALLOWED`.
- A swap needs no words. Another cash movement still does.
- The other choice was two new kinds. Every total that adds up `CASH_IN` and
  `CASH_OUT` would then need a change, and a missed one gives a wrong drawer.

### A correction keeps the purpose

- A page that knows purposes sends one. It can also correct the direction, or say
  that the entry was no swap.
- A page from before this release sends none. The swap then keeps its purpose. If
  that page also turns the direction round, the server cannot know what was meant:
  `400`, `GCASH_PURPOSE_REQUIRED`, with words that ask staff to reload.
- The purpose is part of the check for "the same request again" of ADR 0023.

### The suggestion

For a closed day:

    online sales + GCash received − GCash sent

- It is never below zero. What is missing is given as `shortfallCents`, and the
  page says so. The page never records a withdrawal by itself.
- `JournalSuggestionKind.ONLINE_SALES` is the third rule. It has no rate, so no
  history of rates: it applies to every closed day without a deposit.
- It is calculated on every read and never stored, as in ADR 0018. A saved deposit
  does not change when a sale, a swap or the setting changes. One deposit for each
  ledger and day stays a rule of the database.
- The Journal gets the three amounts from one method of Reporting,
  `getClosedDailyGcash`. It reads no table of another part.
- Only an administrator switches it, with
  `PUT /journal/ledgers/:id/suggestion`. Rent and Chair keep their own rule: `400`,
  `LEDGER_HAS_ITS_OWN_RULE`. The request sets one value, so sending it twice is
  safe and it has no client id.

### The total to move

- The page adds up the ticked amounts, in cents, with the same rules as Save.
- A wrong amount replaces the total. A total that leaves out a day without a word
  is worse than no total.
- Ticks and amounts belong to one ledger. The page can still hold the days of the
  last ledger while new ones load. They count as not loaded.
- After a save without an answer, the page says that it could not confirm it, and
  loads the list again. A saved day is no longer in the list.

## Release order

1. Release the API, then the website. An older API refuses the new field, so the
   website cannot go first. The migration only adds. No ledger uses the rule yet.
2. The owner then turns it on for the Gcash ledger.

An older API stops with an error when it reads a ledger with `ONLINE_SALES`,
because its database client does not know the word. So before the API goes back to
an older version, set each such ledger to "Type every amount". Swaps are safe for
an older API: it sees cash in and cash out, and the drawer stays right.

An older website shows the suggested amount without its explanation, and its
settings window does not fit such a ledger. A reload solves both.

## Consequences

- A mistake in a swap gives a wrong suggestion. Staff correct the swap while the day
  is open. After that, the owner types over the suggested amount.
- A withdrawal for a day with a shortfall is work for the owner.
