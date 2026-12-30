# UI-SPEC: stock guide, GCash, expenses and the owner's dashboard

Created: 27 Dec 2026 · Updated: 27 Dec 2026 · Verified against: `origin/master` at `797955d`
Status: draft, for review with [PLAN.md](PLAN.md)

> Personas: staff, shift lead, owner (plain roles; the project has no recorded personas)

- **Design source:** interview with the owner on 27 Dec 2026, plus the screens that exist today. No mockup exists. The numbers in the drawings are samples.
- **Shared look:** buttons, fields, windows, dates and money follow the design contract of the "consistent screens" plan. This file adds no colour, size or font. Tokens come from `apps/web/src/styles.css`.
- **Theme:** light only, as the app is today.
- **Shell:** staff screens stay inside `StaffWorkspaceLayout` at `/pos/*`. Owner screens stay inside `AdminLayout`.

## Closing count and opening count (staff, iPad)

Routes `/pos/closing` and `/pos/opening`. Extends `app:inventory/StaffInventoryPages.tsx`.

```text
Closing count          [ 1. Counter ] [ 2. Storage ]        12 left  (Next)
---------------------------------------------------------------------------
CUPS                                                          count first
PET cup 16oz        At the counter [ 27 ]                         ✓ done

SAUCES                                         suggested, please check
Condensed milk      How full is the open one?
                    ○Empty ○Low ○¼ ○⅓ ○½ ○⅔ ●¾ ○Full   [ Looks right ]

---------------------------- step 2, storage ------------------------------
PET cup 16oz        [      ] pieces in storage   Last count      [ Use 100 ]
Condensed milk      [      ] sealed cans         Last count      [ Use 3 ]

---------------------------- after both answers ---------------------------
PET cup 16oz        127 counted · 129 expected · 2 pieces short
                    Why?  (Cracked) (Extra given) (Used by staff) (More…)
```

| Part | Contract |
| --- | --- |
| Two steps | Staff finish the counter, then walk to storage once. Both steps show the same items in the same order. They can switch at any time. |
| "12 left" | Always on screen. Next jumps to the first unfinished item. |
| Counter | Counted items: whole number. "How full" items: today's eight levels. Milk shows both: full cartons, then the open carton. |
| Storage | Counted items: pieces, with their unit, such as "pieces in storage". Items stored by the pack: buttons for a quarter, and "1 case = 12 cartons, ¼ = 3" when it is known. For "how full" items the row says "sealed bottles" and covers sealed ones kept anywhere. Those have no quarter buttons, but a part such as 2.5 can be typed. |
| How to count | A button beside the text above the list, in both steps. It opens a window, so the list never moves and no answer is lost. Each heading in it is what staff see on the row. |
| Empty is not zero | An empty box means "not counted". The box starts empty beside "Last count: 3". "Still 3" fills it with one tap. |
| Suggested level | Filled in with "suggested, please check". Done only after **Looks right** or a change. It confirms the level only, never the storage. No "accept all". |
| Count-first item | No suggestion. The expected number appears only after both answers. |
| Changing a count after seeing the expected number | Allowed. The first value is kept, and the owner can see it. |
| Gap words | A size people can picture first: "About ⅓ bottle short (110 ml)", "2 pieces short". |
| May be too high | Shown beside every ingredient suggestion while a sold drink has no ingredient list. No reasons are asked then. |
| Reason | Asked when the gap reaches the item's limit. One tap, and only reasons that fit "short" or "over". "Other" needs a few words. |
| Half counted | One answer of two. It shows no gap and is listed before submitting. |
| Submitting | Always allowed. A window lists "3 not counted, 1 half counted, 2 gaps without a reason". The owner sees the same words. |
| Opening count | Boxes start empty. "Fill from last closing" stays for ingredients, and each filled row still needs "Looks right". Cups and lids are never filled. |
| Correcting a count | Starts with every value of the count being corrected. |
| Interrupted count | Kept on the iPad for the same business day: "Continue your count from 9:40 PM". Removed after a save. |
| A sale during the count | The expected number is worked out again when the count is saved. If it moved, the saved gap uses the new number. |

