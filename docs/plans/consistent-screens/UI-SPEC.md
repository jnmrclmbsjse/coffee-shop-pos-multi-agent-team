# UI-SPEC: consistent admin screens and an iPad-first POS

Created: 27 Dec 2026 · Updated: 28 Dec 2026 · Verified against: `origin/master` at `fa78531`; Admin behaviour and Admin pages against `feat/admin-pages`
Status: draft, for review with [PLAN.md](PLAN.md)

- **Design source:** the design audit of 27 Dec 2026 ([report](../../design/audit-2026-12-27/design-audit.html)) and the two previews in [preview/](preview/). The previews are pictures with sample data, not app code. Every size below was read from the rendered previews or the running app.
- **People:** the project has no recorded personas. This contract uses three roles: cashier, shift lead, owner.
- **Screens it covers in detail:** Take Order, Schedule. Every other screen follows "Shared parts" and "Admin behaviour".
- **Tokens:** `apps/web/src/styles.css` is the shipped truth. Use the token, never the raw value.

## Shared parts

| Part | Admin | POS | Rule |
| --- | --- | --- | --- |
| Button | 44px high, 15px text | 48px; 56px for sizes, Park and Charge | Three kinds only: primary, secondary, danger. Danger is solid. |
| Primary colour | `--accent-hover` background, white text (5.16:1) | same | Hover and press use `--accent-pressed`. `--accent` (3.99:1) never sits behind white text. |
| Disabled button | `--surface-subtle` background, `--muted` text, `--border` | same | Never the primary colour. **While saving, block repeat taps but keep the normal look**, so the screen does not flash on every tap. |
| Field | 44px, 14px text; 16px text on touch devices, so Safari does not zoom | 48px (`--field-h`), 16px text | 1px `--control-border`, `--radius-sm`. Textareas use the page font. |
| Label | 13px semi-bold, always visible, above the field | 14px semi-bold | Never a placeholder alone, except the POS search and customer name, which keep an accessible name. |
| Page header | 26px title at 32px from the top, one line of help, actions on the right | 20px title in the 64px header row | No "Read-only" label. |
| Tabs | `.workspace-tabs` pills directly under the header | same | The selected tab is in the address, so refresh and Back keep it. |
| Filter bar | One row above the table, outside its card | same | Applies on change. A date range applies when both dates are valid. |
| Table | 14px text, 52px rows, numbers right-aligned | same | A table that sorts today sorts by clicking its headings (`aria-sort`). Paging stays where it exists. |
| Badge | One shape, 13px, text always present | 14px | Colour is never the only cue. |
| Window (dialog) | Title and ✕ on top; Cancel then the main action, bottom right; a delete or "set off" action bottom left | same, 48px buttons | Admin focus starts on the first field. **POS focus starts on the heading**, so the keyboard does not cover the screen. Focus stays inside and returns to the opener. Esc closes. |
| Date | `27 Dec 2026` | `Sun 27 Dec` in the header | One formatter. |
| Money | Page font, equal-width digits, minus first: `−₱100.00`, with the minus sign `−` the app uses today | same; sizes show `₱99` when there are no centavos | One formatter. Never monospace. |
| Tints | `--success-surface`, or `color-mix(in oklab, …)` | same | Never mix in `oklch` with a neutral: it turns green into pink. |
| Hover | Inside `@media (hover: hover)` only | same | A tapped button must not stay tinted on an iPad. |

Shared parts use their POS size on every POS screen, including the cashier, Charge and void windows. The 13px sizes are admin only.

Short records (one screen or less) open in a window. Long ones (product, inventory item) keep their own page.

### Admin menu groups

| Group | Links |
| --- | --- |
| Sales | Dashboard, Order History, Reports |
| Menu and stock | Categories, Products, Inventory, Buy list, Deliveries |
| Team | Staff, Schedule, Compensation |
| Money | Journal |

Link names do not change. Every link has its own icon.

### Closing the side menu

Above 760px only. The phone keeps its menu as it is.

