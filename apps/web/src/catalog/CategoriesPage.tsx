import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import type { CatalogCategorySummary } from '@coffee-shop/shared';
import {
  CatalogApiError,
  createCategory,
  listCategories,
  reorderCategories,
  updateCategory,
} from './api';
import { saveFailure } from '../saving/save-failure';
import { Button } from '../ui/Button';
import { DataTable, EmptyState } from '../ui/DataTable';
import { Dialog } from '../ui/Dialog';
import { Field } from '../ui/Field';
import { ResultCount } from '../ui/FilterBar';
import { Icon } from '../ui/Icon';
import { Notice } from '../ui/Notice';
import { PageHeader } from '../ui/PageHeader';
import { Panel } from '../ui/Panel';
import { Switch } from '../ui/Switch';
import { SAVING_WARNING, useLeaveWarning } from '../ui/use-leave-warning';
import { StateBadge } from './components';
import './catalog.css';

interface CategoryDraft {
  id?: string;
  name: string;
  active: boolean;
  freeUpsizeEligible: boolean;
}

const EMPTY_DRAFT: CategoryDraft = {
  name: '',
  active: true,
  freeUpsizeEligible: false,
};

function moveItem<T>(items: T[], from: number, to: number): T[] {
  const next = [...items];
  const moved = next[from]!;
  next.splice(from, 1);
  next.splice(to, 0, moved);
  return next;
}

