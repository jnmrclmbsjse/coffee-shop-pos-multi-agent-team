# A stock guide for staff, and clear alerts for the owner

> Authoring mode: `interview`

Created: 27 Dec 2026 · Updated: 28 Dec 2026 · Verified against: `origin/master` at `8f2bba9`
Status: in progress. On 28 Dec 2026 the owner asked for the plan to be built, one pull request for each part. The owner merges and releases.

**This repository is public.** Shop figures stay in a private file on the owner's computer, `shop-records.private.md`, which git ignores. Never paste them into an issue, a pull request or this file.

## Overview

**The problem**

- Staff find a full stock count hard, and the owner cannot tell a wrong count from a real loss.
- The system says "below par" while spare bags sit in storage, because spare stock is only typed in notes.
- GCash deposits are typed by hand every day, with no link to the online sales.
- Most expenses have no category, so the expense report cannot say where the money goes.
- Searching a list, opening an item and going back clears the search.
- The owner finds short cash, missing pay records and skipped Journal days only by looking for them.

**What changes**

- The system works out what should be left from the day's sales. Staff check it, correct it and give a reason for a large gap.
- Stock at the counter and stock in storage are counted in their own boxes. A refill no longer looks like a mistake.
- The Journal suggests the GCash amount and shows the total to move.
- Staff record an expense by tapping a button.
- The Dashboard starts with what needs the owner's attention.
- Lists keep their search and filters when the owner goes back.
- Stock levels can show as a drawn container, so staff match the picture to the real bottle.

**Who it is for:** staff and shift leads on the shop iPad; the owner on a computer or phone.

### Stories

