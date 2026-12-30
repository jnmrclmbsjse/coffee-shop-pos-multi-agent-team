# Consistent admin screens and an iPad-first Take Order

> Authoring mode: `default`

Created: 27 Dec 2026 · Updated: 30 Dec 2026 · Verified against: `origin/master` at `797955d`
Status: in progress. The owner asked for the work to start on 27 Dec 2026.

## Overview

**The problem**

- Cashiers on the shop iPad see 1 whole product out of 17, and less than one whole order line, before they scroll.
- The Charge button loses its words when it is tapped, because the text and the button become almost the same colour.
- The admin pages use different sizes, buttons, tables, dates and money formats for the same things. The Schedule page is 2,000 pixels wide and shows about 4 of 7 days.
- The evidence is the [design audit of 27 Dec 2026](../../design/audit-2026-12-27/design-audit.html), measured on sample data and a simulated iPad.

**What changes**

- A cashier sees at least 6 products and at least 4 order lines at once, with larger text and buttons.
- The owner plans a whole week on one page.
- Every admin page has the same header, tabs, filters, table, buttons and windows.
- A new page cannot quietly bring back its own styles, because an automatic check stops it.

**Who it is for**

Cashiers and shift leads on the shop iPad Air. The owner and administrators on a computer.

### Stories

