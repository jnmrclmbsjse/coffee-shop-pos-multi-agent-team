# UI-SPEC: consistent admin screens and an iPad-first POS

Created: 27 Dec 2026 · Updated: 30 Dec 2026 · Verified against: `origin/master` at `fa78531`; Admin behaviour and Admin pages against `feat/admin-pages`; Opening and Closing counts against `feat/count-screens`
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
| Label | 13px semi-bold, always visible, above the field | 14px semi-bold | Never a placeholder alone, except the POS search and customer name, which keep an accessible name. On a phone the owner pages use 14px too. |
| Page header | 26px title at 32px from the top, one line of help, actions on the right | 20px title in the 64px header row | No "Read-only" label. |
| Tabs | `.workspace-tabs` pills directly under the header | same | The selected tab is in the address, so refresh and Back keep it. |
| Filter bar | One row above the table, outside its card | same | Applies on change. A date range applies when both dates are valid. |
| Table | 14px text, 52px rows, numbers right-aligned | same | A table that sorts today sorts by clicking its headings (`aria-sort`). Paging stays where it exists. |
| Badge | One shape, 13px, text always present | 14px | Colour is never the only cue. On a phone the owner pages use 14px too. |
| Window (dialog) | Title and ✕ on top; Cancel then the main action, bottom right; a delete or "set off" action bottom left | same, 48px buttons | Admin focus starts on the first field. **POS focus starts on the heading**, so the keyboard does not cover the screen. Focus stays inside and returns to the opener. Esc closes. |
| Date | `27 Dec 2026` | `Sun 27 Dec` in the header | One formatter. |
| Money | Page font, equal-width digits, minus first: `−₱100.00`, with the minus sign `−` the app uses today | same; sizes show `₱99` when there are no centavos | One formatter. Never monospace. |
| Tints | `--success-surface`, or `color-mix(in oklab, …)` | same | Never mix in `oklch` with a neutral: it turns green into pink. |
| Hover | Inside `@media (hover: hover)` only | same | A tapped button must not stay tinted on an iPad. |

