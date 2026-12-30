import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  CountMethod,
  MAX_DATABASE_INTEGER,
  MAX_NAME_LENGTH,
  type StockCategorySummary,
} from '@coffee-shop/shared';
import { Link } from 'react-router-dom';
import { StateBadge } from '../catalog/components';
import { deleteFailure, saveFailure } from '../saving/save-failure';
import { Button, buttonClass } from '../ui/Button';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { DataTable, EmptyState } from '../ui/DataTable';
import { Dialog } from '../ui/Dialog';
import { Field } from '../ui/Field';
import { FilterBar, ResultCount } from '../ui/FilterBar';
import { Icon } from '../ui/Icon';
import { choiceOf } from '../ui/list-address';
import { Notice } from '../ui/Notice';
import { PageHeader } from '../ui/PageHeader';
import { Panel } from '../ui/Panel';
import { Switch } from '../ui/Switch';
import { Tabs, useTab } from '../ui/Tabs';
import { useArrivalNotice } from '../ui/use-arrival-notice';
import { SAVING_WARNING, useLeaveWarning } from '../ui/use-leave-warning';
import { useListPlace } from '../ui/use-list-place';
import { useListSearch } from '../ui/use-list-search';
import {
  createStockCategory,
  deleteStockCategory,
  listInventoryItems,
  listStockCategories,
  reorderStockCategories,
  updateStockCategory,
} from './api';
import { LevelTargets } from './StockLevelValue';
import './inventory.css';

type BooleanFilter = 'all' | 'true' | 'false';

const COUNT_METHODS = [CountMethod.QUANTITY, CountMethod.LEVEL];

interface CategoryDraft {
  id?: string;
  name: string;
  sortWeight: string;
  active: boolean;
  itemCount: number;
}

const EMPTY_CATEGORY: CategoryDraft = {
  name: '',
  sortWeight: '10',
  active: true,
  itemCount: 0,
};

function booleanFilterOf(params: URLSearchParams, name: string): BooleanFilter {
  return choiceOf(params, name, ['true', 'false']) ?? 'all';
}

function booleanValue(value: BooleanFilter): boolean | undefined {
  return value === 'all' ? undefined : value === 'true';
}

function moveItem<T>(items: T[], from: number, to: number): T[] {
  const next = [...items];
  const [moved] = next.splice(from, 1);
  if (moved !== undefined) next.splice(to, 0, moved);
  return next;
}

