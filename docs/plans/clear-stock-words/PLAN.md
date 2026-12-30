# Plan: stock screens that explain themselves

Created: 30 Dec 2026 · Updated: 30 Dec 2026 · Verified against: `origin/master` at `e87c224e`

- **Product:** UCM Coffee Studio POS (personal project). Record stays in this folder and in the project's own GitHub repository.
- **Status:** built on 30 Dec 2026 in `feat/stock-helpers`, on the owner's word "execute the plan here". Not merged.
- **Reviewed:** Phases 1, 2 and 4, the texts by the UX reviewer and the tests by the QA engineer, 30 Dec. Both asked for changes, and all of them are in this version. Phase 3 was added after that, from two more points of the owner. The UX reviewer read it the same day and asked for nine changes; all are in this version and in the code. The points were estimated by the author of the plan.
- **Authoring mode:** default
- **Estimate:** 13 story points (3 + 3 + 3 + 2 = 11, rounded up to the next step of the scale)
- **Branch:** `feat/stock-helpers`, on `e87c224e`.

## Why

The owner, 30 Dec: "It is best to make sure the staff understands the POS side, they are the foundation that our process will work." He asks for labels, helpers and examples.

Staff said: "may mga hindi lang po kami maintindihan sa storage like yung unopenedstocks na merong negative and positive".

What they see today, in step 2 (Storage) of both counts, beside every syrup, sauce, powder and jam:

```text
Caramel Syrup    [      ] [−¼] [+¼]  unopened packs
```

1. "Unopened" means whole, but the only two buttons change it by a quarter. The label and the buttons disagree.
2. Nothing says what a quarter is, or that the open bottle does not belong here.
3. Most items are affected: they are counted by "how full", and without a pack name the page says "packs", never "bottles".

The owner does not understand "Sizes and storage" on the stock item page: what is free text, what the app calculates with, and why each field exists.

He added on 30 Dec: "The 'A number' you mentioned above are free texts" and "Maybe we can make the units dropdown of known but allow free text if not there". He is right: each number field is a plain text box. It takes letters, and it says so only after Save.

## Scope

In: words, help texts, examples, one help window, the quarter buttons of how-full items, and the number boxes and word lists of the stock item page.

Out: what is saved for the same answers, every calculation, the database, the API, the layout and the phone rules. Entering the owner's real sizes is separate work with its own questionnaire.

## Technology choices 🔍

No new technology. Uses the existing coffee-shop-pos-multi-agent-team stack.

## Facts to keep right

Checked in the code. The help texts must not say anything else.

| Field | Used in a calculation? | What it does |
| --- | --- | --- |
| Unit | Only when it is a measure | The word beside the number, such as "carton". The app does not multiply by it. But a measure such as "ml", "g" or "oz" changes how deliveries and wastage are read, so it must not be used here. Old deliveries and wastage without a pack are read in the unit the item has now. |
| Size (free text) | No | Shown beside the name, to tell two items apart. |
| Measured in | Yes | The unit of all amounts of the item and of its recipes: ml, g or pieces. |
| The open one, when full, holds | Yes | Turns "Half" into an amount. For counted items the same field is "One full carton holds", and it turns the number of cartons into an amount. |
| Pack name (free text) | No | The word staff see for a sealed one, such as "bottle". A name without a pack size is refused, and a pack size without a name too. |
| One sealed pack holds | Yes | Turns the storage count into an amount, for how-full items and for items stored by the pack. For items stored one by one it only sets how many packs to buy, and deliveries by the pack. |
| Count storage by | Yes | Only for counted items, and not for cups and lids that are compared with sales. Says what the number of staff means: single cartons, or whole cases. |
| Buy more when storage is below | Yes | A whole number, in the unit in which storage is counted. The item is on the Buy list when storage is **lower** than it. It looks at storage only. With 2: 1 and 1¾ are on the list, 2 is not. The item is also there when counter and storage together are below the target, or, while sizes are missing, when both are empty. |

Storage is saved in quarters (ADR 0030). This stays, so old counts such as 2¾ still show.

## Usage scenarios

