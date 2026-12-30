# ADR 0032: Expense categories

- **Status:** Proposed
- **Date:** 2026-12-28
- **Extends:** ADR 0001 (money in integer cents) and ADR 0023 (saving once per
  request).
- **Amends:** ADR 0015, for the category of an expense.
- **Amended by:** ADR 0040 (how an old entry gets its category).

## Context

Staff typed the category of an expense, or left it empty. The same thing got
several spellings, so the expenses report could not add it up. Pay taken from the
drawer had only a name in free text, which nothing can link to a person.

## Decision

### Categories are rows that the owner edits

- `expense_categories` holds the buttons: name, order, whether it is hidden, and
  two rules, `needs_staff_name` and `needs_description`. `expense_ready_amounts`
  holds the amounts a button offers.
- The migration adds ten starting buttons, so they exist after every deploy.
  Amounts are shop figures: no code, seed or migration has any.
- Only an administrator adds, renames, orders, hides or sets amounts. Staff read
  the visible list.
- The two rules are not editable. Salary asks for a person and Other asks for
  words. The server and the form depend on that.
- A category is hidden, never deleted. The foreign keys are `RESTRICT`, and there
  is no route to delete one.

### An entry keeps the name it was saved with

A cash movement stores the link to the category and a copy of its name. The report
groups by that copy. **A new name applies to new entries only**, and the owner's
window says so. The other choice, always showing the newest name, would change
what a closed day says, and a button renamed from Ice to Gas would turn old ice
into gas.

The cost: a report over the day of a rename shows both names.

### Old entries stay as they are

The typed `category` column keeps the words of old entries. New entries leave it
empty. A report uses the saved name of the category when there is a link, and the
typed words otherwise.

A category link may be added to an old entry later, also on a closed day, because
it only sorts the entry. The amount, the words, the date and the person never
change. This is the one exception to ADR 0015. ADR 0040 says how it is done.

### What the server requires

| The expense | The answer |
|---|---|
| No category | `400`, `EXPENSE_CATEGORY_REQUIRED` |
| A hidden or unknown category | `400`, `EXPENSE_CATEGORY_NOT_AVAILABLE` |
| Other, without words | `400`, `EXPENSE_DESCRIPTION_REQUIRED` |
| Salary, without an active staff member | `400`, `EXPENSE_STAFF_REQUIRED` or `EXPENSE_STAFF_NOT_AVAILABLE` |
| Another category, with a staff member | `400`, `EXPENSE_STAFF_NOT_ALLOWED` |

A correction follows the same rules, with one difference: it can keep the hidden
category, the former staff member and the saved names of the entry it corrects.
Correcting an old entry with typed words needs a category.

The words are optional for the other categories, and are stored empty when nobody
typed any.

### Salary links to a person

`salary_staff_member_id` is a real link, with a copy of the name. The entry alone
does not change pay: the owner confirms it first (ADR 0034). Rent is an ordinary
category without a link to the Journal.

### A page from before the release

A till can stay open across a release. Its page sends typed words, or no category.
It is refused with a `400` that tells staff to reload, and nothing is saved. It is
not a `409`, because the old page reads every `409` as "the day was closed".

A repeat of an entry that was saved before the release is still answered with that
entry, because a repeat is looked up before the rules are checked.

### What the database checks

- A category link and its saved name are both there or both empty, and only on an
  expense. The same goes for the staff member, who also needs a category.
- **It does not require a category on every expense.** Old rows have none, and the
  previous version must still be able to save if a release is rolled back. The
  server has that rule.

## Consequences

- The meaning of "same content" for a repeated cash movement now includes the
  category and the person.
- After a rollback, the previous version shows new entries as uncategorised. All
  totals stay right.
- The category names in a report can no longer be changed for past entries by
  renaming a button. That needs a correction of the entry.