**States.** Loading: today's skeleton. No open day: today's message. Failed load: message and Try again. Failed save: everything typed stays, with "Not saved. Your count is still here." Saved: today's read-only view, with total, expected, gap and reason. No suggestion: the row says why, for example "Enter how much a full bottle holds" or "Starts after the first count with storage".

**Keyboard and touch.** Targets at least 44px. Level and reason choices are radio groups: arrow keys move, Space selects. The gap line is announced politely. "Short" and "over" are always written, never only a colour.

### Reasons offered

- **Short:** Cracked or damaged · Spilled or remade · Extra given to a customer · Used by staff · Order changed after payment · Earlier count was wrong · I do not know · Other.
- **Over:** New stock was not recorded · Drink not made or cancelled · Earlier count was wrong · I do not know · Other.

"Refilled from storage" is not a reason, because a refill does not change the total.

## Level pictures (staff and owner)

```text
Staff, "Pictures" on                              View: [ Words | Pictures ]
 |   |  |   |  |   |  |   |  |   |  |###|  |###|  |###|
 |   |  |   |  |   |  |   |  |###|  |###|  |###|  |###|
 |   |  |___|  |###|  |###|  |###|  |###|  |###|  |###|
 Empty   Low     ¼      ⅓      ½      ⅔      ¾     Full

Owner, always both:   [drawing] Three-quarters
```

| Part | Contract |
| --- | --- |
| Drawing | One upright container, drawn in code with existing colour tokens. The fill is the true share: 0, ⅛ (Low), ¼, ⅓, ½, ⅔, ¾, 1. Quarter marks on the side make ⅓ and ¼, or ⅔ and ¾, easy to tell apart. |
| Switch | At the top of the opening and closing counts. Starts on Words. Changes every row at once and never clears an answer. |
| Remembered | In that browser, like the hidden menu today. If the browser refuses, the switch still works until the page closes. |
| Choosing | The same radio group in both views. Chosen: border and tick, never only a colour. Target at least 44px wide. The eight choices wrap to two rows of four when they do not fit. |
| Suggested level | Marked the same way in both views. |
| Owner | Drawing beside the words in the item list, target choices and daily inventory report. No switch. Items counted by number show no drawing. |
| Screen reader | Reads the level name once. The drawing is hidden from it. |

## Stock item settings (owner)

Route `/inventory/items/:id/edit`. Extends `app:inventory/InventoryItemEditorPage.tsx`.

| Field | Shown for | Help text |
| --- | --- | --- |
| Unit | every item | A list of words, with "Another word…" for a word that is not in it. A measure such as ml gets a warning. |
| Measured in | every item | What to use for liquids, powders and cups |
| A full one holds | how-full items, milk | "How much does a full bottle hold? Example: 360 ml" |
| Sealed pack: name, and how much one holds | every item | The name is a list like Unit, with "No pack name". "The number on its label." |
| Count storage by | counted items, not cups and lids | What staff enter for 2 cases of 12: 24 cartons, or 2 cases |
| Ask how full the open one is | counted items | Off for cups, lids and straws. On for milk. |
| Show the suggestion before counting | every item | On for ingredients. Off for cups and lids. |
| Ask for a reason above | every item | Cups and lids: any difference. Others: a quarter of a full one. |
| Buy more when storage is below | every item | May be empty. With 2, it is on the Buy list when storage has less than 2. |

Number boxes show their unit and take whole numbers only. A typed letter does not go in. Any other wrong text stays, with a message at once or on leaving the box, until it is right. Under the fields is one worked example with the owner's own sizes.

When a size is missing, the page shows "No suggestion yet. Enter how much a full bottle holds and how much one can holds.".

## Recipe (owner)

A "Recipe" section on `/catalog/products/:id/edit`. Extends `app:catalog/ProductEditorPage.tsx`.

