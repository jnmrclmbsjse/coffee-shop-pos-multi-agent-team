# ADR 0036: Drink recipes

- **Status:** Proposed
- **Date:** 2026-12-28
- **Replaces:** the "no recipe" limit in ADR 0001 and ADR 0006 §5, and the
  "cups and lids only" limit on servings in ADR 0010.
- **Extends:** ADR 0030 (the stock guide) and ADR 0033 (exact amounts).

## Context

The stock guide needs to know what each sold drink used. The owner measures the
drinks one by one, so a recipe is often incomplete. Recipes also change, and a
change must not alter the figures of earlier days.

There is still no live stock balance. Selling a drink writes nothing to stock.
What it used is worked out when the guide needs it.

## Decision

### What is stored

- A **save** is one press of "Save recipe": the drink, its number (1, 2, 3), the
  business date it starts on, and who saved it.
- Each save has one **version** for every active size of the drink, with its
  **lines**. A line is an amount, "not used", or "amount missing".
- Saves are only added. Nothing edits or deletes one. The one exception: a size
  that was never sold can be removed from a product, and its versions go with it.
- An amount is for one drink, above zero, with one decimal at most. It is stored
  in whole 240ths of a unit, as in ADR 0033, together with the unit it was entered
  in. Database CHECK rules enforce this.
- A size with no version, or with no lines, has **no ingredient list**.

### Which recipe a day uses

- A sale uses the newest save that starts on or before the **business date** of
  its day. The time on the clock does not matter, so a sale at 00:20 still belongs
  to the evening before.
- A new save starts on the day after the newest business day that was ever opened,
  and never before today. So it is always used for whole days. The server decides
  the date when it saves, and the page shows it.
- A business day that was opened with a wrong date far ahead moves this start too.
  When the start is more than 2 days away, the page warns and names the date.
- Two saves can start on the same date. The one with the higher number is used.

### What a recipe refuses

- **Cups and lids:** an item that is compared with sales, or that is the cup or lid
  of any drink size. When an item becomes one after the save, the calculation
  leaves it out. Nothing is subtracted twice.
- **An item with a missing size**, by the rule of the stock guide (`missingSizes`).
  A counted item without sizes counts single pieces, so a straw needs no setup.
- **An amount in another unit than the item has now.** 35 g is not 35 ml. When the
  unit changes after the save, the amount counts as missing until it is entered
  again. The page keeps the unit of each amount, and never relabels one.

### Saving

- A save carries the client's id, so a retry returns the first save.
- A save names the number it was based on. The drink is locked while saving. When
  another save came first, nothing is saved and the answer is 409
  `RECIPE_CHANGED`. No version is lost silently.
- A save must hold every active size, once. Otherwise the answer is 409
  `SIZES_CHANGED`.
- Only administrators can read or save recipes.

### For the guide

- `ingredientsUsed` in `packages/shared` gives the ingredients of one sold line,
  or `NO_INGREDIENT_LIST`. Each ingredient has an exact amount, or the reason why it
  is not known: `AMOUNT_MISSING` or `UNIT_CHANGED`. One unknown amount does not hide
  the others.
- **The guide must save the figures of each day.** The unit of an item, its
  sizes and whether it is a cup or lid have no history. After a unit change, an
  earlier day that is worked out again gives `UNIT_CHANGED`. AC7 (a change leaves
  earlier days alone) holds for the recipe itself now. It is complete only when
  the guide saves each day's figures and reads those.
- Servings multiply the amount: a "buy one, take one" sale uses two drinks.

## Consequences

- An active product that uses no stock item, such as a pastry, stays in "No
  ingredient list". The guide must not run for all drinks before that is settled.
- A size that is switched off keeps its last recipe. It is not in the list of
  recipes to complete. After it is switched on again, an ingredient that the drink
  got in the meantime is missing for this size. One that was removed in the
  meantime does not come back in the other sizes. One that was added and removed
  again is not missing. One function, `completeLines`, decides this for the page,
  the list and the guide. It looks only at the newest save of the drink; for the
  guide, at the newest save that was valid on that day.
- That newest save can belong to a size that is off now. So whoever calls
  `completeLines` or `ingredientsUsed` gives the versions of all sizes of the
  drink, active or not. The page and the list still show active sizes only.
- An older version of the app ignores the new tables. It still works, except that
  it cannot delete a stock item that a recipe names.