| As a | I want to | So that | Where |
| --- | --- | --- | --- |
| staff member | start from a suggested closing stock | I check items instead of guessing | [Staff check a suggested count](#staff-check-a-suggested-count) |
| staff member | count the counter and the storage separately | a refill is not a mistake | [Storage has its own box](#storage-has-its-own-box) |
| owner | see every large gap with its reason | I know what to ask about | [Cups are counted first, with reasons](#cups-are-counted-first-with-reasons) |
| owner | see what to buy | nothing runs out | [Spare stock counts toward the target](#spare-stock-counts-toward-the-target) |
| owner | see the total before I move money | I transfer the right amount once | [Bulk add shows the total to move](#bulk-add-shows-the-total-to-move) |
| owner | get the GCash amount from online sales | I stop typing it | [The Journal suggests GCash](#the-journal-suggests-gcash-from-online-sales) |
| owner | go back to the same search after an edit | I can edit several items in a row | [Lists remember the search](#lists-remember-the-search) |
| staff member | choose a level from a picture of a container | I match what I see | [Levels show a picture](#levels-show-a-picture) |
| staff member | record an expense with one tap and an amount | every entry is spelled the same | [Expenses use ready-made buttons](#expenses-use-ready-made-buttons) |
| owner | open one page and see what needs me | I miss nothing | [The Dashboard shows money and missed days](#the-dashboard-shows-money-and-missed-days) |

## What the real records say

The live records were read on 27 Dec 2026, with the owner's permission and without changing anything. The figures are in the private file. They show:

- Staff do count, almost every day. The problem is how correct the counts are.
- Staff already type spare stock in the notes, for cups as well as ingredients, often as part packs.
- Refills and deliveries are almost never recorded, so today's cup check cannot be trusted.
- A few kinds of expense cover most entries, with many spellings. GCash swaps already happen.

## Usage scenarios

### Closing with a suggested count

- **Kind** (`kind`): `change`
- **Title** (`title`): Closing with a suggested count
- **Persona** (`persona`): `{ role: "staff" }`
- **Situation** (`situation`): Closing time. Two Spanish Lattes were sold from a full bottle of condensed milk.
- **Today** (`today`):
  1. Staff look at the bottle and choose a level.
  2. Staff type "3 cans" in a note.
- **What goes wrong** (`whatGoesWrong`): Nobody knows if the level fits the sales. The spare cans are not counted.
- **After** (`after`):
  1. The screen shows three-quarters, suggested from the sales.
  2. Staff look at the bottle and tap "Looks right", or choose another level.
  3. In storage, staff count the cans and tap "Still 3" or type a number.
  4. If the total is far off, staff tap a reason.
- **Why it is better** (`whyBetter`): New staff have a guide, and the owner sees the gap and its reason.

### Refilling in the middle of the day

- **Kind** (`kind`): `change`
- **Title** (`title`): Refilling in the middle of the day
- **Persona** (`persona`): `{ role: "staff" }`
- **Situation** (`situation`): The counter starts with 10 cups and storage has 100. Staff sell 25 and bring 50 to the counter.
- **Today** (`today`):
  1. Staff refill and forget to record it.
  2. The counter ends with 35, more than it started with.
- **What goes wrong** (`whatGoesWrong`): The cup check says 50 cups too many.
- **After** (`after`):
  1. Staff refill and record nothing.
  2. At closing they count 35 at the counter and 50 in storage. The total is 85.
  3. The system expected 110 − 25 = 85. There is no gap.
- **Why it is better** (`whyBetter`): Only new stock and damaged stock need an entry.

### Moving the day's GCash

- **Kind** (`kind`): `change`
- **Title** (`title`): Moving the day's GCash
- **Persona** (`persona`): `{ role: "owner" }`
- **Situation** (`situation`): Three closed days are not recorded.
- **Today** (`today`):
  1. The owner looks up each day's online sales and types it.
  2. The owner adds the amounts by hand.
- **What goes wrong** (`whatGoesWrong`): It is slow, and a wrong sum means a wrong transfer.
- **After** (`after`):
  1. Each day shows its online sales, plus GCash that customers swapped for cash, less GCash the shop sent.
  2. The total to move shows at the top and the bottom.
  3. The owner saves the ticked days.
- **Why it is better** (`whyBetter`): No typing and no adding.

## Context

- Today only cups and lids are compared with sales, for one day, and only when an opening count exists.
- The first design ruled out working out ingredients from recipes. The owner now asks for it, so a new decision record must replace that rule. A live stock ledger stays ruled out: the guide is worked out when it is needed, never kept as a running balance.
- The opening count covers critical items only. Most ingredients are counted only at closing.

## Related and conflicting work ✅

Checked on 27 Dec 2026: this repository's open issues, pull requests, plans and the other sessions on this computer.

- **Consistent screens plan** (in progress in another worktree): **overlap** on Closing, Opening, Cash and Expenses, Journal and Dashboard. Its phase "Stock counts are quick to complete" and this plan's new count screen must be designed once. Its limit of two screens for 16 items must be set again, because storage adds a second step.
  - Update, 27 Dec 2026, 23:34: the owner asked that session to build its plan now (pull request 518). It changes the look first. This plan's screens are built on its shared parts in `apps/web/src/ui/` once they are on `master`. Its compact count rows come first, and the storage step and level pictures extend them. That session agreed at 23:35. It makes each count row and the level choice one component each, with the level names in one place. This plan leaves `BulkAddPanel.tsx` alone until its Journal pull request is merged. Work that can start before then: the server side of "Stock counts save correctly", once agreed with the audit session. Tell it before opening a branch that touches a page on its list.
- **Project audit of 27 Dec 2026** (session "Project audit and fixes"): **overlap**. Seven of its findings block this plan: a count can save twice, a correction blanks the other items, a half-entered count is lost, cups not marked critical get no comparison, changing how an item is counted breaks old counts, the Journal can save one ledger's amounts into another, and only the newest version of the app can be released. Agree who fixes them before starting. Its nightly backup work (pull request 515) must be live before old expenses are changed.
- Issue 286, par settings by count method (open, code merged), and issue 324, daily inventory review (open): **overlap**. This plan extends both.
- Issue 467, Journal (open, code merged): **overlap**. GCash adds a third kind of suggestion.

## Decisions made in the interview

| Question | The owner's answer |
| --- | --- |
| Which count starts the next day? | The staff count. The gap and reason are kept. |
| One number or two? | Counter and storage, for every item that has storage, cups included. |
| Do staff see the suggestion first? | Ingredients: yes. Cups and lids: count first, then compare. |
| Is every online payment GCash? | Yes. |
| What is GCash in and out? | A customer swaps cash and GCash with the shop. No fee. |
| Which helper amounts are usual? | Two fixed amounts, one for opening or closing and one for both. They are in the private file. |
| How do levels look? | Staff can switch between words and a picture, and the browser remembers. The owner's screens show both side by side. |
| Do recipes exist? | Not yet. The owner writes them with the [recipe guide](RECIPE-GUIDE.md). |

## Decisions needed

None open. The owner answered both on 28 Dec 2026:

| Question | The owner's answer | What it means |
| --- | --- | --- |
| What happens when staff take salary from the drawer? | Link it to the pay record. | Compensation shows, for example, "₱500 taken from the drawer on 27 Dec" beside that person's pay for the period. The owner taps Confirm, and it counts as already paid. Without Confirm, nothing changes. |
| Is the daily "rent" expense the same money as a Journal deposit? | No, it is different money. | Staff get a Rent button. It is an ordinary expense. Nothing links it to the Chair ledger. |

## Goals / Non-goals

### Goals

- [ ] Staff check a suggestion for every item that has a size and recipes.
- [ ] Refills never create a gap.
- [ ] Every gap above the allowed difference has a reason or shows "no reason given".
- [ ] Spare stock counts toward the target.
- [ ] The GCash suggestion equals online sales plus received less sent, for every closed day, and never less than zero.
- [ ] New expenses always have a category.
- [ ] The owner sees all six alerts on one page.

### Non-goals

- A live stock balance during the day, or stopping a sale when stock is low.
- Ingredient cost, profit per drink, suppliers and purchase orders.
- Recipes for "sweeter", "less ice" and similar requests.
- Expenses paid from GCash, bank transfers, or any connection to the GCash app.
- Blocking the closing of a day because of a stock gap.
- Phone or email notifications. Alerts live on the Dashboard.
- A second branch.

## Technology choices 🔍

No new technology. Uses the existing coffee-shop-pos-v2 stack.

## Dependencies introduced ✅

- New packages: none
- New external services: none
- New environment variables: none

## Architecture

Three decision records are written before the code they govern. Earlier records are marked "Proposed", but the code follows them, so each change names what it replaces:

- **Stock guide and recipes.** Replaces the "no recipe" boundary in ADR 0001 and ADR 0006 §5, today's cup and lid formula, and the packaging-only limit on servings in ADR 0010.
- **GCash suggestion and swaps.** Extends ADR 0018 with a third suggestion kind. The Journal still reads only through Reporting, which gains one method for GCash.
- **Expense categories.** Amends ADR 0015: a category label may be added to a closed day's entry. Amount, words, date and person still never change. One shared rule decides which entry counts after a correction.

### How the guide is worked out

Amounts are kept as whole 240ths of a base unit (piece, ml or g). A third of a bottle and a quarter of a pack are then exact, so nothing is rounded and no decimals are stored.

```text
on hand   = full units at the counter × size
          + how full the open one is × size
          + unopened packs × pack size

expected  = starting point
          + new stock − wastage since then
          − Σ (drinks sold since then × servings × recipe amount)

gap       = on hand now − expected
```

**The starting point**

- It is the item's newest full count, both boxes answered. For most ingredients that is last night's closing. For critical items it is this morning's opening.
- **"Looks right" carries the exact expected amount forward. A changed level starts again from the level staff chose.** Without this rule, 60 g used from a full 1,000 g bag would still look "full" and disappear every night.
- "Since then" uses the time the count was saved, compared with the time each sale was completed and each delivery was recorded. A sale after the closing count belongs to the next day.
- A correction keeps the time of the count it corrects.
- An old count without storage is never a starting point. The first full count gives no gap.
- A skipped or half-counted item continues from its last full count, marked "estimated".

**Showing it and asking for a reason**

- Storage stays at the last count while the open container can cover the sales. Otherwise packs are taken from storage. The nearest level is shown.
- The gap uses the total, so a different split between counter and storage is never a gap.
- A reason is asked for any difference in cups and lids, and for a gap of a quarter of a full one or more elsewhere. The owner can change this for each item.
- Below zero is shown as "Empty". The record keeps the real number.

**Checked example.** A full 360 ml bottle and 2 drinks at 35 ml: 290 ml is left, 81% full, shown as three-quarters. Staff choose half, 180 ml. The gap is 110 ml, 31% of a bottle, so a reason is asked. Tomorrow starts from half. For milk, 10 cartons less 2 × 150 ml is 9,700 ml: 9 full cartons and one two-thirds full.

**When information is missing**

- No size: no suggestion for that item.
- A recipe names an ingredient without an amount: no suggestion for that ingredient only.
- A sold drink has no ingredient list: every ingredient suggestion says "may be too high", and no reasons are asked. So the owner first ticks the ingredients of every drink, then adds the amounts.
- Cancelled sales are left out, as today. A later cancellation never changes a saved gap or a starting point.

### What is stored

| Part | Change |
| --- | --- |
| Stock item | Base unit, size of a full one, pack name and size, storage counted by piece or pack, whether the open one is measured, whether the suggestion shows first, limit for a reason, optional "buy when below" |
| Recipe | One version per drink size with a start date, and its lines. Each line has an amount, "not used", or "amount missing". Old days keep the old recipe. |
| Count | A request id, so a retry saves once. The cut-off time, which a correction inherits. |
| Count line | Storage amount, the open level in its own new column, sizes used, total, expected amount, first value typed, "looks right" or changed, a reason and optional words |
| Delivery and wastage | Entered as pieces or packs, the amount in base units, a request id, and a link to the entry it corrects. Old rows stay as they are. They are older than any starting point, so no total uses them. |
| Cash movement | A category link, and a purpose: ordinary, GCash sent, GCash received. A correction keeps both. |
| Expense category | Name, order, ready amounts, whether it needs a staff name, hidden or not |
| Journal ledger | A third suggestion kind, "online sales" |

- Cups and lids keep their setting on the drink size. Recipes refuse them, so nothing is subtracted twice.
- One calculation serves the count screen, the closing screen, the gaps report and the Buy list. Closed days keep the figures saved at the time.
- **GCash swaps** are ordinary drawer entries with a purpose, so the cash formula does not change.
- **Suggested GCash** is online sales + received − sent, for closed days, and at least ₱0. When more went out than came in, the screen says so and the owner records a withdrawal. Nothing is recorded automatically, so nothing can be recorded twice.
- **Dashboard alerts** come from a small part of the server that only reads, and that no other part depends on. Each alert loads by itself.
- Access does not change: staff count and record cash. Only the owner sees recipes, gaps, Journal, pay and alerts. The expected number for cups is not sent to the iPad before both boxes are filled.

## Phased delivery

Sizes are story points: relative effort, not time. Value runs from 0 to 15.

| Release | Phase | Points | Value | Criteria | Waits for |
| --- | --- | --- | --- | --- | --- |
| **1. Counts you can trust** (21) | Bulk add shows the total to move | 2 | 2 | AC9 | the new look of the Journal |
| | Lists remember the search | 3 | 4 | AC16 | the new look of each list |
| | Levels show a picture | 3 | 4 | AC17 | the new look of the counts |
| | Stock counts save correctly | 8 | 4 | AC8 | agreement with the audit session |
| | Storage has its own box | 5 | 8 | AC1 | counts save correctly |
| **2. What to buy, and what was missed** (24) | Spare stock counts toward the target | 8 | 9 | AC3 | storage box |
| | The owner records and sees deliveries (added 28 Dec, size proposed) | 8 | to be scored | AC18 | corrections merged, the new look of the admin pages |
| | The Dashboard shows money and missed days | 5 | 8 | AC14, AC15 | nothing |
| | The Dashboard shows cup gaps and what to buy | 3 | 9 | AC14 | spare stock |
| **3. The stock guide** (24) | Cups are counted first, with reasons | 5 | 7 | AC4, AC5 | storage box |
| | Each drink has a recipe | 5 | 5 | AC7 | item sizes |
| | Recipes are quick to complete | 3 | 3 | AC6 | recipes |
| | The guide runs quietly beside the real count | 8 | 7 | AC4, AC6 | recipe lists for every drink |
| | Staff check a suggested count | 3 | 7 | AC2 | the owner accepts the quiet run |
| **4. GCash and expenses** (19) | The Journal suggests GCash from online sales | 3 | 4 | AC10 | bulk add total |
| | Staff record GCash swaps | 5 | 4 | AC10, AC11 | GCash suggestion |
| | Expenses use ready-made buttons | 5 | 5 | AC12 | nothing |
| | The owner edits the expense buttons | 3 | 2 | AC12 | expense buttons |
| | Old expenses get a category | 3 | 2 | AC13 | expense buttons, live backups |
| **Later** | Drawer salary reaches the pay record | 5 | 4 | AC19 | expense buttons |
| **Finish** | Records are complete and temporary files are gone | 1 | 0 | none | releases 1 to 4 |

The sized phases add up to 94 points, sized 100. Each release is useful even if the next never starts. AC15 also applies to every phase that adds an owner screen.

### Progress

| Phase | Pull request | Released | Test evidence |
| --- | --- | --- | --- |
| Tests on the real migrations | [525](https://github.com/jnmrclmbsjse/coffee-shop-pos-multi-agent-team/pull/525) | no | full check passes, no difference between migrations and schema |
| Stock counts save correctly, part 1: save once | [523](https://github.com/jnmrclmbsjse/coffee-shop-pos-multi-agent-team/pull/523) | no | full check and 105 browser tests pass |
| Stock counts save correctly, part 2: corrections and unfinished counts | [524](https://github.com/jnmrclmbsjse/coffee-shop-pos-multi-agent-team/pull/524), after 523 | no | full check and 107 browser tests pass |
| Storage has its own box | being built on `feat/storage-box`, on top of 524 | no | |
| The Dashboard shows money and missed days | being built on `feat/dashboard-alerts` | no | |

A pull request that starts from another one is merged after it, with "Create a merge commit". Its page then shows only its own changes.

No GitHub issues are created for these phases, because an issue in this repository can start an automated agent.

### Bulk add shows the total to move

- [ ] Put this plan in the repository without shop figures.
- [ ] **Status board:** keep the progress table above current, in each phase's pull request. It replaces a published board, because this project stays out of shared work tools.
- [ ] Clear the list when the ledger changes.
- [ ] The same total at the top and the bottom.

### Lists remember the search

Products, Inventory, Staff and Reports forget the search, filters and sorting when the owner leaves the page. Order History already keeps them in the page address, so the others copy it.

- [ ] Products and Inventory first, then Staff and Reports. The Inventory tab is kept too.
- [ ] Browser Back, Cancel, the link at the top of the page, and Save all return to the same search, filters, sorting and place in the list.
- [ ] After a save, the list shows the new values. An item that no longer fits the filter leaves the list.
- [ ] Typing in the search never fills the Back history. One Back leaves the list.
- [ ] A menu link opens the page with no filters, as today.

### Levels show a picture

The eight levels are plain words today, and three files each keep their own list of them.

- [ ] One shared list of level names and one shared drawing, used on every screen that shows a level.
- [ ] Staff counts, opening and closing: a "Words / Pictures" switch. It starts on words. The browser remembers the choice for everyone who uses that iPad.
- [ ] In pictures, each choice keeps its short name under the drawing. The saved count is the same in both views.
- [ ] Owner screens show the drawing and the words side by side, with no switch: item list, item targets and the daily inventory report.
- [ ] One clear container for every item. A different shape for each item (bag, carton, jar) is left out for now.

### Stock counts save correctly

- [ ] First, in its own small pull request: CI builds the test database from the real migrations, and fails when the database address is missing.
- [ ] Confirm that an earlier version of the app can be released again.
- [ ] A repeated tap or retry saves one count, and one delivery or wastage entry.
- [ ] Correcting a count keeps every other item. The original time stays on the first count, and nothing reads it yet. The storage step reads it from there.
- [ ] A half-finished count stays on the iPad.
- [ ] A delivery or wastage entry can be corrected without deleting it.
- [ ] Every cup and lid that is compared appears at opening.
- [ ] How an item is counted cannot change once it has counts. After the item editor is redesigned, disable the choice there and test its message.

### Storage has its own box

- [ ] Write the stock guide decision record.
- [ ] Two steps, counter then storage, on both counts.
- [ ] The cup and lid check uses the total and the cut-off time, in the same release as the box. Without that, refills would still look like gaps.

### Spare stock counts toward the target

- [ ] Item sizes and packs, with the owner's real numbers. Milk also asks how full the open carton is.
- [ ] Deliveries and wastage by piece or pack.
- [ ] The target compares with the total. Restock splits into "Refill the counter" and "Buy", also after the day is closed.
- [ ] Old notes stay as they are. They are not turned into numbers.

### The owner records and sees deliveries

Requested by the owner on 28 Dec 2026. Staff should not stop serving to count boxes of cups and lids. The delivery form on the POS stays, and an owner can record the same delivery from the admin side. The API already accepts it from an administrator; the screen is missing.

Entries are also hard to find today (checked in the code on 28 Dec). The POS list shows the open day only, and an administrator cannot open the POS. The Daily Inventory report shows one total for each cup and lid. A delivery of any other item is saved, but no screen shows it after the day closes.

- [ ] An admin page to record and fix deliveries of the open business day, from the supplier's receipt.
- [ ] By pack: "4 packs of 50" shows 200 before it is saved. Nobody counts pieces.
- [ ] The POS and the admin page show the same list, with who recorded each entry.
- [ ] A warning before saving when that item already has a delivery on that day. It is the most likely mistake when two people can record.
- [ ] Only for the open day, as on the POS. Closing a day stores its cup and lid figures.
- [ ] A history of deliveries and wastage for every item and past day: date, item, amount, reason, who recorded it, and corrections. It filters by date, item and type.

Scenario: a supplier brings 4 packs of cups at 10:40. Maya puts them in storage and keeps serving. The owner records 4 packs from the receipt at noon. At closing, the expected number of cups includes 200.

AC18: the owner finds a delivery of any item after its day is closed. An owner's delivery changes the expected cups in the same way as one from the POS, and the same delivery recorded twice shows a warning first.

Tests: the amount per pack, the warning, one entry after a retry, refused when no day is open, the POS list showing the owner's entry, and a milk delivery found in the history after the day closes.

**Working rule for deliveries** (for the staff guide):

1. Record a delivery on the day that it arrives, once, before Close Day.
2. Do not include new boxes in the opening count when they are recorded as a delivery on that day. They would count twice.
3. The closing count is everything in the shop, delivered boxes included.
4. A delivery that arrives after the closing count waits, unopened, for the next day. Record it after that day's opening count, and leave it out of that count.

### The Dashboard shows money and missed days

- [ ] Cash short and over: the last closed day and the last 7 days.
- [ ] Payday from 3 days before the 5th and the 20th. The link opens the half month that is paid: the 16th to the end of last month, or the 1st to the 15th.
- [ ] Closed days in the past 15 days with no salary recorded. Where a schedule exists, the names of scheduled people without a record.
- [ ] Journal ledgers with 2 or more closed days not recorded.

### The Dashboard shows cup gaps and what to buy

- [ ] Cups and lids gaps, and the first five items to buy.

### Cups are counted first, with reasons

- [ ] The expected number after both answers, reasons for "short" and "over", and the list of skipped items.
- [ ] The gaps table on the daily inventory report.

### Each drink has a recipe

- [ ] The Recipe section, with start dates.

### Recipes are quick to complete

- [ ] Copy from another drink, and filters for "No list" and "Amount missing".
- [ ] The owner ticks the ingredients of every drink, then enters amounts for the 10 best sellers with the [guide](RECIPE-GUIDE.md).

### The guide runs quietly beside the real count

- [ ] The calculation for ingredients.
- [ ] For 7 business days, only the owner sees expected against counted. Staff see no change.
- [ ] The owner corrects recipes and limits, then says yes or no to showing staff.

### Staff check a suggested count

- [ ] Time one real closing before this change, and agree a limit with the owner.
- [ ] The suggested level and "Looks right".
- [ ] Try it at one closing with a staff member before release.

### The Journal suggests GCash from online sales

- [ ] Write the GCash decision record.
- [ ] Release the version that understands the new setting first. The owner turns it on for the Gcash ledger afterwards. Saved deposits do not change.

### Staff record GCash swaps

- [ ] The swap entry, its confirmation and its correction.
- [ ] New names for "Cash in" and "Cash out", tried with one staff member.

### Expenses use ready-made buttons

- [ ] Write the expense category decision record.
- [ ] Buttons: Ice, Helper pay, Yakult, Water, Transport, Supplies, Utilities, Rent, Salary, Other. Salary asks for the person's name. Ready amounts are entered in the app, not in the code.
- [ ] "Add another" for two things on one trip.

### The owner edits the expense buttons

- [ ] Add, rename, order and hide buttons, and set ready amounts.

### Old expenses get a category

- [ ] A fresh backup, and a practice run on a copy.
- [ ] A private list of every old wording and its proposed category, for the owner to approve. It holds staff names, so it never enters git. Mixed entries, such as water with transport, get one category the owner chooses, because a closed day's amount cannot be split.
- [ ] A script the owner starts, separate from any release, adds the category link. It never edits the amount, the words, the date or the person. It covers corrected entries and the entries that already have a typed category.
- [ ] Reports use the link when there is one, and the typed category otherwise.
- [ ] Proof: the same number of entries and the same total for every day, before and after.

### Drawer salary reaches the pay record

- [ ] A salary taken from the drawer names one staff member.
- [ ] Compensation lists the entries that are not confirmed, beside that person's pay for the period: amount, date and who recorded it.
- [ ] Confirm adds an Advance for the same amount and date, with a link to the drawer entry. The existing pay calculation and the payslip then subtract it. Pressing twice adds one Advance.
- [ ] Without Confirm, pay does not change. "Not salary" removes the entry from the list, and changes nothing else.
- [ ] When a confirmed drawer entry is corrected later, the page says so and shows both amounts. The owner decides. The Advance never changes by itself.
- [ ] Only the owner sees and confirms. Staff see their own drawer entry, never pay.
- [ ] The words shown when an Advance already exists for that person near that date ask the owner to check for a double entry.

Tests: one Advance after two confirms at once; pay unchanged before Confirm; pay lower by exactly the amount after it; a corrected entry is reported; staff are refused.

### Records are complete and temporary files are gone

- [ ] Update `CLAUDE.md` and the discovery notes: recipes are no longer a non-goal.
- [ ] Record in this file that the quiet run and the old-expense check passed, without shop figures.
- [ ] Remove the planning worktree only after this plan is on `master` and the private file is moved, and only with the owner's yes.

## Risks & rollback

| Risk | What we do |
| --- | --- |
| Staff tap "Looks right" without looking | No "accept all". Storage is confirmed separately. Cups and lids are counted first. The owner sees when a suggestion was accepted unchanged for 7 closings. |
| Wrong recipes create false gaps | Quiet run first. A changed level starts again from what staff see. A gap that returns for several days shows a wrong recipe. |
| Forgotten deliveries look like extra stock | "New stock was not recorded" is a reason, and an "over" gap asks for one. |
| The count takes longer with two boxes | One walk for the counter and one for storage. "Still 3" is one tap. The owner agrees a time limit before release. |
| Changing the cup and lid formula changes old figures | Closed days keep their saved figures. Tests compare the old and new result where no storage exists. |
| Old expenses are changed wrongly | Backup, practice run, approved list, same totals. The original words stay. |
| A swap is recorded in the wrong direction | The buttons say who gave what. The confirmation says which way the drawer moves. |

**Rollback.** Database changes only add. A count line still holds a quantity or a level, because milk's open level gets its own new column. Two steps need care:

- Older versions of the app cannot read a ledger set to "online sales". Set it back to typing by hand before going back.
- Going back to an earlier version must work first. The audit found that it does not today.

An item without a size shows no suggestion, so the guide can be switched off item by item. Category links can be cleared, because the original words are kept. Release outside opening hours.

## Acceptance criteria

- [ ] AC1: a refill between storage and the counter never changes the gap. A sale after the closing count belongs to the next day.
- [ ] AC2: with a full 360 ml bottle and 2 drinks at 35 ml, the suggestion is three-quarters. Choosing half asks for a reason, and the next day starts from half. Accepted suggestions keep going down with sales, even when the level shown does not change.
- [ ] AC3: half a bag open and 2 sealed bags is not "below par" for a target of three-quarters.
- [ ] AC4: a skipped or half-counted item shows an estimate marked "estimated" to the owner, never zero and never "counted".
- [ ] AC5: cups and lids are never filled in, at opening or closing. The expected number shows only after both boxes are answered, and the first value typed is kept.
- [ ] AC6: an item without a size or an amount shows no suggestion and says why. A sold drink without an ingredient list marks suggestions "may be too high".
- [ ] AC7: changing a recipe, a size or a cancelled sale does not change any earlier day.
- [ ] AC8: a repeated tap or retry saves one count, one delivery, one expense and one swap.
- [ ] AC9: the bulk add total equals the sum of the ticked amounts at the top and bottom, and is replaced by a message when an amount is wrong. When a ticked day had more GCash out than in, the total says which amount it leaves out.
- [ ] AC10: the GCash suggestion for a closed day equals online sales plus received less sent, and is never below zero. Saved deposits never change.
- [ ] AC11: a swap changes the expected drawer cash by exactly its amount, in the direction shown, and never changes sales or expenses. A corrected swap keeps its direction.
- [ ] AC12: a new expense cannot be saved without a category. "Other" also needs words. The same holds for a corrected expense.
- [ ] AC13: after old expenses get categories, every day's total, count, words and closing figures are unchanged.
- [ ] AC14: each Dashboard alert matches its own page, and an alert that cannot load says so.
- [ ] AC15: staff cannot open recipes, gaps, Journal, pay or alerts, by screen or by direct request.
- [ ] AC16: after searching and filtering Products, Inventory, Staff or Reports, opening another page and going back restores the search, filters, sorting and tab. On Products and Inventory, Cancel and Save do the same.
- [ ] AC17: staff can switch levels between words and pictures, and the same browser keeps the choice after a reload. Both views save the same level. Owner screens show both together.
- [ ] AC18: an owner can record a delivery by pack for the open day, is warned about a likely repeat, and can find every delivery and wastage entry of past days.
- [ ] AC19: salary taken from the drawer changes a person's pay only after the owner confirms it, by exactly that amount, and only once.

## Test strategy 🧪

**Where each thing is tested.** The arithmetic is tested as plain functions in `packages/shared`. Rules that need stored records are tested against a real Postgres, like the Journal tests today. Playwright covers only what needs a browser. Each case is written first and must fail before the code exists.

### Unit cases: the calculation

| Case | Numbers and expected result | AC |
| --- | --- | --- |
| `Expected_RefillFromStorage_LeavesGapZero` | 10 + 100 cups, 25 sold, counted 35 + 50: expected 85, gap 0 | 1 |
| `Expected_TwoDrinksFromFullBottle_SuggestsThreeQuarters` | 360 − 2 × 35 = 290 ml, 81%, shown as three-quarters | 2 |
| `Gap_HalfChosenAfterSuggestion_AsksForReason` | 180 against 290: 110 ml short, 31%, reason asked | 2 |
| `Gap_ExactlyOneQuarter_AsksForReason` | 90 ml of 360: reason. 89 ml: no reason. The same for over and short | 2 |
| `Suggestion_MilkCartons_SplitsFullAndOpen` | 10,000 − 300 = 9,700 ml: 9 full, one two-thirds full | 2 |
| `Suggestion_OpenOneCannotCoverSales_TakesPacksFromStorage` | 70 ml open, one 360 ml pack, 3 × 35 sold: 325 ml, full, 0 packs. Another split of 325 ml has gap 0 | 1 |
| `Target_HalfOpenAndTwoSealedBags_IsNotBelowPar` | 1,000 g bags: 2,500 g against a target of 750 g | 3 |
| `Fractions_ThirdOfThousand_AddsBackExactly` | three thirds of 1,000 ml are exactly 1,000 ml. A quarter of a 355 ml pack is not rounded | 2 |
| `Suggestion_SmallSalesAcceptedForTenDays_StillGoesDown` | 1,000 g, 60 g used a day, "Looks right" each night: 400 g is expected after 10 days, not 940 g | 2 |
| `Expected_BuyOneTakeOne_UsesEveryServing` | 2 sold × 2 servings × 35 ml = 140 ml, and 4 cups | 2 |
| `Expected_SalesExceedStock_StaysNegativeInRecord` | 70 ml, 3 × 35 sold: expected −35, shown as Empty, never as a negative level | 4 |
| `Expected_NewStockAndWastage_ChangeTotalOnce` | 100 + 50 − 3 − 25 sold = 122 | 1 |
| `Suggestion_SizeOrAmountMissing_GivesReasonAndNoNumber` | words, never 0. Other ingredients keep their suggestion | 6 |
| `Suggestion_SoldDrinkWithoutList_SaysMayBeTooHigh` | the number shows with the warning, and no reason is asked | 6 |
| `OnHand_StorageBlank_IsNotZero` | counter 27, storage blank: no total, no gap. Storage 0: total 27 | 5 |
| `Restock_CounterLowStorageHasSome_SaysRefillNotBuy` | storage covers the target: Refill. It does not: Buy | 3 |
| `GcashSuggestion_ReceivedAndSent_AddsAndSubtracts` | 636 + 0 − 54 = ₱582 | 10 |
| `GcashSuggestion_MoreSentThanReceived_SuggestsZeroAndReportsRest` | 0 + 0 − 200: ₱0 suggested, ₱200 reported, no withdrawal created | 9, 10 |

### Integration cases: real Postgres

| Case | Numbers and expected result | AC |
| --- | --- | --- |
| `Anchor_CriticalItem_StartsFromThisMorningsOpening` | last closing 100, opening 98, 10 sold: expected 88. The morning gap of 2 is separate | 1 |
| `Anchor_ItemNotOnOpening_StartsFromLastClosing` | not in the opening count: last night's 290 ml is used | 2 |
| `Anchor_SaleAfterClosingCount_CountsForNextDay` | counted 85 at 20:00, 1 sold at 20:10, closed at 20:30: tonight gap 0, tomorrow expects 84 | 1 |
| `Anchor_ParkedOrderCompletedAfterCount_UsesCompletionTime` | ordered 19:55, completed 20:10: belongs after the count | 1 |
| `Anchor_OpeningCorrectedAfterClosing_KeepsClosingAsNewest` | the opening is corrected at 20:30: the 20:00 closing is still the starting point | 1 |
| `Anchor_SkippedThreeDays_ContinuesFromLastRealCount` | 360 ml, then 2, 2 and 1 drinks: 185 ml, about half, "estimated" | 4 |
| `Anchor_OldLineWithoutStorage_GivesNoExpectedNumber` | first storage count of 100 after release does not become "100 over" | 4, 6 |
| `Size_ChangedAfterCount_DoesNotCreateGap` | 360 changed to 400 after a full count: no 40 ml gap, old counts unchanged | 2 |
| `Void_SaleSinceCount_IsNotSubtracted` | 2 sold, 1 cancelled: 325 ml. A second cancel request changes nothing | 2 |
| `Void_AfterCountOfEarlierSale_KeepsSavedGap` | the owner cancels yesterday's sale today: yesterday's saved gap and today's expected number stay the same | 7 |
| `Recipe_ChangedToday_KeepsEarlierDays` | 35 becomes 45 ml on 28 Dec: 27 Dec stays 290, 28 Dec gives 270 | 7 |
| `Recipe_SaleAfterMidnight_UsesBusinessDate` | sold at 00:20 on business date 27 Dec: uses 35 ml | 7 |
| `Recipe_CupOrLidAdded_IsRefused` | nothing is subtracted twice | 1 |
| `Count_ConcurrentRetry_SavesOnce` | two requests at once with one ID: one count. The same for delivery, wastage, expense and swap. A different body with a used ID is refused | 8 |
| `Correction_OneItemChanged_KeepsOtherItems` | 60 items, 1 changed: 60 lines, 59 the same, storage included | 8 |
| `Count_ChangedAfterExpectedShown_KeepsFirstValue` | first 120, then 127: both saved, with expected 129 | 5 |
| `Swap_CustomerGaveCash_RaisesDrawerOnly` | ₱1,000: expected cash +1,000, sales and expenses +0. The other direction: −1,000. A corrected swap counts once and keeps its purpose | 11 |
| `Expense_WithoutCategory_IsRefused` | also for a corrected expense, a hidden category, and "Other" without words | 12 |
| `GcashSuggestion_OlderOnlineSaleCancelled_ReducesTodaysAmount` | online 500, cancelled older sale −700: ₱0 suggested, ₱200 reported | 10 |
| `GcashDeposit_SavedTwice_KeepsOneDeposit` | the second save is refused | 8, 10 |
| `GcashDeposit_LaterSwapCorrection_DoesNotChangeSavedAmount` | the saved ₱582 stays | 10 |
| `Alerts_OneSourceFails_ReportsOnlyThatRow` | five rows load, one says it could not be checked. Every number equals its own page's service | 14 |
| `Access_StaffRole_IsRefusedOnEveryOwnerRoute` | recipes, gaps, Journal, pay, alerts: 403 for each verb. Staff count data holds no hidden expected cup number before both boxes | 5, 15 |

### Database rules and old expenses

CI uses `prisma db push`, so it never runs the migrations and never creates their CHECK rules. Before the first database change:

- In "Stock counts save correctly", change that CI step to `prisma migrate deploy` on the empty test database, in its own small pull request. The normal tests then run with the real rules.
- Add `Constraint_InvalidRow_IsRefusedByDatabase`: write directly with SQL and expect a refusal. Cover zero size, negative storage, negative recipe amount, a swap purpose on an expense, and a count line with no value. The open level of milk uses its own column, so the present rule of a quantity or a level stays.
- Make CI fail when `TEST_DATABASE_URL` is missing, because the database tests skip themselves silently today.
- `Backfill_OldExpenses_ChangesOnlyCategoryLink` (AC13): on a restored copy, compare count, total, words, date, person and closing figures for every day, before and after. The starting figures are in the private file. A second run changes nothing. An unknown wording stops the run.

### End to end, by phase

CI does not run Playwright. Run the named specs locally against a test database, never the live one, and paste the result in the pull request.

| Phase | Playwright | Reason |
| --- | --- | --- |
| Bulk add total | No | `BulkAddPanel.test.tsx` covers it: `Total_TicksAndEdits_MatchTopAndBottom` (582 + 729 + 487 = ₱1,798), `Total_InvalidAmount_ShowsFixMessage`, `Total_LedgerChanged_ClearsList` (AC9) |
| Lists remember the search | Yes, extend | `catalog-management` and `inventory-management`: search, filter, edit, then Back, Cancel and Save each return to the same list. `List_TypingInSearch_KeepsOneBackStep` and `List_UnknownFilterInAddress_IsIgnored` are page tests (AC16) |
| Levels show a picture | Yes, extend | `opening-count-fill` and `staff-inventory-operations`: switch to pictures, choose Half, save, reload, still pictures and Half. Page tests: `LevelView_StorageBlocked_StartsOnWords`, `LevelDrawing_EachLevel_HasItsOwnFillAndName`, `OwnerLevel_ShowsDrawingAndWords` (AC17) |
| Counts save correctly | Yes, extend | double tap and lost reply need a browser and a server (AC8) |
| Storage box | Yes, extend | the refill journey, 10 + 100 to 35 + 50 (AC1) |
| Recipes | Yes, one | save, reopen, sell, and see 290 ml |
| Quiet run | No | integration cases decide it. Staff screens must not change, so the existing count specs run unchanged |
| Cups counted first | Yes, extend | the number stays hidden until both boxes; the gap reaches the daily report (AC4, AC5) |
| Suggested count | Yes, one journey | suggestion, half, reason, next day from half (AC2) |
| Spare stock and Buy list | Yes, extend | half a bag and two sealed bags are not below target (AC3) |
| GCash | Yes, one | swap, close the day, suggestion, save, reload (AC10, AC11) |
| Expense buttons, and their editor | Yes, extend | tap, save, find it in the report; a hidden button disappears (AC12) |
| Old expenses, drawer salary | No | a data check; page and Postgres tests cover the second |
| Dashboard, both phases | Yes, one | one row fails and the others stay; each link opens the right day (AC14, AC15) |

### Existing specs that change

- **API:** `packaging-reconciliation` (starting point, storage, sale after the count), `restock`, `stock-counts` (both boxes, correction, retry), `stock-movements` (retry, correction), `inventory-items` (method locked), `journal.service`, `journal.dto`, `journal.suggestions.integration` (third kind), `trading-day.dto`, `trading-day.service`, `cash-movements.integration` (category, purpose). Keep every closed-day snapshot test unchanged.
- **Playwright:** `packaging-reconciliation`, `opening-count-fill`, `staff-inventory-operations`, `daily-inventory-report`, `close-day-discrepancy-confirmation`, `journal-set-aside-ledgers`, `expenses-report` and `owner-reporting`. In `cash-movements-and-expenses`, blank category and typed category tests are replaced, because AC12 reverses them.
- **Old against new cup result:** the same when there is no storage and no sale outside the two counts. A sale after the closing count must differ by exactly that sale.

### Checked by hand on the real iPad

- **A staff member, with the owner watching:** one full closing before release, timed, with both boxes, the number keypad, quarter steps, a refused save with Wi-Fi off, then a retry. Nothing typed is lost and one count is saved.
- **The owner:** reads both swap buttons aloud and says which way the drawer moves; compares the GCash total with the GCash app; checks the Dashboard on a phone; approves the 7-day quiet run.
- **The developer:** VoiceOver on the gap line and the total, 44px targets, and iPad rotation in the middle of a count.

## Reviews

27 Dec 2026, on the draft: product scope and size, delivery safety, screens, and tests. All four asked for changes, and this version includes them. "Lists remember the search" and "Levels show a picture" were added after the reviews, at the owner's request. The changed version was not reviewed a second time. No code was run.