```text
Recipe                                              Used from 28 Dec 2026
                        Regular      Large
Full cream milk         [150] ml     [200] ml       Remove
Condensed milk          [ 35] ml     [ 45] ml       Remove
Boba straw              [  1] pc     [  1] pc       Remove
[ Add ingredient ]  [ Copy from another drink ]              [ Save recipe ]
Cup and lid come from the size settings above.
```

- Amount: above zero, up to one decimal. Each amount is a number, "Not used in this size", or "Amount missing". The owner can tick ingredients first and measure later. The unit comes from the stock item and cannot be typed.
- Saving starts a new version for the whole of the next business day, or today when no day is open and none was closed today. The page shows that date and says "Earlier days keep the old recipe".
- The two save buttons read "Save product" and "Save recipe".
- An item without a size cannot be added. Its row says "Enter its size first", with a link.
- The product list gains two filters with counts: "No ingredient list" and "Amount missing".
- States: loading, no recipe yet ("Staff get no suggestion for this drink's ingredients"), saved, not saved.
- Leaving with unsaved changes asks first.

## Restock (staff) and Buy list (owner)

- `/pos/restock` splits into **Refill the counter** (storage has some) and **Buy** (storage cannot cover it).
- Each row: name, at the counter, in storage, target, and "counted today" or "estimated, last counted 25 Dec".
- The owner sees the same Buy list on the Dashboard, five rows at most, then "See all". It also works after the day is closed.

## Gaps report (owner)

`/reports/daily-inventory` gains a table: item, expected, counted, gap, reason, counted by. "Staff changed this after seeing the expected number" shows on the row. So does "Suggestion accepted unchanged for 7 closings". "Not counted" is its own state, never zero.

## Journal (owner)

`/journal`. Extends `app:journal/BulkAddPanel.tsx`.

```text
☑ Select all        3 of 4 selected              Total to move  ₱1,798.00
--------------------------------------------------------------------------
☑ 26 Dec 2026   Online ₱636.00 − GCash sent ₱54.00          [ ₱ 582.00 ]
☑ 25 Dec 2026   Online ₱729.00                              [ ₱ 729.00 ]
☑ 24 Dec 2026   Online ₱487.00                              [ ₱ 487.00 ]
☐ 23 Dec 2026   Online ₱350.00                              [ ₱ 350.00 ]
--------------------------------------------------------------------------
3 days selected     Total to move  ₱1,798.00   [ Save selected deposits ]
```

- Both totals are the same number and follow every tick and every key.
- A ticked row with a wrong amount: both totals show "Fix 1 amount to see the total". A day is never left out silently.
- Changing ledger empties the list and both totals at once.
- Swaps of zero are not shown. A ₱0.00 suggestion stays ticked, as today, so the day can be marked recorded.
- A day when more GCash went out than came in suggests ₱0.00 and says "₱200.00 more GCash was sent than came in from sales and customers." While that day is ticked, both totals add "Does not include ₱200.00 that went out on 24 Dec. Record a withdrawal for it." Nothing is recorded automatically.
- "Suggestion settings" on a ledger without a rule offers "Suggest from online sales". Rent and Chair keep their settings.
- Only the top total is announced to screen readers, so it is not read twice.

## Cash and Expenses (staff)

`/pos/cash`. Extends `app:trading-day/CashAndExpensesPage.tsx`.

```text
What happened?   [ Expense ] [ GCash swap ] [ Add cash to drawer ] [ Take cash from drawer ]

Expense:     (Ice) (Helper pay) (Yakult) (Water) (Transport)
             (Supplies) (Utilities) (Rent) (Salary) (Other)
Helper pay:  (Opening or closing) (Both)              Amount [ ₱      ]

GCash swap:  What did the customer give us?   (Cash)   (GCash)
```

- Nothing is chosen when the page opens. Today it starts on "Cash in".
- "Cash in" and "Cash out" get the new names on this page, in the entries, in the cash summary and in corrections. With GCash, people use "cash in" for something else. Try the words with one staff member first.