Shared parts use their POS size on every POS screen, including the cashier, Charge and void windows. The 13px sizes are admin only, and only above 760px: see [Phone](#phone).

Short records (one screen or less) open in a window. Long ones (product, inventory item) keep their own page.

### No answer from the shop system

- A request waits 10 seconds for its whole reply (`connection/fetch-answer.ts`). Then a page shows its load error, and a save counts as "not confirmed". After one full wait the message comes at once, with no second request by itself. A save that a repeat could double keeps waiting. A report or CSV has 60 seconds. After 10 seconds the app asks the server if it is there, so a slow report shows no notice, and a report without a connection fails after about 20 seconds.
- The notice says "No connection" while nothing answers, and "Still saving. Do not save again" while such a save waits. On the admin pages: "Still saving. Do not save again yet. If this stays, reload and check." It goes by itself. On the POS it takes the place of the date in the header; on a phone the date stays and the notice hangs below the header. On the admin pages it is one line in the empty strip above the page title. Nothing moves, and it covers no button and no title, also not of a window.
- The start screen says "Opening the app…" on the till. It shows "No connection" and "Try again" when the sign-in check gets no answer. It also goes on by itself.
- `PageBoundary` shows "This page could not be shown", with "Try again" and a way back. The menu stays. `AppBoundary` is the last resort for the whole app.
- A text after a save without an answer never says "not saved". It says "We could not confirm …", names the button to tap, and says that it will not count twice.
- The other owner pages (menu, stock, staff, ledgers and suggestion rates) have no save ID, so a second try can count twice. Their text comes from `saving/save-failure.ts`: "We could not confirm that the category was saved", and then to reload the page and check the named place ("the Products list") before saving again. Where the message has a title, it is "Ledger not confirmed". Deposits have none either: the Journal loads its list again and says to check it. A new withdrawal, pay adjustment and daily pay record have a save ID, so they can be saved again in their window. The pay pages open on the current pay cutoff, so their text names the day to look at after a reload. After the window is closed, or after a reload, the page still says "We could not confirm an adjustment for 5 Dec 2026. Check the adjustments for 5 Dec 2026 before you add it again.", with "Dismiss". When the list does not show that day, it adds "Set From and To to 5 Dec 2026 to see it." A Journal message about another ledger also stays until "Dismiss". "Not saved" is only for a refusal by the server. The schedule, commission rates and employment details without a new employment type can always be saved again: they stop after 10 seconds and say "Save again: nothing is saved twice." A commission rate without an answer stays named with its start date until it is saved again or the list is read from the server. A list that cannot be read shows as failed, never as empty.
- Closing and reopening a day, a void and removing an unpaid order have a save ID and stop after 10 seconds. Close Day then says "We could not confirm that the day was closed. Check again before you do anything else.", with "Check again", and "Close day" stays off until the check has an answer. Until then the note about the closing count of a reopened day is hidden, because it can say to close the day now. A day that was reopened since shows its new figures, not the old closing. After an unpaid order may be removed, Close Day says what became of it once the list has loaded: "Order #12 is removed." A void says "Do not hand back cash yet." Leaving during one of these saves, or after it without an answer, asks first. Opening a day has no save ID, but the shop has at most one open day, so it can be sent again.
- Cash to hand back after a void comes only from the answer of the server (ADR 0025). Before the void, the window says what will happen: "This void will give back ₱164.00 in cash". While the void is saved or not confirmed, no amount shows. The card of a void order says "Cash back for this void: ₱164.00 (₱129.00 payment, ₱35.00 tip). Hand it back once, if this was not done yet.", also after a reload. After an unconfirmed void, Take Order says above the products to check Order History, until "Dismiss" or until the void has its answer. Order numbers start again each day, so each of these texts names the day of the order: "Order #12 of Sun 2 Aug". Once another day is open, staff cannot void that order any more, so the text says not to void order #12 of today and to ask the owner. It does not cover the products, and the next order goes on beside it.
- An unconfirmed personal commission rate shows its message right above "Add rate", and both come into view. Until the list was read again, the rate above it is the "Last confirmed rate". When the window closes, the Staff page names the date in amber, not in green, and that text takes the focus, so it is in view. When an employment type was stored with an earlier typed date, the window stays open and names that date.
- Leaving a page while its save waits asks with `SAVING_WARNING` or `DELETING_WARNING`, never with a text that says the changes are lost. Compensation does not ask when only the tab changes: the page then says how the save ended.
- `Button` has `busyText` ("Saving…", "Deleting…"). It lies over the label after 0.3 seconds. The label keeps its room and stays the name of the button, so nothing moves. A screen reader hears the text once, also when two buttons start the same save. Use it for every button that saves or deletes. Buttons that swap their text by hand keep that until they are changed for another reason.
- A quick second tap must not press what has just come under the finger (`useTapGuard`). At every screen size, a press that began too soon does nothing and is not kept for later: 0.7 seconds after the payment window opens for "Complete ... payment", after "View order", Resume or "Take payment" for Charge, and after an error box over the products comes or changes for its Dismiss and "Try again"; 0.5 seconds after Done on sold out for the sizes. A lost press also needs a pause of 0.5 seconds after it, so a run of quick taps does nothing to its end, and the first press after a pause works. The time counts from when the control is on screen. The buttons look the same, and keep their names and the focus.
- On Take Order a quiet "Saving…" stands beside "Amount due" when a change takes longer than 2 seconds. It moves nothing.
- Opening a day that is already open with another date, day type, float or opener shows that day with "A day was already open with other values. Check the date and the float."

### Admin menu groups

| Group | Links |
| --- | --- |
| Sales | Dashboard, Order History, Reports |
| Menu and stock | Categories, Products, Inventory, Buy list, Deliveries |
| Team | Staff, Schedule, Compensation |
| Money | Journal |

Link names do not change. Every link has its own icon.

### Closing the side menu

Above 760px only. A phone has its own menu: see [Phone](#phone).

| Part | Rule |
| --- | --- |
| Button | At the top left of the menu, with the same left edge and height in both states. At least 44px, without a box. Open, it shows an icon, with the logo and the name beside it. Closed, the icon with "Menu" under it, and the logo below. The accessible name is always "Full menu", with `aria-expanded`. |
| Open | 228px, as today. This is the state on a new device. |
| Closed | A strip of 88px: the logo without its name, then each link with its icon above and its name below at 12px or more. A name that is too wide breaks onto a second line and is never cut. A thin line stands between the groups, and each group keeps its accessible name. |
| Sign out | Always with its words, and with clear space between it and Appearance, because it acts at once. Closed, Appearance comes first and Sign out last, so no link is next to it. The keyboard follows the same order. |
| Signed in as | Shown when the menu is open. Closed, it is part of the accessible description of Sign out. |
| Failed sign-out | Closed, the message lies beside the strip, over the page. It is whole, and it stays until the next try or until the owner closes it. |
| Current page | The same green surface, bold name and bar at the left edge, in both states and in light and dark mode. The bar and the lines use tokens that show on dark. |
| Short screen | The links scroll inside the menu. The button, Sign out and Appearance stay in sight. A change of state brings the current page fully into view. |
| More links | A small arrow of 20px in `--ink-soft`, 3:1 or more: under the list when links lie below, above it when links lie above. Each arrow stands in a row of 20px at that edge of the list, on the plain menu surface. A link or a group name that is not whole in the room between the arrows is not drawn, so none is cut and none lies under an arrow. The keyboard still reaches it and brings it into view. The list keeps its size, so nothing jumps when an arrow comes or goes. After a change of page, a press of the menu button, a step with the keyboard or a turn of the iPad, a whole link stands at its top. A scroll with a finger stops where the finger leaves it. In a low window, with no room for two links between the arrows, there are no arrows and links can show cut. A list that fits has no arrow. The arrows are decoration: hidden from a screen reader, with no focus and no action. No shadow, band or gradient. |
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
| Status in Order History | Beside the order number, before the customer, so it is read without a swipe at 820px and wider. On a phone each order is a card. |
| Saving in a window | Fields cannot change while a save runs, and Esc, ✕ and a second send do nothing. After a refusal, focus goes to the refused field, or back to where it was. |
| Saving on a page | The fields of a product and of an inventory item cannot change while the save runs. After a save or a delete on its own page, the list opens and says it once: "Spanish Latte was saved." A reload does not repeat it. Leaving during the save asks first, and its answer does not move a person who left. |
| Leaving with changes | Product, inventory item, Schedule and Journal Bulk add ask before typed work is lost. A good save asks nothing. While a save or a delete runs, the question names which of the two is not finished. Back between two Journal addresses asks too. |
| Address | Tabs, report dates, the day of the daily inventory report, Compensation dates, the Journal ledger, and the search and filters of Order History and Products are in the address. Save and Cancel on a product return to the same search. A new product returns to the full list, so it is always in view. When a link, Back or Forward opens the same page again, the page follows the address. |
| Dates to choose | Always "From" and "To". Wrong order: "The To date must be on or after the From date." |
| No result | A filter that matches nothing says so and offers to clear it. An empty list says what will fill it. |
| Required field | A star on the label and `aria-required` on the control. The error says what to enter: "Enter a product name." |
| Amount field | 44px touch target, the ₱ inside the box, one focus ring around both. |

### Phone

The owner pages at 760px and below. Above 760px nothing here applies.

| Part | Rule |
| --- | --- |
| Bar at the bottom | Four parts that fit without a swipe from 320px: the pages of the first group (Dashboard, Order History, Reports) and "Menu". Names are 14px and never cut, and each part is 44px or more in both directions. The bar leaves room for the home line of an iPhone. |
| Where the owner is | A page with its own link marks that link. On every other page, Menu is marked and carries the name of the page, for example "Menu" with "Journal" under it. |
| Menu window | Every page in its group, in two columns, with the current page marked. "Signed in as" is under the title, and the shop logo is beside it, because the bar needs its whole width for the names. All pages show at once at 360 by 640. A tap on a page, or the Back button, closes the window. After Close or Escape, the focus is on Menu again. |
| Appearance and Sign out | At the foot of the menu window, at least 16px apart. Every question before leaving stays as it is: unsaved work, and a save without an answer. While the sign-out waits for its answer, the window stays open, and a failure is said there. |
| The phone turns past 760px | A sign-out that waits goes on: one request, and its answer is said on the side that then shows. Turned to a phone, the menu window opens for it. An open menu window closes when the phone turns wide, and the focus goes to the link of the current page in the side menu. When the window that opened for a sign-out is closed, the focus goes to Menu. |
| Phones with wide letters | An Android phone can have a font with wider letters than an iPhone. At 360 in such a font (tested with Verdana), all pages of the menu window still show at once, a name of two words in the tabs takes two lines, the second sorting list goes under the first, and an amount stays whole in its column. |
| Text | 14px or more for labels, badges, card headings, help, counts and notes (`--ui-label-text`, `--ui-badge-text`, `--ui-small-text`). Above 760px these stay 13px. Staff screens do not change. |
| Keyboard focus | It stops above the bar, never behind it. |
| Tables with money or more than four columns | One card for each row. Compensation records and adjustments, Order History and the items of an order show every figure without a swipe. An amount that is compared from card to card stands at the right edge, at the same place in each card. Edit, Delete and Details are in the card. |
| Sorting cards | A card has no headings to tap, so "Sort by" and "Direction" stand above the cards. They change the same sorting as the headings. "Direction" uses shop words: "Newest first" for dates and order numbers, "Largest first" for amounts, "A to Z" for names, and their opposites. Others name what comes first, for example "Parked first" or "Active first". Categories say "Menu order" and "Reversed". |
| Buttons in the page header | They use the whole width. When they need two rows, each row is filled. A red button, such as "Void order", keeps its own width. |

### Admin pages

| Page | Contract |
| --- | --- |
| Dashboard | A page of widgets. See [Dashboard widgets](#dashboard-widgets). Two business days on one date are two bars and two rows. |
| Order History | "No orders match" with "Clear filters" when filtered, "No sales orders" when there are none. Rows per page sits beside the page buttons. |
| Products, Categories | The setting that shows a product or category on the POS is called "On the menu". Its values stay Active and Inactive. The place of a category in the order is its "Sort number", here and in Inventory. |
| Inventory item | "Sizes and storage" sits between Item details and Item settings. It saves with the item. |
| Recipe | Its own card under the product, with its own Save button. Leaving asks about the product, the recipe or both. "Save product" with an unsaved recipe asks in a window. |
| Buy list | The page of the owner for what staff see under Buy on Restock. Loading, failed and empty use the shared parts. |
| Deliveries | Own page and menu link, truck icon. Notices use the shared notice. |
| Staff | Status is a switch with its word beside it. Username and Password are marked as required. |
| Password and PIN | One Show button per field. Showing one hides the other. The button says "Save password or PIN". Before the save, the window says that a new password or PIN signs out the tills that use the account, at their next action. After the save, it says so again. No text says "credentials". |
| Government ID | Shows the last characters only. Change then Save with nothing typed keeps the number. "Remove" clears it when the window is saved, says so first, and can be undone until then. |
| Compensation | The three tabs share their dates. A link, Back or Forward to this page sets the dates again and clears the chosen person. On the same tab, a window that is open stays, with what was typed. When Back or Forward changes the tab, the window closes. A save or delete that was still running then reports its result above the tab that is open. Payslip dates look like every other date. The button is "Download payslip". After a record or an adjustment is deleted, the focus goes to the message that says so, once. The names of Edit and Delete on a record say its date as the page shows it, for example "26 Dec 2026". Both are the same at every width. |
| Salary taken from the drawer | A card between the tabs and the filters, on all three tabs, with an amber border while something waits. The note on a payslip stays out of its picture. |
| Journal | One ledger at a time, with Activity and Bulk add tabs. A suggestion is marked as suggested until it is saved. The balance changes only when a deposit or withdrawal is saved. "Refresh list" in Bulk add also reads the ledger again. A refresh that fails keeps the rows and the typed amounts. A row that was not typed over follows a new suggestion. |
| GCash in the Journal | Bulk add shows the total to move at the top with what it leaves out, and only the total in the bar that stays on the screen. The reminder of a withdrawal stays above the ledgers until "Done". |
| Gaps in cups and lids | A card after the cup report of the day. Gaps come first, then counts that were changed or half done. Items without a gap are only counted. |
| Level pictures | On owner pages the drawing always stands beside its word. In the Inventory list a target sits under its label, so those rows are taller. |
| Reports | The title is "Reports" on every tab. The dates stay in the address. |

### Dashboard widgets

The page answers three questions in this order: how is the day going, what needs the owner, and where to go next. The order is the same at every width, for the eye, the keyboard and a screen reader.

| Widget | Shows | Goes to |
| --- | --- | --- |
| 1. Trading day | "Current trading day" or "Latest closed trading day", Open or Closed, the business date, then gross sales (largest), completed orders, cash sales, online sales, average order value and cash tips | "Open report": Reports from and to the business date, at Daily reconciliation |
| 2. Needs your attention | One cell for each alert, most serious first: Cash, Cups and lids, Buy, Payday, Salary, Journal. No alert, no cell | The place that each alert names. Cash: Reports for the 7 days of the alert, at Daily reconciliation. Cups and lids: Daily inventory of the first gap's day, at "Gaps in cups and lids" |
| 3. Sales trend | Cash and online bars for the trading days in the last 14 dates, and the same numbers as a table under "Read sales values" | "Open report": Reports for the last 14 dates, at Daily reconciliation |
| 4. Top base products | Five products of the last 14 dates with quantity, revenue and a bar, variants combined | "Open report": Reports for the last 14 dates, at Product sales |

For a screen reader, the four "Open report" links end in their own widget: "Open report: Cash", "Open report: Top base products".

The widgets follow the room beside the menu, not the width of the browser, because the menu can be closed.

| Room beside the menu | For example | Trading day | Attention | Trend and products |
| --- | --- | --- | --- | --- |
| More than 836 | Browser at 1440 or 1180, menu open or closed | Six figures in one row, gross sales wider | Three cells in a row | Side by side, same height; the chart fills it |
| 761 to 836 | Browser at 1080, menu open | Two rows of three | Three cells in a row | Side by side, same height |
| 760 or less | Browser at 820, menu open or closed | Two rows of three | Two cells in a row | One above the other |
| Browser at 760 or less, menu at the bottom | 375 | Three rows of two | One cell in a row | One above the other |

At 1180 × 820 and at 1080 × 810 the six figures, the attention heading and the first row of alerts are visible without scrolling. The owner never has to scroll to learn that something needs him. All amounts in one row line up, and two amounts such as ₱123,456.00 fit beside each other. A long product name goes on to a next line and is never cut off.

Three to a row: four alerts are 2 + 2 and five are 3 + 2, so no row has a hole. A cell that is alone in its row has its action beside its words, not at the far edge.

| State | Contract |
| --- | --- |
| Loading | Each widget keeps its title and says what it loads. A slow widget never holds back another. The alerts show one line, "Checking…", until all have answered or one second has passed. Then every cell is at its fixed place, and a slow one says "Checking…" there. |
| Checked again | When the owner comes back to the page after a minute or more, the alerts and the sales figures are read again. The old ones stay until the new answer is in, unless they are of another day: see the next row. An open list stays open, and the keyboard stays where it is. |
| After midnight | Nothing of yesterday stays on the page once a new read starts, and this rule wins over the others. The widgets go back to "Loading" and the alerts to "Checking…". If the keyboard was on a link that goes away, it moves to the title of that widget. |
| New read failed | The last figures or alert stay, with one line: "These figures could not be updated. They are from 4:35 PM." and "Try again". An alert says "This could not be updated. It is from 4:35 PM." The time is when that read started. The three sales widgets each show the line, and a screen reader hears it once. Nothing stays when the server says that the account has no access: then the widget is as after a first failure. "Nothing to do" does not stay either, because something can have come up since. |
| First read failed | The widget says what could not be loaded and has its own "Try again". The others stay. Widgets 1, 3 and 4 share one answer from the server, so they fail and recover together: "Try again" on one sets all three to loading, and a screen reader hears the failure once. After a good retry, the keyboard goes to the title of the widget where it was asked. |
| Mark | A small warning mark stands beside "Needs your attention" only while there is an alert. A screen reader skips it, because the words say the same. |
| Empty | One short line. All alerts clear: "Nothing needs your attention." and what was checked. |
| Alert cell | Not a link. It holds its words, one action link and, when needed, one button. |
| Long alert | The first three lines, then the button "Show 2 more", which opens the rest in place and becomes "Show less". The focus stays on it. The largest shortage of cups and the ₱ sum of the cash alert are always among the first three. |
| Buy | "Urgent:" and "Not urgent:", five names in all. The others are "and 2 more on the Buy list", because the link shows them. |
| Dates | `26 Dec` on this page, from `ui/format`. The day and the month never stand on two lines. The year shows only when the latest trading day is in another year. Under the bars stand day numbers, with the month at the first bar and where it changes. The reports keep the year. |
| Sizes | No text under 14px. Links and buttons are at least 44px high. Colours come from tokens only. |

A link to a part of a report scrolls to it once its data is there, and its heading takes the focus. This happens once: not after a reload, Back or a change of date, and not when the owner has already moved on. On a day without counts, the Cups link lands on the message that says so.

**What moved**

- The trading day is above the alerts, so alerts cannot push the sales figures down. Gross sales comes before completed orders.
- Alerts are cells and no longer full-width rows. Only the action is a link.
- The lines "and 2 more" for cups and "2 more days with no salary recorded" are gone, because the rest now opens in place.
- The single error for the whole page is now one for each widget, with "Try again" in place of "Refresh the page".
- Removed text: "Paid orders" under Completed orders and "Cash and online" under Gross sales.
- Top base products without sales says "No sales in the last 14 dates." and no longer "No sales in this range."
- No figure, alert or link was removed.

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
| Header row | 64px, one row: logo, title, Cashier, business date with day type, Menu. At 900px and below, a connection error takes a second row, so the title and the cashier stay readable. On a phone the cashier button shows only the name, on two lines if needed, and the type of the day is only in the Menu window. See [Staff screens on a phone](#staff-screens-on-a-phone). No-open-day, checking and connection-error states keep their current words and "Try again". |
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

## Staff screens on a phone

At 760px and below. Above that nothing here applies. Known: from 761 to 767px wide some older rules for small screens still apply, so the first line of Restock is centred there. On Take Order there is no order bar at these widths, and Charge is at the bottom of a long page. Both are older than these rules and will be repaired later.

| Part | Contract |
| --- | --- |
| Header | The whole title, on two lines if needed, with the date under it. The name of the cashier has two lines too. A longer name is cut at the end, and is whole in the cashier window. With no day open, "No business day open" and "Open a day to record sales" have a row of their own below the title. They stand side by side, or one below the other when the font of the phone is too wide for that. The type of the day is read out and stands in the Menu window. "No connection" and "Still saving. Do not save again yet." hang below the header in one line of 20px, over the empty top of the page, so nothing moves. |
| Order bar | Fixed to the bottom of the screen while Park and Charge are out of sight. With items in the order: the number of items, the total and "View order". An order that is completed or void says which, in place of the number. With no order open and orders parked: "Parked (2)", which opens that window. Otherwise it says "No items yet", with no button. It never comes with the first item: it would cover the size that was tapped and take the next tap. It is as high as the row with Park and Charge and covers that row until it is whole, so the two never show together. When the bar goes while it has the focus, the focus moves to the heading of the order. |
| Tap on a size | Changes the bar and does not move the page, so a second tap at the same place adds a second item. A screen reader hears the new amount due once, from the order. The bar is not a live region. After 1 second without an answer the bar says "Adding…" for a first item, and after 2 seconds "Saving…" for a later one. |
| To the order | "View order", Resume and "Take payment" on Close Day bring the order into view, with the focus on its heading. |
| Back to the products | "Back to products" is at the top of the order. After "View order" it returns to the same place in the products, otherwise to their start. Park, "Discard empty order" and "Start new order" also go to the start, with the focus there. |
| Editing sold out | The bar stays above the order bar, and messages stay above both. Done keeps the place in the products. |
| Messages in the order | A short message stays above "Amount due". While an error box shows, such as "No reply from the shop system", there is room for it below "Amount due", so the whole order can be scrolled clear of it. |
| Categories | A tap shows the heading of the category below the header, not under it. |
| Tables | "Cup / lid balance" on Close Day and the entries of Cash & Expenses show each row as a card, with the heading above each value, and never scroll sideways. The parts keep their table roles. |

## Schedule

Previews: [desktop](preview/schedule-desktop.png) · [iPad width](preview/schedule-ipad.png) · [edit a shift](preview/schedule-edit-shift.png)

| Area | Contract |
| --- | --- |
| Grid | One row per active staff member, seven day columns, no sideways scroll at 1180px or wider. Long names wrap. Today is marked by a line and colour. |
| Cell | Start over end, or "Off". Every editable cell is a button, 52px high, named for a screen reader, for example "Mara Santos, Wed 30 Dec, 8:00 AM to 4:00 PM". |
| Edit shift | Window with Start and End at 44px, "Give this shift to" (people off that day, times kept), "Set day off", Cancel, Update. It changes the page only: "Save week" still saves. A new shift starts at 7:00 AM to 3:00 PM, as today. On a phone "Set day off" has its own row, with Cancel and Update together below it. |
| Checks | End must be after start, shown beside the field before Update. A midnight end keeps working. |
| Event note | First row, same window pattern, 200 characters. The cell shows two lines; the window shows all of it. |
| Nobody on duty | The day heading shows today's words, "Nobody is on duty". |
| Copy | "Copy week" and one Copy per day, named "Copy message for Sun 27 Dec". Both stay in read-only weeks. The button says "Copied" for 2 seconds. If the browser refuses, the text opens in the standard window, selected. When the week is not saved, a window asks first: "Save and copy" or Cancel. A save that fails copies nothing, and the window stays open and says why. |
| Week | Previous, following, "This week", "Next week". The date range is the heading. Unsaved changes show a badge and still warn before leaving. |
| States | Loading; load failure hides the old grid; save failure keeps the edits, is titled "Schedule not saved" and says what to do next; when the week was saved again meanwhile, the message lists the changes on the page, for example "Anna Reyes, Mon 28 Dec: Off", and has the button "Load saved schedule". That button asks first when there are changes. After the load, the list shows only what the week on the page does not have yet, so it gets shorter while the changes are made again. After a save, what is left stays, with "Schedule saved. These changes are not in it yet:". Leaving the week asks while changes are listed. "Dismiss" asks "Remove this list?" first when changes are listed, and then moves the focus to the week heading. "Save and copy?" shows the same message, with that button in place of "Save and copy"; "Schedule saved". No active staff: a line that links to the Staff page. Rows come from the week's own shifts and days off, so a failed staff list cannot blank the grid. |
| Read-only weeks | Same grid with plain cells and today's explanation. The "Copied from the week of…" note stays. A past week that was never saved says so. |
| Inactive staff | They appear in a saved week up to and including today, because they may have worked today. In a week that can be edited, their row says "Inactive" and has plain cells, but today's shift can be changed or taken out. The line under the title says so. The server leaves them out after today. |
| Below 1180px | One day at a time with a seven-day picker, same cells as a list. A day with nobody on duty says "None" in the picker. Never a 2,000px strip. |

## Restock

One page for staff. The owner sees the same parts, without Refill, on the Buy list. The columns follow the room of the page and not the browser, because the owner has a menu beside it.

| Room | Layout |
| --- | --- |
| Above 760px (staff at 1440, 1180 and 820) | Refill the counter on the left, Buy on the right, both from the top. Under them, over the whole width: Count again, Cannot tell yet, then the items that have enough. |
| 760px or less (a phone) | One list under the other: Refill, Buy, Count again, Cannot tell yet, enough. |
| Buy list of the owner | Buy on the left. Count again and Cannot tell yet on the right. One column at 820 and below. |

| Part | Contract |
| --- | --- |
| Item | The name with its badge, what to do in bold, then the facts. A dot stands between all facts, also after "Storage is below the owner's limit". No text runs from one side of the page to the other. |
| Order | The most urgent first, down the left column and then down the right one. No fact, word or number is removed. |
| An empty part | One line. The other list then uses both columns. |
| Last item of an odd number | In Cannot tell yet it has the whole row. |
| Links at the top | Only at 760px and below, one for every part. Above that, Refill and Buy are at the top already, and one link alone says nothing. A link moves the focus to the heading, clear of the header. |
| States | Loading, failed, no count yet, nothing to refill and nothing to buy keep their words. |
| Left open | It reads the list again when the person comes back after a minute or more. When that fails, the list stays, with "The list could not be loaded again, so it may be out of date." and "Try again". |

## Deliveries & wastage

The staff screen and the owner page share the layout, the fields and the list of entries. They stay two forms, because their rules differ.

| Room | Layout |
| --- | --- |
| Two columns of 400px fit (1440 and 1180, staff and owner) | The form on the left, the entries of the day on the right. Both start at the same height. |
| They do not fit (820 and 375) | The form, then the entries of the day. |
| Type and Enter by | Side by side when they fit, else one under the other, for example for the owner at 1180. |
| History (owner) | Under both, over the whole width. |

| Part | Contract |
| --- | --- |
| Order of the form | Item, Type, Enter by, the amount, the total, Recorded by (staff), Reason, Save. |
| Total | With the amount it is made from: "This saves 4 packs of 50 = 200 pieces". No room is kept for it while it is empty. It is hidden while the text in Item is not a choice, and the typed numbers stay. |
| Save at 1180x820 | In sight without scrolling, also with a packed item and its total. |
| Messages | After a save, an error or "Not saved", the message scrolls into view, for staff and the owner. |
| Entry | Item, type, "Added 200 pieces" or "Removed 200 pieces" with the reason, then the person and the time. An old entry stands in the one that replaced it, marked "Old entry, not used". When the item is not in the list and the entry has no unit: "Added 200 (unit not known)". |
| Text size and targets | On a phone, fields have text of 16px or more. Every target is 44px or more. |
| Left open | The day and its entries are read again when the person comes back after a minute or more, for staff and the owner. Never while something is typed, saved or fixed. When it fails, the list stays with the same words and "Try again" as on Restock. For staff, that button is off while the form is in use. |
| No open day | "Check again" reads the day at once, and "Checked at 9:00 AM." is the time of the last good read, also of the one on return. When a day is open, the form comes with the focus on the day. |
| States | Loading, failed, no open day, no entries, saving, not saved, saved, a likely repeat and a day that closed keep their words. |

### Rules that differ, and stay as they are

| Rule | Staff | Owner |
| --- | --- | --- |
| What is in one pack | Comes from the item. Without a size there, packs are off. | Is typed. An item with a size fills it in. |
| 0 as an amount | Can be saved as a total amount, not as packs. | Is refused. |
| Another packed item is chosen | The amount is emptied. | The number of packs stays, the size changes. |
| After a save | The type goes back to Delivery. | The type stays. |
| Longest typed reason | 120 characters. | 80 characters. |
| Recorded by | Can be chosen. | The person who is signed in. |
| While a save runs | The fields are off. | The fields keep the focus and cannot be changed. |

### Words that differ, for a later agreement

The words belong to the work on corrections. This change adds only the words of the search box.

| Place | Staff | Owner |
| --- | --- | --- |
| Empty item field | Select item | Choose an item |
| Main button | Record movement | Save delivery, Save wastage |
| After a save | Movement recorded. | Delivery saved, Wastage saved |
| Heading of the list | Today's entries | Entries of this day |

### Facts that must stay

| Fact | Place |
| --- | --- |
| "They would count twice." | Owner form, above the amount, for a delivery. |
| An entry can be fixed until the business day closes | Staff form, at the top. |
| "Mistake, counts as 0" | A badge beside the item of the entry. |
| "(not in use)" | The Item filter of the History. |
| "Go to history" | Owner page, on the line of the open day. |
| "Only entries of the open day can be fixed." | The History, as today. |

### Item search

A shared part, `ui/SearchSelect.tsx`. It follows the ARIA combobox pattern with a list.

| Case | Behaviour |
| --- | --- |
| Opens | Only on a tap, a click, typing or an arrow key. Focus alone does not open it. It scrolls to the chosen item, which has a tick. |
| Type or paste | The list keeps the items that have every typed word in their name, size or category, in any order. Capitals and accents do not matter. An exact name is first. The number of matches is read out. |
| Marked item | The only match, or the only exact name. Otherwise nothing is marked until an arrow key is used, so Enter cannot take the wrong item. |
| Enter | Takes the marked item. It never sends the form, also when the list is closed. |
| Tab | Takes the marked item and goes on. |
| Escape | Closes the list and keeps the text. In a window it does not close the window. |
| Tap on a row | Takes it. A drag scrolls and never chooses. A second tap on the same place reaches nothing under the list. |
| The same item again | Changes nothing else in the form. |
| Clear and open | Two buttons of 44px each. Clear removes the choice and keeps the focus. |
| Text that is no item | Nothing is sent. "Choose an item from the list." shows when the person leaves the field or saves. The earlier choice is kept until another item is taken or the field is emptied. |
| No match | "No item matches." in the list, and read out. |
| No items at all | "There are no items yet." |
| Order | By name, then by size, for staff and the owner. |
| Enter with more than one match | "Use the arrow keys to choose one." at the top of the list, and read out. It goes away when an arrow key marks a row. |
| A long name | When the field cuts the chosen name, all of it stands on a line below. Otherwise there is no such line. |
| Items with one name | A row shows the size and the category. The field shows the size. When name and size are equal, the category is added everywhere, also in entries and messages, then the unit. Items with the same name, size, category and unit cannot be told apart. |
| An item switched off meanwhile | When only the server knows, nothing is saved and the form asks for another item. |
| Which items | As today: items in use for the owner, the items of the closing count for staff. |
| While a save runs | The field shows the item that was sent. |
| After a save | The field is empty, closed and has the focus. |
| Typing help | Autocorrect, capital letters, spelling and autofill are off. |
| Room | Rows of 44px, four or more when there is room and fewer when there is not. With a touch, the field goes under the header, so the list has room above the on-screen keyboard. It opens upwards when there is more room there, and stays there while it closes. |
| Filter in the History | "All items" when empty. Text that is no item goes back to the filter in use when the person leaves the field. |

Not checked, on a real iPad: whether the list fits above the on-screen keyboard, and whether the keyboard covers the amount, Save or the message.

## Opening and Closing counts

Both screens share one form, and one page for a saved count. The count keeps its two steps, "1. Counter" and "2. Storage".

| Room | Layout |
| --- | --- |
| Wider than 900px (1180) | Two columns of items. "Submitted by", "Shift lead", the switch between words and pictures and the fill from the last closing count stand in one band above. |
| 900px or less (820 and 734) | One column of items. The name, the field, its words and the buttons of an item are on one line. |
| 760px or less (phone) | One column. The buttons of an item go under its field. In storage, the words of an item with the buttons −¼ and +¼ have their own line under them. Nothing is cut at 360px. |

**Why two columns, and not rows from left to right.** The list has five short categories. In rows across the page, each category needs its own heading line and leaves a hole when it has an odd number of items. In a trial with 16 items that made the list about 1,030px high. Two columns need about 735px, and only that fits two screens. Two columns also let a reason or a note open without moving the items of the other column.

| Part | Contract |
| --- | --- |
| Order | The left column from top to bottom, then the right one. Tab, "Next" and the next key of the iPad keyboard follow it. |
| Columns | A category starts the right column when both columns are then about equal. Otherwise the category is split, and its heading is repeated for the eye only. The place of an item depends on the sheet, not on what is typed, and is the same in both steps. |
| Still to count | "13 left" stands in the bar with the steps, "Next" and "Submit". The bar stays under the header while the page scrolls. The number is for the step on screen. When that step is done, the bar says how many are left in the other. |
| What is counted | A 0 is counted. An emptied field is not. An item with an open one needs both answers. In a correction, a saved answer is counted. |
| Next | It goes to the first question without an answer. When only the level of the open one is missing, it goes to that question. A second press goes on, and comes back later. |
| Submit | In that bar, at the top, because the on-screen keyboard of the iPad covers the bottom of the page. What is missing for it is said under the bar. While "Go to 2. Storage" is the way on, Submit has the secondary look. It still works, and asks about the missing items. |
| Words or pictures | The switch belongs to the counter step. It stands right of "Shift lead". On Opening at 1180 the fill box has that place, so the switch is under the two selects. |
| Pictures | When an open one is asked with a number, the drawing stands beside its name above 900px. Everywhere else it stands above the name. |
| Fill | The result, for example "Filled 11 items from the closing count of 26 Dec 2026.", takes the place of the rules in the green box, and a screen reader says it. In storage, the advice to change a number if stock came in or went out stays under it. The list below does not move, and on a phone its rows keep their height. At 1180, the row of an item stored by pack can grow by 2px. |
| Last count | The words give the date, and the button beside them gives the amount: "Last count, 26 Dec" and "Use 100". |
| Item note | The button "Note" opens the field. As before, only a counted item can have one, and a screen reader says so on the grey button. A kept note is open. |
| Height | At 1180x734 with 16 items and no note open, each step is at most 1,468px, also after the fill and with pictures. In words, 40px of that stay free while the notice about an earlier open day shows. |
| Text size and targets | Text is 14px or more, and in fields 16px or more. Every target is 44px or more. |
| No open day | As on Deliveries & wastage: "Check again", and a check when the person comes back after a minute or more. Not while typed numbers wait for a day. One check runs at a time, and a late answer never replaces an open count. |
| States | Loading, failed, no open day, nothing to count, unfinished, a newer count, a correction, counting again, saving, refused and saved keep their words. |
| Not changed | What is saved and its save ID, the storage fill at opening only, the reasons for gaps, the limits, the questions before saving, and the drafts on the device. |

## Dark mode

| Part | Rule |
| --- | --- |
| Choice | Light, Dark or Automatic, kept on the device as `ucm.theme.v1`. A missing, unknown or blocked value means Light. An open tab follows a change made in another tab. |
| Control | The shared choice buttons. POS: in the Menu, above Sign out. Owner pages: the Appearance button beside Sign out opens a small window. It shows its word in a window of 1000px or taller. Anywhere else there is no room, so it shows only its icon. |
| First paint | `public/theme.js` sets the mode before anything shows. It is a file and not inline, so a stricter script policy also allows it. |
| Browser parts | `color-scheme` and the `theme-color` tag follow the mode, so date fields, lists, scroll bars and the browser bar match. |
| Surfaces | Page, then panel, then the chosen tab or an open item list: each step is lighter. Lines inside an open list use `--raised-border`; the item under the mouse and the chosen item (green) are a step lighter than the list, `--raised-hover` and `--raised-chosen`. Shadows are dark in both modes. No pure black. |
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

- On a phone, Take Order keeps the products above the order. See [Staff screens on a phone](#staff-screens-on-a-phone).
- The owner pages have their own phone rules. See [Phone](#phone).
- Light is the first look on every device. See [Dark mode](#dark-mode).
- Known limit: when no business day is open, the last closed day on Close Day shows cups and lids without their sizes, so two sizes of one cup have the same name. The server sends sizes to staff only while a day is open. The screen can show them when the closing record or a list for staff has the size.
- No new animation. Existing reduced-motion rules stay.
