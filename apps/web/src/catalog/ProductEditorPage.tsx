import {
  useEffect,
  useRef,
  useState,
  type DragEvent,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import type {
  CatalogCategorySummary,
  InventoryItemOption,
  Product,
} from '@coffee-shop/shared';
import { MAX_ITEM_PRICE_CENTS } from '@coffee-shop/shared';
import { deleteFailure, saveFailure } from '../saving/save-failure';
import { formatMoney } from '../ui/format';
import {
  createProduct,
  getProduct,
  listCategories,
  listInventoryItems,
  removeSize,
  reorderSizes,
  updateProduct,
  type ProductInput,
} from './api';
import { AmountInput } from '../ui/AmountInput';
import { Button, buttonClass } from '../ui/Button';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { Field } from '../ui/Field';
import { Icon } from '../ui/Icon';
import { Loading, Notice } from '../ui/Notice';
import { PageHeader } from '../ui/PageHeader';
import { Panel } from '../ui/Panel';
import { Switch, SwitchSetting } from '../ui/Switch';
import { withArrivalNotice } from '../ui/use-arrival-notice';
import {
  DELETING_WARNING,
  SAVING_WARNING,
  useLeaveWarning,
} from '../ui/use-leave-warning';
import { useMounted } from '../ui/use-mounted';
import { useWayBack } from '../ui/use-list-place';
import { PromotionBadge, StateBadge } from './components';
import { formatCentsAsPesosInput, parsePesosToCents } from './money';
import { RecipeSection } from '../recipes/RecipeSection';
import './catalog.css';

function leaveQuestion(productChanged: boolean, recipeChanged: boolean) {
  const what = !recipeChanged
    ? 'The product has'
    : productChanged
      ? 'The product and its recipe have'
      : 'The recipe has';
  return `${what} changes that are not saved. Leave without saving them?`;
}

interface SizeDraft {
  key: string;
  id?: string;
  name: string;
  pricePesos: string;
  active: boolean;
  cupInventoryItemId: string;
  lidInventoryItemId: string;
}

interface ProductDraft {
  categoryId: string;
  name: string;
  packagingServings: string;
  active: boolean;
  available: boolean;
  sizes: SizeDraft[];
}

interface SizeErrors {
  name?: string;
  price?: string;
  mapping?: string;
}

interface FormErrors {
  categoryId?: string;
  name?: string;
  packagingServings?: string;
  summary?: string;
  sizes: Record<string, SizeErrors>;
}

function emptySize(): SizeDraft {
  return {
    key: crypto.randomUUID(),
    name: '',
    pricePesos: '0.00',
    active: true,
    cupInventoryItemId: '',
    lidInventoryItemId: '',
  };
}

const emptyDraft = (): ProductDraft => ({
  categoryId: '',
  name: '',
  packagingServings: '1',
  active: true,
  available: true,
  sizes: [emptySize()],
});

function draftFromProduct(product: Product): ProductDraft {
  return {
    categoryId: product.categoryId,
    name: product.name,
    packagingServings: String(product.packagingServings),
    active: product.active,
    available: product.available,
    sizes: product.variants.map((size) => ({
      key: size.id,
      id: size.id,
      name: size.name,
      pricePesos: formatCentsAsPesosInput(size.priceCents),
      active: size.active,
      cupInventoryItemId: size.cupInventoryItemId ?? '',
      lidInventoryItemId: size.lidInventoryItemId ?? '',
    })),
  };
}

/** The same text for two drafts that would save the same product. */
function draftText({ sizes, name, ...rest }: ProductDraft): string {
  return JSON.stringify([
    rest,
    name.trim(),
    sizes.map((size) => [
      size.id,
      size.name.trim(),
      parsePesosToCents(size.pricePesos) ?? size.pricePesos,
      size.active,
      size.cupInventoryItemId,
      size.lidInventoryItemId,
    ]),
  ]);
}

function moveItem<T>(items: T[], from: number, to: number): T[] {
  const next = [...items];
  const moved = next[from]!;
  next.splice(from, 1);
  next.splice(to, 0, moved);
  return next;
}

export function ProductEditorPage() {
  const { id } = useParams<{ id: string }>();
  const isEditing = Boolean(id);
  const navigate = useNavigate();
  const list = useWayBack('/catalog/products');
  const [draft, setDraft] = useState<ProductDraft>(emptyDraft);
  // What the server holds, to tell when there is something to lose.
  const [saved, setSaved] = useState(draft);
  const [original, setOriginal] = useState<Product | null>(null);
  const [categories, setCategories] = useState<CatalogCategorySummary[]>([]);
  const [inventoryItems, setInventoryItems] = useState<InventoryItemOption[]>([]);
  const [errors, setErrors] = useState<FormErrors>({ sizes: {} });
  const [pageError, setPageError] = useState('');
  const [orderNotice, setOrderNotice] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [sizeToRemove, setSizeToRemove] = useState<SizeDraft | null>(null);
  const [removing, setRemoving] = useState(false);
  const [removeError, setRemoveError] = useState('');
  const [recipeChanged, setRecipeChanged] = useState(false);
  /** Waits for a yes, because the page and its unsaved recipe close. */
  const [inputToSave, setInputToSave] = useState<ProductInput | null>(null);
  const [draggedKey, setDraggedKey] = useState<string | null>(null);
  const [liftedKey, setLiftedKey] = useState<string | null>(null);
  const validationRef = useRef<HTMLDivElement>(null);
  const mounted = useMounted();

  useEffect(() => {
    let active = true;
    setLoading(true);
    setPageError('');
    void Promise.all([
      listCategories(),
      listInventoryItems(),
      id ? getProduct(id) : Promise.resolve(null),
    ])
      .then(([nextCategories, nextItems, product]) => {
        if (!active) return;
        setCategories(nextCategories);
        setInventoryItems(nextItems);
        if (product) {
          setOriginal(product);
          const loaded = draftFromProduct(product);
          setDraft(loaded);
          setSaved(loaded);
          document.title = `Edit ${product.name} · UCM Coffee Studio`;
        } else {
          document.title = 'Create product · UCM Coffee Studio';
        }
      })
      .catch(() => {
        if (active) {
          setPageError(
            'The product editor could not be loaded. Return to products and try again.',
          );
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [id]);

  const productChanged = !loading && draftText(draft) !== draftText(saved);
  useLeaveWarning(
    saving || removing || productChanged || recipeChanged,
    removing
      ? DELETING_WARNING
      : saving
        ? SAVING_WARNING
        : leaveQuestion(productChanged, recipeChanged),
  );

  const inventoryIds = new Set(inventoryItems.map((item) => item.id));

  function updateSize(key: string, change: Partial<SizeDraft>) {
    setDraft((current) => ({
      ...current,
      sizes: current.sizes.map((size) =>
        size.key === key ? { ...size, ...change } : size,
      ),
    }));
    setErrors((current) => ({
      ...current,
      summary: undefined,
      sizes: { ...current.sizes, [key]: {} },
    }));
  }

  function validate(): ProductInput | null {
    const nextErrors: FormErrors = { sizes: {} };
    const name = draft.name.trim();
    if (!draft.categoryId) {
      nextErrors.categoryId = 'Choose a category.';
    }
    if (!name) {
      nextErrors.name = 'Enter a product name.';
    }
    const packagingServings = Number(draft.packagingServings);
    if (
      draft.packagingServings.trim() === '' ||
      !Number.isInteger(packagingServings) ||
      packagingServings < 1
    ) {
      nextErrors.packagingServings =
        'Enter a whole number of 1 or greater.';
    }

    const sizes = draft.sizes.flatMap((size, index) => {
      const sizeErrors: SizeErrors = {};
      const sizeName = size.name.trim();
      const priceCents = parsePesosToCents(size.pricePesos);
      if (!sizeName) {
        sizeErrors.name = `Size ${index + 1}: enter a label.`;
      }
      if (priceCents === null || priceCents > MAX_ITEM_PRICE_CENTS) {
        sizeErrors.price = `${sizeName || `Size ${index + 1}`}: enter a price from ₱0.00 to ${formatMoney(MAX_ITEM_PRICE_CENTS)}, with up to two decimal places.`;
      }
      const staleCup =
        size.cupInventoryItemId &&
        !inventoryIds.has(size.cupInventoryItemId);
      const staleLid =
        size.lidInventoryItemId &&
        !inventoryIds.has(size.lidInventoryItemId);
      if (staleCup || staleLid) {
        sizeErrors.mapping =
          'A saved Cup or Lid mapping is no longer selectable. Choose a current item or No mapping.';
      }
      if (Object.keys(sizeErrors).length > 0) {
        nextErrors.sizes[size.key] = sizeErrors;
        return [];
      }
      return [
        {
          ...(size.id ? { id: size.id } : {}),
          name: sizeName,
          priceCents: priceCents!,
          sortWeight: (index + 1) * 10,
          active: size.active,
          cupInventoryItemId: size.cupInventoryItemId || null,
          lidInventoryItemId: size.lidInventoryItemId || null,
        },
      ];
    });

    if (
      nextErrors.categoryId ||
      nextErrors.name ||
      nextErrors.packagingServings ||
      Object.keys(nextErrors.sizes).length > 0
    ) {
      nextErrors.summary =
        'Review the highlighted product and size fields before saving.';
      setErrors(nextErrors);
      requestAnimationFrame(() => validationRef.current?.focus());
      return null;
    }

    setErrors({ sizes: {} });
    return {
      categoryId: draft.categoryId,
      name,
      packagingServings,
      active: draft.active,
      available: draft.available,
      sizes,
    };
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    const input = validate();
    if (!input) return;
    if (recipeChanged) setInputToSave(input);
    else void saveProduct(input);
  }

  async function saveProduct(input: ProductInput) {
    setSaving(true);
    setPageError('');
    try {
      if (id) {
        await updateProduct(id, input);
      } else {
        await createProduct(input);
      }
      if (!mounted.current) return;
      // A new product may not match the search, so it shows in the whole list.
      // The form stays locked: it is still on screen until the list shows.
      const notice = withArrivalNotice(`${input.name} was saved.`);
      navigate(id ? list.to : '/catalog/products', {
        replace: true,
        state: id ? { ...list.state, ...notice } : notice,
      });
    } catch (error) {
      const message = saveFailure(error, 'product', {
        place: 'the Products list',
      }).text;
      const lowerMessage = message.toLocaleLowerCase('en-US');
      if (lowerMessage.includes('category')) {
        setErrors((current) => ({
          ...current,
          categoryId: message,
          summary: 'Review the highlighted product fields before saving.',
        }));
      } else if (
        lowerMessage.includes('size') ||
        lowerMessage.includes('price') ||
        lowerMessage.includes('cup') ||
        lowerMessage.includes('lid')
      ) {
        setErrors((current) => ({
          ...current,
          summary: message,
        }));
      } else {
        setPageError(message);
      }
      setSaving(false);
      requestAnimationFrame(() => validationRef.current?.focus());
    }
  }

  function dropSize(size: SizeDraft) {
    setDraft((current) => ({
      ...current,
      sizes: current.sizes.filter((item) => item.key !== size.key),
    }));
    setOrderNotice(`${size.name || 'Size'} was removed.`);
  }

  function askToRemove(size: SizeDraft) {
    if (draft.sizes.length === 1) return;
    // A size that was never saved has nothing to lose.
    if (!id || !size.id) {
      dropSize(size);
      return;
    }
    setRemoveError('');
    setSizeToRemove(size);
  }

  async function deleteSize() {
    if (!id || !sizeToRemove?.id || removing) return;
    setRemoving(true);
    setPageError('');
    setRemoveError('');
    try {
      await removeSize(id, sizeToRemove.id);
      dropSize(sizeToRemove);
      setSaved((current) => ({
        ...current,
        sizes: current.sizes.filter(({ key }) => key !== sizeToRemove.key),
      }));
      setSizeToRemove(null);
    } catch (error) {
      setRemoveError(deleteFailure(error, 'size', 'the sizes').text);
    } finally {
      setRemoving(false);
    }
  }

  async function persistSizeOrder(next: SizeDraft[]) {
    const previous = draft.sizes;
    setDraft((current) => ({ ...current, sizes: next }));
    setOrderNotice('Size order updated. Save the product to keep this order.');
    if (!id || next.some((size) => !size.id)) return;
    try {
      await reorderSizes(
        id,
        next.map((size, index) => ({
          id: size.id,
          name: size.name,
          priceCents: parsePesosToCents(size.pricePesos) ?? 0,
          sortWeight: (index + 1) * 10,
          active: size.active,
          cupInventoryItemId: size.cupInventoryItemId || null,
          lidInventoryItemId: size.lidInventoryItemId || null,
        })),
      );
      // Only the order was sent. Typed names and prices are still unsaved.
      setSaved((current) => ({
        ...current,
        sizes: next.flatMap(({ key }) =>
          current.sizes.filter((size) => size.key === key),
        ),
      }));
      setOrderNotice('Size order saved.');
    } catch (error) {
      setDraft((current) => ({ ...current, sizes: previous }));
      setPageError(
        saveFailure(error, 'new size order', {
          refused: 'The new size order could not be saved. Try again.',
          place: 'the sizes',
        }).text,
      );
    }
  }

  function dropOn(targetKey: string) {
    if (!draggedKey || draggedKey === targetKey) return;
    const from = draft.sizes.findIndex(({ key }) => key === draggedKey);
    const to = draft.sizes.findIndex(({ key }) => key === targetKey);
    if (from >= 0 && to >= 0) {
      void persistSizeOrder(moveItem(draft.sizes, from, to));
    }
    setDraggedKey(null);
  }

  function handleKeyboardOrder(
    event: KeyboardEvent<HTMLButtonElement>,
    key: string,
  ) {
    if (event.key === ' ') {
      event.preventDefault();
      if (liftedKey === key) {
        setLiftedKey(null);
        setOrderNotice('Size dropped.');
      } else {
        setLiftedKey(key);
        setOrderNotice('Size lifted. Use Up and Down arrows, then Space to drop.');
      }
      return;
    }
    if (liftedKey !== key || !['ArrowUp', 'ArrowDown'].includes(event.key)) {
      return;
    }
    event.preventDefault();
    const from = draft.sizes.findIndex((size) => size.key === key);
    const to = event.key === 'ArrowUp' ? from - 1 : from + 1;
    if (to < 0 || to >= draft.sizes.length) return;
    void persistSizeOrder(moveItem(draft.sizes, from, to)).then(() => {
      requestAnimationFrame(() =>
        document
          .querySelector<HTMLButtonElement>(`[data-size-handle="${key}"]`)
          ?.focus(),
      );
    });
  }

  const selectedCategory = categories.find(
    (category) => category.id === draft.categoryId,
  );

  const title = isEditing
    ? `Edit ${original?.name ?? 'product'}`
    : 'Create product';

  if (loading) {
    return (
      <main className="ui-page">
        <Loading label="Loading product editor…" />
      </main>
    );
  }

  return (
    <main className="ui-page">
      <PageHeader
        title={title}
        help="“On the menu” decides if the POS lists a product. Availability decides if it can be ordered today."
        actions={
          <div className="ui-actions">
            <Link className={buttonClass()} {...list}>
              Cancel
            </Link>
            <Button
              kind="primary"
              type="submit"
              form="product-form"
              busy={saving}
              busyText="Saving…"
              disabled={Boolean(pageError && !original && isEditing)}
            >
              Save product
            </Button>
          </div>
        }
      />

      {pageError && <Notice tone="danger" title={pageError} takeFocus />}
      {errors.summary && (
        <div ref={validationRef} tabIndex={-1}>
          <Notice tone="danger" title="Product cannot be saved yet">
            <p>{errors.summary}</p>
          </Notice>
        </div>
      )}
      {orderNotice && !pageError && (
        <Notice tone="success" title={orderNotice} />
      )}

      <div className="product-editor-layout">
        <form
          className="ui-page-stack"
          id="product-form"
          noValidate
          // What is typed during a save would be lost without a word.
          inert={saving}
          onSubmit={submit}
        >
          <Panel
            title="Product details"
            help="Used across the back office and point of sale."
          >
            <div className="ui-panel-body">
              <div className="ui-form-grid">
                <Field
                  id="product-category"
                  label="Category"
                  required
                  error={errors.categoryId}
                >
                  {(control) => (
                    <select
                      {...control}
                      value={draft.categoryId}
                      onChange={(event) => {
                        setDraft({ ...draft, categoryId: event.target.value });
                        setErrors((current) => ({
                          ...current,
                          categoryId: undefined,
                          summary: undefined,
                        }));
                      }}
                    >
                      <option value="">Choose a category</option>
                      {categories.map((category) => (
                        <option key={category.id} value={category.id}>
                          {category.name}
                        </option>
                      ))}
                    </select>
                  )}
                </Field>
                <Field
                  id="product-name"
                  label="Product name"
                  required
                  error={errors.name}
                >
                  {(control) => (
                    <input
                      {...control}
                      value={draft.name}
                      onChange={(event) => {
                        setDraft({ ...draft, name: event.target.value });
                        setErrors((current) => ({
                          ...current,
                          name: undefined,
                          summary: undefined,
                        }));
                      }}
                    />
                  )}
                </Field>
              </div>

              <Field
                id="product-packaging-servings"
                label="Drinks handed over per item sold"
                required
                help={
                  errors.packagingServings
                    ? undefined
                    : 'Used to count cups, lids and ingredients. It does not change the product price, discounts, tax, or order total.'
                }
                error={errors.packagingServings}
              >
                {(control) => (
                  <div className="servings-input-row">
                    <input
                      {...control}
                      name="packagingServings"
                      type="number"
                      min="1"
                      step="1"
                      value={draft.packagingServings}
                      onChange={(event) => {
                        setDraft({
                          ...draft,
                          packagingServings: event.target.value,
                        });
                        setErrors((current) => ({
                          ...current,
                          packagingServings: undefined,
                          summary: undefined,
                        }));
                      }}
                    />
                    {Number.isInteger(Number(draft.packagingServings)) &&
                      Number(draft.packagingServings) > 1 && (
                        <PromotionBadge>
                          {draft.packagingServings} drinks / sale
                        </PromotionBadge>
                      )}
                  </div>
                )}
              </Field>

              <div className="ui-settings">
                <SwitchSetting
                  title="On the menu"
                  help="Inactive products are hidden from the POS."
                  states={['Active', 'Inactive']}
                  checked={draft.active}
                  onChange={(active) => setDraft({ ...draft, active })}
                />
                <SwitchSetting
                  title="Service availability"
                  help="Sold-out products remain visible but cannot be ordered."
                  label="Currently available"
                  states={['Available', 'Sold out']}
                  checked={draft.available}
                  onChange={(available) => setDraft({ ...draft, available })}
                />
              </div>
            </div>
          </Panel>

          <Panel
            title="Sizes and prices"
            help="Drag a row by its handle to change the order."
            actions={
              <Button
                onClick={() =>
                  setDraft((current) => ({
                    ...current,
                    sizes: [...current.sizes, emptySize()],
                  }))
                }
              >
                <Icon name="plus" />
                Add size
              </Button>
            }
          >
            <div className="ui-panel-body">
              {draft.sizes.map((size, index) => (
                <SizeRow
                  key={size.key}
                  size={size}
                  index={index}
                  only={draft.sizes.length === 1}
                  errors={errors.sizes[size.key] ?? {}}
                  items={inventoryItems}
                  dragging={draggedKey === size.key}
                  lifted={liftedKey === size.key}
                  onDragKey={setDraggedKey}
                  onDrop={() => dropOn(size.key)}
                  onKeyboardOrder={(event) =>
                    handleKeyboardOrder(event, size.key)
                  }
                  onChange={(change) => updateSize(size.key, change)}
                  onRemove={() => askToRemove(size)}
                />
              ))}
              {inventoryItems.length === 0 && (
                <p className="ui-field-help">
                  No stock items are available yet. Cup and Lid may stay set to
                  No mapping.
                </p>
              )}
            </div>
          </Panel>
        </form>

        <Panel className="editor-summary" title="Record summary">
          <div className="ui-panel-body">
            <dl className="ui-facts">
              <div>
                <dt>Category</dt>
                <dd>{selectedCategory?.name ?? 'Not selected'}</dd>
              </div>
              <div>
                <dt>On the menu</dt>
                <dd>
                  <StateBadge
                    active={draft.active}
                    trueLabel="Active"
                    falseLabel="Inactive"
                  />
                </dd>
              </div>
              <div>
                <dt>Service</dt>
                <dd>
                  <StateBadge
                    active={draft.available}
                    trueLabel="Available"
                    falseLabel="Sold out"
                  />
                </dd>
              </div>
              <div>
                <dt>Size order</dt>
                <dd>
                  {draft.sizes
                    .map((size) => size.name.trim() || 'Untitled size')
                    .join(', ')}
                </dd>
              </div>
            </dl>
            <Button
              kind="primary"
              type="submit"
              form="product-form"
              busy={saving}
              busyText="Saving…"
            >
              Save product
            </Button>
          </div>
        </Panel>
      </div>

      {id && original && (
        <div inert={saving}>
          <RecipeSection
            key={id}
            productId={id}
            removedSizeIds={original.variants
              .map((size) => size.id)
              .filter((sizeId) => !draft.sizes.some((size) => size.id === sizeId))}
            newSize={draft.sizes.some(
              (size) =>
                size.active &&
                !original.variants.some(
                  (known) => known.id === size.id && known.active,
                ),
            )}
            productChanged={productChanged}
            list={list}
            onChanged={setRecipeChanged}
          />
        </div>
      )}

      {inputToSave && (
        <ConfirmDialog
          title="Save the product without its recipe?"
          action="Save product anyway"
          busy={false}
          onConfirm={() => {
            setInputToSave(null);
            void saveProduct(inputToSave);
          }}
          onClose={() => setInputToSave(null)}
        >
          <p>
            The recipe is not saved yet. If you save the product now, your
            recipe changes are lost.
          </p>
        </ConfirmDialog>
      )}

      {sizeToRemove && (
        <ConfirmDialog
          title={`Remove ${sizeToRemove.name || 'this size'}?`}
          action="Remove size"
          busy={removing}
          busyText="Removing…"
          error={removeError}
          onConfirm={() => void deleteSize()}
          onClose={() => setSizeToRemove(null)}
        >
          <p>
            The size is deleted now, without saving the product. This cannot be
            undone.
          </p>
        </ConfirmDialog>
      )}
    </main>
  );
}

function SizeRow({
  size,
  index,
  only,
  errors,
  items,
  dragging,
  lifted,
  onDragKey,
  onDrop,
  onKeyboardOrder,
  onChange,
  onRemove,
}: {
  size: SizeDraft;
  index: number;
  /** The last size left: it cannot be removed. */
  only: boolean;
  errors: SizeErrors;
  items: InventoryItemOption[];
  dragging: boolean;
  lifted: boolean;
  onDragKey: (key: string | null) => void;
  onDrop: () => void;
  onKeyboardOrder: (event: KeyboardEvent<HTMLButtonElement>) => void;
  onChange: (change: Partial<SizeDraft>) => void;
  onRemove: () => void;
}) {
  const name = size.name || `size ${index + 1}`;
  return (
    <div
      className={`size-row${dragging ? ' is-dragging' : ''}${Object.keys(errors).length ? ' has-error' : ''}`}
      onDragOver={(event: DragEvent) => event.preventDefault()}
      onDrop={onDrop}
    >
      <button
        className={`drag-handle${lifted ? ' is-lifted' : ''}`}
        type="button"
        draggable
        data-size-handle={size.key}
        aria-label={`Reorder ${name}. Press Space, then Arrow keys.`}
        aria-pressed={lifted}
        onDragStart={(event) => {
          onDragKey(size.key);
          event.dataTransfer.effectAllowed = 'move';
        }}
        onDragEnd={() => onDragKey(null)}
        onKeyDown={onKeyboardOrder}
      >
        <Icon name="grip" />
      </button>
      <Field
        id={`size-name-${size.key}`}
        label="Label"
        required
        error={errors.name}
      >
        {(control) => (
          <input
            {...control}
            value={size.name}
            onChange={(event) => onChange({ name: event.target.value })}
          />
        )}
      </Field>
      <Field
        id={`size-price-${size.key}`}
        label="Price"
        required
        error={errors.price}
      >
        {(control) => (
          <AmountInput
            {...control}
            placeholder="0.00"
            value={size.pricePesos}
            onChange={(event) => onChange({ pricePesos: event.target.value })}
          />
        )}
      </Field>
      <StockItemField
        id={`size-cup-${size.key}`}
        label="Cup stock item"
        items={items}
        value={size.cupInventoryItemId}
        onChange={(cupInventoryItemId) => onChange({ cupInventoryItemId })}
      />
      <StockItemField
        id={`size-lid-${size.key}`}
        label="Lid stock item"
        items={items}
        value={size.lidInventoryItemId}
        onChange={(lidInventoryItemId) => onChange({ lidInventoryItemId })}
      />
      <div className="ui-switch-row size-state">
        <Switch
          checked={size.active}
          label={`${size.name || `Size ${index + 1}`} active`}
          onChange={(active) => onChange({ active })}
        />
        <span>{size.active ? 'Active' : 'Inactive'}</span>
      </div>
      <Button
        className="remove-size"
        aria-label={`Remove ${name}`}
        disabled={only}
        title={
          only ? 'Every product must keep at least one size' : `Remove ${name}`
        }
        onClick={onRemove}
      >
        <Icon name="trash" />
      </Button>
      {errors.mapping && (
        <p className="ui-field-error size-row-error" role="alert">
          {errors.mapping}
        </p>
      )}
    </div>
  );
}

function StockItemField({
  id,
  label,
  items,
  value,
  onChange,
}: {
  id: string;
  label: string;
  items: InventoryItemOption[];
  value: string;
  onChange: (value: string) => void;
}) {
  const stale = value !== '' && !items.some((item) => item.id === value);
  return (
    <Field id={id} label={label}>
      {(control) => (
        <select
          {...control}
          value={value}
          aria-invalid={stale || undefined}
          onChange={(event) => onChange(event.target.value)}
        >
          {stale && <option value={value}>Unavailable saved mapping</option>}
          <option value="">No mapping</option>
          {items.map((item) => (
            <option key={item.id} value={item.id}>
              {item.name}
            </option>
          ))}
        </select>
      )}
    </Field>
  );
}
