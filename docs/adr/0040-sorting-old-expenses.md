# ADR 0040: The owner sorts old expenses on a page

- **Status:** Proposed
- **Date:** 2026-12-31
- **Amends:** ADR 0032, for how an old entry gets its category.
- **Extends:** ADR 0001 (append-only records) and ADR 0034 (salary from the
  drawer).

## Context

Expenses from before the buttons have no category link. Some have typed words,
most only a description. ADR 0032 allows a link to be added later. The first plan
was a script with a private list of words. Those words have names of staff in
them, and somebody would have had to run it on the live database by hand.

## Decision

### A page in the app, not a script

An administrator opens "Sort old expenses" from the expenses report. It has one
row for each wording, and one save for all the rows with a choice. The words never
leave the app, and the server keeps the rules below. The report counts the
expenses without a link, for all dates, and links to the page until none is left.

A **wording** is the typed category and the description together. Capitals and
spaces do not count, and the spelling that was used most shows. Each wording has
an ID made from its words. A page sends that ID and not the words, so a request
stays small.

### Only old entries

An old entry is an expense that is the newest version of its chain, and that has
no category link, or one that was added on this page. The server
looks for the words only among old entries, and the update repeats the condition.
An entry that staff saved with a button can therefore never be changed here, also
when its words are the same.

### What changes

Four columns: the link, the saved name, `category_added_at` and
`category_added_by_user_id`. The last two are new. They say who sorted the entry
and when, and they tell a sorted entry from one with a button. The database checks
that both are there or both are empty, that they come only with a link, and that
such an entry has no staff member.

- **Pay stays the same.** An old entry under Salary names nobody, so it is not in
  the list of ADR 0034 and cannot be confirmed.
- **It can be changed again.** Then the two columns hold the last change. There is
  no history: the original words are still there, and nothing is counted from it.
- **The same choice again changes nothing**, also not who and when. A page can
  repeat a save without harm.
- **A new name of a category** does not reach sorted entries, as in ADR 0032. The
  page shows the name of today, and the report the name at the time of sorting.
- **Two owners at once:** the saves wait for each other, and the last one wins.
- **A hidden or unknown category** is refused, and then nothing of that save is
  stored. A wording that is gone, because staff corrected its entry, is left out.
- **A repeat of the original save** by the POS still gets its stored entry. The
  comparison leaves out a category that was added later.

### Suggestions

The server suggests a category from common English and Filipino words, matched as
whole words, under the names of the starting categories. The typed name of a
category wins. A description that is only the name of a staff member suggests
Salary. When the words fit two categories, such as water with transport, there is
no suggestion: the amount of a closed day cannot be split, so the owner chooses.
A starting category that was renamed or hidden is not suggested. When some entries
with the same words already have a category, and it is the same one, that one is
suggested before all this.

A suggestion is saved only with the owner's save.

## Consequences

- The migration only adds two empty columns. After a rollback, the previous version
  ignores them. It shows the added categories in its report, because it already
  prefers the link. All totals stay right.
- An entry that a version from before the buttons saved after a rollback has no
  link, so it shows up on this page. When it corrects a confirmed salary entry, the
  list of ADR 0034 then names its category. The list, the Advance and the pay stay
  as they are.
- A user who sorted an entry cannot be deleted from the database. The app has no
  way to delete one.
- A correction of a sorted entry, on a day that is open again, is an entry with a
  button. It is no longer on the page.
