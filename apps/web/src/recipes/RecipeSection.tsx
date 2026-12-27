import {
  type ProductRecipe,
  type RecipeIngredient,
  recipeItemProblem,
} from '@coffee-shop/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Notice } from '../catalog/components';
import { InventoryApiError } from '../inventory/api';
import {
  errorMessages,
  isAlreadySaved,
  isRefused,
  useSaveId,
} from '../inventory/saving';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { formatDate } from '../ui/format';
import { useLeaveWarning } from '../ui/use-leave-warning';
import { AddIngredientsDialog } from './AddIngredientsDialog';
import { getRecipe, listRecipeIngredients, saveRecipe } from './api';
import { CopyRecipeDialog } from './CopyRecipeDialog';
import {
  cellOf,
  copyInto,
  type DraftCell,
  draftOf,
  type DraftRow,
  draftText,
  isMissing,
  isWrong,
  toSizes,
} from './recipe-draft';
import { RecipeRow } from './RecipeRow';
import './recipes.css';

const LEAVE_MESSAGE =
  'The recipe has changes that are not saved. Leave without saving them?';

interface Loaded {
  recipe: ProductRecipe;
  items: Map<string, RecipeIngredient>;
  saved: DraftRow[];
}

type Message =
  | { tone: 'success' | 'danger'; title: string; text?: string }
  | { tone: 'changedElsewhere' };

type OpenDialog = 'add' | 'copy' | null;

const byId = (items: RecipeIngredient[]) =>
  new Map(items.map((item) => [item.id, item]));

const count = (amount: number, one: string, many: string) =>
  `${amount} ${amount === 1 ? one : many}`;