| Part | Rule |
| --- | --- |
| Button | Its own row at the top left of the menu, in the same place in both states, with the logo under it. At least 44px. Open, it shows an icon and the word "Menu". Closed, the icon with "Menu" under it. The accessible name is always "Full menu", with `aria-expanded`. |
| Open | 228px, as today. This is the state on a new device. |
| Closed | A strip of 88px: the logo without its name, then each link with its icon above and its name below at 12px or more. A name that is too wide breaks onto a second line and is never cut. A thin line stands between the groups, and each group keeps its accessible name. |
| Sign out | Always with its words, and with clear space between it and Appearance, because it acts at once. Closed, Appearance comes first and Sign out last, so no link is next to it. The keyboard follows the same order. |
| Signed in as | Shown when the menu is open. Closed, it is part of the accessible description of Sign out. |
| Failed sign-out | Closed, the message lies beside the strip, over the page. It is whole, and it stays until the next try or until the owner closes it. |
| Current page | The same green surface, bold name and bar at the left edge, in both states and in light and dark mode. The bar and the lines use tokens that show on dark. |
| Short screen | The links scroll inside the menu. The button, Sign out and Appearance stay in sight. A change of state brings the current page fully into view. |
| More links | A small arrow of 20px in `--ink-soft`, 3:1 or more: under the list when links lie below, above it when links lie above. Each arrow stands in a row of 20px at that edge of the list, on the plain menu surface. A link or a group name that is not whole in the room between the arrows is not drawn, so none is cut and none lies under an arrow. The keyboard still reaches it and brings it into view. The list keeps its size, so nothing jumps when an arrow comes or goes. After a change of page, a press of the menu button, a step with the keyboard or a turn of the iPad, a whole link stands at its top. A scroll with a finger stops where the finger leaves it. In a very low window, with no room for a whole link between two arrows, there are no arrows and links can show cut. A list that fits has no arrow. The arrows are decoration: hidden from a screen reader, with no focus and no action. No shadow, band or gradient. |
| Change of state | At once, with no movement. Focus stays on the button. The page keeps its scroll place, its typed values and its open window. |
| Memory | On this device only, for every owner account that uses it. `localStorage`, `ucm.admin-menu.v1`, "open" or "closed". It holds when the iPad turns, and comes back after a narrow split view. Another open tab follows at its next load. |
| Width of the page | Wide tables follow the room they have, as today, and the Dashboard widgets do the same. The other pages keep their rules, which follow the width of the browser. |

### Admin behaviour

| Part | Rule |
| --- | --- |
| Table wider than its card | The line "Swipe the table left to see more." above the table, which becomes "End of the table. Swipe right to go back." at the end and keeps its place, a shadow on the cut edge until the end is reached, and the last column (row actions or Details) fixed at the right edge. It follows the real width, so it also changes after a resize. The page itself never scrolls sideways. |
| Columns that fold | Columns marked `foldable` move into Details while the table is too wide, and come back when it fits. Order History folds Tip and Change owed. |
| Rows as cards | A stacked table turns each row into a card with the heading beside each value: at 760px and below, or at 900px and below when it is `stacked="tablet"` (Staff). The parts keep their table roles for a screen reader. |
| Amount in a table | Close to the start of the row, before long text, so it is seen without a swipe. |
| Saving in a window | Fields cannot change while a save runs, and Esc, ✕ and a second send do nothing. After a refusal, focus goes to the refused field, or back to where it was. |
| Saving on a page | The fields of a product and of an inventory item cannot change while the save runs. After a save or a delete on its own page, the list opens and says it once: "Spanish Latte was saved." A reload does not repeat it. Leaving during the save asks first, and its answer does not move a person who left. |
| Leaving with changes | Product, inventory item, Schedule and Journal Bulk add ask before typed work is lost. A good save asks nothing. While a save or a delete runs, the question names which of the two is not finished. Back between two Journal addresses asks too. |
| Address | Tabs, report dates, the day of the daily inventory report, Compensation dates, the Journal ledger, and the search and filters of Order History and Products are in the address. Save and Cancel on a product return to the same search. A new product returns to the full list, so it is always in view. When a link, Back or Forward opens the same page again, the page follows the address. |
| Dates to choose | Always "From" and "To". Wrong order: "The To date must be on or after the From date." |
| No result | A filter that matches nothing says so and offers to clear it. An empty list says what will fill it. |
| Required field | A star on the label and `aria-required` on the control. The error says what to enter: "Enter a product name." |
| Amount field | 44px touch target, the ₱ inside the box, one focus ring around both. |

### Admin pages