export function CategoriesPage() {
  const [categories, setCategories] = useState<CatalogCategorySummary[]>([]);
  const [draft, setDraft] = useState<CategoryDraft | null>(null);
  const [nameError, setNameError] = useState('');
  const [pageError, setPageError] = useState('');
  const [saveError, setSaveError] = useState('');
  const [notice, setNotice] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  useLeaveWarning(saving, SAVING_WARNING);
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [liftedId, setLiftedId] = useState<string | null>(null);
  const nameRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    document.title = 'Categories · UCM Coffee Studio';
    void load();
  }, []);

  async function load() {
    setLoading(true);
    setPageError('');
    try {
      setCategories(await listCategories());
    } catch {
      setPageError('Categories could not be loaded. Refresh the page to try again.');
    } finally {
      setLoading(false);
    }
  }

  function openForm(category?: CatalogCategorySummary) {
    setDraft(
      category
        ? {
            id: category.id,
            name: category.name,
            active: category.active,
            freeUpsizeEligible: category.freeUpsizeEligible,
          }
        : EMPTY_DRAFT,
    );
    setNameError('');
    setPageError('');
    setSaveError('');
  }

  function validateName(): string {
    const name = draft?.name.trim() ?? '';
    if (!name) {
      return 'Enter a category name.';
    }
    const duplicate = categories.some(
      (category) =>
        category.id !== draft?.id &&
        category.name.trim().toLocaleLowerCase('en-US') ===
          name.toLocaleLowerCase('en-US'),
    );
    return duplicate
      ? `“${name}” already exists. Names ignore letter case.`
      : '';
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft || saving) return;
    const validation = validateName();
    setNameError(validation);
    if (validation) {
      nameRef.current?.focus();
      return;
    }

    setSaving(true);
    setSaveError('');
    try {
      const name = draft.name.trim();
      if (draft.id) {
        const updated = await updateCategory(draft.id, {
          name,
          active: draft.active,
          freeUpsizeEligible: draft.freeUpsizeEligible,
        });
        setCategories((current) =>
          current.map((category) =>
            category.id === updated.id ? updated : category,
          ),
        );
        setNotice(`${updated.name} was updated.`);
      } else {
        const created = await createCategory({
          name,
          active: draft.active,
          freeUpsizeEligible: draft.freeUpsizeEligible,
          sortWeight: (categories.length + 1) * 10,
        });
        setCategories((current) => [...current, created]);
        setNotice(`${created.name} was created.`);
      }
      setDraft(null);
    } catch (error) {
      if (
        error instanceof CatalogApiError &&
        (error.status === 409 ||
          error.messages.some((message) => message.includes('name')))
      ) {
        setNameError(error.message);
        nameRef.current?.focus();
      } else {
        setSaveError(saveFailure(error, 'category').text);
      }
    } finally {
      setSaving(false);
    }
  }

  async function persistOrder(next: CatalogCategorySummary[]) {
    const previous = categories;
    const weighted = next.map((category, index) => ({
      ...category,
      sortWeight: (index + 1) * 10,
    }));
    setCategories(weighted);
    setPageError('');
    try {
      await reorderCategories(weighted);
      setNotice('Category order saved.');
    } catch (error) {
      setCategories(previous);
      setPageError(
        saveFailure(error, 'new category order', {
          refused: 'The new category order could not be saved. Try again.',
        }).text,
      );
    }
  }

  function dropOn(targetId: string) {
    if (!draggedId || draggedId === targetId) return;
    const from = categories.findIndex(({ id }) => id === draggedId);
    const to = categories.findIndex(({ id }) => id === targetId);
    if (from >= 0 && to >= 0) {
      void persistOrder(moveItem(categories, from, to));
    }
    setDraggedId(null);
  }

  function handleKeyboardOrder(
    event: KeyboardEvent<HTMLButtonElement>,
    id: string,
  ) {
    if (event.key === ' ') {
      event.preventDefault();
      if (liftedId === id) {
        setLiftedId(null);
        setNotice('Category order saved.');
      } else {
        setLiftedId(id);
        setNotice('Category lifted. Use Up and Down arrows, then Space to drop.');
      }
      return;
    }
    if (liftedId !== id || !['ArrowUp', 'ArrowDown'].includes(event.key)) {
      return;
    }
    event.preventDefault();
    const from = categories.findIndex((category) => category.id === id);
    const to = event.key === 'ArrowUp' ? from - 1 : from + 1;
    if (to < 0 || to >= categories.length) return;
    void persistOrder(moveItem(categories, from, to)).then(() => {
      requestAnimationFrame(() =>
        document
          .querySelector<HTMLButtonElement>(`[data-category-handle="${id}"]`)
          ?.focus(),
      );
    });
  }

  return (
    <main className="ui-page">
      <PageHeader
        title="Categories"
        help="Set the order in which product groups appear."
        actions={
          <Button kind="primary" onClick={() => openForm()}>
            <Icon name="plus" />
            Create category
          </Button>
        }
      />

      {pageError && <Notice tone="danger" title={pageError} />}
      {notice && !pageError && <Notice tone="success" title={notice} />}

      <ResultCount>
        {categories.length}{' '}
        {categories.length === 1 ? 'category' : 'categories'}
      </ResultCount>
      <Panel>
        <DataTable
          label="All categories"
          stacked
          loading={loading}
          rows={categories}
          rowKey={(category) => category.id}
          rowProps={(category) => ({
            className: draggedId === category.id ? 'is-dragging' : undefined,
            onDragOver: (event) => event.preventDefault(),
            onDrop: () => dropOn(category.id),
          })}
          empty={
            <EmptyState title="No categories yet">
              <p>Create the first category to start organising products.</p>
              <Button onClick={() => openForm()}>Create category</Button>
            </EmptyState>
          }
          columns={[
            {
              key: 'order',
              heading: 'Order',
              width: '84px',
              cell: (category) => (
                <button
                  className={`drag-handle${liftedId === category.id ? ' is-lifted' : ''}`}
                  type="button"
                  draggable
                  data-category-handle={category.id}
                  aria-label={`Reorder ${category.name}. Press Space, then Arrow keys.`}
                  aria-pressed={liftedId === category.id}
                  onDragStart={(event) => {
                    setDraggedId(category.id);
                    event.dataTransfer.effectAllowed = 'move';
                  }}
                  onDragEnd={() => setDraggedId(null)}
                  onKeyDown={(event) => handleKeyboardOrder(event, category.id)}
                >
                  <Icon name="grip" />
                </button>
              ),
            },
            {
              key: 'name',
              heading: 'Category name',
              cell: (category) => <strong>{category.name}</strong>,
            },
            {
              key: 'weight',
              heading: 'Sort number',
              numeric: true,
              cell: (category) => category.sortWeight,
            },
            {
              key: 'products',
              heading: 'Products',
              numeric: true,
              cell: (category) => category.productCount,
            },
            {
              key: 'status',
              heading: 'On the menu',
              cell: (category) => (
                <StateBadge
                  active={category.active}
                  trueLabel="Active"
                  falseLabel="Inactive"
                />
              ),
            },
            {
              key: 'upsize',
              heading: 'Free upsize',
              cell: (category) => (
                <StateBadge
                  active={category.freeUpsizeEligible}
                  trueLabel="Qualifies"
                  falseLabel="Not eligible"
                />
              ),
            },
            {
              key: 'actions',
              heading: <span className="sr-only">Actions</span>,
              label: 'Actions',
              cell: (category) => (
                <div className="ui-row-actions">
                  <Button onClick={() => openForm(category)}>Edit</Button>
                </div>
              ),
            },
          ]}
        />
      </Panel>

      {draft && (
        <Dialog
          title={draft.id ? 'Edit category' : 'Create category'}
          busy={saving}
          initialFocusRef={nameRef}
          onClose={() => setDraft(null)}
          onSubmit={submit}
          actions={
            <>
              <Button
                onClick={() => {
                  if (!saving) setDraft(null);
                }}
              >
                Cancel
              </Button>
              <Button
                kind="primary"
                type="submit"
                busy={saving}
                busyText="Saving…"
              >
                Save category
              </Button>
            </>
          }
        >
          {saveError && <Notice tone="danger" title={saveError} />}
          <Field
            id="category-name"
            label="Category name"
            required
            error={nameError}
          >
            {(control) => (
              <input
                {...control}
                ref={nameRef}
                value={draft.name}
                onChange={(event) => {
                  setDraft({ ...draft, name: event.target.value });
                  setNameError('');
                }}
              />
            )}
          </Field>
          <Field
            id="category-state"
            label="On the menu"
            help="Inactive categories stay out of the POS."
          >
            {(control) => (
              <select
                {...control}
                value={draft.active ? 'active' : 'inactive'}
                onChange={(event) =>
                  setDraft({
                    ...draft,
                    active: event.target.value === 'active',
                  })
                }
              >
                <option value="active">Active</option>
                <option value="inactive">Inactive</option>
              </select>
            )}
          </Field>
          <div className="ui-field">
            <div className="ui-switch-row">
              <Switch
                checked={draft.freeUpsizeEligible}
                label="Category qualifies for free upsize"
                onChange={(freeUpsizeEligible) =>
                  setDraft({ ...draft, freeUpsizeEligible })
                }
              />
              <strong>
                {draft.freeUpsizeEligible
                  ? 'Qualifies for free upsize'
                  : 'Does not qualify for free upsize'}
              </strong>
            </div>
            <p className="ui-field-help">
              Drinks in this category can receive the free upsize on future
              orders.
            </p>
          </div>
        </Dialog>
      )}
    </main>
  );
}
