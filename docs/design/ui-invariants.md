# UI implementation invariants

These are regression guards for recurring implementation defects. They extend
the tokens in `docs/design/tokens.json`; they do not define a second visual
system.

## Compound form controls

When a prefix, suffix, or unit shares a box with an input, the outer wrapper
owns the border, radius, background, invalid state, and focus ring. The nested
input must have no border, radius, background, outline, or shadow in its
default, hover, and focus states. Use a selector strong enough to beat the
generic field rules that appear later in `apps/web/src/styles.css`.

Before shipping a compound control, check it inside every parent field class it
uses. A currency field that looks correct outside `.catalog-field` can regain a
second border inside it because of CSS specificity.

## In-panel view switches

Related views inside one workspace use `Tabs` or `TabLinks` from
`ui/Tabs.tsx`. Do not render them as bare labels on a full-width
divider. The active view needs a visible non-colour treatment, and every target
must remain at least 44 pixels tall unless the whole control is desktop-only.

## Wide tables on small screens

The page and panel must remain viewport-width. Only the labelled
`.ui-table-region` (or the older `.report-table-region`) may scroll
horizontally. Every grid or flex ancestor on
that path needs `min-width: 0`; the scroll region needs a definite `width: 100%`
and inline overflow containment. Never disable browser zoom to hide overflow.

The scroll region must also be `position: relative`. An overflow container only
clips absolutely positioned descendants whose containing block is inside it, so
an unpositioned region lets every `.sr-only` label in a far-right cell escape to
`<body>` at that column's x position. The page then grows wider than the
viewport and phones zoom out, even though every in-flow box measures as fitting.

## Fixed-layout tables

A `table-layout: fixed` table takes its column widths from the first row or a
`<colgroup>`, never from body cells. Give every column a width in a
`<colgroup>`, leave exactly one flexible column, and let pill or badge content
wrap so it cannot paint into its neighbour.

## Fixed navigation rails

A fixed-height sidebar keeps identity and sign-out controls in a non-shrinking
footer. The navigation list owns vertical overflow and must use `min-height: 0`.

A phone (760px and below) has no such list and nothing to swipe. Its bar at the
bottom holds the first group of pages and "Menu", and all four parts fit from
320px. "Menu" opens a window with every page, Appearance and Sign out. A new
page goes in a group of `App.tsx`, never in the bar.

The owner menu can also be closed to a strip of 88px. A new link needs a name
that fits there at 12px in bold, on one or two lines, and its own icon. Its
closed styles sit under `.admin-sidebar.is-closed`, before the phone rules, and
`App.tsx` never sets that class at 760px and below.

When that list can scroll, an arrow at its edge shows that there are more links.
`App.tsx` marks each link that is not whole between the arrows with `data-cut`,
and the styles hide it with `opacity`, so the keyboard still reaches it. Never
lay a shadow or an arrow over a link that shows.

A choice that a device remembers uses `deviceChoice` from `ui/device-choice.ts`.

## Shared parts

Buttons, fields, badges and windows come from `apps/web/src/ui/`. A page does not
style its own. Their sizes and wording rules are in
`docs/plans/consistent-screens/UI-SPEC.md`.

- **Button** has three kinds: primary, secondary and danger. Use `busy` while
  saving and `disabled` when the action is not available. `busy` keeps the
  normal look, so the screen does not flash.
- **Field** always shows its label. Help and error text are tied to the control.
- **Dialog** takes focus when it opens, keeps Tab inside, closes with Esc and
  returns focus to the button that opened it. On the POS, focus starts on the
  heading, so the keyboard does not cover the window. One window may open another.
  Render it only while it is open. Keep Cancel from closing it while saving.
- **ConfirmDialog** asks before anything is deleted for good. A refusal shows
  inside it.
- **Menu** holds a row's extra actions behind one More button, so each row has
  one main action.
- **ErrorSummary** lists what to fix at the top of a form, each line a link to
  its field.
- **AmountInput** is a peso amount, and **SwitchSetting** a labelled on or off.
- **useLeaveWarning** asks before unsaved edits are lost. `confirmLeave` is for
  a button that leaves without a link.
- **PageHeader** holds the title, one line of help and the page's actions.
- **Tabs** sit under the header. `useTab` keeps the selected tab in the address
  and leaves every other setting there alone.
- **FilterBar** is one row above the table, outside its card. Filters apply on
  change: there is no button to apply them.
- **DataTable** sorts from its headings and announces the order with
  `aria-sort`. Fields that do not fit go in the row's `details`. Give it a
  `minWidth` only when it must scroll sideways inside its card.
- **Panel**, **Pagination**, **Notice** and **EmptyState** cover the rest.
  Their styles are in `ui/page.css`.
- **Badge** always carries text. Colour is never the only cue.
- **Dates and money** use `ui/format.ts`: `27 Dec 2026`, `Sun 27 Dec`,
  `₱1,234.50` and `−₱100.00`. Never write a new formatter in a page.

Every POS screen sits in `.staff-inventory-shell`, which makes the same parts
larger. A page never sets a part's size itself: the style check refuses `--ui-*`
outside `ui.css`.

## Colour

- White text sits on `--accent-hover` or darker, never on `--accent`. Use
  `--on-accent` for that text, not `--surface`. On a message, use `--on-inverse`.
- Every colour is in `ui/tokens.css`, with a light and a dark value. Look at a
  new screen in both modes.
- The edge of a button, field or choice uses `--control-border`. A line between
  parts uses `--border`.
- What goes to staff on paper or as a picture stays light: put
  `data-theme="light"` on it.
- Mix tints in `oklab`. Mixing in `oklch` turns pale green pink.
- Put every hover rule inside `@media (hover: hover)`. An iPad keeps the hover
  look on the last thing tapped.

## The style check

`pnpm check` runs `scripts/style-check.mjs`. It compares text sizes, paddings,
button heights and breakpoints with `scripts/style-check.json`. A new one-off
value fails. An old value may be used less, never more: after a clean-up, run
`node scripts/style-check.mjs --lower`. Adding a value to `allowed` changes the
standard for every page, so the pull request must say why.

It also refuses a fixed colour outside `ui/tokens.css`, a token without both a
light and a dark value, a colour token that no stylesheet sets, text in the
colour of a surface, and white text on `--accent` or `--danger`. For white text
use `--accent-hover` or `--danger-fill`.