| Page | Contract |
| --- | --- |
| Dashboard | Alerts come directly after the page header. Their order is fixed, most serious first: Cash, Cups and lids, Buy, Payday, Salary, Journal. Cups and lids show 5 lines, Buy 5 names and Salary 5 days, then "and 2 more". Two business days on one date are two bars and two rows. |
| Order History | "No orders match" with "Clear filters" when filtered, "No sales orders" when there are none. Rows per page sits beside the page buttons. |
| Products, Categories | The setting that shows a product or category on the POS is called "On the menu". Its values stay Active and Inactive. The place of a category in the order is its "Sort number", here and in Inventory. |
| Inventory item | "Sizes and storage" sits between Item details and Item settings. It saves with the item. |
| Recipe | Its own card under the product, with its own Save button. Leaving asks about the product, the recipe or both. "Save product" with an unsaved recipe asks in a window. |
| Buy list | The page of the owner for what staff see under Buy on Restock. Loading, failed and empty use the shared parts. |
| Deliveries | Own page and menu link, truck icon. Notices use the shared notice. |
| Staff | Status is a switch with its word beside it. Username and Password are marked as required. |
| Password and PIN | One Show button per field. Showing one hides the other. The button says "Save password or PIN". Before the save, the window says that a new password or PIN signs out the tills that use the account, at their next action. After the save, it says so again. No text says "credentials". |
| Government ID | Shows the last characters only. Change then Save with nothing typed keeps the number. "Remove" clears it when the window is saved, says so first, and can be undone until then. |
| Compensation | The three tabs share their dates. A link, Back or Forward to this page sets the dates again and clears the chosen person. On the same tab, a window that is open stays, with what was typed. When Back or Forward changes the tab, the window closes. A save or delete that was still running then reports its result above the tab that is open. Payslip dates look like every other date. The button is "Download payslip". |
| Salary taken from the drawer | A card between the tabs and the filters, on all three tabs, with an amber border while something waits. The note on a payslip stays out of its picture. |
| Journal | One ledger at a time, with Activity and Bulk add tabs. A suggestion is marked as suggested until it is saved. The balance changes only when a deposit or withdrawal is saved. "Refresh list" in Bulk add also reads the ledger again. A refresh that fails keeps the rows and the typed amounts. A row that was not typed over follows a new suggestion. |
| GCash in the Journal | Bulk add shows the total to move at the top with what it leaves out, and only the total in the bar that stays on the screen. The reminder of a withdrawal stays above the ledgers until "Done". |
| Gaps in cups and lids | A card after the cup report of the day. Gaps come first, then counts that were changed or half done. Items without a gap are only counted. |
| Level pictures | On owner pages the drawing always stands beside its word. In the Inventory list a target sits under its label, so those rows are taller. |
| Reports | The title is "Reports" on every tab. The dates stay in the address. |

### Counts in the daily inventory report

A day counts either the counter only, or the counter and storage. The page never adds or guesses a missing count.

| Case | Text |
| --- | --- |
| Counter only | The number, as before. |
| Both counted | The total, then "Counter 40 · Storage 100". |
| No full count to start from | Expected says "No full count yet". |
| No count, on a day that counts both | "Not counted". |
| One place counted | Actual says "Half counted". |
| Closing counted in full, no full count before it | Variance says "Needs an earlier full count". |
| No other difference can be given | Variance says "Needs counter and storage". |
| Note under the table | Explains the words that the table uses on that day: "Not counted", "Half counted" and "No full count yet", or "Unavailable" when only the counter is counted. On a storage day, "Unavailable" and its explanation show only when the day was closed without a full count and one was saved later. Actual and Variance both say it. |
| Start is an earlier count | "From 150, closing count of 24 Jul 2026". |
| Restock needs | The total, then both places. An item with sizes shows its storage in packs. When no storage was counted, the text above the table says "Storage was not counted separately." |

## Take Order

Previews: [landscape](preview/take-order-landscape.png) · [upright](preview/take-order-portrait.png) · [menu open](preview/take-order-menu.png) · [menu with no open day](preview/take-order-menu-no-open-day.png)

Upright layout applies at 900px wide and below.

