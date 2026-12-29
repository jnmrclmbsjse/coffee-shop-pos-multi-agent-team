import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  cents,
  type ExpenseReadyAmount,
  type ManagedExpenseCategory,
} from '@coffee-shop/shared';
import { formatCentsAsPesosInput, parsePesosToCents } from '../catalog/money';
import { useSaveId } from '../inventory/saving';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { Field } from '../ui/Field';
import { formatPrice } from '../ui/format';
import {
  ExpensesApiError,
  createExpenseCategory,
  listAllExpenseCategories,
  orderExpenseCategories,
  updateExpenseCategory,
} from './api';
import { SIGN_IN_AGAIN, amountProblem } from './expense-text';
import './expenses.css';

const MAX_READY_AMOUNTS = 6;
const MAX_NAME_LENGTH = 40;

function problemText(error: unknown): string {
  if (error instanceof ExpensesApiError && error.needsSignIn) return SIGN_IN_AGAIN;
  return error instanceof ExpensesApiError && error.status < 500 && error.message
    ? error.message
    : 'We could not confirm that this was saved. Check the connection and try again.';
}

/** The window scrolls, so its message can be out of sight. */
function useProblemInView(problem: string) {
  const ref = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    ref.current?.scrollIntoView?.({ block: 'nearest' });
  }, [problem]);
  return ref;
}

function describe(category: ManagedExpenseCategory): string {
  return [
    category.readyAmounts
      .map(({ label, amountCents }) =>
        [label, formatPrice(amountCents)].filter(Boolean).join(' '),
      )
      .join(', '),
    category.needsStaffName && 'Asks who took the money',
    category.needsDescription && 'Asks for a few words',
  ]
    .filter(Boolean)
    .join('. ');
}

function Arrow({ down = false }: { down?: boolean }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d={down ? 'M12 5v14m-6-6 6 6 6-6' : 'M12 19V5m-6 6 6-6 6 6'} />
    </svg>
  );
}

