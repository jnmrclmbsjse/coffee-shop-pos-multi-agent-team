# ADR 0025: A voided order gives its cash tip back

- **Status:** Accepted by the owner on 2026-12-28
- **Date:** 2026-12-28
- **Extends:** ADR 0004 §3 (tips) and ADR 0005 §2 (a void is a correcting sale).
- **Supersedes:** the line "Cash tips are not refunded" in the 2026-12-27
  amendment of ADR 0006 §2.

## Context

A void returned the payment and any change still owed, but left the cash tip in
the drawer. The customer of a cancelled order expects all of the money back.

## Decision

- The correcting `Sale` of a void stores the cash tip with a minus sign, as it
  already does for the payments. Tips stay a plain sum per day, so expected cash,
  the closing record, the reports and the CSV need no rule of their own.
- The tip leaves the drawer of the day the void is recorded on. On a later day
  that is the open day, as for the payment. Its `Cash tips` figure can then be
  below zero. The day the order was paid on does not change.
- The cash to hand back is the cash payment, the cash tip, and any change still
  owed. `calculateVoidCashBack` in `packages/shared` is the one place that adds
  them up.
- Amended 2026-12-29: the void stores the change that was still owed at that
  moment in `change_returned_cents`. The order cannot tell this afterwards,
  because the void settles the change too. The API returns the parts and their
  sum as `cashBack` with the void, with a repeat of the same request, and in both
  order histories. A void from before this has null there. If change was owed on
  its order, `cashBack` has no sum.
- Order history returns `tipReturnedCents`: null for an order that is not void,
  otherwise the tip that went back with the void.
- A tip is recorded in cash only (ADR 0004). Such a tip is returned in cash also
  when the order itself was paid online. An online tip still has no record here,
  so this change does not touch it.
- Voids from before this change keep what they stored. Their tip stays in that
  day's figures, and `tipReturnedCents` is 0.

## Consequences

- No past figure changes.
- The screen must tell the cashier to hand back the tip. Release it together with
  the API: from that moment the API expects the tip to have left the drawer.
- Before the void, the screen says what the void will give back. Another till can
  hand over the change in the meantime, so only the `cashBack` of the answer is an
  amount to hand back.

## Revisit triggers

- Tips are shared out during the day: a void then has to say who returns the
  tip.
- Online tips are recorded: decide how each kind is returned.
