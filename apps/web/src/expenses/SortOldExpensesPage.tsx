import { useEffect, useId, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  MOST_OLD_EXPENSE_CHOICES,
  type OldExpenseCategory,
  type OldExpenseList,
  type OldExpenseWording,
} from '@coffee-shop/shared';
import { ReportFailure } from '../reporting/ReportRange';
import { saveFailure, type SaveFailure } from '../saving/save-failure';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { DataTable, EmptyState, type Column } from '../ui/DataTable';
import { formatDateRange, formatMoney } from '../ui/format';
import { Loading, Notice } from '../ui/Notice';
import { PageHeader } from '../ui/PageHeader';
import { Panel } from '../ui/Panel';
import { Tabs, useTab } from '../ui/Tabs';
import { SAVING_WARNING, useLeaveWarning } from '../ui/use-leave-warning';
import { useMounted } from '../ui/use-mounted';
import { ExpensesApiError, listOldExpenses, sortOldExpenses } from './api';
import './sort-old-expenses.css';

const leaveWarning = (place = '') =>
  `Some categories you chose${place} are not saved. Leave without saving them?`;

/** What a row starts with, before the owner chooses. Empty for nothing. */
const startOf = (wording: OldExpenseWording): string =>
  wording.savedCategoryId ?? wording.suggestedCategoryId ?? '';

const wordsOf = ({ description }: OldExpenseWording): string =>
  description || 'No description';

function countOf(count: number, one: string, more: string): string {
  return `${count} ${count === 1 ? one : more}`;
}

function sortedMessage(count: number, left: number): string {
  const rest =
    left === 0 ? 'None are left.' : `${countOf(left, 'is', 'are')} left.`;
  return `${countOf(count, 'wording', 'wordings')} sorted. ${rest}`;
}

/** Each date stays on one line. */
function datesOf({ firstDate, lastDate }: OldExpenseWording): string {
  return formatDateRange(firstDate, lastDate)
    .split(' to ')
    .map((date) => date.replaceAll(' ', '\u00a0'))
    .join(' to ');
}

/** A category was hidden since the list was loaded. */
const isCategoryGone = (error: unknown): error is ExpensesApiError =>
  error instanceof ExpensesApiError &&
  error.reason === 'EXPENSE_CATEGORY_NOT_AVAILABLE';

function failureOf(error: unknown): SaveFailure {
  return saveFailure(error, 'categories', {
    isPlural: true,
    isRepeatSafe: true,
    refused: isCategoryGone(error)
      ? error.message
      : error instanceof ExpensesApiError && error.needsSignIn
        ? 'Sign in again. Then choose the categories that were not saved yet.'
        : 'Your choices are still here. Wait a moment, then save again.',
  });
}

function CategoryChoice({
  wording,
  categories,
  value,
  disabled,
  onChange,
}: {
  wording: OldExpenseWording;
  categories: readonly OldExpenseCategory[];
  value: string;
  disabled: boolean;
  onChange: (categoryId: string) => void;
}) {
  const chosen = categories.find(({ id }) => id === value);
  const isSaved = wording.savedCategoryId !== null;
  const id = useId();
  const notes = {
    suggested:
      !isSaved && value !== '' && value === wording.suggestedCategoryId,
    hidden: chosen?.isHidden && value !== wording.savedCategoryId,
    salary: chosen?.needsStaffName,
  };
  const shown = Object.entries(notes).filter(([, isShown]) => isShown);
  return (
    <div className="old-expense-choice">
      <select
        className="ui-control"
        aria-label={[
          `Category for ${wordsOf(wording)}`,
          wording.category && `typed category ${wording.category}`,
        ]
          .filter(Boolean)
          .join(', ')}
        aria-describedby={
          shown.map(([note]) => `${id}-${note}`).join(' ') || undefined
        }
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
      >
        {!isSaved && <option value="">Choose a category</option>}
        {categories
          // A hidden one cannot be chosen, but it can be what is saved.
          .filter(
            (category) =>
              !category.isHidden ||
              category === chosen ||
              category.id === wording.savedCategoryId,
          )
          .map(({ id, name, isHidden }) => (
            <option key={id} value={id}>
              {isHidden ? `${name} (hidden)` : name}
            </option>
          ))}
      </select>
      {notes.suggested && (
        <span id={`${id}-suggested`}>
          <Badge tone="information">Suggested</Badge>
        </span>
      )}
      {notes.hidden && (
        <small id={`${id}-hidden`} className="old-expense-hidden">
          This category is hidden now. Choose another one.
        </small>
      )}
      {notes.salary && (
        <small id={`${id}-salary`}>This does not change anyone’s pay.</small>
      )}
    </div>
  );
}