- **Staff, evening.** Carlo counts Caramel Syrup. One bottle is open at the counter, two sealed ones are in storage, and one sealed bottle stands under the counter. At step 1 he chooses "Half". At step 2 he enters 3.
- **Staff, unsure.** Ana does not know what "sealed" covers. She taps "How to count", reads one example, closes it, and her numbers are still there.
- **Staff, part of a pack.** A refill bag in storage is half used. Omar enters 2.5.
- **Owner.** He opens Caramel Syrup, enters 750 ml for both sizes and "bottle". The page answers: "Half at the counter and 2 sealed bottles = 375 + 1,500 = 1,875 ml."

## Phase 1: Storage step for staff (3 points)

Files: `apps/web/src/inventory/count-steps.tsx` (`StorageControl`, `storageLabel`, `SavedPlaces`), `StaffInventoryPages.tsx` (text above the storage list, and "(unopened)" in the cleared message).

- [x] **"Sealed" replaces "unopened"** in every staff text. It is the word of the staff training video.
- [x] **How-full items have no −¼ and +¼ buttons.** Staff type a number. A part such as 2.5 is still accepted, and "Use 2¾" still works.
- [x] **Items stored by the pack keep the quarter buttons**, because a case can be partly empty. When the sizes are known and divide evenly, the row says "1 case = 12 cartons, ¼ = 3". For a case of 6 it says "1 case = 6 cartons". If the sizes do not divide, it says nothing.
- [x] **Counted items name their unit:** "pieces in storage", not only "in storage". Only the visible words change. The hidden label stays "Storage for {item}".
- [x] **Text above the list:** "Count what is in storage. If a row says "sealed", add sealed ones at the counter." The second sentence shows only when the count has how-full items, as today. This is shorter than today. It must name the rows: cups, straws and milk at the counter are already counted in step 1, so a general text would count them twice.
- [x] **The message for a wrong part:** "Storage: Caramel Syrup must be a whole number, or end in .25, .5 or .75." It replaces "quarter steps".
- [x] **A "How to count" button** beside that text, in both steps. It opens the app's `Dialog`, so the list never moves. Counts that are not saved stay.

The headings use the words that staff see on the row, not product groups. Leak Proof Lid, for example, is a lid but is counted by how full, in bundles.

Text of the window at step 2:

| Heading | Text |
| --- | --- |
| The row says "sealed" | Sealed means not opened yet. Count each bottle, bag or bundle, not the box it came in. 2 in storage and 1 at the counter: enter 3. |
| The open one at the counter | Do not count it here. You chose how full it is in step 1. |
| Another open one, in storage | This is not the one at the counter. Add 0.25, 0.5 or 0.75 for it. 2 sealed bags and a half bag, all in storage: enter 2.5. |
| The row says "pieces" | Count single pieces in storage, not packs. 2 packs of 50 and 8 single cups: enter 108. |
| Milk | Look at the word beside the box. It says "cartons": count single cartons, so 2 cases of 12 are 24. It says "cases": 2 full cases are 2. For a case that is not full, tap +¼ for each quarter: 2 full cases and 3 cartons from a case of 12 are 2.25. Leave out the cartons at the counter: you counted them in step 1. |
| Nothing left | Enter 0. An empty box means "not counted". |

The row "Another open one, in storage" is for rows that say "sealed" or name a pack. Items counted one by one take whole numbers only.

Text of the window at step 1:

| Heading | Text |
| --- | --- |
| The row has only the buttons Empty to Full | Look at the open one only. Choose how full it is. Count sealed ones in step 2. |
| No open one | Choose Empty, also when you have sealed ones. |
| The row says "at the counter" | Count every piece at the counter, also the ones in packs. Do not count the storage here. |
| Milk, when it asks about the open one | Count the full cartons at the counter. Then choose how full the open one is. None open: choose Empty. |
| Nothing left | Enter 0, or choose Empty. |

## Phase 2: Stock item page for the owner (3 points)

Files: `apps/web/src/inventory/ItemSizeFields.tsx`, `InventoryItemEditorPage.tsx`, `item-sizes.css`.

- [x] **Help under every field**, and "sealed" for "unopened":

