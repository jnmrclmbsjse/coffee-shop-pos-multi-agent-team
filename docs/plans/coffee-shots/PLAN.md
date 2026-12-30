# Plan: count extra and fewer coffee shots

Created: 30 Dec 2026 · Updated: 30 Dec 2026 · Verified against: `origin/master` at `f57c38d8`

- **Product:** UCM Coffee Studio POS (personal project). The record stays in this folder and in the project's own GitHub repository.
- **Status:** built in `feat/shot-count`, waits for the owner's merge. The owner chose this on 30 Dec 2026 from three options.
- **Authoring mode:** default
- **Estimate:** 8 story points (2 + 3 + 3)
- **Decision record:** `docs/adr/0039-coffee-shots.md`

## Why

The owner: "maybe we should monitor the extra shot or less shot as well when taking order, this way we can produce a data of these, then we can also have a more accurate recipe deduction."

Today staff can mark a drink "Stronger" or type a note. No report counts either, and the expected amount of beans ignores both. A small shortage that is left is fine for the owner: staff count the beans at closing.

## Scope

In:

1. Staff choose "1 less", "Normal", "1 extra" or "2 extra" shots for a coffee drink in the "Edit" window of the order. A normal order needs no extra tap.
2. The order line, both order histories and the owner's order page show it.
3. The expected amount of beans at closing takes it into account.
4. The Reports page shows it per drink and size, for the chosen dates (one day or more).
5. The owner enters once, on the stock item of the beans, how much one shot uses.

Out: a price for an extra shot, extras other than coffee, half shots, and a change of the recipe pages.

## Technology choices 🔍

No new technology. Uses the existing coffee-shop-pos-multi-agent-team stack.

## How it works

- **The amount:** a stock item that is measured in g or ml gets an optional field, "One coffee shot uses". The owner fills it in for the beans only. It works for two kinds of beans too.
- **Which drinks have the buttons:** a drink whose recipe of that business day uses an item with a shot amount. So the owner does not mark products one by one. The server decides it when the drink is added, and keeps it on the order line, as it does for the free upsize.
- **"Stronger":** the owner says that it means an extra shot. A drink with the buttons no longer offers it. Other drinks keep it.
- **For each one sold:** a line of 2 with "1 extra" uses 2 shots more. Staff add the drink again for a different one. A line with a shot change never merges with a plain line. A "buy one, take one" is sold as one, so the change counts once for its two drinks together. The window says which drinks it is for.
- **The sum:** number sold × (drinks handed over × recipe amount + change × the amount of one shot). The part between the brackets never goes below zero. An amount that is unknown stays unknown. A line that says "not used" changes nothing.
- **Two kinds of beans in one drink:** only the one that the drink uses most of takes the change. Else one shot would count twice.
- **A sale that is cancelled the same day** gives everything back, as it does today. In the report it counts as minus on the day of the cancellation.
- **Closed days** keep their saved figures. Orders from before this release have no shot change.
- The accepted limits are in ADR 0039.

## Usage scenarios

1. **One more shot.** Ben sells an iced latte. The customer asks for one more shot. Ben taps the line, taps "1 extra", then "Save line". The line reads "16oz · 1 extra shot".
2. **Nothing special.** Ben sells an americano. He taps nothing extra, and nothing about shots shows on the line.
3. **Two lattes, one stronger.** Ben taps Latte, chooses "1 extra", and taps Latte again. The second one is a line of its own, without a change.
4. **No coffee.** Ben opens a matcha latte. The window has no shots.
5. **The evening.** The closing count of the beans is compared with a number that includes the shots.
6. **The owner looks back.** Under Reports the owner chooses one day or a week, and sees per drink how many had fewer or extra shots, and the total.
7. **Before the setup.** No item has a shot amount. The order window looks as it does today, and the report has no shot part.

## Screens

**Edit window of the order line.** A first group in the left column, above Preferences:

```text
Coffee shots
( ) 1 less    (•) Normal
( ) 1 extra   ( ) 2 extra
For each of the 2 drinks. For only one: close this, set the quantity to 1,
choose the shots, then add the other drink again.
```

