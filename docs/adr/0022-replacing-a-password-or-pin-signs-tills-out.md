# ADR 0022: Replacing a password or PIN signs tills out

- **Status:** Accepted
- **Date:** 2026-12-28
- **Replaces:** ADR 0016 §7.
- **Extends:** ADR 0007 (active cashier), ADR 0011 (session termination) and
  ADR 0016 (replacing a password or PIN).

## Context

ADR 0016 §7 kept open sessions alive after a password or PIN was replaced,
because ending them needed a database read on every request. The guard now does
that read (ADR 0011 amendment), so that reason is gone. The owner decided on
28 December 2026 that a replaced password or PIN signs the person out.

## Decision

### Sessions

- The token carries a short mark of the account's stored credentials: the start
  of a SHA-256 over the salted hashes. The known-browser cookie already uses it
  (ADR 0016 amendment, §8). It holds no hash and cannot check a guess.
- The guard compares it with the account on every request. When it differs, the
  answer is a 401 with `reason: CREDENTIALS_CHANGED`, and the sign-in page says
  why the person was signed out.
- This covers the Staff page and the administrator reset command. A first PIN
  counts as a change. Every session of that account ends, and no other: the
  administrator who made the change stays signed in, unless it is their own
  account.
- A token from before this change has no mark. It ends when the account was
  changed after the token was issued, so the release signs out only people whose
  password or PIN was replaced after they signed in.
- Going back to the old version makes ended sessions valid again until they
  expire. It also makes an ended cashier selection count again, until someone
  chooses or clears the cashier.

### Active cashier

- A selection stores a mark of the PIN the person had then
  (`CashierSelection.pinMark`). When the PIN is replaced or first set, the till
  has no active cashier until the person enters the new PIN. The till itself
  stays signed in, and the selection log is not rewritten (ADR 0016 §6).
- A new password alone does not end a selection.
- An older selection has no mark. It stands until the account changes.
- A till signed in with another account is not told about the change. It reads
  the active cashier again when a new order or a void is saved without a cashier
  although it shows a name, and when its page becomes visible again. There is no
  polling. The first order after the change can therefore have no cashier.

## Consequences

- Orders are saved item by item, so an order on a till that is signed out stays
  in the parked orders. The action that got the 401 is not saved, nor is text
  that was not saved yet.
- An order started after a cashier's PIN was replaced has no cashier until
  someone is chosen.
- The rule for tokens without a mark can be removed eight hours after the
  release. The rule for selections without one has to stay.
- Logging out still does not revoke a copied token (ADR 0011 §2).
