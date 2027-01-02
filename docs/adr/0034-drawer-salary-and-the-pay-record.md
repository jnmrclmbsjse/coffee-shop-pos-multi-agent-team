# ADR 0034: Salary from the drawer and the pay record

- **Status:** Proposed
- **Date:** 2026-12-28
- **Extends:** ADR 0014 (pay adjustments), ADR 0023 (saving once per request) and
  ADR 0032 (a Salary expense names a person).
- **Amends:** ADR 0014 §1, which said that no pay adjustment has a unique
  constraint. A link to a drawer entry now has one.

## Context

Staff sometimes take pay out of the drawer. The entry names the person since ADR
0032, but the pay record knew nothing about it. The owner had to remember it and
add an Advance by hand, or the person was paid twice.

The owner decided: the entry is shown beside the person's pay, and counts as
already paid only after a tap on Confirm. Rent stays an ordinary expense.

## Decision

### Confirm makes an ordinary Advance

Confirm adds one `ADVANCE` for the same amount and business date, described as
"From the drawer, 27 Dec". The pay calculation and the payslip are not changed:
they subtract an Advance already. Until Confirm, no pay figure moves.

Compensation still depends on the cash entries in one direction only. Cash
entries, and what staff see of them, know nothing about pay.

#### Amendment, 2027-01-02: Confirm then opens the daily record

The Advance is the money taken. What the person **earned** that day is a daily
record (ADR 0013), and Confirm adds none. Without it the pay was too low, and
nothing on the page said so.

After a Confirm that succeeded, the page asks the server for the daily record of
that person and business date:

| The answer | What the page does |
|---|---|
| There is none | It opens the normal form for a new daily record, with the person, the date and the suggested amounts of ADR 0017 filled in |
| There is one | It says so, and adds nothing |
| No answer | It says that it could not check and where to look, and offers the form. It does not open it |

- **Nothing is saved without a tap on Add record.** Confirm itself still makes
  only the Advance. The server, its routes and the data are not changed.
- **A form closed without saving leaves a reminder** with a button that opens it
  again. Money taken does not prove that the person worked that day, so the form
  and the reminder say what to do when they did not.
- **The reminder goes away** when the record exists, when the Advance is deleted,
  or after Not needed. That button saves nothing. The reminder is kept on the
  page only, so it is gone after the page is left.
- **The form does not open by itself** after a change of tab, or while another
  window is open. The reminder shows instead.
- While the day is open, the form says that the commission is from the sales so
  far, and to check it again after the day closes.

### One Advance for the money, not for the row

A correction is a new row that points at the row it corrects, so one taking of
money can have several rows. The Advance holds two links:

- `drawer_entry_id`: **the first row**. It is unique, and a trigger refuses a row
  that is itself a correction. Two confirms at once, or a Confirm after a
  correction, therefore cannot make a second Advance, whatever the server does.
- `drawer_confirmed_entry_id`: the version the owner saw and confirmed.

This is the first trigger in the database. A unique index alone cannot see that
two rows are versions of the same entry.

Confirm locks the business day, as recording and correcting do. A correction at
the same moment comes either before it, and Confirm is refused, or after it, and
the change is reported.

The link is on the Advance itself. When the owner deletes the Advance, the link
goes with it, and the entry waits for an answer again.

### When a confirmed entry is corrected

Corrections are possible only while the business day is open. The Advance never
changes by itself. The page shows what the drawer says now and what was
confirmed, for another amount, another person, another category, or an entry that
is no longer an expense. The owner can:

| The owner does | What follows |
|---|---|
| Cancel the Advance | It is deleted, as in Adjustments. If the entry is still salary, it returns to the list with its new amount and person, ready to confirm |
| Keep the Advance | The message goes away. The next correction asks again |
| Edit the Advance in Adjustments to the new amount | The two agree, so the message goes away |

A change is reported only when a version after the confirmed one has another
amount, person or category, and the newest version differs from the Advance. A
correction of the words only is therefore not reported, also when the owner gave
the Advance another amount before it, unless the owner chose Keep before. Keep
belongs to one version, so the next correction of any kind asks again.

### "Not salary" is asked first, and has no undo

It takes the entry off the list and changes nothing else. A question before it is
simpler than a second list of hidden entries with an undo. After a wrong answer,
the owner adds an Advance by hand, as before this change.

Answers are stored in `drawer_salary_answers`, one row for one version of an
entry. A corrected entry is therefore asked about again.

### Cases that needed a choice

- **A pay period that was already paid.** The app does not record that a period
  was paid or finalised (ADR 0014 §4), so nothing can be refused. The Advance
  always gets the date of the drawer entry. When the period has ended, the
  question tells the owner not to confirm when that pay was already paid, and
  how to take the money off a later pay instead.
- **A person who is no longer active.** Can be confirmed, because an Advance can
  be added for a former staff member today. The list says "No longer active".
- **Entries of the open day.** Listed and can be confirmed, marked "Day still
  open". Waiting for the close would hide today's money from the owner.
- **Entries from before ADR 0032**, with typed words and no person. Never listed.
  Nobody guesses the person from the words. The owner adds an Advance by hand
  where one is missing.
- **More money than the pay that is left.** Can be confirmed. A payslip below
  zero is not carried into the next period (ADR 0014), so the question names the
  amount that is lost if no more pay is added.
- **An Advance for the same person within 3 days.** Shown as a warning with its
  amount, date and words, because it may be the same money. It does not block
  Confirm. An Advance that came from another drawer entry is other money, so it
  is shown only when the amount is the same: staff can record one taking twice.

### Requests

Confirm needs a request ID and is remembered in `client_requests`. A repeat is
answered before any other check, also after a correction or after the day closed.
If the Advance was deleted since, the answer is `SAVED_ENTRY_REMOVED`.

"Not salary" and "Keep" set a value, so they need no ID. A repeat gives the same
result, unless the Advance was added or cancelled since. Then it is refused,
because the page would say something about pay that is no longer true.

When an answer is lost and the owner closes the question, the page loads the list
again and says whether the entry still waits. It never says "saved", because the
entry can be gone for another reason, or "not saved", because the save can still
arrive. It says "cancelled" only when the Advance is no longer there. Since
2027-01-02 it says "counts as already paid" when the entry is gone and a new
Advance from the drawer with that person, date and amount is there. An Advance
that the page already matched to another entry does not count. While the entry
still waits, each later load of the list looks again.

| Refusal, all `409` | When |
|---|---|
| `DRAWER_SALARY_ALREADY_CONFIRMED` | The money is an Advance already. Also for "Keep", when this version was confirmed after the Advance that the page shows |
| `DRAWER_ENTRY_CHANGED` | The page showed an older version of the entry |
| `DRAWER_ENTRY_NOT_SALARY` | It is another expense, or the owner said "Not salary" |
| `DRAWER_SALARY_NOT_CONFIRMED` | "Keep" was sent, but there is no Advance |

All routes are for administrators only.

## Consequences

- An Advance can still be edited and deleted freely in Adjustments. The link does
  not lock it.
- Of a cash entry with an Advance, the first version and the confirmed version
  cannot be deleted from the database, and neither can a version with an answer.
  Other versions can. The app has no way to delete one.
- After a rollback, the previous version keeps every Advance and ignores the
  links. An entry confirmed before the rollback is still known as confirmed when
  the new version returns.
- If the app ever records that a period was paid, Confirm needs a rule for it.
