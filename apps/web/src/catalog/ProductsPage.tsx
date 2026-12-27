import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import type {
  CatalogCategorySummary,
  Product,
  ProductListSort,
} from '@coffee-shop/shared';
import { Button, buttonClass } from '../ui/Button';
import { DataTable, EmptyState, type SortState } from '../ui/DataTable';
import { Field } from '../ui/Field';
import { FilterBar, ResultCount } from '../ui/FilterBar';
import { Icon } from '../ui/Icon';
import { Notice } from '../ui/Notice';
import { PageHeader } from '../ui/PageHeader';
import { Panel } from '../ui/Panel';
import { Switch } from '../ui/Switch';
import {
  listCategories,
  listProducts,
  updateProductAvailability,
} from './api';
import { PromotionBadge, StateBadge } from './components';
import './catalog.css';

type ActiveFilter = 'all' | 'active' | 'inactive';

export function ProductsPage() {
  const [categories, setCategories] = useState<CatalogCategorySummary[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [active, setActive] = useState<ActiveFilter>('all');
  const [sort, setSort] = useState<SortState<ProductListSort>>({
    key: 'category',
    direction: 'asc',
  });
  const [loading, setLoading] = useState(true);
  const [pageError, setPageError] = useState('');
  const [notice, setNotice] = useState('');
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
      active: active === 'all' ? undefined : active === 'active',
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
  }, [active, categoryId, debouncedSearch, sort.key]);

  async function changeAvailability(product: Product, available: boolean) {
    const previous = products;
    setUpdatingId(product.id);
    setPageError('');
    setProducts((current) =>
      current.map((item) =>
        item.id === product.id ? { ...item, available } : item,
      ),
    );
    try {
      const updated = await updateProductAvailability(product.id, available);
      setProducts((current) =>
        current.map((item) => (item.id === updated.id ? updated : item)),
      );
      setNotice(
        `${product.name} marked ${available ? 'available' : 'sold out'}.`,
      );
    } catch {
      setProducts(previous);
      setPageError(`${product.name} availability could not be changed.`);
    } finally {
      setUpdatingId('');
    }
  }

  function clearFilters() {
    setSearch('');
    setCategoryId('');
    setActive('all');
  }

  // The server sorts in one direction only, and the whole list is here.
  const shown =
    sort.direction === 'asc' ? products : [...products].reverse();
  const hasFilters = Boolean(search || categoryId || active !== 'all');

  return (
    <main className="ui-page">
      <PageHeader
        title="Products"
        help="Find a product and change today’s availability. Availability saves at once."
        actions={
          <Link
            className={buttonClass('primary')}
            to="/catalog/products/new"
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
              onChange={(event) => setSearch(event.target.value)}
            />
          )}
        </Field>
        <Field label="Category">
          {(control) => (
            <select
              {...control}
              value={categoryId}
              onChange={(event) => setCategoryId(event.target.value)}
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
        <Field label="Catalog state">
          {(control) => (
            <select
              {...control}
              value={active}
              onChange={(event) =>
                setActive(event.target.value as ActiveFilter)
              }
            >
              <option value="all">All</option>
              <option value="active">Active</option>
              <option value="inactive">Inactive</option>
            </select>
          )}
        </Field>
      </FilterBar>

      <ResultCount busy={loading && products.length > 0}>
        {loading && products.length === 0
          ? 'Loading products…'
          : `${products.length} ${products.length === 1 ? 'product' : 'products'}`}
      </ResultCount>
      <Panel>
        <DataTable<Product, ProductListSort>
          label="Product catalog"
          stacked
          loading={loading}
          rows={shown}
          rowKey={(product) => product.id}
          sort={sort}
          onSort={setSort}
          empty={
            hasFilters ? (
              <EmptyState title="No product names match">
                <p>Try a different product-name search or clear the filters.</p>
                <Button onClick={clearFilters}>Clear filters</Button>
              </EmptyState>
            ) : (
              <EmptyState title="No products yet">
                <p>Create the first product to add it to the catalog.</p>
                <Link className={buttonClass()} to="/catalog/products/new">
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
                  </small>
                </>
              ),
            },
            {
              key: 'active',
              heading: 'Catalog state',
              sortable: true,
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
                    to={`/catalog/products/${product.id}/edit`}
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