/** The owner gives each wording of the old expenses a category (ADR 0040). */
export function SortOldExpensesPage() {
  const [tab, setTab] = useTab(['to-sort', 'sorted']);
  const [list, setList] = useState<OldExpenseList | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  /** By wording. Only what the owner chose, so not the suggestions. */
  const [choices, setChoices] = useState<Readonly<Record<string, string>>>({});
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<SaveFailure | null>(null);
  /** Numbered, so that the same words again take the focus again. */
  const [done, setDone] = useState({ number: 0, text: '' });
  const mounted = useMounted();

  useEffect(() => {
    document.title = 'Sort old expenses · UCM Coffee Studio';
  }, []);

  useEffect(() => {
    let current = true;
    setLoadFailed(false);
    listOldExpenses()
      .then((loaded) => {
        if (current) setList(loaded);
      })
      .catch(() => {
        if (current) setLoadFailed(true);
      });
    return () => {
      current = false;
    };
  }, [attempt]);

  const { toSort, sorted } = useMemo(() => {
    const wordings = list?.wordings ?? [];
    const open = wordings.filter(({ savedCategoryId }) => !savedCategoryId);
    return {
      toSort: [
        ...open.filter(({ suggestedCategoryId }) => !suggestedCategoryId),
        ...open.filter(({ suggestedCategoryId }) => suggestedCategoryId),
      ],
      sorted: wordings.filter(({ savedCategoryId }) => savedCategoryId),
    };
  }, [list]);

  const valueOf = (wording: OldExpenseWording) => {
    const choice = choices[wording.id];
    // "Choose a category" is no choice once a partner sorted the wording.
    return choice === undefined || (choice === '' && wording.savedCategoryId)
      ? startOf(wording)
      : choice;
  };
  const canSave = (wording: OldExpenseWording) =>
    !list?.categories.some(
      ({ id, isHidden }) => isHidden && id === valueOf(wording),
    );
  const isChosen = (wording: OldExpenseWording) =>
    valueOf(wording) !== '' && valueOf(wording) !== startOf(wording);
  const isSorted = tab === 'sorted';
  const rows = isSorted ? sorted : toSort;
  const toSave = rows
    .filter((wording) =>
      isSorted ? isChosen(wording) : valueOf(wording) !== '',
    )
    .filter(canSave)
    // The rest keeps its choices, for the next save.
    .slice(0, MOST_OLD_EXPENSE_CHOICES);

  const isUnsavedHere = rows.some(isChosen);
  const isUnsavedThere = (isSorted ? toSort : sorted).some(isChosen);
  useLeaveWarning(
    saving || isUnsavedHere || isUnsavedThere,
    saving
      ? SAVING_WARNING
      : leaveWarning(
          isUnsavedHere ? '' : isSorted ? ' under To sort' : ' under Sorted',
        ),
    { isOtherTabSafe: true },
  );

  const clearDone = () => setDone(({ number }) => ({ number, text: '' }));

  function openTab(next: typeof tab) {
    setTab(next);
    clearDone();
    setFailure(null);
  }

  function choose({ id }: OldExpenseWording, categoryId: string) {
    setChoices((current) => ({ ...current, [id]: categoryId }));
    clearDone();
  }

  async function save() {
    if (saving) return;
    const sent = toSave.map((wording) => ({
      wordingId: wording.id,
      expenseCategoryId: valueOf(wording),
    }));
    setSaving(true);
    setFailure(null);
    try {
      const saved = await sortOldExpenses({ choices: sent });
      if (!mounted.current) return;
      const now = new Map(
        saved.wordings.map(({ id, savedCategoryId }) => [id, savedCategoryId]),
      );
      const count = sent.filter(
        ({ wordingId, expenseCategoryId }) =>
          now.get(wordingId) === expenseCategoryId,
      ).length;
      setList(saved);
      // Else it would hide what a partner chooses for the same words later.
      const sentIds = new Set(sent.map(({ wordingId }) => wordingId));
      setChoices((current) =>
        Object.fromEntries(
          Object.entries(current).filter(([id]) => !sentIds.has(id)),
        ),
      );
      setDone(({ number }) => ({
        number: number + 1,
        text: isSorted
          ? `${countOf(count, 'wording', 'wordings')} changed.`
          : sortedMessage(
              count,
              saved.wordings.filter((wording) => !wording.savedCategoryId)
                .length,
            ),
      }));
    } catch (error) {
      if (!mounted.current) return;
      setFailure(failureOf(error));
      clearDone();
      if (isCategoryGone(error)) {
        listOldExpenses()
          .then((loaded) => {
            if (mounted.current) setList(loaded);
          })
          .catch(() => undefined);
      }
    } finally {
      if (mounted.current) setSaving(false);
    }
  }

  const columns: Column<OldExpenseWording>[] = [
    {
      key: 'words',
      heading: 'Words',
      rowHeader: true,
      cell: (wording) => (
        <div className="old-expense-words">
          {wordsOf(wording)}
          {wording.category && <small>Typed category: {wording.category}</small>}
        </div>
      ),
    },
    {
      key: 'used',
      heading: 'Used',
      cell: ({ entryCount }) => (
        <span className="old-expense-used">
          {countOf(entryCount, 'time', 'times')}
        </span>
      ),
    },
    {
      key: 'total',
      heading: 'Total',
      numeric: true,
      cell: ({ totalCents }) => formatMoney(totalCents),
    },
    {
      key: 'dates',
      heading: 'Dates',
      cell: (wording) => (
        <div className="old-expense-dates">{datesOf(wording)}</div>
      ),
    },
    {
      key: 'category',
      heading: 'Category',
      cell: (wording) => (
        <CategoryChoice
          wording={wording}
          categories={list?.categories ?? []}
          value={valueOf(wording)}
          disabled={saving}
          onChange={(categoryId) => choose(wording, categoryId)}
        />
      ),
    },
  ];

  return (
    <main className="ui-page">
      <PageHeader
        title="Sort old expenses"
        help="Choose a category for each wording. Check the ones marked Suggested: they are saved too. Only the category is added. Amounts, words and dates stay the same."
        actions={
          <Link className="ui-back-link" to="/reports/expenses">
            Back to the expenses report
          </Link>
        }
      />
      {loadFailed && (
        <ReportFailure
          message="The old expenses could not be loaded."
          onRetry={() => setAttempt((now) => now + 1)}
        />
      )}
      {!list && !loadFailed && <Loading label="Loading old expenses…" />}
      {list && (
        <>
          <Tabs
            label="Old expenses"
            tabs={[
              { value: 'to-sort', label: `To sort (${toSort.length})` },
              { value: 'sorted', label: `Sorted (${sorted.length})` },
            ]}
            value={tab}
            onChange={openTab}
            disabled={saving}
          />
          {failure && (
            <Notice tone="danger" title={failure.title} takeFocus>
              <p>{failure.text}</p>
            </Notice>
          )}
          {done.text && (
            <Notice
              key={done.number}
              tone="success"
              title={done.text}
              takeFocus
            />
          )}
          <Panel>
            <DataTable
              className="old-expenses"
              label={isSorted ? 'Sorted wordings' : 'Wordings to sort'}
              stacked
              rows={rows}
              rowKey={({ id }) => id}
              columns={columns}
              empty={
                <EmptyState
                  title={
                    isSorted
                      ? 'No old expense is sorted yet'
                      : 'Every old expense has a category'
                  }
                >
                  {!isSorted && sorted.length > 0 && (
                    <p>To change one, open Sorted.</p>
                  )}
                </EmptyState>
              }
            />
          </Panel>
          {toSave.length > 0 && (
            <div className="old-expenses-save">
              <Button
                kind="primary"
                busy={saving}
                busyText="Saving…"
                onClick={() => void save()}
              >
                Save {countOf(toSave.length, 'category', 'categories')}
              </Button>
            </div>
          )}
        </>
      )}
    </main>
  );
}