/** The owner adds, renames, orders and hides the buttons staff use. */
export function ExpenseButtonsDialog({ onClose }: { onClose: () => void }) {
  const [categories, setCategories] = useState<ManagedExpenseCategory[] | null>(
    null,
  );
  const [loadFailed, setLoadFailed] = useState(false);
  const [problem, setProblem] = useState('');
  const problemRef = useProblemInView(problem);
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<ManagedExpenseCategory | 'new' | null>(
    null,
  );
  const listRef = useRef<HTMLUListElement>(null);
  const moved = useRef<{ id: string; step: number } | null>(null);

  async function load() {
    setLoadFailed(false);
    try {
      setCategories(await listAllExpenseCategories());
    } catch {
      setLoadFailed(true);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  useEffect(() => {
    if (busy || !moved.current) return;
    const { id, step } = moved.current;
    moved.current = null;
    // The row moved, and at the end of the list its button is switched off.
    const button = (direction: number) =>
      listRef.current?.querySelector<HTMLButtonElement>(
        `[data-move="${id}:${direction}"]:not(:disabled)`,
      );
    (button(step) ?? button(-step))?.focus();
  }, [busy]);

  async function change(save: () => Promise<string>) {
    if (busy) return;
    setBusy(true);
    setProblem('');
    setNotice('');
    try {
      setNotice(await save());
    } catch (error) {
      setProblem(problemText(error));
      // Another window may have changed the list, or this change may be saved.
      await load();
    } finally {
      setBusy(false);
    }
  }

  function replace(saved: ManagedExpenseCategory) {
    setCategories(
      (current) =>
        current?.map((category) =>
          category.id === saved.id ? saved : category,
        ) ?? null,
    );
  }

  function move(index: number, step: 1 | -1) {
    if (!categories) return;
    const target = index + step;
    const category = categories[index]!;
    const ids = categories.map(({ id }) => id);
    ids.splice(index, 1);
    ids.splice(target, 0, category.id);
    moved.current = { id: category.id, step };
    void change(async () => {
      setCategories(await orderExpenseCategories(ids));
      return `${category.name} is now number ${target + 1}.`;
    });
  }

  return (
    <Dialog
      wide
      title="Expense buttons"
      description="Staff see these buttons, in this order, when they record an expense."
      busy={busy}
      onClose={onClose}
      actions={
        <>
          <Button disabled={!categories} busy={busy} onClick={() => setEditing('new')}>
            Add a button
          </Button>
          <Button kind="primary" busy={busy} onClick={onClose}>
            Done
          </Button>
        </>
      }
    >
      {problem && (
        <p className="ui-field-error" role="alert" ref={problemRef}>
          {problem}
        </p>
      )}
      <p className="sr-only" role="status">
        {notice}
      </p>
      {loadFailed && (
        <div role="alert">
          <p>The expense buttons could not be loaded.</p>
          <Button onClick={() => void load()}>Try again</Button>
        </div>
      )}
      {!categories && !loadFailed && (
        <p role="status">Loading the expense buttons…</p>
      )}
      {categories && (
        <ul className="expense-buttons" ref={listRef}>
          {categories.map((category, index) => {
            const { id, name, isHidden } = category;
            const details = describe(category);
            return (
              <li key={id}>
                <div className="expense-buttons-text">
                  <strong>{name}</strong>
                  {isHidden && <Badge>Hidden</Badge>}
                  {details && <p>{details}</p>}
                </div>
                <div className="expense-buttons-controls">
                  <Button
                    aria-label={`Move ${name} up`}
                    data-move={`${id}:-1`}
                    disabled={index === 0}
                    busy={busy}
                    onClick={() => move(index, -1)}
                  >
                    <Arrow />
                  </Button>
                  <Button
                    aria-label={`Move ${name} down`}
                    data-move={`${id}:1`}
                    disabled={index === categories.length - 1}
                    busy={busy}
                    onClick={() => move(index, 1)}
                  >
                    <Arrow down />
                  </Button>
                  <Button
                    aria-label={`Edit ${name}`}
                    busy={busy}
                    onClick={() => setEditing(category)}
                  >
                    Edit
                  </Button>
                  <Button
                    aria-label={`${isHidden ? 'Show' : 'Hide'} ${name}`}
                    busy={busy}
                    onClick={() =>
                      void change(async () => {
                        replace(
                          await updateExpenseCategory(id, {
                            isHidden: !isHidden,
                          }),
                        );
                        return isHidden
                          ? `Staff see ${name} again.`
                          : `${name} is hidden from staff.`;
                      })
                    }
                  >
                    {isHidden ? 'Show' : 'Hide'}
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {editing && (
        <ExpenseButtonEditor
          category={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={(saved) => {
            if (editing === 'new') {
              setCategories((current) => [...(current ?? []), saved]);
            } else replace(saved);
            setProblem('');
            setNotice(`${saved.name} is saved.`);
            setEditing(null);
          }}
          onOutOfDate={(message) => {
            setProblem(message);
            setEditing(null);
            void load();
          }}
        />
      )}
    </Dialog>
  );
}

interface AmountRow {
  key: number;
  label: string;
  amount: string;
}

function ExpenseButtonEditor({
  category,
  onClose,
  onSaved,
  onOutOfDate,
}: {
  /** Null for a new button. */
  category: ManagedExpenseCategory | null;
  onClose: () => void;
  onSaved: (saved: ManagedExpenseCategory) => void;
  /** An earlier try was saved, so the list must load again. */
  onOutOfDate: (message: string) => void;
}) {
  const [name, setName] = useState(category?.name ?? '');
  const [rows, setRows] = useState<AmountRow[]>(
    () =>
      category?.readyAmounts.map(({ label, amountCents }, key) => ({
        key,
        label: label ?? '',
        amount: formatCentsAsPesosInput(amountCents),
      })) ?? [],
  );
  const nextKey = useRef(rows.length);
  const [submitted, setSubmitted] = useState(false);
  const [nameProblem, setNameProblem] = useState('');
  const [problem, setProblem] = useState('');
  const problemRef = useProblemInView(problem);
  const [saving, setSaving] = useState(false);
  const saveId = useSaveId();
  const nameRef = useRef<HTMLInputElement>(null);
  const rowsRef = useRef<HTMLFieldSetElement>(null);
  const addRef = useRef<HTMLButtonElement>(null);
  const focusLastRow = useRef(false);

  useEffect(() => {
    if (!focusLastRow.current) return;
    focusLastRow.current = false;
    rowsRef.current
      ?.querySelector<HTMLElement>('.expense-amount-row:last-of-type input')
      ?.focus();
  }, [rows]);

  const nameError =
    nameProblem || (submitted && !name.trim() ? 'Enter a name.' : '');
  const problemOf = (amountCents: number | null) =>
    amountProblem(amountCents, { what: 'A ready amount' });
  const rowError = (row: AmountRow) =>
    (submitted && problemOf(parsePesosToCents(row.amount))) || '';

  function changeRow(key: number, values: Partial<AmountRow>) {
    setRows((current) =>
      current.map((row) => (row.key === key ? { ...row, ...values } : row)),
    );
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitted(true);
    setProblem('');
    if (!name.trim()) return nameRef.current?.focus();
    const readyAmounts: ExpenseReadyAmount[] = [];
    for (const [index, row] of rows.entries()) {
      const amountCents = parsePesosToCents(row.amount);
      if (amountCents === null || problemOf(amountCents)) {
        rowsRef.current
          ?.querySelectorAll<HTMLElement>('[inputmode="decimal"]')
          .item(index)
          .focus();
        return;
      }
      readyAmounts.push({
        label: row.label.trim() || null,
        amountCents: cents(amountCents),
      });
    }

    const values = { name: name.trim(), readyAmounts };
    const isRetry = saveId.pending() !== null;
    setSaving(true);
    try {
      onSaved(
        category
          ? await updateExpenseCategory(category.id, values)
          : await createExpenseCategory({
              clientGeneratedId: saveId.current(),
              ...values,
            }),
      );
    } catch (error) {
      const refusal =
        error instanceof ExpensesApiError && error.status < 500 ? error : null;
      const savedBefore = refusal?.reason === 'ALREADY_SAVED_DIFFERENTLY';
      if (savedBefore && refusal.savedId) {
        onOutOfDate(
          'Your first try was saved, with the values you entered then. Check the new button in the list.',
        );
        return;
      }
      if (refusal && (savedBefore || !isRetry)) saveId.renew();
      setSaving(false);
      if (refusal?.reason === 'EXPENSE_CATEGORY_NAME_TAKEN') {
        setNameProblem(refusal.message);
        nameRef.current?.focus();
      } else setProblem(problemText(error));
    }
  }

  return (
    <Dialog
      title={category ? `Edit ${category.name}` : 'Add a button'}
      busy={saving}
      onClose={onClose}
      onSubmit={submit}
      actions={
        <>
          <Button disabled={saving} onClick={onClose}>
            Cancel
          </Button>
          <Button kind="primary" type="submit" busy={saving}>
            {saving ? 'Saving…' : 'Save'}
          </Button>
        </>
      }
    >
      {problem && (
        <p className="ui-field-error" role="alert" ref={problemRef}>
          {problem}
        </p>
      )}
      <Field
        label="Name"
        required
        error={nameError}
        help={
          category &&
          'A new name is used for new entries. Entries already saved keep the old name in reports.'
        }
      >
        {(control) => (
          <input
            {...control}
            ref={nameRef}
            type="text"
            autoComplete="off"
            maxLength={MAX_NAME_LENGTH}
            value={name}
            disabled={saving}
            onChange={(event) => {
              setName(event.target.value);
              setNameProblem('');
            }}
          />
        )}
      </Field>

      <fieldset className="expense-amount-list" ref={rowsRef}>
        <legend>Ready amounts</legend>
        <p>
          Staff tap one to fill in the amount, and can still change it. Leave
          this empty when the amount is different every time.
        </p>
        {rows.map((row, index) => (
          <div className="expense-amount-row" key={row.key}>
            <Field label="Label (optional)">
              {(control) => (
                <input
                  {...control}
                  type="text"
                  autoComplete="off"
                  maxLength={MAX_NAME_LENGTH}
                  value={row.label}
                  disabled={saving}
                  onChange={(event) =>
                    changeRow(row.key, { label: event.target.value })
                  }
                />
              )}
            </Field>
            <Field label="Amount in pesos" required error={rowError(row)}>
              {(control) => (
                <input
                  {...control}
                  type="text"
                  inputMode="decimal"
                  autoComplete="off"
                  value={row.amount}
                  disabled={saving}
                  onChange={(event) =>
                    changeRow(row.key, { amount: event.target.value })
                  }
                />
              )}
            </Field>
            <Button
              aria-label={`Remove ready amount ${index + 1}`}
              disabled={saving}
              onClick={() => {
                setRows((current) =>
                  current.filter((other) => other.key !== row.key),
                );
                addRef.current?.focus();
              }}
            >
              Remove
            </Button>
          </div>
        ))}
        {rows.length < MAX_READY_AMOUNTS ? (
          <Button
            ref={addRef}
            disabled={saving}
            onClick={() => {
              focusLastRow.current = true;
              nextKey.current += 1;
              setRows((current) => [
                ...current,
                { key: nextKey.current, label: '', amount: '' },
              ]);
            }}
          >
            Add a ready amount
          </Button>
        ) : (
          <p>Six is the most one button can have.</p>
        )}
      </fieldset>
    </Dialog>
  );
}