| Field | Help |
| --- | --- |
| Unit | The word staff see beside the number. It replaces today's "Examples: pcs, ml, bottle, carton", which names a measure. For how-full items: Staff see this word under the item name. Beside the storage number they see the pack name. |
| Size | Shown beside the name, for example 16oz. The app does not calculate with it. |
| Count method: Quantity | Staff enter a number. For cups, straws and cartons. |
| Count method: Level | Staff choose how full the open one is. For syrups, sauces and powders. |
| Measured in | Used for recipes and totals. ml for liquids, g for powders and beans, pieces for cups and straws. |
| The open one, when full, holds (ml) | The label says it. If you pour it into your own container, measure what fits in that. Example: 750. For an item measured in pieces: How many pieces are in a full one. Example: 50 |
| Pack name | What you call a sealed one. Staff see this word when they count storage. Enter the size beside it too. For items stored one by one, the middle says: Used for deliveries and the Buy list. |
| One full carton holds (ml), counted items | The number on its label. Example: 1,000 |
| Ask how full the open one is | For milk. Staff count the full cartons, then say how full the open one is. (as today) |
| One sealed bottle holds (ml) | The number on its label. Often the same as the open one. |
| One sealed case holds (ml), counted items | All cartons together. Example: 12 cartons of 1,000 ml are 12,000. |
| Count storage by: Cartons | Staff enter single cartons. For 2 cases of 12 they enter 24. |
| Count storage by: Cases | Staff enter whole cases. For 2 cases they enter 2. If a case is not full, they can enter a part, such as 2.25 or 2.5. |
| Buy more when storage is below (bottles) | You may leave this empty. With 2, this item is on the Buy list when storage has less than 2. For how-full items also: Sealed ones at the counter count as storage. |

- [x] **One word for two things.** When the pack name and the unit of a counted item are the same word, the choices say "Single cartons" and "Whole sealed cartons", and a note asks for another word if a sealed one holds several.
- [x] **A worked example with the owner's own numbers**, under the fields, in the place of the note "Storage counts toward the target.". It changes while he types and is announced politely. While a size is missing, today's warning stays. While a number is wrong, the place says: "The example shows when the numbers are right."

| Item | Example |
| --- | --- |
| How full | Example: half at the counter and 2 sealed bottles = 375 ml + 1,500 ml = 1,875 ml. |
| Counted, storage by the pack | Example: 5 cartons at the counter and 2 cases = 5,000 ml + 24,000 ml = 29,000 ml. |
| Counted, storage by single ones | Example: 5 cartons at the counter and 24 in storage = 29 cartons. |
| The same, with the open one asked | Example: 5 full cartons and a half open one at the counter, and 24 in storage = 29.5 cartons. |
| By the pack, with the open one asked | Example: 5 full cartons and a half open one at the counter, and 2 cases = 5,500 ml + 24,000 ml = 29,500 ml. |
| Cups and lids | Example: 20 at the counter and 2 packs of 50 in storage. Staff enter 20, then 100. Without a pack size: 20 at the counter and 100 in storage. |

- [x] The note for how-full items says: "Staff count sealed bottles, in storage and at the counter. For a part they type 0.25, 0.5 or 0.75."
- [x] The words in the examples of the fields use the words of the item: its unit and its pack name. Without them: "one" and "pack".
- [x] The switch "Reconciled" says: "For cups and lids. The app compares the count with what was sold."

## Phase 3: Number boxes and word lists on the stock item page (3 points)

Files: `apps/web/src/inventory/ItemSizeFields.tsx`, `use-item-sizes.ts`, `InventoryItemEditorPage.tsx` (unit field, `ParFields` numbers), `item-sizes.css`. No change in the API or in `itemSizeProblems`. One text changed: "Choose a pack name, for example can."

**Number boxes.** These are: "The open one, when full, holds" (or "One full carton holds"), "One sealed bottle holds", "Buy more when storage is below", and the par quantity and thresholds.

