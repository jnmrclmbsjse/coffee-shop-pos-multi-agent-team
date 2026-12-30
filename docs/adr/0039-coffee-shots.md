# ADR 0039: Extra and fewer coffee shots

- **Status:** Proposed
- **Date:** 2026-12-30
- **Extends:** ADR 0036 (recipes) and ADR 0038 (the guide for ingredients).

## Context

A recipe says how much coffee a drink uses. Some customers ask for one shot more
or one less. Until now staff could only choose "Stronger" or type a note. No report
counted either, and the expected amount of beans did not include them.

The owner wants to see how often it happens, and a better expected amount. A small
gap that is left is fine: staff count the beans at closing.

## Decision

### What is stored

- A stock item can have a **shot amount**: what one coffee shot uses, from 0.1 to
  100, with one decimal at most. It is stored in whole 240ths, as in ADR 0033. Only
  an item in g or ml can have one, and a cup or lid never gives a drink the choice. When its unit changes and
  no new amount is sent, the amount is cleared: 4.5 g is not 4.5 ml.
- An order line has `takes_shots` and `shot_change`, from −1 to 2. Zero is the
  normal recipe. Database CHECK rules keep both the amount and the change right.

### Which drinks have the choice

- A drink has it when its recipe of the open business day uses an item with a shot
  amount. So the owner fills in one number for the beans, and marks no drinks.
- A size that misses an ingredient of a newer recipe gets it as "amount missing"
  (ADR 0036). Such a size has the choice too, but its beans stay unknown.
- The server decides it when the drink is added, and keeps the answer on the line,
  as it does for the free upsize. A change on a line without it is refused. An order
  that was open before the setup gets the choice when the same drink is added again.
- Until a recipe and a shot amount are there, nothing changes on the POS.

### How a change counts

- It counts **for each one sold**. A line of 2 lattes with "1 extra" uses 2 shots
  more, and reads "1 extra shot each". For another choice for one of them, staff add
  the drink again. A normal drink never joins a line that has a change.
- A "buy one, take one" is sold as one, and hands over two drinks. The change counts
  once for the two together. The line reads "1 extra shot for both".
- Used = number sold × (drinks handed over × recipe amount + change × shot amount),
  and the part between the brackets never goes below zero.
- Two kinds of coffee in one drink: only the one with the larger amount in the recipe
  takes the change. Otherwise one extra shot would count twice.
- An amount that is missing stays missing, and "not used" stays not used.
- The price does not change. There is no charge for an extra shot in the app.
- "Stronger" means an extra shot in this shop. So a drink that has the choice no
  longer offers "Stronger", and staff have one way to say it. Other drinks keep it. A
  line that had it before keeps it, until staff take it off.

### The report

- Reports has a panel "Coffee shots": for each size of a drink, how many were sold
  with 1 less, 1 extra and 2 extra, and the extra shots in total. It follows the
  chosen dates.
- A cancelled sale counts as minus on the day of the cancellation, as it does in
  Product sales.
- The panel is there when an item has a shot amount, or when the dates have a change.

## Accepted limits

- **The shot amount has no history.** A new amount changes the expected amount of days
  that are not closed yet, or that are opened again. Saved figures stay (ADR 0038).
- **A sale of an earlier day that is cancelled later** does not change the saved
  figures of that day. The guide never reads the cancellation itself. It leaves a sale out only
  when it was cancelled by the end of that day.
- **An older version of the app** that runs again after this one ignores the change.
  It can add a normal drink to a line that has one. A sale that it cancels gets a
  cancellation without shots, and the report then still counts the shots of the sale.
  It cannot change the unit of beans with a shot amount to pieces. The plan has the
  steps to go back.
- **Staff can forget it.** Then the closing count shows less than expected, as today.

## Alternatives

- **Read "Stronger" as one extra shot.** No new choice, but there is no word for one
  less or for two extra, and old orders with it would change their meaning.
- **A size or product for each number of shots.** Every report could count it, but the
  menu would have four times as many sizes.
- **Only the closing count.** It shows how much is missing, never why.
