import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import type { CatalogCategorySummary, Product } from '@coffee-shop/shared';
import { StaffPageTitle } from '../staff/StaffPageTitle';
import { Button } from '../ui/Button';
import { formatPrice } from '../ui/format';
import { useTapGuard } from '../ui/tap-guard';
import { scrollUnderHeader } from '../ui/under-header';
import { PHONE, useMediaQuery } from '../ui/useMediaQuery';

/** After Done, a size can be where Done was. */
const AFTER_DONE_MS = 500;

/** Four or more sizes wrap to a second row. */
const SIZES_PER_ROW = 3;

function ProductCard({
  product,
  editingSoldOut,
  canAdd,
  onAdd,
  onToggleAvailability,
}: {
  product: Product;
  editingSoldOut: boolean;
  canAdd: boolean;
  onAdd: (productVariantId: string, event: MouseEvent) => void;
  onToggleAvailability: (product: Product) => void;
}) {
  const sizes = product.variants.filter((variant) => variant.active);
  return (
    <article
      className={`take-order-product${product.available ? '' : ' is-sold-out'}`}
    >
      <div className="take-order-product-heading">
        <h3>{product.name}</h3>
        {editingSoldOut ? (
          <button
            type="button"
            role="switch"
            className="take-order-sold-out-switch"
            aria-checked={!product.available}
            aria-label={`Sold out: ${product.name}`}
            onClick={() => onToggleAvailability(product)}
          >
            Sold out
            <span aria-hidden="true" />
          </button>
        ) : (
          !product.available && (
            <span className="take-order-sold-out">Sold out</span>
          )
        )}
      </div>
      <div
        className="take-order-sizes"
        role="group"
        aria-label={`Sizes for ${product.name}`}
        style={
          {
            '--sizes': Math.min(sizes.length, SIZES_PER_ROW),
          } as CSSProperties
        }
      >
        {sizes.map((variant) => (
          <Button
            key={variant.id}
            large
            className="take-order-size"
            disabled={!product.available || editingSoldOut || !canAdd}
            onClick={(event) => onAdd(variant.id, event)}
          >
            <span>{variant.name}</span>
            <strong>{formatPrice(variant.priceCents)}</strong>
          </Button>
        ))}
      </div>
    </article>
  );
}

export function ProductList({
  sectionRef,
  categories,
  products,
  canAdd,
  onAdd,
  onToggleAvailability,
  notices,
  messages,
  onMessagesHeight,
}: {
  sectionRef: RefObject<HTMLElement | null>;
  categories: CatalogCategorySummary[];
  products: Product[];
  canAdd: boolean;
  onAdd: (productVariantId: string) => void;
  onToggleAvailability: (product: Product) => void;
  /** Can stay for a whole shift, so they sit above the list, never over it. */
  notices: ReactNode;
  /** Sits over the bottom of the list, clear of the header and Charge. */
  messages: ReactNode;
  /** Must not change between renders. */
  onMessagesHeight: (height: number) => void;
}) {
  const isPhone = useMediaQuery(PHONE);
  const editButtonRef = useRef<HTMLButtonElement>(null);
  const messagesRef = useRef<HTMLDivElement>(null);
  const [search, setSearch] = useState('');
  const [chosenCategoryId, setChosenCategoryId] = useState<string | null>(null);
  const [editingSoldOut, setEditingSoldOut] = useState(false);
  const { start: startSizesGuard, isTooSoon } = useTapGuard(AFTER_DONE_MS);
  const addUnlessTooSoon = (productVariantId: string, event: MouseEvent) => {
    if (!isTooSoon(event.nativeEvent)) onAdd(productVariantId);
  };

  useEffect(() => {
    const observer = new ResizeObserver(([entry]) =>
      onMessagesHeight(entry!.contentRect.height),
    );
    observer.observe(messagesRef.current!);
    return () => observer.disconnect();
  }, [onMessagesHeight]);

  const activeCategoryId = chosenCategoryId ?? categories[0]?.id;
  const normalizedSearch = search.trim().toLocaleLowerCase('en-US');
  const visibleProducts = products.filter(
    (product) =>
      product.category.active &&
      product.variants.some((variant) => variant.active) &&
      (normalizedSearch.length === 0 ||
        product.name.toLocaleLowerCase('en-US').includes(normalizedSearch)),
  );

  return (
    <section
      ref={sectionRef}
      tabIndex={isPhone ? -1 : undefined}
      className={`take-order-catalog${editingSoldOut ? ' is-editing' : ''}`}
      aria-labelledby="take-order-title"
    >
      <StaffPageTitle id="take-order-title">Take order</StaffPageTitle>

      <div className="take-order-tools">
        <input
          type="search"
          className="ui-control"
          aria-label="Search products"
          placeholder="Search products"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
        <nav className="take-order-categories" aria-label="Product categories">
          {categories.map((category) => (
            <Button
              key={category.id}
              aria-pressed={activeCategoryId === category.id}
              aria-controls={`order-category-${category.id}`}
              onClick={() => {
                setChosenCategoryId(category.id);
                const section = document.getElementById(
                  `order-category-${category.id}`,
                );
                // A phone scrolls the page, which the header covers.
                if (section && isPhone) scrollUnderHeader(section);
                else section?.scrollIntoView({ behavior: 'auto', block: 'start' });
              }}
            >
              {category.name}
            </Button>
          ))}
        </nav>
        <Button
          ref={editButtonRef}
          aria-pressed={editingSoldOut}
          onClick={() => setEditingSoldOut((editing) => !editing)}
        >
          Edit sold out
        </Button>
      </div>

      <div className="take-order-edit-status" role="status">
        {editingSoldOut && (
          <div className="take-order-edit-bar">
            <p>
              <strong>Editing sold out</strong> Sizes cannot be added until you
              tap Done.
            </p>
            <Button
              kind="primary"
              onClick={() => {
                setEditingSoldOut(false);
                startSizesGuard();
                // On a phone the button is at the top of the page.
                editButtonRef.current?.focus({ preventScroll: true });
              }}
            >
              Done
            </Button>
          </div>
        )}
      </div>

      <div className="take-order-notices">{notices}</div>

      <div className="take-order-product-scroll">
        {categories.map((category) => {
          const categoryProducts = visibleProducts.filter(
            (product) => product.categoryId === category.id,
          );
          if (categoryProducts.length === 0) return null;
          return (
            <section
              id={`order-category-${category.id}`}
              className="take-order-category"
              key={category.id}
              aria-labelledby={`order-category-title-${category.id}`}
            >
              <header>
                <h2 id={`order-category-title-${category.id}`}>
                  {category.name}
                </h2>
                {category.freeUpsizeEligible && (
                  <span>Free upsize eligible</span>
                )}
              </header>
              <div className="take-order-product-grid">
                {categoryProducts.map((product) => (
                  <ProductCard
                    key={product.id}
                    product={product}
                    editingSoldOut={editingSoldOut}
                    canAdd={canAdd}
                    onAdd={addUnlessTooSoon}
                    onToggleAvailability={onToggleAvailability}
                  />
                ))}
              </div>
            </section>
          );
        })}
        {visibleProducts.length === 0 && (
          <div className="take-order-empty">
            <strong>No matching products</strong>
            <span>Clear the search to see the active catalog.</span>
          </div>
        )}
      </div>

      <div className="take-order-messages" ref={messagesRef}>
        {messages}
      </div>
    </section>
  );
}