- [x] **The box shows what the number is.** The unit stands inside the box at the right: "ml", "g", "pieces", "bottles". It is not part of the value. A screen reader hears it once, from the label. The par boxes are too narrow for a word, so it stands in the heading of the day: "Normal day (cartons)". It extends `ui/AmountInput.tsx`.
- [x] **A typed letter does not enter the box**, with the browser's own `beforeinput` event. Everything else enters and is checked: a paste, dictation, autofill, and signs such as "½". On the iPad the number keypad opens, as today.
- [x] **A point or a minus does enter, with the message at once.** It is not removed in silence, because 1.5 would become 15.
- [x] **One message for one mistake**, while typing, on leaving and after Save. Size fields and "Buy more": "Enter a whole number from 1 to 1,000,000." Par boxes: "Normal day par must be a whole number, 0 or more.", and the same for Low, Urgent and Peak day.
- [x] **A message stays until its own box is right.** A change in another box does not remove it. Rules between two boxes, such as Low above Par, are checked only at Save.
- [x] **All number boxes read a number in the same way:** "1000" and "1,000" are both 1000, also for par, Low and Urgent. A half-typed "1,00" and a space inside a number wait until he leaves the box.
- [x] **A message never costs a tap.** When he leaves a wrong box with a tap, the message comes after that tap.
- [x] **Pasted text stays as pasted** and gets the same message at once when it is not a whole number. "750 ml" is not changed to 750.
- [x] **The other mistakes** (0, or more than 1,000,000 in the size fields) show their message when he leaves the box, not only after Save. The message goes away when the number is right. Each field keeps its own limits: 0 is a correct par quantity.
- [x] Do not use `type="number"`: it accepts "e", changes with the mouse wheel, and gives an empty value for wrong text.

**Unit list.**

- [x] "Unit" is a normal list: pieces, bottle, bag, box, bundle, can, carton, container, cooler, jar, pack, sachet, tub. The last choice is "Another word…". It opens a text box under the list, "Your word for the unit", and puts the focus there.
- [x] What is saved stays the same plain word. "pieces" saves `pcs`, as today, and a new item starts with it.
- [x] A saved word that is in the list, in any case and in one or many ("Cartons", "pc"), is shown as that choice. It is **not** changed in the database until he chooses another one.
- [x] A saved word that is not in the list opens as "Another word…" with the word in the box. No live word is lost.
- [x] A measure (`MEASURE_WORD` in `packages/shared/src/item-sizes.ts`: ml, g, oz, kg, litre) shows a warning, not an error: "This is a measure, not a thing staff can count. Choose ml or g at "Measured in". Here, choose a word such as bottle, bag or container." The page still saves, so an item that has such a unit today can be edited. It shows after a short pause in typing, because "galon" starts with "g". With a measure as the unit, the size texts say "A full one holds" and "All of them together".
- [x] When a saved item gets another unit, not only another spelling, a note says: "Old deliveries and wastage of this item can show the new word too. Their numbers do not change." If the old or the new unit is a measure, that is not true, so a warning says instead: "Old deliveries and wastage can then be read as containers, not g: 500 g become 500 containers. Check them on the Deliveries page before you save." Neither stops the save.
- [x] The choice "Another word…" is remembered on its own. The text box stays open when he types "can" on the way to "canister". It gets the focus only after the choice, never when the page opens.
- [x] "Another word…" with an empty box is refused with today's message for an empty unit.

**Pack name list.** The same control, so the two fields work in one way: "No pack name", bag, bottle, box, bundle, can, carton, case, jar, pack, roll, sachet, sleeve, tub, and "Another word…". The limit of 30 letters stays. "No pack name" saves an empty name. "Another word…" with an empty box is refused: "Enter a word, or choose No pack name."

- [x] One small component for both lists. It uses the app's `Field` and a normal `select`, not `SearchSelect`: that one never accepts a text that is not an option, and about 15 choices need no search.

## Phase 4: Checks, documents and pull request (2 points)

- [x] Update the rows "Storage", "Unopened pack" and "Count storage by" in `docs/plans/stock-guide-and-owner-alerts/UI-SPEC.md`, and add an amendment to ADR 0030: how-full items have no quarter buttons, and saved quarters do not change.
- [x] Code review and screen review with approval before the pull request.
- [ ] Commit, push and open the pull request to `master`. The owner merges and releases.
- [ ] The staff training video needs new storage pictures after the merge.
- [ ] Clean-up, after the merge: the owner says yes before the branch and folder are removed.

## Design limits

From the work on the two count screens:

- With 16 items and no note open, each step is at most 1,468px high at 1180 × 734, in Words and in Pictures. Opening is at 1,446px today, so there are 22px left. That is why the help is a window and not a line under each item.
- Small text uses `var(--ui-small-text)`, not 13px. Tap targets are 44px or more.
- Fonts on GitHub are wider than on this Mac. Do not test exact text widths or one-line positions.
- `fix/phone-owner-pages` changes text sizes in `item-sizes.css` and is not merged yet. Whoever merges second takes `master` in.

## Test strategy 🧪