| Area | Contract |
| --- | --- |
| Header row | 64px, one row: logo, title, Cashier, business date with day type, Menu. At 900px and below, a connection error takes a second row, so the title and the cashier stay readable. On a phone the cashier button shows only the name, on two lines if needed. No-open-day, checking and connection-error states keep their current words and "Try again". |
| Cashier button | Shows the active cashier, or "No cashier selected". A load failure keeps "Refresh cashier". "Clear cashier" moves inside its window. |
| Products | Two columns in landscape, one upright. The name may use two lines. Sizes at 56px; four or more sizes wrap to a second row. No "Available" text. |
| Categories | Buttons at 48px beside the search. They scroll to the section, as today. "Free upsize eligible" stays on the section heading. |
| Sold out | "Edit sold out" turns on an edit mode. A bar that stays on screen says "Editing sold out" with a Done button. Each product shows a sold-out switch and sizes cannot be added. The order, Park and Charge still work. The mode ends by itself on leaving the screen. A sold-out product keeps its place, says "Sold out" and has dashed, disabled sizes. |
| Order panel | 400px in landscape, 380px upright. Order number, the **order's own cashier** and "Parked (n)" on top. A resumed order can have a different cashier from the header. Customer name and Dine-in or Take-out share one row. |
| Order line | Minus, quantity, plus (44px each), name with a visible "Edit", amount. Second row: size, price each when the quantity is above 1, choices, discount, free upsize, note. **The second row wraps and is never cut off**: a barista must see the whole note. |
| Edit item | Tapping the name opens one window with preferences and note, discount, free upsize (only when eligible) and Remove. One Save sends every change together. Remove acts at once. A failed save shows its error in the window and keeps the edits. The 255-character counter and the "Sweeter and Less sweet" notice stay. |
| Quantity rule | Minus stays disabled at a quantity the free upsize count needs, with the current spoken help. At quantity 1, minus keeps today's behaviour. |
| Totals | Subtotal, free upsize and discounts appear only when there is a reduction. Amount due always shows, at 22px. |
| Actions | Park and Charge, 56px, always on screen. Empty order: Charge is disabled and looks disabled. With no order yet, Park reads "Discard empty order", as today. Completed order: "Review completed order" and "Start new order", as today. |
| Parked orders | "Parked (n)" opens a window: number, customer, service type, items, Resume. Resume is unavailable while an order is open, with the reason in visible text. The button shows "Parked (0)" and is disabled when empty. |
| Messages | Success messages sit at the bottom of the product area, let taps through, clear after 3 seconds, and never cover the header or Charge. Notices that stay (a closed business day, a payment warning) take their own row above the products and never cover one. Errors stay until dismissed or the next action, as today. The warning that an order may already be paid names the order's business day, because numbers start again each day. It stays, on the full-page states and after a visit to another screen too, until it is dismissed or the payment is known. "Check again" asks for that order and says the result in one line, which stays until it is dismissed. "Not paid" gives the time of the check. The warning ends at sign-out and at a page reload, because it is not stored. It also ends when a changed password or PIN signs the till out. |
| Loading, empty, error | Same states and words as today. |

**Must be true on the shop's iPad Air** (Safari, 1180 × 734 usable): 6 or more whole products, 4 or more whole order lines with one row of detail, no text under 14px, no target under 44px, no sideways scroll. The preview shows 8 products and 5 lines in Chrome; Safari is not measured yet.

### Taps compared with today

| Action | Today | New |
| --- | --- | --- |
| Add an item, change quantity, start Charge | 1 | 1 |
| One preference or discount | 3 | 3 |
| A preference and a discount | 6 | 4 |
| Remove a line, resume a parked order, change screen, clear cashier | 1 | 2 |
| Mark sold out | 1 | 3 |

### POS menu

**Waits for the owner's decision** in the plan. One "Menu" button on every POS screen opens a window with the same nine links:

| Group | Links |
| --- | --- |
| Sell | Take Order, Order History |
| Stock | Opening, Closing, Restock, Deliveries & Wastage |
| Cash | Cash & Expenses |
| Day | Open Day, Close Day |

Names, addresses and open-day rules do not change. A link that needs an open day stays visible, shows the lock and its reason, and cannot be used. The current screen is marked by shape as well as colour. "Signed in as" and Sign out are at the bottom, apart from the links. ✕ is at the top. The links are real links inside a navigation region, and the current one has `aria-current`.

## Schedule

Previews: [desktop](preview/schedule-desktop.png) · [iPad width](preview/schedule-ipad.png) · [edit a shift](preview/schedule-edit-shift.png)