| Part | Contract |
| --- | --- |
| Expense | One tap chooses the category. Ready amounts fill the amount, and staff can change it. Description is optional, except for "Other". |
| Rent | An ordinary expense button. It has no link to the Journal. |
| Salary | Asks "Who took it?" with the staff list. It cannot be saved without a name. After saving: "Saved. The owner confirms it in Compensation." |
| GCash swap | **Cash**: "Customer gave cash, we sent GCash. The drawer goes up." **GCash**: "Customer sent GCash, we gave cash. The drawer goes down." One amount. Note optional. |
| After saving | "Saved. ₱500.00 added to the drawer. ₱500.00 GCash sent to the customer." |
| Correcting an entry | The same choices as a new entry, category and swap direction included. A correction never loses them. |
| Two things on one trip | After saving, "Add another" keeps the category buttons open. Water and transport become two entries. |
| No open day, closed day, failed save | As today. A repeated tap never saves twice. |

The owner edits categories, their order and ready amounts in a window opened from `/reports/expenses`. A used category can be hidden, never deleted.

## Salary taken from the drawer (owner)

A part of the Compensation page, beside the person's pay for the period.

```text
Taken from the drawer                                    not confirmed yet
27 Dec 2026   ₱500.00   recorded by Maya        [ Confirm ]  [ Not salary ]
```

- Confirm asks once: "Count ₱500.00 as already paid to Maya? Her pay for this period goes down by ₱500.00."
- After Confirm, the entry shows as an Advance in the list of pay changes, with "From the drawer, 27 Dec".
- "The drawer entry changed to ₱400.00 after you confirmed ₱500.00" shows when a confirmed entry is corrected. Nothing changes by itself.
- The part is not drawn when there is nothing to confirm.

## Dashboard (owner)

`/dashboard`. A new "Needs your attention" section sits above today's sales summary. Most serious first.

```text
Needs your attention
Cash           26 Dec: ₱120.00 short                                     Open day
               Last 7 days: ₱205.00 short, ₱120.00 over
Cups and lids  PET cup 16oz: 4 short on 26 Dec                           Open gaps
Buy            Chocolate powder, Condensed milk, and 3 more              Buy list
Payday         5 Jan, in 3 days                                          Compensation
Salary         Not recorded for 24 Dec and 25 Dec                        Record pay
Journal        Rent: 3 days not recorded                                 Record deposits
```

- Each row shows "Checking…" while it loads. "Nothing needs your attention" appears only after all six have loaded and are clear.
- Rows with nothing to report disappear.
- A row that cannot load says "Could not check the Journal. Try again". It never disappears and never looks clear.
- Cash and cup rows name the direction in words. A day without a count says "26 Dec: cups were not counted".
- Each row is one link of at least 44px that opens the right page on the right day.
- On a phone, the words wrap and the link goes under them.

## Lists that remember the search (owner)

`/catalog/products`, `/inventory`, `/staff`, `/reports`. Follows `app:pages/OrderHistoryPage.tsx`.

- Search, filters, sorting and tab live in the page address. Back, Cancel, the link at the top and Save return to the same list and the same place in it.
- When a filter is active, a "Clear filters" button shows beside it, so a short list is never a surprise.
- An unknown value in the address is ignored, and the list shows normally.

## Documented defaults

The owner has not seen these yet. They are proposals.

- Allowed difference: none for cups and lids, a quarter of a full one for the rest.
- "Low" counts as one eighth, and is drawn that way.
- Levels start on words. Every item uses the same container drawing.
- An item not counted for 3 closed days is marked "Needs a count".
- Payday reminder: from 3 days before the 5th and the 20th. The link opens the half month that is paid.
- Journal alert: 2 or more closed days not recorded.
- Closing time: measure one real closing first, then agree a limit with the owner.

## Checks on the running app

- Capture closing count (suggested, count first, gap, failed save), recipe, both GCash totals, expense buttons and the dashboard (busy, clear, one failed row). iPad 1180 × 734 for staff, 1440 × 900 and 390 × 844 for the owner.
- measure: every new button and choice min-height = 44px
- assert-colour: gap text rest color = the existing danger text token, with contrast 4.5:1 or more
- Each screen's task keeps before and after pictures beside this file.