| What must be true | Test |
| --- | --- |
| No text says "unopened" or "quarter steps", also not the message after a cleared answer and the message about a newer count ("2¾ sealed"). Neither message has a test today | Unit |
| A how-full item has no quarter buttons in the opening count, the closing count and a correction. It accepts 2.5, refuses 2.3 and keeps what was typed | Unit |
| A saved 2¾ shows, and "Use 2¾" fills it | Unit |
| A filled how-full item loses "From last count" when staff type another number | Unit, replaces the button press at `StorageFill.test.tsx:408` |
| The pack hint: 12 cartons show ¼ = 3, 10 cartons show no quarter, 100 pieces show 25, missing sizes show nothing | Unit |
| Quarter steps, not below zero, and buttons off after 2.3 | Move `StaffInventoryPages.test.tsx:1279` and `:1597` to an item stored by the pack |
| "How to count" in both steps does not submit the count. Escape closes it, every number stays, and the focus returns to the button | Unit and browser |
| Each worked example is right for ml, g and pieces, with and without the open one, and for odd sizes: half of 355 and 2 × 355 are 887.5 ml. The warning shows while a size is missing | Unit |
| The help about the limit agrees with the Buy list: 2 is not on it, 1¾ and 1 are | Unit against `storageIsLow` |
| "The old limit is removed" still replaces the new help of the limit | Existing unit test |
| What the form saves is the same as before | Existing unit tests, only with new labels |
| A typed letter does not enter a number box. "1.5", "-5" and a pasted "750 ml" stay and show the message at once, and nothing is saved. "1,000" saves 1000 | Unit, and one browser test that types with the keyboard |
| 0 and 1,000,001 show the message after leaving a size field. 0 stays correct for a par quantity. The message goes away after the number is right | Unit |
| The unit inside the box follows "Measured in", the unit and the pack name, and is not read twice | Unit, by the name of the field |
| Every live word opens right and saves unchanged when only another field is edited: pcs, container, bundle, carton, cooler, g. Also "Cartons" and "btl" | Unit, one case for each word |
| "Another word…" shows the text box with the focus in it, saves the typed word, and is refused when it is empty. Changing back to a word of the list saves that word | Unit and browser |
| A measure shows the warning and still saves | Unit, for ml, g, oz and Litre |
| "No pack name" with a pack size, and a pack name without a size, are refused as today | Existing unit tests, with the new control |
| The heights stay within the limit | Existing `StockCount_WithSixteenItems_ShowsRemaining` and `StockCount_AfterFill_FitsTwoScreens`, unchanged |

Existing tests that must change, by reading (`e87c224e`):

- `StaffInventoryPages.test.tsx`: 916, 1215, 1274, 1279 to 1290, 1500, 1501, 1504, 1605, 1609, 1631. `SpareStockCount.test.tsx`: 199, 200. `StorageFill.test.tsx`: 188 (used by many tests), 408. `ItemSizeFields.test.tsx`: most labels from 92 to 186.
- `e2e/spare-stock.spec.ts`: 154, 155, 279 to 282, 289. `e2e/level-par-settings.spec.ts`: 744.
- For Phase 3, every place that types into the unit: `e2e/level-par-settings.spec.ts:280`, `e2e/inventory-management.spec.ts:230` and `:534`. Every place that types into "Pack name": `ItemSizeFields.test.tsx`, `InventoryPages.test.tsx`, `e2e/spare-stock.spec.ts`.
- `ui-consistency` and `staff-inventory-operations` must stay green without a change.

Look at the pages in light and dark at 1180 × 734 and 390 wide. By a person: staff read the window on the real iPad and say what they would enter for one syrup.

## Risks

| Risk | What we do |
| --- | --- |
| Staff miss the quarter buttons for a half-used bag | A part can be typed, and the window shows how |
| The help says something the app does not do | "Facts to keep right" and the test against the Buy list |
| The word he needs is not in the list | "Another word…" accepts any word. A new common word is one line in one list |
| Too much text on the owner's page | One short help line for each field, one example, nothing hidden behind an icon |

## Open questions for the owner

In which language is the "How to count" window: English, or Taglish like the training video? Until he answers, it is English. My advice is Taglish for this window only, because staff asked in Taglish. The words on the buttons and rows ("sealed", "storage", "counter", "Empty") stay English there too. The rest of the app stays English.

Should milk ask how full the open carton is? Today it does not, and nothing tells staff if the open carton counts. The questionnaire asks him this for milk.