| As a | I want to | So that | Where |
| --- | --- | --- | --- |
| cashier | trust that every button and colour reads correctly | I never guess what a button does | [Every button and colour reads correctly](#every-button-and-colour-reads-correctly) |
| cashier | see more of the menu at once | I find a drink without scrolling | [Products fit two across](#products-fit-two-across) |
| cashier | check the whole order at once | I catch a mistake before payment | [The order is short and clear](#the-order-is-short-and-clear) |
| shift lead | reach every POS screen from one Menu button | the links do not take space from selling | [One Menu button on every POS screen](#one-menu-button-on-every-pos-screen) |
| owner | see and change a whole week on one page | I spot gaps in the week at once | [A whole week fits on the Schedule page](#a-whole-week-fits-on-the-schedule-page) |
| owner | find the same controls in the same place on every page | I do not relearn each page | [Admin pages match](#sales-menu-and-stock-pages-match) |
| shift lead | complete a stock count without a very long page | I finish opening and closing sooner | [Stock counts are quick to complete](#stock-counts-are-quick-to-complete) |

**Preview:** [Take Order](preview/take-order-landscape.png) · [Menu button](preview/take-order-menu.png) · [Schedule](preview/schedule-desktop.png)

## Usage scenarios

### Taking a five-item order: a change to existing behaviour

- **Kind** (`kind`): `change`
- **Title** (`title`): Taking a five-item order
- **Persona** (`persona`): `{ role: "cashier" }`
- **Situation** (`situation`): A queue at the counter. The cashier holds the iPad sideways.
- **Today** (`today`):
  1. The cashier scrolls to find each drink.
  2. The cashier taps a size.
  3. The cashier scrolls the order to check it, one line at a time.
  4. The cashier taps Charge, and its words disappear.
- **What goes wrong** (`whatGoesWrong`): The links and the headings use the space. A wrong line is easy to miss.
- **After** (`after`):
  1. The cashier finds the drink among at least 6 on the screen.
  2. The cashier taps a size.
  3. The cashier taps the item name to add "Less ice" and a note.
  4. The cashier reads the order back from one screen.
  5. The cashier taps Charge and still reads its amount.
- **Why it is better** (`whyBetter`): Less scrolling, and the order is checked before payment.

### Going from selling to the closing count: a change to existing behaviour

- **Kind** (`kind`): `change`
- **Title** (`title`): Going from selling to the closing count
- **Persona** (`persona`): `{ role: "shift lead" }`
- **Situation** (`situation`): The end of the day.
- **Today** (`today`):
  1. The shift lead finds Closing among nine links across the top.
  2. The shift lead scrolls a page of about 3,000 pixels to count 16 items.
- **What goes wrong** (`whatGoesWrong`): The links are always there and take room from selling. The count is long.
- **After** (`after`):
  1. The shift lead taps Menu.
  2. The shift lead taps Closing, under Stock.
  3. The shift lead counts in compact rows, with the number still to count on screen.
- **Why it is better** (`whyBetter`): One more tap to change screen, in return for more room on every screen.

### Planning next week: a change to existing behaviour

- **Kind** (`kind`): `change`
- **Title** (`title`): Planning next week
- **Persona** (`persona`): `{ role: "owner" }`
- **Situation** (`situation`): Sunday evening, at a computer.
- **Today** (`today`):
  1. The owner scrolls sideways through seven wide cards.
  2. The owner uses small, unstyled time boxes.
- **What goes wrong** (`whatGoesWrong`): The owner cannot compare days or see who works too much.
- **After** (`after`):
  1. The owner opens next week and sees every person and all seven days.
  2. The owner clicks a cell and sets the start and end.
  3. The owner saves the week.
  4. The owner copies the message for the staff chat.
- **Why it is better** (`whyBetter`): Gaps show at once.

## Context

The owner asked for a full design audit because paddings, forms, navigation and tables differ between pages. The audit's answer was: no redesign of the admin side from scratch. It needs one set of shared parts. Two screens need a true redesign: Take Order and Schedule.

The styles are one file of 12,107 lines with 30 text sizes, 109 padding settings and 21 screen-width breakpoints. The design contract is [UI-SPEC.md](UI-SPEC.md).

## Related and conflicting work ✅

Searched on 27 Dec 2026: open issues and pull requests in the project's own repository, `docs/`, and the other sessions on this computer.

- Issue 174, "one consistent product interface" (delivered): **conflict**. It fixed the nine POS links in a visible strip, their order, and the admin groups Workspace, Catalog and Operations.
- Issue 349, "use the full POS workspace when the menu is hidden" (built and live, issue still open): **conflict**. A Menu button makes its "Hide menu" button pointless.
- Issue 173, "Product Experience Consistency" (open epic): **overlap**. This plan's stories go under it. It also holds issue 250, so it stays open after this work.
- Issue 506, compensation and schedule tests (open; the code of its story 503 is merged): **overlap**. It must finish before the Schedule phase.
- The "Project audit and fixes" session: **overlap**. It audits the whole project, screens included. Agree who fixes a shared finding before the first phase starts.

## Decision needed

**Do the nine POS links move into one Menu button?** Taken as **yes**: on 27 Dec 2026 the owner said "do everything". It has its own pull request, so the owner can still decline it.

- **Yes:** every POS screen gains about 116 pixels of height. Changing screen takes two taps instead of one. This reverses a choice made in issue 174, and it ends "Hide menu".
- **No:** the links stay visible in one thin row that scrolls sideways, and "Hide menu" stays. Take Order should still reach 6 products and 4 lines, with little to spare. Acceptance criterion 7, journey `J2`, the second usage scenario and the 64-pixel header are rewritten.

Only the phase "One Menu button on every POS screen" waits for this answer. Link names stay the same either way.

**Assumed, tell us if wrong:** the ten admin links are regrouped into Sales, Menu and stock, Team, and Money. This also changes issue 174's choice. It costs little to undo.

## Goals / Non-goals

### Goals

- [ ] The nine faults from the audit are fixed.
- [ ] Every POS screen uses the shared parts, and Take Order meets the iPad numbers in the design contract.
- [ ] A whole week is visible on Schedule at 1180 pixels and wider.
- [ ] Every admin page uses the shared parts.
- [ ] A new one-off style fails the automatic check.
- [x] A stock count takes no more than two iPad screens for 16 items.

### Non-goals

- Any change to prices, discounts, totals, pay, stock figures or permissions.
- Any change to the database or the server.
- Offline use, hardware, a phone redesign.
- A component library or a new styling system.
- New names for the POS links.

## Technology choices 🔍

No new technology. Uses the existing coffee-shop-pos-v2 stack.

## Dependencies introduced ✅

- New packages: none
- New external services: none
- New environment variables: none

## Architecture

Frontend only, in `apps/web`.

- **Shared parts** go in a new `apps/web/src/ui/` folder. The existing parts in `catalog/components.tsx`, `reporting/components.tsx` and `staff/StaffPageHeading.tsx` move there first, so nothing is written twice.
- **Styles** for the shared parts go in `apps/web/src/ui/ui.css`. Each page that moves over deletes its own rules from `styles.css`, in the same pull request.
- **The style check** is a script in `scripts/tests/`, run by `pnpm check`. It holds a list of allowed values for text size, padding, button height and breakpoint, and the number of places that use each old value. A value outside the list fails. An old value may be used less, never more. It also refuses hover rules without a hover guard and `oklch` mixes with a neutral. The list is a file in the repository, so widening it is visible in review.
- **POS frame** is `staff/StaffWorkspace.tsx`. Its link list and open-day rules stay. Only how they are shown changes.
- **Take Order** splits its 1,063-line page into product list, order panel, line and windows. Saving uses the same calls. One update can already carry choices, note, discount and free upsize together, and the server checks the whole line before it saves.
- **Tests find things by name**, so a changed label or class changes tests. About 30 browser specs use a class name. Each phase updates the specs it touches.

## Phased delivery

Sizes are story points: relative effort, not time. Value scores run from 0 to 15. The product review sized the first draft at 62 points, against 39 in that draft. This version uses the review's sizes and its split. It adds the POS screens the draft had missed.

The work is three parts. Each part is worth having if the next never starts.

| Part | Phase | Points | Value | Waits for |
| --- | --- | --- | --- | --- |
| **Selling and counting on the iPad** (33, sized 40) | Every button and colour reads correctly | 5 | 5 | the overlap agreement |
| | The shared basics exist | 5 | 4 | the phase above |
| | Products fit two across | 5 | 7 | shared basics |
| | The order is short and clear | 5 | 7 | shared basics |
| | One Menu button on every POS screen | 5 | 7 | the owner's decision |
| | Stock counts are quick to complete | 5 | 4 | shared basics |
| | The other POS screens match | 3 | not scored | shared basics |
| **Planning the week** (8) | A whole week fits on the Schedule page | 8 | 4 | shared basics, issue 506 |
| **Matching admin pages** (24, sized 40) | The shared page parts exist | 5 | 4 | shared basics |
| | The admin menu is grouped | 1 | 2 | nothing |
| | Sales, menu and stock pages match | 8 | 2 | shared page parts |
| | Journal is quick to complete | 3 | 4 | shared page parts |
| | Team pages match | 5 | 1 | shared page parts |
| | Old styles and records are cleared away | 2 | 1 | everything above |

The three Take Order phases share one value score, 7. Journal and stock counts share one, 4.

One phase was added on 28 Dec 2026, after the owner used the pages: "Restock and Deliveries use the whole page", 8 points, value not scored. **This size is not yet reviewed.** It is not in the totals above. "The staff screens work on a phone", 5 points, was added on 29 Dec 2026 and is not in the totals either.

One more was added on 30 Dec 2026: "The owner pages work on a phone", 8 points, value not scored. It is not in the totals above.

**Do the parts in this order.** The last part is mostly tidiness. It is reasonable to stop after "Sales, menu and stock pages match".

### Progress

| Phase | Issue | Pull request | Released | Test evidence |
| --- | --- | --- | --- | --- |
| Every button and colour reads correctly | none yet | [517](https://github.com/jnmrclmbsjse/coffee-shop-pos-multi-agent-team/pull/517) | no | Built and reviewed twice: approved on 27 Dec 2026. Merged on 27 Dec 2026. Not yet checked in Safari or on the iPad. [Before and after pictures](before-after/1-buttons-and-colours.html). |
| The shared basics exist | none yet | [519](https://github.com/jnmrclmbsjse/coffee-shop-pos-multi-agent-team/pull/519) | no | Built and reviewed twice: approved on 27 Dec 2026. `pnpm check` passes. Browser run: no new failures. Not yet checked in Safari or on the iPad. [Before and after pictures](before-after/2-shared-basics.html). |
| The schedule fits one page | none yet | [522](https://github.com/jnmrclmbsjse/coffee-shop-pos-multi-agent-team/pull/522) | no | Built and reviewed twice: approved on 28 Dec 2026. `pnpm check` passes. `e2e/schedule-week.spec.ts` passes. Not yet checked in Safari or on the iPad. [Before and after pictures](before-after/3-schedule.html). |
| Products fit two across, and the order is short and clear | none yet | none yet | no | Built. The first code and UX reviews asked for changes, and those are made. The second reviews asked for a safer change of business day and smaller points, and those are made. The full check and the browser tests must run again on these last changes. The Charge window and Open Day were looked at in WebKit, the engine of Safari. Not yet checked on a real iPad. [Before and after pictures](before-after/4-take-order.html). |
| The other POS screens match | none yet | none yet | no | Open Day, Close Day, Cash & Expenses and Order History are built, on the same branch and with the same evidence as the row above. Restock and Deliveries & Wastage are not in it. |
| One Menu button on every POS screen | none yet | none yet | no | Built on top of the two rows above. The second reviews are done, and it now has the last fixes of the Take Order row. The full check and the browser tests must run again on them. The Menu with an open day was looked at in WebKit, the engine of Safari. Not yet checked with no open day or no connection there, or on a real iPad. [Before and after pictures](before-after/5-pos-menu.html). |
| The owner pages match: page parts, grouped menu, sales, menu and stock, Journal and team | none yet | none yet | no | Built. The code and UX reviews are done. It comes after the change that signs tills out when a password or PIN changes. Not yet checked in Safari or on a real iPad. [Before and after pictures](before-after/6-admin-pages.html). |
| The Dashboard is a page of widgets | none yet | none yet | no | Built on `feat/dashboard-widgets`. Design, test strategy and code reviewed on 28 Dec 2026, and every point is fixed. Not yet checked in Safari or on a real iPad. [Before and after pictures](before-after/8-dashboard.html). |
| Restock and Deliveries use the whole page | none yet | none yet | no | Built on `feat/stock-pages`, on top of the Menu and the owner pages. The code and UX reviews are done. The results of the full check and the browser run are in the pull request. Not yet checked in Safari or on a real iPad. [Before and after pictures](before-after/9-restock-deliveries.html). |
| Dark mode for the POS and the owner pages | none yet | none yet | no | Built on top of the rows above. The browser tests check every POS and owner screen in both modes. The code and UX reviews are done. Not yet checked in Safari or on a real iPad. [Light and dark pictures](before-after/7-dark-mode.html). |
| The owner can close the side menu | none yet | none yet | no | Built on top of the dark mode. `e2e/owner-menu.spec.ts` passes in Chrome and in WebKit, the engine of Safari. On 28 Dec 2026 the code review approved version `4b32110` and the UX review approved version `bba4327`. The owner saw the pictures that day, kept the names under the icons, and asked for a small arrow in place of the shadow at the edge of the list. The UX review approved the arrow in version `fdd56294`. The code review asked for changes to it, and those are made. The results of the full check are in the pull request. Not yet checked on a real iPad. [Open and closed pictures](before-after/10-side-menu.html). |
| The owner pages work on a phone | none yet | none yet | no | Built on `fix/phone-owner-pages`. `e2e/owner-phone.spec.ts` fails on the old pages and passes on the new ones. The first two reviews asked for changes, and those are made. Not yet reviewed again. Not yet checked on a real iPhone. |

### Dark mode

The owner raised this on 27 Dec 2026 and then said "do everything", so it was built last. The size was a first estimate of 8 points.

- **What:** a choice of Light, Dark or Automatic for the POS and the owner pages. Automatic follows the device, also while the app is open. Each device remembers its own choice.
- **Where:** on the POS in the Menu, above Sign out. On the owner pages beside Sign out, on the button with the half-dark circle. The sign-in pages follow the choice.
- **At first:** Light, so that no screen changes by itself.
- **Open:** set how long a browser keeps `theme.js`. It is a change to the release setup, so it is its own pull request.
- **Always white:** payslip pictures and anything printed.
- **Rules:** [UI-SPEC.md, Dark mode](UI-SPEC.md#dark-mode).
- **Tests:** `e2e/dark-mode.spec.ts` measures every screen in both modes. `ui/theme.test.tsx` covers the remembered choice.

### The owner can close the side menu

The owner asked for this on 28 Dec 2026: "make the sidebar of admin app toggleable". Authoring mode: default. Size: 5 points, a first estimate that no reviewer has checked. It waits for the owner pages and the dark mode, because both change this menu. UX and QA reviewed the first draft on 28 Dec 2026, and this text holds their corrections.

- **Why:** the menu takes 228px. On an iPad held upright (820px) that is more than a quarter of the screen.
- **What:** one button at the top of the menu makes it narrow, with a short name under each icon, and makes it wide again. Every page stays one tap away. The contract is in [UI-SPEC](UI-SPEC.md), "Closing the side menu".
- **Decided by the owner, 28 Dec 2026:** names stay under the icons (88px). An arrow, not a shadow, shows that the list has more links.
- **Non-goals:** the POS Menu, the menu at the top on a phone (760px and below), a menu that closes by itself, an order of links that the owner can change, and new width rules for pages that follow the width of the browser today.
- **Technology:** No new technology. Uses the existing coffee-shop-pos stack.
- **Rollback:** revert the pull request. The remembered choice is then ignored.

Must be true:

- [x] M1. One tap closes the menu and one tap in the same place opens it, on every owner page. Nothing typed on the page is lost, and the page does not load again.
- [x] M2. The device remembers the choice after a reload and a new sign-in. With no choice, a damaged choice or blocked storage, the menu is open.
- [x] M3. A reload with a closed menu never shows the open menu first.
- [x] M4. Closed, every link and Sign out show their name under the icon, and a screen reader finds the same names as before. Every target is 44px or more in both directions.
- [x] M5. No sideways scroll at 1440, 1180 and 820, with the menu open and closed. Wide tables unfold columns in the free space.
- [x] M6. At 760px and below nothing changes, and there is no such button. The automatic test compares the open and the closed choice on the new version only. Against the version before (`ab26e56`), 12 pictures were compared by script on 28 Dec 2026, at 760, 390 and 375px, in light and dark, also with a failed sign-out. All were identical.
- [x] M7. On a short screen the menu button, Sign out and Appearance stay in sight, and every link can be reached.
- [x] M8. When sign-out fails with the menu closed, the whole message is readable.

| Case | Level | Asserts |
| --- | --- | --- |
| `MenuButton_WhenPressed_KeepsTheTypedAmount` | unit | A typed value and the address stay, the page makes no new request, and focus stays on the button. |
| `MenuButton_InBothStates_SaysWhatItDoes` | unit | One button with one fixed name, and `aria-expanded` true or false. |
| `MenuChoice_AfterAReload_IsRemembered` | unit | Closed stays closed after a new mount, and after sign-out and sign-in. Open stays open. |
| `MenuChoice_WithBadOrBlockedStorage_IsOpen` | unit, data-driven | Unknown text, empty, and storage that throws on read or write. The button still works, and the choice holds on the next page of that visit. |
| `ClosedMenu_ForAScreenReader_KeepsEveryName` | browser | The same links, groups and buttons by role and name as when open. The unit tests load no styles, so they cannot prove this. |
| `ClosedMenu_OnEveryOwnerPage_LeavesNoSidewaysScroll` | browser: 1440, 1180, 820, both states | Page width on every page. On one page also: 44px in both directions, and the bar of the current page, in light and dark. |
| `ClosedMenu_WithMoreRoom_UnfoldsTheColumns` | browser, Order History | At a width where Tip and Change owed fold with the menu open: they are columns when it is closed, and fold again when it opens. |
| `ClosedMenu_AfterAReload_NeverShowsTheOpenOne` | browser | Every width of the menu, recorded by an observer from before the page loads. None is the open width. |
| `ClosedMenu_WhenALinkIsTapped_OpensThePageAtOnce` | browser, touch | One tap changes the page. |
| `MenuList_WithMoreLinks_ShowsItAtTheEdge` | browser: 1180 by 600, both states, light and dark | An arrow shows on each side that has more links, and is gone at that end. Its contrast is 3:1 or more, it lies over no link, a tap on it opens nothing, and the list keeps its place. |
| `MenuList_AtEveryScrollPlace_ShowsNoPartOfALink` | browser: 1180 by 600, both states | From the start to the end in steps of 7px: no link or group name is cut or lies under an arrow, and the links move by the scroll only. |
| `MenuList_OnEachPage_HasAWholeLinkAtTheTop` | browser: 1180 by 600 and by 734, both states | On five pages: the current page shows, no link is cut, and no hole stands at the top of the list. |
| `MenuList_WhenTheIpadTurns_KeepsTheCurrentPageInSight` | browser: 820 by 1106, then 1180 by 734, both states | Compensation is whole and in sight after the turn. |
| `MenuList_InAVeryLowWindow_LetsEveryLinkBeTapped` | browser: 844 by 320, both states | Every link shows and can be tapped at some place of the scroll. |
| `MenuList_InALowWindow_AlwaysShowsALink` | browser: 844 by 345 and by 390, both states | At every place of the scroll a whole link shows. Closed at 345 the list is too low for that, so there at least 80% of one shows. |
| `MenuList_WhenLinksGetHigher_ShowsNoPartOfALink` | browser: 1180 by 600, both states | When the links get higher, the list is measured again. |
| `MenuList_WithTheKeyboard_ShowsEveryLinkItReaches` | browser: 1180 by 600, both states | Every link takes focus in order, down and up, and shows when it has it, with a whole link at the top. |
| `MenuList_WhenItFits_HasNoArrowsAndEveryLink` | browser: 1180 by 1500, both states | No arrow, and every link shows. |
| `ClosedMenu_OnAShortScreen_KeepsSignOutLastAndApart` | browser: 1180 by 600 | Closed, Appearance is first and Sign out last, 16px apart, also for the keyboard. |
| `ClosedMenu_WhenANameIsTooWide_BreaksItAndCutsNothing` | browser | With wider letters, the bold name takes two lines and nothing is cut. |
| `MenuButton_OnAShortScreen_BringsTheCurrentPageIntoView` | browser: Journal at 1180 by 600, Compensation at 1180 by 734, both states | After a change of state the current page is fully in sight, and no part of it is cut off. |
| `ClosedMenu_OnAShortScreen_KeepsItsButtons` | browser: 1180 by 600, both states | The menu button, Sign out and Appearance are fully in view, and the last link is reached by a scroll in the menu. |
| `SignOut_FailsWithClosedMenu_ShowsTheWholeMessage` | browser: 820 | The message is inside the screen and not cut off, the owner is still signed in, and Sign out works again. |
| `SignOut_WithAnUnconfirmedSave_AsksFirst` | browser: both states, light and dark | With a save that has no answer, Sign out asks first. No keeps the owner signed in, yes signs out. |
| `PhoneMenu_WithAClosedChoice_StaysTheSame` | browser: 760, 390 | The phone menu is the same for both choices, with no button to close it. Wide again, the menu is closed again. |

Existing tests:

- Run a second time with the menu closed: the owner menu part of `ui-consistency`, and the part of `brand-logo` above 760px. One successful sign-out is added to `logout`.
- `ui-consistency`, "every administrator route fits the viewport": closed, it finds each group by role and name, because a line stands in place of the visible name.
- `ui-consistency`, "distinct icons": takes Journal in too, because Journal has its own icon now.
- `ui-consistency`, "44px touch targets": measures the width too when closed.
- `ui-consistency`, "identifiable without colour": when closed, the bar at the left edge must prove it.

### The Dashboard is a page of widgets

The owner asked for this on 28 Dec 2026: the space was wasted, and widgets could use it better. The size is **8 points, a first estimate that is not yet reviewed**.

**Scope**

- The [Dashboard widgets](UI-SPEC.md#dashboard-widgets) contract: four widgets, their order and size at four widths, and their states.
- Links open Reports and Daily inventory at the right part.
- Out of scope: API or database changes, new kinds of figures, a chart library, and moving or hiding widgets.

**Acceptance criteria**

- [x] D1: at 1180 × 820, all six sales figures, and the heading and the whole first row of the attention widget, are on the first screen, also with six alerts and ₱123,456.00. The same is true at 1080 × 810.
- [x] D2: at 1440 × 900, 1180 × 820, 820 × 1180 and 375 wide, nothing scrolls sideways or is cut off, no text is under 14 pixels, and no link or button is under 44 pixels. The same is true with a closed menu.
- [x] D3: no row of alerts has a hole. Four alerts are 2 + 2, five are 3 + 2, and a single one has its action beside its words.
- [x] D4: an alert shows its first three lines and a button with the number of the others. No line is lost, and the ₱ sum and the largest shortage stay in sight.
- [x] D5: the Cash link lands on Daily reconciliation, and the Cups link on "Gaps in cups and lids", or on the message of a day without counts.
- [x] D6: one failed widget says so, can be tried again, and leaves the others working.
- [x] D7: every date on the page looks like `26 Dec`, with the two exceptions in the contract.
- [x] D8: every figure, alert, link and focus rule of the old Dashboard is still there.
- [x] D9: when a new read fails, the last figures and alerts stay and say from when they are. They do not stay on another day, also not while the new read is running, or without access.

**Test strategy**

| Case | Level | Spec path |
| --- | --- | --- |
| `ShowMore_WhenPressed_OpensLinesWithoutLeaving` | unit | `apps/web/src/dashboard/AttentionPanel.test.tsx` |
| `AlertLines_AtTheFoldLimit_LoseNothing` (data-driven: 3, 4, 7 lines, two equal lines, cups with uncounted days) | unit | the same |
| `CashAlert_WithManyUncountedDays_KeepsTheShortageInSight` | unit | the same |
| `OpenFold_WhenAlertsAreCheckedAgain_StaysOpen` | unit | the same |
| `SalesWidgets_WhenTheRequestFails_RecoverTogether` (data-driven: retry from each widget) | unit | `apps/web/src/reporting/ReportingPages.test.tsx` |
| `SlowSales_WhileAlertsAnswer_HoldNothingBack` | unit | the same |
| `ReportLinks_OnTheDashboard_CarryTheDatesOfTheirWidget` | unit | the same |
| `LatestClosedDay_InAnotherYear_ShowsTheYear`, `SalesTrend_AcrossTwoMonths_NamesEachMonthOnce`, `SalesFigures_WhenTheOwnerComesBack_AreReadAgain` | unit | the same |
| `Arrival_…` (six cases: once, reload, first page of a tab with reload and Back, second link and Back, moved on, no part) | unit | `apps/web/src/ui/use-arrival.test.tsx` (new) |
| `SalesFigures_WhenANewReadFails_StayAndSayFromWhen`, `SalesFigures_WhenTheyCannotStay_GoAway` (another day, no access, signed out), `SalesFigures_OfYesterday_GoAwayBeforeTheNewAnswer`, `SalesFigures_AfterASlowAnswer_AreFromTheStartOfTheRead` | unit | `apps/web/src/reporting/ReportingPages.test.tsx` |
| `Alert_WhenANewCheckFails_KeepsTheLastAnswer`, `Alert_WhenTheLastAnswerCannotStay_SaysItCouldNotCheck` (another day, no access, signed out, nothing to keep), `Alerts_OfYesterday_GoAwayBeforeTheNewAnswer`, `Alert_AfterASlowAnswer_IsFromTheStartOfTheCheck`, `WarningMark_With_…` | unit | `apps/web/src/dashboard/AttentionPanel.test.tsx` |
| `CupsLink_ForADayWithoutCounts_LandsOnTheExplanation` | unit | `apps/web/src/reporting/DailyInventoryReportPage.test.tsx` |
| D1 and D2 at the four sizes and at 1080 × 810, with one list open, and with the menu closed | end-to-end | `e2e/dashboard-alerts.spec.ts` |
| D3: 5, 4 and 1 alerts at 1440, 5 at 820 | end-to-end | the same |
| D5: both links, with a held gaps answer | end-to-end | the same |

Existing tests that change: `e2e/owner-reporting.spec.ts` (the date helper and how the Dashboard parts are found, no amount), `e2e/dashboard-alerts.spec.ts` (a cell is found by its heading), and the texts and addresses in `AttentionPanel.test.tsx` and `ReportingPages.test.tsx`.

### Every button and colour reads correctly

- [ ] Commit this plan and the audit to the repository first, and create the stories under issue 173.
- [ ] **Status board:** keep the progress table above current, in the same pull request as each change. It replaces a published board, because this project stays out of the shared work tools.
- [ ] Charge keeps its words when tapped, and looks disabled when the order is empty.
- [ ] White text sits only on the darker green, everywhere.
- [ ] Hover styles apply only on devices that hover.
- [ ] Green tints are green, not pink.
- [ ] Schedule fields and the Copy week window have the standard look.
- [ ] Dashboard and Reports amounts line up with their labels.
- [ ] Record deposit choices have normal-sized buttons.
- [ ] POS text boxes use the page font.
- [ ] Admin Order History has a white table background.
- [ ] Keep before and after pictures for this phase, and for every later one, in `before-after/`.
- [ ] Run the headline journeys that exist and the payment tests in Safari's engine and in Chrome, on every pull request. This changes the release pipeline, so it is its own pull request. Tracked in [issue 516](https://github.com/jnmrclmbsjse/coffee-shop-pos-multi-agent-team/issues/516).

### The shared basics exist

- [ ] Button, field, window, badge, and the date and money formats.
- [ ] The style check and its own test, both added to the `test:scripts` list in `package.json`.
- [ ] Record the rules in `docs/design/ui-invariants.md`.

### Products fit two across

- [ ] Show the previews to a cashier before building.
- [ ] Two-column product list and "Edit sold out".
- [ ] Messages never cover the header or Charge.

### The order is short and clear

- [ ] First change only the test helpers for the new controls. Every peso amount in the tests stays as it is.
- [ ] Compact order lines, with one "Edit item" window.
- [ ] Parked orders behind a counted button.
- [ ] Try it on the real shop iPad with a cashier before release.

### One Menu button on every POS screen

- [ ] One 64-pixel header row and the Menu button, with every cashier and business-day state.
- [ ] Update `docs/ui-reconciliation.md` with the reversed decision, and close issue 349 as replaced.
- [ ] Update the tests that look for the old strip. They are listed under Test strategy.

### Stock counts are quick to complete

- [x] Opening and Closing use compact rows, with the number still to count always visible. The layout is in [UI-SPEC.md](UI-SPEC.md#opening-and-closing-counts).

### The other POS screens match

- [ ] Restock, Deliveries & Wastage, Cash & Expenses, Open Day, Close Day and POS Order History use the shared basics.

### A whole week fits on the Schedule page

- [ ] First write tests that hold today's saved week and copied message.
- [ ] The staff-by-day grid, its edit window, and "Give this shift to".
- [ ] The day picker for narrower screens.
- [ ] Copy, event notes, copied weeks, read-only weeks and the unsaved warning work as today.

### The shared page parts exist

- [ ] Page header, tabs, filter bar and table, with the existing parts moved in.
- [ ] Move Categories and Order History over as proof.

### The admin menu is grouped

- [ ] Group the ten links, and give each its own icon.

### Sales, menu and stock pages match

- [ ] Dashboard, Reports, Products and Inventory use the shared parts, and so do the product and stock item editors.
- [ ] The sales report fits its page. Extra columns move into a row's details.
- [ ] Reports update when a filter changes, without "Apply range". An older reply never replaces a newer one, and the export uses the dates on screen.
- [ ] The Inventory tab is in the address.

### Journal is quick to complete

- [ ] Help opens on request, windows use the shared window, and the tab is in the address.

### Team pages match

- [ ] Staff and Compensation use the shared parts. Staff rows show one main action, with the rest in a menu.
- [ ] The Compensation tab is in the address.

### Restock and Deliveries use the whole page

Added on 28 Dec 2026. 8 points, not yet reviewed. The owner said: "There is a wasted space on the right", "Let's make the item a searchable text box", and "Really needs UI improvement and consistency". The contract is in [UI-SPEC.md](UI-SPEC.md#restock).

- [ ] Restock and the Buy list use the width: two parts side by side, short lines.
- [ ] Deliveries & wastage: the form beside the entries of the day, for staff and the owner, from the same parts.
- [ ] The item is a searchable text box, as a shared part.
- [ ] Before and after pictures.

**In scope:** the web pages only. **Not in scope:** the API, the database, the Opening and Closing counts, the rules of what can be saved, and the Item field in the "Fix this entry" window.

**Acceptance criteria**

- [ ] SP1: at 1440, 1180 and 820 wide, Refill and Buy start at the same height, and the lists reach the right edge of the page.
- [ ] SP2: every fact that Restock shows today is still there.
- [ ] SP3: at 1440 and 1180 wide, the entries of the day stand beside the form, for staff and the owner. At 820 and 375 they stand under it.
- [ ] SP4: no page scrolls sideways at 1440, 1180, 820 and 375 wide.
- [ ] SP5: on a phone, every field of the form has text of 16px or more, and every target is 44px or more.
- [ ] SP6: an item can be found and chosen by keyboard, by touch and by paste. Text that is no item is never sent.
- [ ] SP7: two items with the same name can be told apart in the list and after the choice.
- [ ] SP8: for the same input, a saved delivery and a saved wastage are the same as before.
- [ ] SP9: recording, wastage, Fix and a likely repeat work from start to end for staff and the owner.

### The staff screens work on a phone

Added on 29 Dec 2026. 5 points. The owner said: "Some mobile screens are still broken". It ends the non-goal "a phone redesign" for the staff screens. The contract is in [UI-SPEC.md](UI-SPEC.md#staff-screens-on-a-phone).

- [x] PH1: at 390 and 360 wide, a tap on a size changes a bar at the bottom of the screen and does not move the page. One tap leads to the order, and one leads back to the same place.
- [x] PH2: Resume and "Take payment" bring the order into view.
- [x] PH3: the order bar never covers the last product, a message or "Editing sold out", and never shows together with Park and Charge.
- [x] PH4: every staff title and the date are whole, also with a long cashier name and without a connection.
- [x] PH5: the cup and lid table of Close Day and the entries of Cash & Expenses need no sideways swipe.
- [x] PH6: the first line of Restock starts where the rest starts.
- [x] PH7: above 760px nothing changes.
- [x] PH8: the order bar is there before the first item, so a second tap on a size at the bottom of the screen adds a second item.
- [x] PH9: at every screen size, a quick second tap, or a run of quick taps, does not record a payment, close an error nobody has read, or add a drink after Done.

**Not in scope:** the Opening and Closing counts, and the owner pages. **Tests:** `e2e/phone-pos.spec.ts`, in Chrome and in WebKit, the engine of Safari. Not yet checked on a real phone.

### The owner pages work on a phone

Added on 30 Dec 2026. 8 points. The contract is in [UI-SPEC](UI-SPEC.md#phone).

**The problem:** on a phone, the bar at the bottom showed 183px of its 865px, so most pages were found only by a swipe. Four tables with money hid their figures behind the fixed column.

- [x] OP1: the bar fits at 360 and 390 wide without a swipe, and always shows where the owner is.
- [x] OP2: Menu opens a window with all 12 pages, Appearance and Sign out. The rules for unsaved work and sign-out are as before.
- [x] OP3: Compensation records and adjustments, Order History and the items of an order show every figure without a swipe, with their buttons and sorting.
- [x] OP4: the Compensation tabs and the Product sales table fit at 360 wide.
- [x] OP5: above 760px every owner page has the same layout as before, with the side menu open and closed.
- [x] OP7: no text on the owner pages is under 14px on a phone.
- [x] OP8: a sign-out that waits while the phone turns past 760px sends one request and still says its answer.
- [x] OP9: with wide letters, as on GitHub's computers and some Android phones, the menu window, the pay records, the tabs, Product sales and the sorting lists still show everything at 360.
- [x] OP10: in the Edit shift window Cancel and Update shift stand together, with "Set day off" on its own row.
- [x] OP11: on a phone, sorting orders by "Order total" starts at the largest. Above 760px the first click still starts at the smallest.
- [ ] OP6: the owner uses the pages on a real iPhone.

**Known, for later:**

- Amounts above ₱999,999.99 do not fit well at 360 wide.
- The message about a lost connection lies over the page title.
- Amounts stand at the left on the cards of Reports, Expenses and the Journal.
- The name is not first on the cards of Products and Categories.
- A stock item that is refused says so far from its field.
- Some targets on Schedule are 43px at 360 wide.
- With wide letters, the staff menu is 7px too wide at 320.
- With wide letters, "Three-quarters" on a stock item is 5px too wide for its button at 360. The count screens share that button.
- Above 760px, sorting orders by "Order total" starts at the smallest, while the reports start at the largest.

### Old styles and records are cleared away

- [ ] Remove style rules that no page uses, after a search proves it.
- [ ] Repeat the audit measurements, and record before and after in this file.
- [ ] Update issue 173.
- [ ] Remove the audit worktree only when this plan and the audit are on `master`, and only with the owner's yes. This repository has no clean-up script for it.

## Risks & rollback

| Risk | What we do |
| --- | --- |
| A cashier cannot find a screen on a busy day | Release outside opening hours. Show the team the new Menu button first. |
| A money window changes by accident | No change to calculations or calls. The payment specs must pass before and after. |
| Many tests break on renamed parts | Keep names where possible. Update specs in the same pull request. |
| Browser tests do not run automatically | The three journeys and the payment tests run on every pull request. The full set runs by hand before each release, compared with the previous version. |
| A report shows the wrong dates' figures | A late reply is ignored, and a test sends replies out of order. |
| Staff forget sold-out editing is on | A bar stays on screen until Done, and the mode ends on leaving. |
| Two sessions edit the same style file | One phase in progress at a time. |

**Rollback:** each phase is a separate release with no database change. Revert its pull request and deploy again. Later phases need the shared basics, so revert the newest first. Every release also restarts the server, so release only outside opening hours.

## Acceptance criteria

- [ ] AC1: enabled, hovered and tapped buttons have text contrast of 4.5:1 or more. A disabled button never uses the primary colour.
- [ ] AC2: no green tint renders pink in Safari's engine or Chrome.
- [ ] AC3: at 1180 × 734, Take Order shows at least 6 whole products and 4 whole order lines with one row of detail each.
- [ ] AC4: on all nine POS screens, no text is under 14 pixels and no target is under 44 pixels.
- [ ] AC5: every current line action still works: quantity, preferences, note, discount, free upsize, remove.
- [ ] AC6: a note is always fully visible in the order.
- [ ] AC7 (if the Menu button is chosen): all nine POS links are reachable from Menu, and a link that needs an open day cannot be used without one.
- [ ] AC8: at 1180 pixels and wider, Schedule shows seven days with no sideways scroll. Narrower screens show one day at a time.
- [ ] AC9: a week saved in the new Schedule gives the same shifts and the same copied message as today. Copied weeks, read-only weeks and the unsaved warning work as today.
- [ ] AC10: these pages share one title size and position, and use the shared parts they need: Dashboard, Order History, Reports, Categories, Products, product editor, Inventory, stock item editor, Staff, Schedule, Compensation, Journal.
- [ ] AC11: on those pages and the nine POS screens, dates and money use the formats in the design contract.
- [ ] AC12: a new one-off text size, padding, button height or breakpoint fails `pnpm check`.
- [ ] AC13: every total, report figure and payslip amount is unchanged. The payment, order, reporting, expenses, journal and payslip specs pass with no amount edited.
- [x] AC14: Opening and Closing show how many items remain. With 16 items and no note open, each page is at most two screens of 734 pixels.
- [ ] AC15: a message never covers the header or Charge.
- [ ] AC16: refresh and Back keep the selected tab on Compensation, Inventory and Journal.
- [ ] AC17: sold-out editing cannot add an item, and always shows how to finish.
- [ ] AC18: Reports show and export the dates on screen, even when replies arrive out of order.
- [ ] AC19: each Staff row shows one main action, and Journal help is closed until asked for.

## Worked example

What the style check allows and refuses:

| Change | Result |
| --- | --- |
| A page uses the shared button | Allowed |
| A page adds a new 15.5px text size | Refused, with the nearest standard size named |
| A page removes three uses of an old padding | Allowed, and the author lowers the recorded number |
| A page swaps one old padding for a new odd one | Refused, although the total is the same |
| A tint mixed in `oklab`, or `--success-surface` | Allowed |
| A tint mixed in `oklch` with a neutral | Refused |
| A hover rule outside the hover guard | Refused |
| Someone widens the allowed list | Visible in the pull request, and the reviewer must agree |

## Test strategy 🧪

No red-first harness. Tests are written first on each branch and seen to fail, and the pull request says so.

Browser tests do not run automatically today, and use Chrome only, while the shop uses Safari. The first phase adds a small automatic run in both engines at 1180 × 734 with touch: `J1` to `J3` as each is written, plus `order-settlement.spec.ts`. It uses the test tool the project already has. It needs a prepared database with sample accounts, and sign-in cookies that work without https in tests only. The full set still runs by hand before each release, and the real iPad check stays.

### Headline journeys

- [ ] `J1`: a cashier takes, edits, parks, resumes and charges a five-item order at iPad size, and the stored centavos are right (new, `e2e/take-order-ipad.spec.ts`)
- [ ] `J2`: a shift lead reaches all nine screens from Menu, before and after the day opens (new, `e2e/pos-menu.spec.ts`)
- [ ] `J3`: the owner plans, saves, reopens and copies a week (new, `e2e/schedule-week.spec.ts`)
- [ ] `J4`: the owner sees the same header on every admin page (`e2e/ui-consistency.spec.ts`)

### Existing tests this work changes

| Change | Tests to update in the same pull request |
| --- | --- |
| Menu button | `ui-consistency`, `pos-workspace-menu-space`, `logout`, `signout-deep-entry`, `staff-inventory-operations`, `StaffWorkspace.test.tsx`, `App.test.tsx`. Check `brand-logo`, `business-day-open-close`, `active-cashier` and `staff-accounts-default-cashier`. `logout` checks that the links are gone, which a closed menu always passes: check that the Menu button is gone instead. |
| Order lines, sold out, parked | `take-order` (its helpers only; every amount stays) and `order-settlement` ("Park order") |
| No "Apply range" | `owner-reporting`, `expenses-report`, `close-day-discrepancy-confirmation`, `cash-movement-amendments`, `ReportingPages.test.tsx`, `ExpensesReportPage.test.tsx` |
| No "Read-only" label | `owner-reporting`, `order-history` |
| Admin groups | `ui-consistency` |
| Item is found by typing | `DeliveriesPage`, `DeliveryByPack` and `StaffInventoryPages` unit tests, `owner-deliveries`, `spare-stock`, `staff-inventory-operations`: they choose the item by typing. The amounts stay. The filters of the History check the shown name after Back. |
| Staff entries are a list, not a table | `StaffInventoryPages.test.tsx`, `staff-inventory-operations`, `spare-stock`, `owner-deliveries`: "Added 77 pieces" for the quantity, one entry with its old one inside instead of two rows. |
| Tables and windows | `staff-roster`, `staff-credential-rotation`, `inventory-management`, `compensation-pay-cutoffs`, `base-salary-and-suggestions` |

### Selling and counting on the iPad: cases

| Layer | Name | Given / when / then | Spec path |
| --- | --- | --- | --- |
| end-to-end | `ChargeButton_WhenTapped_KeepsReadableText` | Given an order, when Charge is hovered with a mouse and tapped with touch, then contrast is 4.5:1 or more | `e2e/take-order.spec.ts` |
| end-to-end | `ChargeButton_WhenOrderIsEmpty_LooksDisabled` | Given no lines, then Charge is disabled and not the primary colour | `e2e/take-order.spec.ts` |
| end-to-end | `GreenTint_WhenRendered_IsGreen` | Given each tinted part, when its colour is drawn and read as RGB, then green is highest (data-driven: part) | `e2e/ui-consistency.spec.ts` |
| end-to-end | `TakeOrder_AtIpadSize_ShowsSixProductsAndFourLines` | Given 17 products and 5 lines at 1180 × 734, then the counts are met and nothing scrolls sideways | `e2e/take-order-ipad.spec.ts` (new) |
| end-to-end | `OrderLine_WithLongNote_ShowsWholeNote` | Given a 255-character note, then none of it is cut off | `e2e/take-order-ipad.spec.ts` (new) |
| end-to-end | `Message_WhenShown_LeavesChargeAndHeaderClear` | Given a saved change, then the message overlaps neither | `e2e/take-order-ipad.spec.ts` (new) |
| end-to-end | `PosScreens_AtIpadSize_MeetTextAndTargetSizes` | Given each POS screen, then no text is under 14 and no target under 44 (data-driven: nine screens) | `e2e/ui-consistency.spec.ts` |
| end-to-end | `PosMenu_WhenDayIsClosed_BlocksDayLinks` | Given no open day, when Menu opens, then day links are visible, explained and unusable | `e2e/pos-menu.spec.ts` (new) |
| end-to-end | `StockCount_WithSixteenItems_ShowsRemaining` | Given 16 items, when 3 are counted, then 13 is shown and the page is at most two screens (data-driven: Opening, Closing) | `e2e/staff-inventory-operations.spec.ts` |
| end-to-end | `StockCount_AfterFill_FitsTwoScreens` | Given 16 items and the notice about an earlier open day, when the counter and the storage are filled, then each step is at most two screens (data-driven: Words, Pictures) | the same |
| end-to-end | `StockCount_WhenFilled_ShowsTheResultAndKeepsTheListStill` | Given an opening count, when it is filled, then the result takes the place of the rules and the list does not move (data-driven: 1180, 820, 390) | the same |
| end-to-end | `StockCount_OnAPhone_CutsNoWordsInStorage` | Given items stored by pack, when the storage is open and filled, then no words are cut or covered and no row moves (data-driven: 360, 390) | the same |
| end-to-end | `StockCount_ReadsDownTheColumns_WithTabAndNextKey` | Given 16 items in two columns, then Tab and Enter go down the left column and then the right one (data-driven: Opening, Closing) | the same |
| end-to-end | `StockCount_AboveTheKeyboard_KeepsFieldAndSubmitInSight` | Given a window of 1180 × 350, when each item is counted, then its field, the number left and Submit are in sight (data-driven: Opening, Closing) | the same |
| integration | `UpdateLine_WithNoteDiscountAndUpsize_SavesAllWithRightTotal` | Given an eligible line, when one update carries all three, then the stored amounts match the existing rules | `apps/api/src/orders/orders.integration.spec.ts` |
| unit | `EditItem_WhenSaved_SendsAllChangesOnce` | Given a line, when choice, note and discount change, then one save holds all three | `apps/web/src/orders/TakeOrderPage.test.tsx` |
| unit | `EditItem_WhenSaveFails_KeepsEdits` | Given edits, when the save fails, then the error is in the window and the edits remain | `apps/web/src/orders/TakeOrderPage.test.tsx` |
| unit | `DecreaseQuantity_WhenUpsizeNeedsIt_StaysDisabled` | Given 2 items with 2 free upsizes, then minus is disabled with its help | `apps/web/src/orders/TakeOrderPage.test.tsx` |
| unit | `ResumedOrder_WithOtherCashier_ShowsItsOwnCashier` | Given an order parked by another cashier, when it is resumed, then the panel names that cashier | `apps/web/src/orders/TakeOrderPage.test.tsx` |
| unit | `SoldOutMode_WhenActive_StopsAddingItems` | Given edit mode, when a size is tapped, then no item is added and Done is visible | `apps/web/src/orders/TakeOrderPage.test.tsx` |
| unit | `Dialog_WhenClosed_ReturnsFocusToOpener` | Given an open window, when Esc is pressed, then focus is on the opener | `apps/web/src/ui/Dialog.test.tsx` (new) |
| unit | `FormatValue_ForDatesAndMoney_MatchesContract` | Given a value, then the text matches (data-driven: zero, negative, thousands, dates) | `apps/web/src/ui/format.test.ts` (new) |
| unit | `StyleCheck_ForEachExample_AllowsOrRefuses` | Given each row of the worked example, then the result matches (data-driven: row) | `scripts/tests/style-check.test.mjs` (new) |
| manual | `TakeOrder_OnShopIpad_IsUsableByCashier` | Given the real iPad in Safari, when a cashier takes five orders, then none needs help | checklist in this file |

- **End-to-end decision:** new `J1` and `J2`. Unit tests cannot see layout or colour, so those checks run in a browser.

### Planning the week: cases

| Layer | Name | Given / when / then | Spec path |
| --- | --- | --- | --- |
| end-to-end | `Schedule_AtIpadWidth_ShowsSevenDays` | Given six staff at 1180 wide, then every day column is on screen | `e2e/schedule-week.spec.ts` (new) |
| end-to-end | `Schedule_BelowIpadWidth_ShowsOneDay` | Given 820 wide, when a day is picked, then that day's staff show | `e2e/schedule-week.spec.ts` (new) |
| unit | `SaveWeek_WithSevenDays_KeepsPayloadAndMessage` | Given a full week with a midnight end, when saved and copied, then both equal today's. Written before the redesign | `apps/web/src/scheduling/SchedulePage.test.tsx` |
| unit | `EditShift_WithInvalidEnd_ShowsError` | Given an end that is not after the start, then Update is refused (data-driven: equal, before; midnight is allowed) | `apps/web/src/scheduling/SchedulePage.test.tsx` |
| unit | `GiveShift_ToPersonOff_KeepsTimes` | Given a shift, when it is given to a person who is off, then the times stay and the first person is off | `apps/web/src/scheduling/SchedulePage.test.tsx` |
| unit | `SetDayOff_ForWorkingPerson_MovesThemToDayOff` | Given a shift, when it is set off, then the saved week and message show it | `apps/web/src/scheduling/SchedulePage.test.tsx` |
| unit | `LeaveWeek_WithUnsavedChanges_Warns` | Given a change, when another week is chosen, then the warning shows | `apps/web/src/scheduling/SchedulePage.test.tsx` |
| unit | `ReadOnlyWeek_WithInactivePerson_ShowsPlainRow` | Given a saved past week, then the person shows and no cell can be edited (data-driven: past, copied) | `apps/web/src/scheduling/SchedulePage.test.tsx` |

- **End-to-end decision:** new `J3`, because Schedule has no browser test today.

### Matching admin pages: cases

| Layer | Name | Given / when / then | Spec path |
| --- | --- | --- | --- |
| end-to-end | `AdminPages_WhenOpened_ShareHeaderPosition` | Given each page in AC10, then title size and position are equal (data-driven: page) | `e2e/ui-consistency.spec.ts` |
| end-to-end | `PageTab_WhenReloaded_StaysSelected` | Given a chosen tab, when the page reloads, then it is still chosen (data-driven: Compensation, Inventory, Journal) | `e2e/ui-consistency.spec.ts` |
| unit | `DataTable_WhenHeadingClicked_SortsAndAnnounces` | Given rows, when a heading is clicked, then order and `aria-sort` change | `apps/web/src/ui/DataTable.test.tsx` (new) |
| unit | `ReportFilter_WhenRepliesArriveOutOfOrder_KeepsNewestRange` | Given two loads, when the older replies last, then the newer range stays and the export uses it (data-driven: sales, expenses) | `apps/web/src/reporting/ReportingPages.test.tsx` |
| unit | `StaffRow_WhenShown_HasOneMainAction` | Given a person, then one action shows and the rest are in the menu | `apps/web/src/staff/StaffPage.test.tsx` |
| unit | `JournalHelp_WhenPageOpens_IsClosed` | Given the Journal, then help is closed and opens on request | `apps/web/src/journal/JournalPage.test.tsx` |
| manual | `AdminPages_AgainstContract_UseSharedParts` | Given each page in AC10, then its tables, filters, buttons and windows match the contract | checklist in this file |

- **End-to-end decision:** extend existing specs through `J4`. Reports, payslips and Journal keep their amount checks unchanged.
- **Clean-up phase:** no new cases. The full set runs again after the old styles go.

### Owner pages on a phone: cases

| Layer | Name | Given / when / then | Spec path |
| --- | --- | --- | --- |
| end-to-end | `PhoneBar_OnEveryOwnerPage_FitsAndSaysWhereTheOwnerIs` | Given 15 owner pages at 360 and 390 wide, then the bar needs no swipe, no name is cut, and exactly one part is marked with the right page | `e2e/owner-phone.spec.ts` (new) |
| end-to-end | `PhoneMenu_WhenOpened_ShowsEveryPageAtOnce` | Given 360 by 640 and 390 by 844, when Menu opens, then 12 pages, Appearance and Sign out are in sight, and the focus returns after Escape | the same |
| end-to-end | `PhoneMenu_WithUnsavedWork_AsksAsBefore`, `PhoneMenu_WhenSignOutFails_SaysSoAndTriesAgain` | As the names say | the same |
| end-to-end | `PayRecords_…`, `Adjustments_…`, `OrderHistory_…`, `OrderItems_OnAPhone_ShowThePrice` | Given a long name and a large amount at 360, then no figure is cut, nothing swipes, and the buttons and the sorting work | the same |
| end-to-end | `CompensationTabs_At360_NeedNoSwipe`, `ProductSales_At360_NeedNoSwipe` | As the names say | the same |
| end-to-end | `OwnerPages_JustAboveAPhone_KeepTheMenuAndTheTables` | Given 761 wide, then the side menu and the sorted headings are as before | the same |
| unit | `PhoneMenu_WhileSigningOut_StaysOpenForTheAnswer` | Given a sign-out without an answer yet, then Escape and Close do nothing, and a failure is said in the window | `apps/web/src/AdminMenu.test.tsx` |
| unit | `DataTable_AsCards_SortsWithTwoLists` | Given cards, when "Sort by" or "Direction" changes, then the order and `aria-sort` change | `apps/web/src/ui/DataTable.test.tsx` |
| end-to-end, unit | `SignOut_WhenTheScreenTurns…` | Given a sign-out that waits, when the screen turns past 760px in either direction and the request then fails, then the message shows and one request was sent | `e2e/owner-phone.spec.ts`, `apps/web/src/AdminMenu.test.tsx` |
| end-to-end | `OwnerPages_OnAPhone_HaveNoTextUnder14` | Given 20 owner views and a window at 360, then no text is under 14px and nothing is wider than the screen | `e2e/owner-phone.spec.ts` |
| end-to-end | `KeyboardFocus_OnAPhone_NeverGoesBehindTheBar`, `VoidOrder_OnAPhone_KeepsItsOwnWidth`, `DeletedPay_OnAPhone_GivesTheFocusToTheMessage`, `SortWords_OnAPhone_ShowWhole` | As the names say | the same |
| unit | `PhoneMenu_WhenTheScreenTurns_GivesTheFocusToTheCurrentPage`, `PhoneMenu_WhenBackChangesOnlyTheQuery_Closes` | As the names say | `apps/web/src/AdminMenu.test.tsx` |
| manual | The owner pages on a real iPhone | Given Safari with its own bar, then the bar of the app is clear of the home line | checklist in this file |

### Restock and Deliveries: cases

| Layer | Name | Given / when / then | Spec path |
| --- | --- | --- | --- |
| unit | Item search by keyboard, tap and paste | Given items, when one is found with arrows and Enter, a tap, or pasted text, then exactly that item is chosen | `apps/web/src/ui/SearchSelect.test.tsx` (new) |
| unit | Text that is no item | Given a chosen item, when its text changes and the form is saved, then nothing is sent and the field says why | `apps/web/src/ui/SearchSelect.test.tsx`, `apps/web/src/inventory/DeliveryItemSearch.test.tsx` (new) |
| unit | `ItemSearch_WhileASaveRuns_KeepsTheSentItem`, `ItemSearch_AfterASave_IsEmpty` | Given a save, then the field shows the sent item, and after it is empty, closed and has the focus | `DeliveryItemSearch.test.tsx` |
| unit | `SameItem_ChosenAgain_KeepsTheAmounts`, `OtherPackedItem_ChosenAfterAmount_FollowsTodaysRule` | Given an amount, when an item is chosen, then the rule of that screen holds | `DeliveryItemSearch.test.tsx` |
| unit | `UnfinishedText_ThenSave_SendsNothing`, `EnterInItem_WithClosedList_DoesNotSend` | Given text that is no item, or a closed list, then no request is made | `DeliveryItemSearch.test.tsx` |
| unit | `EqualNameAndSize_AfterASave_NamesTheCategory` | Given two items with one name and size, then the rows, the field, the message and the entry name the category | `DeliveryItemSearch.test.tsx` |
| unit | `StaffForm_AfterSharing_KeepsItsRules` | Given each form, then its own rules for 0, the type after a save and the length of the reason hold | `DeliveryItemSearch.test.tsx` |
| unit | `SaveDelivery_DoubleTapped_SendsOnce`, `LostReply_ThenAnotherItem_ShowsTheFirstSave`, `HistoryFilter_WithUnknownText_ReturnsToTheFilterInUse` | As the names say | `DeliveryItemSearch.test.tsx` |
| unit | An item switched off meanwhile | Given a chosen item, when the server refuses it, then nothing is saved and the form asks for another | `DeliveryItemSearch.test.tsx` |
| end-to-end | Layout at four widths | Given each page at 1440, 1180, 820 and 375 wide, then SP1, SP3, SP4 and SP5 hold | `e2e/stock-pages.spec.ts` (new) |
| end-to-end | `ItemRow_DoubleTapped_KeepsTheType`, `RestockLink_WhenTapped_ShowsItsHeading` | By touch over "Wastage"; at 1180 and 375 | `e2e/stock-pages.spec.ts` |
| end-to-end | Wastage by the owner between two items with one name | By touch, then the database has exactly that item | `e2e/stock-pages.spec.ts` |
| end-to-end | Recording, Fix, a likely repeat and a lost reply | Staff and owner, as before, with the item found by typing | `e2e/owner-deliveries.spec.ts`, `e2e/staff-inventory-operations.spec.ts`, `e2e/spare-stock.spec.ts` |
| end-to-end | Phone rules | At 375 the menu of the owner is under the page, and the payslip and an order use their phone layout | `e2e/ui-consistency.spec.ts`, `e2e/staff-compensation-payslips.spec.ts`, `e2e/order-history.spec.ts` |
| manual | The list above the keyboard of a real iPad and phone | Given the shop's iPad in Safari, when the field is tapped, then the rows are above the keyboard | checklist in this file |

- **End-to-end decision:** a new spec, because layout and the room of the list cannot be seen in unit tests. The amounts in the existing delivery specs stay as they are.

## Reviews of this plan

Reviewed on 27 Dec 2026 for tests, design, scope and delivery. All four asked for changes, and this version includes them. The reviewers read the code and previews; they did not run tests or use an iPad. This version has not been reviewed again.