| Area | Contract |
| --- | --- |
| Grid | One row per active staff member, seven day columns, no sideways scroll at 1180px or wider. Long names wrap. Today is marked by a line and colour. |
| Cell | Start over end, or "Off". Every editable cell is a button, 52px high, named for a screen reader, for example "Mara Santos, Wed 30 Dec, 8:00 AM to 4:00 PM". |
| Edit shift | Window with Start and End at 44px, "Give this shift to" (people off that day, times kept), "Set day off", Cancel, Update. It changes the page only: "Save week" still saves. A new shift starts at 7:00 AM to 3:00 PM, as today. |
| Checks | End must be after start, shown beside the field before Update. A midnight end keeps working. |
| Event note | First row, same window pattern, 200 characters. The cell shows two lines; the window shows all of it. |
| Nobody on duty | The day heading shows today's words, "Nobody is on duty". |
| Copy | "Copy week" and one Copy per day, named "Copy message for Sun 27 Dec". Both stay in read-only weeks. The button says "Copied" for 2 seconds. If the browser refuses, the text opens in the standard window, selected. When the week is not saved, a window asks first: "Save and copy" or Cancel. A save that fails copies nothing, and the window stays open and says why. |
| Week | Previous, following, "This week", "Next week". The date range is the heading. Unsaved changes show a badge and still warn before leaving. |
| States | Loading; load failure hides the old grid; save failure keeps the edits, is titled "Schedule not saved" and says what to do next; when the week was saved again meanwhile, the message lists the changes on the page, for example "Anna Reyes, Mon 28 Dec: Off", and has the button "Load saved schedule". That button asks first when there are changes. After the load, the list shows only what the week on the page does not have yet, so it gets shorter while the changes are made again. After a save, what is left stays, with "Schedule saved. These changes are not in it yet:". Leaving the week asks while changes are listed. "Dismiss" asks "Remove this list?" first when changes are listed, and then moves the focus to the week heading. "Save and copy?" shows the same message, with that button in place of "Save and copy"; "Schedule saved". No active staff: a line that links to the Staff page. Rows come from the week's own shifts and days off, so a failed staff list cannot blank the grid. |
| Read-only weeks | Same grid with plain cells and today's explanation. The "Copied from the week of…" note stays. A past week that was never saved says so. |
| Inactive staff | They appear in a saved week up to and including today, because they may have worked today. In a week that can be edited, their row says "Inactive" and has plain cells, but today's shift can be changed or taken out. The line under the title says so. The server leaves them out after today. |
| Below 1180px | One day at a time with a seven-day picker, same cells as a list. A day with nobody on duty says "None" in the picker. Never a 2,000px strip. |

## Dark mode

| Part | Rule |
| --- | --- |
| Choice | Light, Dark or Automatic, kept on the device as `ucm.theme.v1`. A missing, unknown or blocked value means Light. An open tab follows a change made in another tab. |
| Control | The shared choice buttons. POS: in the Menu, above Sign out. Owner pages: the Appearance button beside Sign out opens a small window. It shows its word in a window of 1000px or taller. Anywhere else there is no room, so it shows only its icon. |
| First paint | `public/theme.js` sets the mode before anything shows. It is a file and not inline, so a stricter script policy also allows it. |
| Browser parts | `color-scheme` and the `theme-color` tag follow the mode, so date fields, lists, scroll bars and the browser bar match. |
| Surfaces | Page, then panel, then the chosen tab: each step is lighter. No pure black. |
| White text | `--on-accent` on green or red buttons, `--on-inverse` on messages. Never `--surface` or `--bg`. |
| Chosen tab | It has the green line under it that every chosen button has, in both modes. |
| Empty tick boxes and radios | The colour of the panel with the edge of a control, so they do not look disabled. A ticked one is drawn by the browser. |
| Paper | The payslip carries `data-theme="light"`, and print uses the light list. |

Least contrast in dark mode, measured on the page, on panels and on tints:

| What | Colour | Least contrast | Needed |
| --- | --- | --- | --- |
| Text | `#ebece6` | 12.6:1 | 4.5:1 |
| Small text | `#a8aba0` | 5.9:1 | 4.5:1 |
| Links and chosen items | `#83d890` | 8.7:1 | 4.5:1 |
| Errors | `#f89a92` | 6.6:1 | 4.5:1 |
| Warnings | `#edc885` | 9.5:1 | 4.5:1 |
| White on the main button | `#1b8134` | 4.95:1 | 4.5:1 |
| White on the danger button | `#bd3933` | 5.5:1 | 4.5:1 |
| Edge of a control | `#7d8279` | 3.5:1 | 3:1 |

**Known gap in light mode.** The edge of buttons and fields is 2.14:1 on a panel, 2.03:1 on the page and 1.94:1 on a tint. The standard is 3:1. Light mode keeps the look it had, so this was left. One token, `--control-border` in `ui/tokens.css`, changes them all.

## Documented defaults

- On a phone, POS keeps its current stacked layout. There is no phone redesign.
- Light is the first look on every device. See [Dark mode](#dark-mode).
- Known limit: when no business day is open, the last closed day on Close Day shows cups and lids without their sizes, so two sizes of one cup have the same name. The server sends sizes to staff only while a day is open. The screen can show them when the closing record or a list for staff has the size.
- No new animation. Existing reduced-motion rules stay.
