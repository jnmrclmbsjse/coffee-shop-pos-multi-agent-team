import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import type {
  CatalogCategorySummary,
  Product,
  ProductListSort,
} from '@coffee-shop/shared';
import { isRefusal } from '../saving/save-failure';
import { Button, buttonClass } from '../ui/Button';
import { DataTable, EmptyState, type SortState } from '../ui/DataTable';
import { Field } from '../ui/Field';
import { FilterBar, ResultCount } from '../ui/FilterBar';
import { Icon } from '../ui/Icon';
import { Notice } from '../ui/Notice';
import { PageHeader } from '../ui/PageHeader';
import { Panel } from '../ui/Panel';
import { Switch } from '../ui/Switch';
import { useAddress } from '../ui/useAddress';
import { useArrivalNotice } from '../ui/use-arrival-notice';
import {
  getProduct,
  listCategories,
  listProducts,
  updateProductAvailability,
} from './api';
import { PromotionBadge, StateBadge } from './components';
import {
  NOTHING_LEFT,
  type RecipeFilter,
  recipeFilterOf,
  RecipeFilters,
  useRecipeTasks,
} from '../recipes/RecipeFilters';
import './catalog.css';

const STATUSES = ['active', 'inactive'];

export function ProductsPage() {
  const [categories, setCategories] = useState<CatalogCategorySummary[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  // In the address, so a refresh and the way back from a product keep them.
  const [params, updateAddress] = useAddress();
  const search = params.get('search') ?? '';
  const [debouncedSearch, setDebouncedSearch] = useState(search.trim());
  const categoryId = params.get('category') ?? '';
  const status = STATUSES.find((value) => value === params.get('status'));
  const [sort, setSort] = useState<SortState<ProductListSort>>({
    key: 'category',
    direction: 'asc',
  });
  const recipeTasks = useRecipeTasks();
  // Without the answer about the recipes, the filter would hide every product.
  const recipeFilter: RecipeFilter = recipeTasks.failed
    ? ''
    : recipeFilterOf(params);
  const kept = new URLSearchParams(params);
  if (!recipeFilter) kept.delete('recipe');
  const query = kept.toString() && `?${kept}`;
  const [loading, setLoading] = useState(true);
  const [pageError, setPageError] = useState('');
  const [notice, setNotice] = useState(useArrivalNotice());
  const [updatingId, setUpdatingId] = useState('');

  useEffect(() => {
    document.title = 'Products · UCM Coffee Studio';
    void listCategories()
      .then(setCategories)
      .catch(() => setPageError('Category filters could not be loaded.'));
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(search.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    let activeRequest = true;
    setLoading(true);
    setPageError('');
    void listProducts({
      search: debouncedSearch || undefined,
      categoryId: categoryId || undefined,
      active: status ? status === 'active' : undefined,
      sort: sort.key,
    })
      .then((result) => {
        if (activeRequest) setProducts(result);
      })
      .catch(() => {
        if (activeRequest) {
          setPageError('Products could not be loaded. Refresh the page to try again.');
        }
      })
      .finally(() => {
        if (activeRequest) setLoading(false);
      });
    return () => {
      activeRequest = false;
    };
  }, [status, categoryId, debouncedSearch, sort.key]);

  async function changeAvailability(product: Product, available: boolean) {
    const show = (stored: Product) =>
      setProducts((current) =>
        current.map((item) => (item.id === stored.id ? stored : item)),
      );
    const announce = () =>
      setNotice(
        `${product.name} marked ${available ? 'available' : 'sold out'}.`,
      );
    setUpdatingId(product.id);
    setPageError('');
    show({ ...product, available });
    try {
      show(await updateProductAvailability(product.id, available));
      announce();
    } catch (error) {
      if (isRefusal(error)) {
        show(product);
        setPageError(`${product.name} availability could not be changed.`);
        return;
      }
      setPageError(
        `We could not confirm that ${product.name} was changed. Tap it again.`,
      );
      // The switch must not jump back when the change is stored.
      const stored = await getProduct(product.id).catch(() => product);
      show(stored);
      if (stored.available === available) {
        setPageError('');
        announce();
      }
    } finally {
      setUpdatingId('');
    }
  }

  function clearFilters() {
    updateAddress({
      search: undefined,
      category: undefined,
      status: undefined,
      recipe: undefined,
    });
  }

  // The server sorts in one direction only, and the whole list is here.
  const sorted =
    sort.direction === 'asc' ? products : [...products].reverse();
  const shown = sorted.filter(({ id }) =>
    recipeTasks.matches(id, recipeFilter),
  );
  const listing = loading || (recipeFilter !== '' && recipeTasks.loading);
  const hasFilters = Boolean(search || categoryId || status || recipeFilter);

  return (
    <main className="ui-page">
      <PageHeader
        title="Products"
        help="Find a product and change today’s availability. Availability saves at once."
        actions={
          <Link
            className={buttonClass('primary')}
            to={`/catalog/products/new${query}`}
          >
            <Icon name="plus" />
            Create product
          </Link>
        }
      />

      {pageError && <Notice tone="danger" title={pageError} />}
      {notice && !pageError && <Notice tone="success" title={notice} />}

      <FilterBar label="Filter products">
        <Field label="Product name" className="is-search">
          {(control) => (
            <input
              {...control}
              type="search"
              autoComplete="off"
              placeholder="Search product name"
              value={search}
              onChange={(event) =>
                updateAddress({ search: event.target.value })
              }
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
        <Field label="On the menu">
          {(control) => (
            <select
              {...control}
              value={status ?? ''}
              onChange={(event) =>
                updateAddress({ status: event.target.value })
              }
            >
              <option value="">All</option>
              <option value="active">Active</option>
              <option value="inactive">Inactive</option>
            </select>
          )}
        </Field>
      </FilterBar>

      <RecipeFilters
        tasks={recipeTasks}
        productIds={products.map(({ id }) => id)}
        value={recipeFilter}
        onChange={(recipe) => updateAddress({ recipe })}
      />

      <ResultCount busy={listing && shown.length > 0}>
        {listing && shown.length === 0
          ? 'Loading products…'
          : `${shown.length} ${shown.length === 1 ? 'product' : 'products'}`}
      </ResultCount>
      <Panel>
        <DataTable<Product, ProductListSort>
          label="Product catalog"
          stacked
          loading={listing}
          rows={shown}
          rowKey={(product) => product.id}
          sort={sort}
          onSort={setSort}
          empty={
            recipeFilter && products.length > 0 ? (
              <EmptyState title={NOTHING_LEFT[recipeFilter]}>
                <p>Clear the filters to see every product.</p>
                <Button onClick={clearFilters}>Clear filters</Button>
              </EmptyState>
            ) : hasFilters ? (
              <EmptyState title="No product names match">
                <p>Try a different product-name search or clear the filters.</p>
                <Button onClick={clearFilters}>Clear filters</Button>
              </EmptyState>
            ) : (
              <EmptyState title="No products yet">
                <p>Create the first product to add it to the catalog.</p>
                <Link className={buttonClass()} to={`/catalog/products/new${query}`}>
                  Create product
                </Link>
              </EmptyState>
            )
          }
          columns={[
            {
              key: 'category',
              heading: 'Category',
              sortable: true,
              sortWords: ['Menu order', 'Reversed'],
              cell: (product) => product.category.name,
            },
            {
              key: 'name',
              heading: 'Product name',
              sortable: true,
              cell: (product) => (
                <>
                  <span className="product-name-cell">
                    <strong>{product.name}</strong>
                    {product.packagingServings > 1 && (
                      <PromotionBadge>
                        {product.packagingServings} drinks / sale
                      </PromotionBadge>
                    )}
                  </span>
                  <small>
                    {product.variants.length}{' '}
                    {product.variants.length === 1 ? 'size' : 'sizes'}
                    {recipeTasks.usesNoIngredients(product.id) &&
                      ' · Uses no ingredients'}
                  </small>
                </>
              ),
            },
            {
              key: 'active',
              heading: 'On the menu',
              sortable: true,
              sortWords: ['Active first', 'Inactive first'],
              cell: (product) => (
                <StateBadge
                  active={product.active}
                  trueLabel="Active"
                  falseLabel="Inactive"
                />
              ),
            },
            {
              key: 'available',
              heading: 'Current availability',
              cell: (product) => (
                <span className="ui-switch-row">
                  <Switch
                    checked={product.available}
                    disabled={updatingId === product.id}
                    label={`${product.name} availability`}
                    onChange={(available) =>
                      void changeAvailability(product, available)
                    }
                  />
                  <span className={product.available ? undefined : 'sold-out-text'}>
                    {product.available ? 'Available' : 'Sold out'}
                  </span>
                </span>
              ),
            },
            {
              key: 'actions',
              heading: <span className="sr-only">Actions</span>,
              label: 'Actions',
              cell: (product) => (
                <div className="ui-row-actions">
                  <Link
                    className={buttonClass()}
                    to={`/catalog/products/${product.id}/edit${query}${recipeFilter && '#recipe'}`}
                  >
                    Edit
                  </Link>
                </div>
              ),
            },
          ]}
        />
      </Panel>
    </main>
  );
}
