import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import type {
  CatalogCategorySummary,
  Product,
  ProductListSort,
} from '@coffee-shop/shared';
import { isRefusal } from '../saving/save-failure';
import {
  getProduct,
  listCategories,
  listProducts,
  updateProductAvailability,
} from './api';
import {
  Icon,
  LoadingRows,
  Notice,
  PromotionBadge,
  StateBadge,
  Switch,
} from './components';
import {
  NOTHING_LEFT,
  productEditPath,
  type RecipeFilter,
  recipeFilterOf,
  RecipeFilters,
  useRecipeTasks,
} from '../recipes/RecipeFilters';

type ActiveFilter = 'all' | 'active' | 'inactive';

export function ProductsPage() {
  const [categories, setCategories] = useState<CatalogCategorySummary[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [active, setActive] = useState<ActiveFilter>('all');
  const [sort, setSort] = useState<ProductListSort>('category');
  const [searchParams, setSearchParams] = useSearchParams();
  const recipeTasks = useRecipeTasks();
  // Without the answer about the recipes, the filter would hide every product.
  const recipeFilter = recipeTasks.failed ? '' : recipeFilterOf(searchParams);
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
      sort,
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
  }, [active, categoryId, debouncedSearch, sort]);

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

  function setRecipeFilter(filter: RecipeFilter) {
    setSearchParams(
      (current) => {
        current.delete('recipe');
        if (filter) current.set('recipe', filter);
        return current;
      },
      { replace: true },
    );
  }

  const listing = loading || (recipeFilter !== '' && recipeTasks.loading);
  const hasFilters = Boolean(
    search || categoryId || active !== 'all' || recipeFilter,
  );
  const shown = products.filter(({ id }) =>
    recipeTasks.matches(id, recipeFilter),
  );

  return (
    <main className="catalog-page">
      <div className="catalog-page-head">
        <div>
          <h1>Products</h1>
          <p>
            Find products by name, filter the catalog, and change today’s
            availability without editing the record.
          </p>
        </div>
        <Link className="catalog-button primary" to="/catalog/products/new">
          <Icon name="plus" />
          Create product
        </Link>
      </div>

      {pageError && <Notice tone="danger" title={pageError} />}
      {notice && !pageError && <Notice tone="success" title={notice} />}

      <section className="catalog-panel" aria-label="Product catalog">
        <div className="product-filters">
          <label className="search-control">
            <span className="sr-only">Search product name</span>
            <Icon name="search" />
            <input
              type="search"
              placeholder="Search product name"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </label>
          <label>
            <span className="sr-only">Filter by category</span>
            <select
              value={categoryId}
              onChange={(event) => setCategoryId(event.target.value)}
            >
              <option value="">All categories</option>
              {categories.map((category) => (
                <option key={category.id} value={category.id}>
                  {category.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span className="sr-only">Filter by catalog state</span>
            <select
              value={active}
              onChange={(event) =>
                setActive(event.target.value as ActiveFilter)
              }
            >
              <option value="all">Any status</option>
              <option value="active">Active</option>
              <option value="inactive">Inactive</option>
            </select>
          </label>
          <label>
            <span className="sr-only">Sort products</span>
            <select
              value={sort}
              onChange={(event) =>
                setSort(event.target.value as ProductListSort)
              }
            >
              <option value="category">Sort: Category</option>
              <option value="name">Sort: Product name</option>
              <option value="active">Sort: Active status</option>
            </select>
          </label>
        </div>

        <RecipeFilters
          tasks={recipeTasks}
          productIds={products.map(({ id }) => id)}
          value={recipeFilter}
          onChange={setRecipeFilter}
        />

        <div className="results-meta">
          <span>
            {listing
              ? 'Loading products…'
              : `${shown.length} ${shown.length === 1 ? 'product' : 'products'}`}
          </span>
          <span>Availability changes save immediately</span>
        </div>

        <div className="catalog-table-wrap">
          <table className="catalog-table products-table">
            <thead>
              <tr>
                <th scope="col">Category</th>
                <th scope="col">Product name</th>
                <th scope="col">Catalog state</th>
                <th scope="col">Current availability</th>
                <th scope="col">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {listing ? (
                <LoadingRows />
              ) : shown.length === 0 ? (
                <tr>
                  <td colSpan={5}>
                    <div className="catalog-empty">
                      <Icon name={hasFilters ? 'search' : 'box'} />
                      <h3>
                        {recipeFilter && products.length > 0
                          ? NOTHING_LEFT[recipeFilter]
                          : hasFilters
                            ? 'No product names match'
                            : 'No products yet'}
                      </h3>
                      <p>
                        {recipeFilter && products.length > 0
                          ? 'Clear the filters to see every product.'
                          : hasFilters
                            ? 'Try a different product-name search or clear the filters.'
                            : 'Create the first product to add it to the catalog.'}
                      </p>
                      {hasFilters ? (
                        <button
                          className="catalog-button"
                          onClick={() => {
                            setSearch('');
                            setCategoryId('');
                            setActive('all');
                            setRecipeFilter('');
                          }}
                        >
                          Clear filters
                        </button>
                      ) : (
                        <Link
                          className="catalog-button"
                          to="/catalog/products/new"
                        >
                          Create product
                        </Link>
                      )}
                    </div>
                  </td>
                </tr>
              ) : (
                shown.map((product) => (
                  <tr key={product.id}>
                    <td data-label="Category">{product.category.name}</td>
                    <td data-label="Product name">
                      <div className="product-name-cell">
                        <strong>{product.name}</strong>
                        {product.packagingServings > 1 && (
                          <PromotionBadge>
                            {product.packagingServings} drinks / sale
                          </PromotionBadge>
                        )}
                      </div>
                      <small>
                        {product.variants.length}{' '}
                        {product.variants.length === 1 ? 'size' : 'sizes'}
                      </small>
                    </td>
                    <td data-label="Catalog state">
                      <StateBadge
                        active={product.active}
                        trueLabel="Active"
                        falseLabel="Inactive"
                      />
                    </td>
                    <td data-label="Current availability">
                      <div className="availability-control">
                        <Switch
                          checked={product.available}
                          disabled={updatingId === product.id}
                          label={`${product.name} availability`}
                          onChange={(available) =>
                            void changeAvailability(product, available)
                          }
                        />
                        <span className={product.available ? '' : 'sold-out-text'}>
                          {product.available ? 'Available' : 'Sold out'}
                        </span>
                      </div>
                    </td>
                    <td data-label="Actions" className="table-action">
                      <Link
                        className="catalog-button small"
                        to={productEditPath(product.id, recipeFilter)}
                      >
                        <Icon name="edit" />
                        Edit
                      </Link>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </main>
  );
}