- Radio buttons in the same style as Discount (`order-choices`), two across on every screen, 48 px high.
- The last line is there only when the line is more than one drink. For "buy one, take one": "In total for the 2 drinks, not for each drink."
- "Stronger" stands last in Preferences, and is not there for a drink with these buttons. A line that already has it keeps it, so staff can take it off.
- The line shows "1 less shot", "1 extra shot" or "2 extra shots", before the preferences. With more than one drink it says "each", or "for both" for "buy one, take one". The histories show the same words. On the owner's order page the column is now "Shots and preferences".

**Stock item page**, in "Sizes and storage", only for an item in g or ml that is not a cup or lid:

```text
One coffee shot uses (g)
[ 4.5 ] g
For coffee beans only. Leave it empty for other items. Example: 18 g makes 4 shots,
so enter 4.5. Staff can then change the shots of drinks that have these beans in
their recipe.
```

**Reports page**, a panel after "Product sales". It is there from the moment that an item has a shot amount, so the owner sees where the figures will come:

```text
Coffee shots
How many were sold with fewer or extra shots, in the dates above. A minus under
"Extra shots in total" means fewer shots than in the recipes. A cancelled sale is
taken off on the day it was cancelled.

Product                1 less   1 extra   2 extra   Extra shots in total
Latte (Iced), 16oz          2         5         1                     +5
Total                       2         5         1                     +5
```

On a phone each drink is a card, and the total is the last card.

## Review of this plan

UX and QA read the first version on 30 Dec 2026. Taken over: "extra" in place of "more", words in place of "+1 shot", the text for more than one drink and for "buy one, take one", a panel that does not come and go, one kind of beans per change, and the limits in ADR 0039.

## Phases

| Phase | Work | Points |
| --- | --- | --- |
| 1 | Database, the shot amount of a stock item (API and page), ADR 0039 | 2 |
| 2 | Order line: save, show and void a shot change; the Edit window; the histories | 3 |
| 3 | The expected amount at closing, the report | 3 |

An older page with the new API works: it does not know the new fields and never sends them. A new page with an older API shows no shots. It sends the shot amount only when the owner changed it, and an older API refuses that one save.

## Test strategy 🧪

- **Shared (Vitest):** shot amount limits; the sum for 1 less, 1 extra, 2 extra, several drinks, "buy one, take one", a recipe smaller than one shot (stops at zero), an unknown amount, "not used", two kinds of beans, a void.
- **API with a real database:** the shot amount is saved, kept when it is not sent, and refused for pieces, cups and wrong numbers; the buttons follow the recipe of the business day (a recipe that starts tomorrow gives none today); a change is refused for a drink without coffee and outside the four choices; a plain drink does not merge into a changed line; a void turns it back; the figures of Close Day include it, and a day without shots gives the same figures as before; the report counts sales and voids inside the range only.
- **Web (Vitest):** the group shows only for a coffee drink, and "Stronger" only for the others; the choice is sent only when it changed; a second try after a lost answer; the words on the line and in the histories; the report panel with and without rows; the field on the stock item page and its error.
- **Browser (Playwright):** the owner enters 4.5 g, staff sell a drink with one extra shot, the owner sees it in the report. Edit window at 1180 × 734 and 360 wide: nothing is cut, and every choice is at least 44 px high. This one runs in Chrome's and in Safari's engine.
- **Full check:** `pnpm check`.

## Risks

| Risk | What we do |
| --- | --- |
| Staff forget to tap it | The beans look short, as they do today. The owner accepts this. |
| Staff type "stronger" in the note instead | "Stronger" is no choice any more, and the shots stand first in the window. |
| The owner enters a shot amount for syrup | The help says "coffee beans only". It is one field to empty again. |
| A closed day changes later | It cannot: Close Day saves its figures (ADR 0038). |

## Rollback

The new columns can stay: an older version ignores them. It leaves the changes out of the sum, and it can add a normal drink to a line that has one. So, before going back:

1. Finish or empty every parked order.
2. Empty the shot amount of the beans. Else the older version cannot change their unit to pieces, and keeps the number for a new unit.

## Cleanup

Remove the worktree and branch after the merge, with the owner's yes.