export function InventoryPage() {
  // The filters of the items stay in the address while the categories show.
  const [tab, setTab, address] = useTab(['items', 'categories']);
  const [params, updateAddress] = address;
  const [categories, setCategories] = useState<StockCategorySummary[]>([]);
  const [items, setItems] = useState<Awaited<ReturnType<typeof listInventoryItems>>>([]);
  const search = useListSearch(address);
  const countMethod = choiceOf(params, 'countMethod', COUNT_METHODS);
  const reconciled = booleanFilterOf(params, 'reconciled');
  const critical = booleanFilterOf(params, 'critical');
  const active = booleanFilterOf(params, 'active');
  const [loadingItems, setLoadingItems] = useState(true);
  const [loadingCategories, setLoadingCategories] = useState(true);
  const askedCategory = params.get('category');
  const categoryId = categories.find(({ id }) => id === askedCategory)?.id ?? '';
  // An unknown category is no filter, and only the categories can tell.
  const waitsForCategories =
    Boolean(askedCategory) && loadingCategories && categories.length === 0;
  const [pageError, setPageError] = useState('');
  const [categoryError, setCategoryError] = useState('');
  const [notice, setNotice] = useState(useArrivalNotice());
  const [categoryDraft, setCategoryDraft] = useState<CategoryDraft | null>(null);
  const [categoryErrors, setCategoryErrors] = useState<Record<string, string>>({});
  const [saveError, setSaveError] = useState('');
  const [savingCategory, setSavingCategory] = useState(false);
  useLeaveWarning(savingCategory, SAVING_WARNING);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [deleteError, setDeleteError] = useState('');
  const [updatingCategoryId, setUpdatingCategoryId] = useState('');
  const [draggedId, setDraggedId] = useState('');
  const categoryNameRef = useRef<HTMLInputElement>(null);
  const categoryWeightRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    document.title = 'Inventory · UCM Coffee Studio';
    void loadCategories();
  }, []);

  useEffect(() => {
    if (waitsForCategories) return;
    let activeRequest = true;
    setLoadingItems(true);
    setPageError('');
    void listInventoryItems({
      search: search.sought || undefined,
      categoryId: categoryId || undefined,
      countMethod,
      reconciled: booleanValue(reconciled),
      critical: booleanValue(critical),
      active: booleanValue(active),
    })
      .then((result) => {
        if (activeRequest) setItems(result);
      })
      .catch(() => {
        if (activeRequest) {
          setPageError('Stock items could not be loaded. Refresh the page to try again.');
        }
      })
      .finally(() => {
        if (activeRequest) setLoadingItems(false);
      });
    return () => {
      activeRequest = false;
    };
  }, [
    active,
    categoryId,
    countMethod,
    critical,
    search.sought,
    reconciled,
    waitsForCategories,
  ]);

  async function loadCategories() {
    setLoadingCategories(true);
    setCategoryError('');
    try {
      setCategories(await listStockCategories());
    } catch {
      setCategoryError('Stock categories could not be loaded. Refresh the page to try again.');
    } finally {
      setLoadingCategories(false);
    }
  }

  function openCategory(category?: StockCategorySummary) {
    setCategoryErrors({});
    setSaveError('');
    setPageError('');
    setCategoryDraft(
      category
        ? {
            id: category.id,
            name: category.name,
            sortWeight: String(category.sortWeight),
            active: category.active,
            itemCount: category.itemCount,
          }
        : {
            ...EMPTY_CATEGORY,
            sortWeight: String((categories.length + 1) * 10),
          },
    );
  }

  async function saveCategory(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!categoryDraft || savingCategory) return;
    const errors: Record<string, string> = {};
    const name = categoryDraft.name.trim();
    const sortWeight = Number(categoryDraft.sortWeight);
    if (!name) errors.name = 'Enter a category name.';
    else if (name.length > MAX_NAME_LENGTH) {
      errors.name = `The category name can have at most ${MAX_NAME_LENGTH} characters.`;
    }
    if (!Number.isInteger(sortWeight)) {
      errors.sortWeight = 'Enter a whole number for the sort number.';
    } else if (Math.abs(sortWeight) > MAX_DATABASE_INTEGER) {
      errors.sortWeight =
        'This sort number is too long. Enter a shorter one, such as 10.';
    }
    setCategoryErrors(errors);
    if (Object.keys(errors).length > 0) {
      (errors.name ? categoryNameRef : categoryWeightRef).current?.focus();
      return;
    }

    setSavingCategory(true);
    setSaveError('');
    try {
      const input = { name, sortWeight, active: categoryDraft.active };
      const saved = categoryDraft.id
        ? await updateStockCategory(categoryDraft.id, input)
        : await createStockCategory(input);
      await loadCategories();
      setCategoryDraft(null);
      setNotice(`${saved.name} was ${categoryDraft.id ? 'updated' : 'created'}.`);
    } catch (error) {
      const message = saveFailure(error, 'category').text;
      if (message.toLocaleLowerCase('en-US').includes('name')) {
        setCategoryErrors({ name: message });
      } else {
        setSaveError(message);
      }
    } finally {
      setSavingCategory(false);
    }
  }

  async function removeCategory() {
    if (!categoryDraft?.id || savingCategory) return;
    setSavingCategory(true);
    setDeleteError('');
    try {
      await deleteStockCategory(categoryDraft.id);
      setConfirmingDelete(false);
      setCategoryDraft(null);
      setNotice(`${categoryDraft.name} was deleted.`);
      await loadCategories();
    } catch (error) {
      setDeleteError(deleteFailure(error, 'category').text);
    } finally {
      setSavingCategory(false);
    }
  }

  async function toggleCategory(category: StockCategorySummary) {
    setUpdatingCategoryId(category.id);
    setPageError('');
    try {
      const updated = await updateStockCategory(category.id, {
        active: !category.active,
      });
      setCategories((current) =>
        current.map((item) => (item.id === updated.id ? updated : item)),
      );
      setNotice(`${updated.name} is now ${updated.active ? 'active' : 'inactive'}.`);
    } catch (error) {
      setPageError(saveFailure(error, 'category').text);
    } finally {
      setUpdatingCategoryId('');
    }
  }

  async function persistCategoryOrder(next: StockCategorySummary[]) {
    const previous = categories;
    const weighted = next.map((category, index) => ({
      ...category,
      sortWeight: (index + 1) * 10,
    }));
    setCategories(weighted);
    setPageError('');
    try {
      await reorderStockCategories(weighted);
      setNotice('Category order saved.');
    } catch (error) {
      setCategories(previous);
      setPageError(
        saveFailure(error, 'new category order', {
          refused: 'The category order could not be saved. Try again.',
        }).text,
      );
    }
  }

  function dropCategory(targetId: string) {
    if (!draggedId || draggedId === targetId) return;
    const from = categories.findIndex(({ id }) => id === draggedId);
    const to = categories.findIndex(({ id }) => id === targetId);
    if (from >= 0 && to >= 0) void persistCategoryOrder(moveItem(categories, from, to));
    setDraggedId('');
  }

  function moveCategory(id: string, direction: -1 | 1) {
    const from = categories.findIndex((category) => category.id === id);
    const to = from + direction;
    if (from < 0 || to < 0 || to >= categories.length) return;
    void persistCategoryOrder(moveItem(categories, from, to));
  }

  const hasFilters = Boolean(
    search.text.trim() ||
      categoryId ||
      waitsForCategories ||
      countMethod ||
      reconciled !== 'all' ||
      critical !== 'all' ||
      active !== 'all',
  );
  const visit = useListPlace(
    tab === 'items'
      ? !loadingItems && search.isSettled
      : !loadingCategories,
  );
  const query = params.toString() && `?${params}`;

  function clearFilters() {
    search.clear();
    updateAddress({
      search: undefined,
      category: undefined,
      countMethod: undefined,
      reconciled: undefined,
      critical: undefined,
      active: undefined,
    });
  }

  return (
    <main className="ui-page">
      <PageHeader
        title="Inventory"
        help="Manage stock definitions, counting rules, and restock thresholds."
        actions={
          tab === 'items' ? (
            <Link
              className={buttonClass('primary')}
              to={`/inventory/items/new${query}`}
              state={visit}
            >
              <Icon name="plus" />
              Add stock item
            </Link>
          ) : (
            <Button kind="primary" onClick={() => openCategory()}>
              <Icon name="plus" />
              Create category
            </Button>
          )
        }
      />
      <Tabs
        label="Inventory sections"
        tabs={[
          { value: 'items', label: 'Stock items' },
          { value: 'categories', label: 'Categories' },
        ]}
        value={tab}
        onChange={setTab}
      />

      {categoryError && <Notice tone="danger" title={categoryError} />}
      {pageError && <Notice tone="danger" title={pageError} />}
      {notice && !pageError && <Notice tone="success" title={notice} />}

      {tab === 'items' ? (
        <>
          <FilterBar
            label="Filter stock items"
            onClear={hasFilters ? clearFilters : undefined}
          >
            <Field id="inventory-search" label="Item name" className="is-search">
              {(control) => (
                <input
                  {...control}
                  type="search"
                  autoComplete="off"
                  placeholder="Search by item name"
                  {...search.field}
                />
              )}
            </Field>
            <Field label="Category">
              {(control) => (
                <select
                  {...control}
                  value={categoryId}
                  onChange={(event) =>
                    updateAddress({ category: event.target.value })
                  }
                >
                  <option value="">All</option>
                  {categories.map((category) => (
                    <option key={category.id} value={category.id}>
                      {category.name}
                    </option>
                  ))}
                </select>
              )}
            </Field>
            <Field label="Count method" className="is-short">
              {(control) => (
                <select
                  {...control}
                  value={countMethod ?? ''}
                  onChange={(event) =>
                    updateAddress({ countMethod: event.target.value })
                  }
                >
                  <option value="">All</option>
                  <option value={CountMethod.QUANTITY}>Quantity</option>
                  <option value={CountMethod.LEVEL}>Level</option>
                </select>
              )}
            </Field>
            <FilterSelect
              label="Reconciled"
              value={reconciled}
              onChange={(reconciled) => updateAddress({ reconciled })}
            />
            <FilterSelect
              label="Critical"
              value={critical}
              onChange={(critical) => updateAddress({ critical })}
            />
            <FilterSelect
              label="Status"
              value={active}
              trueLabel="Active"
              falseLabel="Inactive"
              onChange={(active) => updateAddress({ active })}
            />
          </FilterBar>
          <ResultCount busy={loadingItems && items.length > 0}>
            {loadingItems && items.length === 0
              ? 'Loading stock items…'
              : `${items.length} ${items.length === 1 ? 'item' : 'items'}`}
          </ResultCount>
          <Panel>
            <DataTable
              label="Stock items"
              className="inventory-items-table"
              stacked
              loading={loadingItems}
              rows={items}
              rowKey={(item) => item.id}
              empty={
                hasFilters ? (
                  <EmptyState title="No items match these filters">
                    <p>Clear filters or change a selection to see more items.</p>
                  </EmptyState>
                ) : (
                  <EmptyState title="No stock items yet">
                    <p>Add the first item to configure inventory counting.</p>
                    <Link
                      className={buttonClass()}
                      to={`/inventory/items/new${query}`}
                      state={visit}
                    >
                      Add stock item
                    </Link>
                  </EmptyState>
                )
              }
              columns={[
                {
                  key: 'item',
                  heading: 'Item',
                  cell: (item) => <strong>{item.name}</strong>,
                },
                {
                  key: 'category',
                  heading: 'Category',
                  cell: (item) => item.category.name,
                },
                { key: 'unit', heading: 'Unit', cell: (item) => item.unit },
                {
                  key: 'size',
                  heading: 'Size',
                  cell: (item) => item.size || 'Not set',
                },
                {
                  key: 'method',
                  heading: 'Count method',
                  cell: (item) =>
                    item.countMethod === CountMethod.QUANTITY ? (
                      'Quantity'
                    ) : (
                      <>
                        Level
                        <LevelTargets targets={item.parLevels} />
                      </>
                    ),
                },
                {
                  key: 'reconciled',
                  heading: 'Reconciled',
                  cell: (item) => (
                    <StateBadge
                      active={item.reconciled}
                      trueLabel="Yes"
                      falseLabel="No"
                    />
                  ),
                },
                {
                  key: 'critical',
                  heading: 'Critical',
                  cell: (item) => (
                    <StateBadge
                      active={item.critical}
                      trueLabel="Yes"
                      falseLabel="No"
                    />
                  ),
                },
                {
                  key: 'status',
                  heading: 'Status',
                  cell: (item) => (
                    <StateBadge
                      active={item.active}
                      trueLabel="Active"
                      falseLabel="Inactive"
                    />
                  ),
                },
                {
                  key: 'actions',
                  heading: <span className="sr-only">Actions</span>,
                  label: 'Actions',
                  cell: (item) => (
                    <div className="ui-row-actions">
                      <Link
                        className={buttonClass()}
                        to={`/inventory/items/${item.id}/edit${query}`}
                        state={visit}
                      >
                        Edit
                      </Link>
                    </div>
                  ),
                },
              ]}
            />
          </Panel>
        </>
      ) : (
        <>
          <ResultCount>
            {categories.length}{' '}
            {categories.length === 1 ? 'category' : 'categories'}
          </ResultCount>
          <Panel>
            <DataTable
              label="Stock categories"
              className="inventory-categories-table"
              stacked
              loading={loadingCategories}
              rows={categories}
              rowKey={(category) => category.id}
              rowProps={(category) => ({
                draggable: true,
                className: draggedId === category.id ? 'is-dragging' : undefined,
                onDragStart: (event) => {
                  setDraggedId(category.id);
                  event.dataTransfer.effectAllowed = 'move';
                },
                onDragEnd: () => setDraggedId(''),
                onDragOver: (event) => event.preventDefault(),
                onDrop: () => dropCategory(category.id),
              })}
              empty={
                <EmptyState title="No categories yet">
                  <p>Create the first category to start grouping stock items.</p>
                </EmptyState>
              }
              columns={[
                {
                  key: 'order',
                  heading: 'Order',
                  width: '148px',
                  cell: (category, index) => (
                    <div className="inventory-order-actions">
                      <Icon name="grip" />
                      <button
                        type="button"
                        aria-label={`Move ${category.name} up`}
                        disabled={index === 0}
                        onClick={() => moveCategory(category.id, -1)}
                      >
                        ↑
                      </button>
                      <button
                        type="button"
                        aria-label={`Move ${category.name} down`}
                        disabled={index === categories.length - 1}
                        onClick={() => moveCategory(category.id, 1)}
                      >
                        ↓
                      </button>
                    </div>
                  ),
                },
                {
                  key: 'category',
                  heading: 'Category',
                  cell: (category) => <strong>{category.name}</strong>,
                },
                {
                  key: 'weight',
                  heading: 'Sort number',
                  numeric: true,
                  cell: (category) => category.sortWeight,
                },
                {
                  key: 'items',
                  heading: 'Items',
                  numeric: true,
                  cell: (category) => category.itemCount,
                },
                {
                  key: 'status',
                  heading: 'Status',
                  cell: (category) => (
                    <div className="ui-switch-row">
                      <Switch
                        checked={category.active}
                        label={`${category.active ? 'Deactivate' : 'Activate'} ${category.name}`}
                        disabled={updatingCategoryId === category.id}
                        onChange={() => void toggleCategory(category)}
                      />
                      <span>{category.active ? 'Active' : 'Inactive'}</span>
                    </div>
                  ),
                },
                {
                  key: 'actions',
                  heading: <span className="sr-only">Actions</span>,
                  label: 'Actions',
                  cell: (category) => (
                    <div className="ui-row-actions">
                      <Button onClick={() => openCategory(category)}>
                        Edit
                      </Button>
                    </div>
                  ),
                },
              ]}
            />
          </Panel>
        </>
      )}

      {categoryDraft && (
        <Dialog
          title={categoryDraft.id ? 'Edit category' : 'Create category'}
          description="Changes appear in the saved category order."
          busy={savingCategory}
          initialFocusRef={categoryNameRef}
          onClose={() => setCategoryDraft(null)}
          onSubmit={saveCategory}
          startAction={
            categoryDraft.id && (
              <Button
                kind="danger"
                onClick={() => {
                  setDeleteError('');
                  setConfirmingDelete(true);
                }}
              >
                <Icon name="trash" />
                Delete category
              </Button>
            )
          }
          actions={
            <>
              <Button
                onClick={() => {
                  if (!savingCategory) setCategoryDraft(null);
                }}
              >
                Cancel
              </Button>
              <Button
                kind="primary"
                type="submit"
                busy={savingCategory}
                busyText="Saving…"
              >
                Save category
              </Button>
            </>
          }
        >
          {saveError && <Notice tone="danger" title={saveError} />}
          <Field
            id="stock-category-name"
            label="Category name"
            required
            error={categoryErrors.name}
          >
            {(control) => (
              <input
                {...control}
                ref={categoryNameRef}
                value={categoryDraft.name}
                onChange={(event) => {
                  setCategoryDraft({
                    ...categoryDraft,
                    name: event.target.value,
                  });
                  setCategoryErrors({});
                }}
              />
            )}
          </Field>
          <div className="ui-form-grid">
            <Field
              id="stock-category-weight"
              label="Sort number"
              required
              error={categoryErrors.sortWeight}
            >
              {(control) => (
                <input
                  {...control}
                  ref={categoryWeightRef}
                  type="number"
                  step="1"
                  value={categoryDraft.sortWeight}
                  onChange={(event) =>
                    setCategoryDraft({
                      ...categoryDraft,
                      sortWeight: event.target.value,
                    })
                  }
                />
              )}
            </Field>
            <Field id="stock-category-state" label="Status">
              {(control) => (
                <select
                  {...control}
                  value={categoryDraft.active ? 'active' : 'inactive'}
                  onChange={(event) =>
                    setCategoryDraft({
                      ...categoryDraft,
                      active: event.target.value === 'active',
                    })
                  }
                >
                  <option value="active">Active</option>
                  <option value="inactive">Inactive</option>
                </select>
              )}
            </Field>
          </div>
        </Dialog>
      )}

      {categoryDraft && confirmingDelete && (
        <ConfirmDialog
          title={`Delete ${categories.find(({ id }) => id === categoryDraft.id)?.name ?? 'this category'}?`}
          action="Delete category"
          busy={savingCategory}
          error={deleteError}
          onConfirm={() => void removeCategory()}
          onClose={() => setConfirmingDelete(false)}
        >
          <p>
            This cannot be undone. A category that still holds stock items
            cannot be deleted.
          </p>
        </ConfirmDialog>
      )}
    </main>
  );
}

function FilterSelect({
  label,
  value,
  trueLabel = 'Yes',
  falseLabel = 'No',
  onChange,
}: {
  label: string;
  value: BooleanFilter;
  trueLabel?: string;
  falseLabel?: string;
  /** Gives nothing for "All", which is not in the address. */
  onChange: (value: string | undefined) => void;
}) {
  return (
    <Field label={label} className="is-short">
      {(control) => (
        <select
          {...control}
          value={value}
          onChange={(event) =>
            onChange(event.target.value === 'all' ? undefined : event.target.value)
          }
        >
          <option value="all">All</option>
          <option value="true">{trueLabel}</option>
          <option value="false">{falseLabel}</option>
        </select>
      )}
    </Field>
  );
}