/** The recipe of a saved product. It has its own save, apart from the product. */
export function RecipeSection({
  productId,
  sizeIds,
}: {
  productId: string;
  /** The saved sizes that the page still shows. A removed one leaves at once. */
  sizeIds?: string[];
}) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [failed, setFailed] = useState(false);
  const [draft, setDraft] = useState<DraftRow[]>([]);
  const [removed, setRemoved] = useState<{ row: DraftRow; at: number } | null>(null);
  const [showErrors, setShowErrors] = useState(false);
  const [message, setMessage] = useState<Message | null>(null);
  const [dialog, setDialog] = useState<OpenDialog>(null);
  const [saving, setSaving] = useState(false);
  const saveId = useSaveId();
  const listRef = useRef<HTMLUListElement>(null);
  const undoRef = useRef<HTMLButtonElement>(null);
  const messageRef = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    setFailed(false);
    try {
      const [recipe, items] = await Promise.all([
        getRecipe(productId),
        listRecipeIngredients().then(byId),
      ]);
      const saved = draftOf(recipe, items);
      setLoaded({ recipe, items, saved });
      setDraft(saved);
      setRemoved(null);
      setShowErrors(false);
      setMessage(null);
      saveId.renew();
    } catch {
      setLoaded(null);
      setFailed(true);
    }
    // `saveId` is a ref, so it is left out.
  }, [productId]);
  useEffect(() => void load(), [load]);

  const refreshItems = useCallback(async () => {
    try {
      const items = byId(await listRecipeIngredients());
      // A row on the screen keeps its name when its stock item was deleted.
      setLoaded(
        (current) =>
          current && {
            ...current,
            items: new Map([...current.items, ...items]),
          },
      );
    } catch {
      // The list on the screen stays. The server checks every item on a save.
    }
  }, []);
  // The owner enters a missing size in another tab, then comes back.
  useEffect(() => {
    const refresh = () => void refreshItems();
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, [refreshItems]);

  useEffect(() => {
    messageRef.current?.scrollIntoView?.({ block: 'nearest' });
  }, [message]);
  useEffect(() => {
    if (removed) undoRef.current?.focus();
  }, [removed]);

  const sizes = (loaded?.recipe.sizes ?? []).filter(
    ({ id }) => sizeIds?.includes(id) ?? true,
  );
  const shownIds = sizes.map(({ id }) => id);
  const changed =
    loaded !== null &&
    draftText(draft, shownIds) !== draftText(loaded.saved, shownIds);
  useLeaveWarning(changed, LEAVE_MESSAGE);

  if (loaded === null || sizes.length === 0) {
    return (
      <section className="recipe-section" aria-labelledby="recipe-heading">
        <h2 id="recipe-heading">Recipe</h2>
        {failed ? (
          <div className="recipe-quiet" role="alert">
            <p>The recipe could not be loaded.</p>
            <Button onClick={() => void load()}>Try again</Button>
          </div>
        ) : (
          <p className="recipe-quiet" role="status">
            {loaded === null
              ? 'Loading the recipe…'
              : 'This product has no active size. Switch one on and save the product first.'}
          </p>
        )}
      </section>
    );
  }

  const { recipe, items, saved } = loaded;
  const cells = draft.flatMap((row) => shownIds.map((id) => cellOf(row, id)));
  const missing = cells.filter(isMissing).length;

  function edit(next: DraftRow[]) {
    // What is sent must not change while it is on its way.
    if (saving) return;
    setDraft(next);
    setRemoved(null);
    setMessage(null);
  }

  function changeCell(itemId: string, sizeId: string, change: Partial<DraftCell>) {
    edit(
      draft.map((row) =>
        row.itemId === itemId
          ? {
              ...row,
              cells: {
                ...row.cells,
                [sizeId]: { ...cellOf(row, sizeId), ...change },
              },
            }
          : row,
      ),
    );
  }

  function remove(row: DraftRow) {
    if (saving) return;
    edit(draft.filter((other) => other !== row));
    setRemoved({ row, at: draft.indexOf(row) });
  }

  function undoRemove() {
    if (!removed) return;
    edit(draft.toSpliced(removed.at, 0, removed.row));
    focusFirst(`[data-item="${removed.row.itemId}"] input:not(:disabled)`);
  }

  function focusFirst(selector: string) {
    requestAnimationFrame(() =>
      listRef.current?.querySelector<HTMLElement>(selector)?.focus(),
    );
  }

  function add(itemIds: string[]) {
    edit([...draft, ...itemIds.map((itemId) => ({ itemId, cells: {} }))]);
    setDialog(null);
    focusFirst(`[data-item="${itemIds[0]}"] input`);
  }

  function copy(source: ProductRecipe) {
    const result = copyInto(draft, sizes, source, items);
    edit(result.draft);
    setDialog(null);
    setMessage({
      tone: 'success',
      title: `Copied ${count(result.copied, 'ingredient', 'ingredients')} from ${source.productName}. Not saved yet.`,
      text: result.unmatchedSizes.length
        ? `${source.productName} has no recipe for ${result.unmatchedSizes.join(', ')}. Enter those amounts.`
        : 'Check the amounts, then save the recipe.',
    });
  }

  async function save() {
    if (saving || !changed) return;
    setShowErrors(true);
    setMessage(null);
    setRemoved(null);
    if (cells.some(isWrong)) {
      setMessage({
        tone: 'danger',
        title: 'Not saved. Correct the marked amounts.',
      });
      focusFirst('[aria-invalid="true"]');
      return;
    }
    const blocked = draft.find((row) => recipeItemProblem(items.get(row.itemId)!));
    if (blocked) {
      setMessage({
        tone: 'danger',
        title: `Not saved. Look at ${items.get(blocked.itemId)!.name} first.`,
      });
      return;
    }

    setSaving(true);
    try {
      await send(recipe.number, true);
    } catch (error) {
      await handleFailure(error);
    } finally {
      setSaving(false);
    }
  }

  async function send(basedOnNumber: number, mayTryAgain: boolean): Promise<void> {
    try {
      const { id, number, startsOn } = await saveRecipe(productId, {
        clientGeneratedId: saveId.current(),
        basedOnNumber,
        sizes: toSizes(draft, shownIds, items),
      });
      saveId.renew();
      setLoaded({
        items,
        saved: draft,
        recipe: { ...recipe, saveId: id, number, startsOn },
      });
      setShowErrors(false);
      setMessage({
        tone: 'success',
        title: 'Recipe saved',
        text: `Used from ${formatDate(startsOn)}. Earlier days keep the old recipe.`,
      });
    } catch (error) {
      if (!isAlreadySaved(error) || !mayTryAgain) throw error;
      // An earlier try was saved, but its answer never came. The owner changed
      // more since then, so this is the next version on top of that one.
      const newest = await getRecipe(productId);
      saveId.renew();
      await send(
        newest.saveId === error.savedId ? newest.number : basedOnNumber,
        false,
      );
    }
  }

  async function handleFailure(error: unknown) {
    const reason = error instanceof InventoryApiError ? error.reason : undefined;
    if (isRefused(error)) saveId.renew();
    if (reason === 'RECIPE_CHANGED') {
      setMessage({ tone: 'changedElsewhere' });
      return;
    }
    if (reason === 'SIZES_CHANGED') {
      try {
        const { sizes: now } = await getRecipe(productId);
        setLoaded({ ...loaded!, recipe: { ...recipe, sizes: now } });
        setMessage({
          tone: 'danger',
          title: 'Not saved. The sizes of this product changed.',
          text: 'The new sizes are shown now. Check the amounts and save again.',
        });
        return;
      } catch {
        // The answer of the server below says enough.
      }
    }
    if (isRefused(error)) await refreshItems();
    setMessage({
      tone: 'danger',
      title: isRefused(error) ? 'Recipe not saved' : 'We could not confirm the save',
      text: errorMessages(
        error,
        'Everything you entered is still here. Save again: it will not be saved twice.',
      ).join(' '),
    });
  }

  return (
    <section
      className={`recipe-section${sizes.length > 3 ? ' is-stacked' : ''}`}
      aria-labelledby="recipe-heading"
      style={{ '--recipe-sizes': sizes.length } as React.CSSProperties}
    >
      <div className="recipe-head">
        <h2 id="recipe-heading">Recipe</h2>
        {recipe.startsOn && <p>Used from {formatDate(recipe.startsOn)}</p>}
      </div>

      {draft.length === 0 ? (
        <div className="recipe-empty">
          <strong>
            {saved.length === 0 ? 'No recipe yet' : 'No ingredients'}
          </strong>
          <p>Staff get no suggestion for this drink&apos;s ingredients.</p>
        </div>
      ) : (
        <>
          <div className="recipe-columns" aria-hidden="true">
            <span>Ingredient</span>
            {sizes.map(({ id, name }) => (
              <span key={id}>{name}</span>
            ))}
          </div>
          <ul className="recipe-rows" ref={listRef}>
            {draft.map((row) => (
              <RecipeRow
                key={row.itemId}
                row={row}
                item={items.get(row.itemId)!}
                sizes={sizes}
                showErrors={showErrors}
                onChange={(sizeId, change) =>
                  changeCell(row.itemId, sizeId, change)
                }
                onRemove={() => remove(row)}
              />
            ))}
          </ul>
        </>
      )}

      {removed && (
        <p className="recipe-removed" role="status">
          {items.get(removed.row.itemId)!.name} removed.
          <Button ref={undoRef} onClick={undoRemove}>
            Undo
          </Button>
        </p>
      )}
      {missing > 0 && (
        <p className="recipe-missing">
          {count(missing, 'amount is', 'amounts are')} missing. You can save now
          and enter {missing === 1 ? 'it' : 'them'} later. Until then, staff get
          no suggestion for {missing === 1 ? 'that ingredient' : 'those ingredients'}.
        </p>
      )}

      <div className="recipe-actions">
        <Button onClick={() => !saving && setDialog('add')}>Add ingredient</Button>
        <Button onClick={() => !saving && setDialog('copy')}>
          Copy from another drink
        </Button>
        <div className="recipe-save">
          {changed && !saving && <Badge tone="warning">Not saved yet</Badge>}
          <Button
            kind="primary"
            busy={saving}
            disabled={!changed}
            onClick={() => void save()}
          >
            {saving ? 'Saving…' : 'Save recipe'}
          </Button>
        </div>
      </div>
      {message && (
        <div className="recipe-message" ref={messageRef}>
          {message.tone === 'changedElsewhere' ? (
            <Notice
              tone="danger"
              title="Not saved. This recipe was changed on another screen."
            >
              <p>
                Your entries are still here. Write down what you need, then load
                the newest recipe and enter your changes again.
              </p>
              <Button onClick={() => void load()}>Load the newest recipe</Button>
            </Notice>
          ) : (
            <Notice tone={message.tone} title={message.title}>
              {message.text && <p>{message.text}</p>}
            </Notice>
          )}
        </div>
      )}
      <p className="recipe-quiet">
        Amounts are for one drink. Cup and lid come from the size settings above.
        A recipe saved now is used from {formatDate(recipe.nextStartsOn)}. Earlier
        days keep the old recipe.
      </p>

      {dialog === 'add' && (
        <AddIngredientsDialog
          items={[...items.values()].filter(
            (item) =>
              item.active &&
              !item.isPackaging &&
              !draft.some((row) => row.itemId === item.id),
          )}
          onAdd={add}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog === 'copy' && (
        <CopyRecipeDialog
          productId={productId}
          onCopy={copy}
          onClose={() => setDialog(null)}
        />
      )}
    </section>
  );
}
