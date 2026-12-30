import {
  type ProductRecipe,
  type RecipeIngredient,
  recipeItemProblem,
} from '@coffee-shop/shared';
import {
  type KeyboardEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import { Link, useLocation } from 'react-router-dom';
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
import type { WayBack } from '../ui/use-list-place';
import { AddIngredientsDialog } from './AddIngredientsDialog';
import { getRecipe, listRecipeIngredients, saveRecipe } from './api';
import { CopyRecipeDialog } from './CopyRecipeDialog';
import {
  addSizes,
  cellOf,
  copyInto,
  type DraftCell,
  draftOf,
  type DraftRow,
  draftText,
  inUnitsOf,
  isMissing,
  isWrong,
  savedDraft,
  toSizes,
} from './recipe-draft';
import { RecipeRow } from './RecipeRow';
import {
  isFarAhead,
  markStartText,
  newestBusinessDay,
  startText,
} from './start-date';
import './recipes.css';

interface Loaded {
  recipe: ProductRecipe;
  items: Map<string, RecipeIngredient>;
  saved: DraftRow[];
}

type Message =
  | { tone: 'danger' | 'copied'; title: string; text?: string }
  | { tone: 'saved'; startsOn: string }
  | { tone: 'changedElsewhere' };

type OpenDialog = 'add' | 'copy' | null;

const byId = (items: RecipeIngredient[]) =>
  new Map(items.map((item) => [item.id, item]));

const count = (amount: number, one: string, many: string) =>
  `${amount} ${amount === 1 ? one : many}`;

/** The recipe of a saved product. It has its own save, apart from the product. */
export function RecipeSection({
  productId,
  removedSizeIds,
  newSize,
  productChanged,
  list,
  onChanged,
}: {
  productId: string;
  /** The sizes that this page removed. They leave the recipe at once. */
  removedSizeIds: string[];
  /** The page shows a size that has no recipe column before it is saved. */
  newSize: boolean;
  productChanged: boolean;
  list: WayBack;
  /** The page asks before it leaves, for the product and the recipe together. */
  onChanged: (changed: boolean) => void;
}) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [failed, setFailed] = useState(false);
  const [draft, setDraft] = useState<DraftRow[]>([]);
  const [usesNone, setUsesNone] = useState(false);
  const [removed, setRemoved] = useState<{ row: DraftRow; at: number } | null>(null);
  const [showErrors, setShowErrors] = useState(false);
  const [message, setMessage] = useState<Message | null>(null);
  const [dialog, setDialog] = useState<OpenDialog>(null);
  const [saving, setSaving] = useState(false);
  /** A save was sent, and the server did not answer. It may be in use. */
  const [unconfirmed, setUnconfirmed] = useState(false);
  const saveId = useSaveId();
  const { hash } = useLocation();
  const sectionRef = useRef<HTMLElement>(null);
  const saveRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const undoRef = useRef<HTMLButtonElement>(null);
  const messageRef = useRef<HTMLDivElement>(null);
  const listLinkRef = useRef<HTMLAnchorElement>(null);
  // In state, so that it belongs to the change that it comes with.
  const [nextFocus, setNextFocus] = useState<{
    find: () => HTMLElement | null | undefined;
  } | null>(null);

  const newestLoad = useRef(0);
  const load = useCallback(async () => {
    // Only the newest load counts. An older answer would undo what is typed.
    const thisLoad = ++newestLoad.current;
    setFailed(false);
    try {
      const [recipe, items] = await Promise.all([
        getRecipe(productId),
        listRecipeIngredients().then(byId),
      ]);
      if (thisLoad !== newestLoad.current) return;
      const saved = draftOf(recipe, items);
      setLoaded({ recipe, items, saved });
      setDraft(saved);
      setUsesNone(recipe.usesNoIngredients);
      setRemoved(null);
      setShowErrors(false);
      setMessage(null);
      setUnconfirmed(false);
      saveId.renew();
    } catch {
      if (thisLoad !== newestLoad.current) return;
      setLoaded(null);
      setFailed(true);
    }
    // `saveId` is a ref, so it is left out.
  }, [productId]);
  useEffect(() => void load(), [load]);

  const refreshItems = useCallback(async () => {
    try {
      const items = byId(await listRecipeIngredients());
      setLoaded(
        (current) =>
          current && {
            ...current,
            // A row keeps its name when its stock item was deleted.
            items: new Map([...current.items, ...items]),
            saved: inUnitsOf(current.saved, items),
          },
      );
      setDraft((current) => inUnitsOf(current, items));
      return items;
    } catch {
      // The list on the screen stays. The server checks every item on a save.
      return null;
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
    // Save recipe is switched off after a save, and then loses the focus.
    const focused = document.activeElement;
    if (focused === saveRef.current || focused === document.body) {
      listLinkRef.current?.focus({ preventScroll: true });
    }
  }, [message]);
  useEffect(() => {
    if (removed) undoRef.current?.focus();
  }, [removed]);
  // After the change is on the screen and a closed window gave the focus back.
  useEffect(() => {
    nextFocus?.find()?.focus();
  }, [nextFocus]);

  const sizes = (loaded?.recipe.sizes ?? []).filter(
    ({ id }) => !removedSizeIds.includes(id),
  );
  const shownIds = sizes.map(({ id }) => id);
  const changed =
    loaded !== null &&
    (unconfirmed ||
      usesNone !== loaded.recipe.usesNoIngredients ||
      draftText(draft, shownIds) !== draftText(loaded.saved, shownIds));
  useEffect(() => onChanged(changed), [changed, onChanged]);

  const isLoaded = loaded !== null;
  useEffect(() => {
    if (isLoaded && hash === '#recipe') {
      sectionRef.current?.scrollIntoView?.({ block: 'start' });
    }
  }, [isLoaded, hash]);

  if (loaded === null || sizes.length === 0) {
    return (
      <section
        id="recipe"
        ref={sectionRef}
        className="recipe-section"
        aria-labelledby="recipe-heading"
      >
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
  const missingRows = draft.filter((row) =>
    shownIds.some((id) => isMissing(cellOf(row, id))),
  ).length;
  const farAhead = isFarAhead(recipe.nextStartsOn);
  const markStart = changed ? recipe.nextStartsOn : recipe.startsOn;
  const startOfChanges = `${recipe.number === 0 && !usesNone ? 'This recipe' : 'Changes'} will be used`;

  function edit(next: DraftRow[]) {
    // What is sent must not change while it is on its way.
    if (saving) return;
    setDraft(next);
    setRemoved(null);
    setMessage(null);
  }

  function changeUsesNone(next: boolean) {
    if (saving) return;
    setUsesNone(next);
    // An undo would bring an ingredient back.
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
    // The unit can have changed since the row was removed.
    edit(draft.toSpliced(removed.at, 0, ...inUnitsOf([removed.row], items)));
    focusFirst(`[data-item="${removed.row.itemId}"] input:not(:disabled)`);
  }

  function focusFirst(selector: string) {
    setNextFocus({
      find: () => listRef.current?.querySelector<HTMLElement>(selector),
    });
  }

  function goToNextAmount(event: KeyboardEvent<HTMLElement>) {
    const amounts = [
      ...event.currentTarget.querySelectorAll<HTMLInputElement>(
        '.ui-control:not(:disabled)',
      ),
    ];
    const at = amounts.indexOf(event.target as HTMLInputElement);
    if (event.key !== 'Enter' || at === -1) return;
    event.preventDefault();
    const next = amounts[at + 1];
    if (next) {
      next.focus();
      next.select();
    } else {
      saveRef.current?.focus();
    }
  }

  function add(itemIds: string[]) {
    edit([...draft, ...itemIds.map((itemId) => ({ itemId, cells: {} }))]);
    setDialog(null);
    focusFirst(`[data-item="${itemIds[0]}"] input`);
  }

  function copy(source: ProductRecipe) {
    const result = copyInto(draft, sizes, source, items);
    setDialog(null);
    const { inactive, unmatchedSizes } = result;
    const leftOut =
      inactive.length > 0 &&
      `${inactive.join(', ')} ${inactive.length === 1 ? 'is inactive, so it was' : 'are inactive, so they were'} left out.`;
    if (result.copied === 0) {
      setMessage({
        tone: 'copied',
        title: leftOut ? 'Nothing was copied.' : 'Nothing to copy.',
        text: leftOut || 'This product already has all of it.',
      });
      return;
    }
    edit(result.draft);
    setMessage({
      tone: 'copied',
      title: `Copied ${count(result.copied, 'ingredient', 'ingredients')} from ${source.productName}. Not saved yet.`,
      text: [
        leftOut,
        unmatchedSizes.length > 0
          ? `${source.productName} has no recipe for ${unmatchedSizes.join(', ')}. Enter those amounts.`
          : 'Check the amounts, then save the recipe.',
      ]
        .filter(Boolean)
        .join(' '),
    });
    setNextFocus({
      find: () =>
        listRef.current?.querySelector<HTMLElement>('.ui-control.is-missing') ??
        saveRef.current,
    });
  }

  /** The mark and a recipe cannot be saved together, so the owner chooses. */
  function askForOneOfTwo(rows: DraftRow[]) {
    const names = rows.map(({ itemId }) => items.get(itemId)!.name).join(', ');
    setMessage({
      tone: 'danger',
      title: 'Not saved. The sizes of this product changed.',
      text: `A size that was switched on has ingredients: ${names}. Remove them and save again, or untick “This product uses no ingredients”.`,
    });
    focusFirst('.recipe-remove');
  }

  /** Names the first item that cannot be saved, and goes there. */
  function showBlockedItem(now: ReadonlyMap<string, RecipeIngredient>): boolean {
    for (const { itemId } of draft) {
      const item = now.get(itemId) ?? items.get(itemId)!;
      const problem = recipeItemProblem(item);
      if (problem === null) continue;
      setMessage({
        tone: 'danger',
        title:
          problem === 'SIZE_MISSING'
            ? `Not saved. Enter the size of ${item.name} first, or remove it.`
            : `Not saved. ${item.name} is a cup or lid now. Remove it.`,
      });
      focusFirst(
        `[data-item="${itemId}"] ${problem === 'SIZE_MISSING' ? '.recipe-size-link' : '.recipe-remove'}`,
      );
      return true;
    }
    return false;
  }

  async function save() {
    if (saving || !changed) return;
    setShowErrors(true);
    setMessage(null);
    setRemoved(null);
    if (usesNone && draft.length > 0) {
      askForOneOfTwo(draft);
      return;
    }
    if (cells.some(isWrong)) {
      setMessage({
        tone: 'danger',
        title: 'Not saved. Correct the marked amounts.',
      });
      focusFirst('[aria-invalid="true"]');
      return;
    }
    if (showBlockedItem(items)) return;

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
        usesNoIngredients: usesNone,
        sizes: toSizes(draft, shownIds),
      });
      saveId.renew();
      setUnconfirmed(false);
      setLoaded(
        (current) =>
          current && {
            ...current,
            saved: inUnitsOf(savedDraft(draft), current.items),
            recipe: {
              ...current.recipe,
              saveId: id,
              number,
              startsOn,
              nextStartsOn:
                startsOn > current.recipe.nextStartsOn
                  ? startsOn
                  : current.recipe.nextStartsOn,
              usesNoIngredients: usesNone,
            },
          },
      );
      setShowErrors(false);
      setMessage({ tone: 'saved', startsOn });
    } catch (error) {
      if (!isAlreadySaved(error) || !mayTryAgain) throw error;
      // An earlier try was saved, but its answer never came. The owner changed
      // more since then, so this is the next version on top of that one.
      const newest = await getRecipe(productId);
      saveId.renew();
      if (newest.saveId !== error.savedId) {
        await send(basedOnNumber, false);
        return;
      }
      // Kept for the next try, because this answer can get lost too.
      const { number, startsOn, saveId: newestId, usesNoIngredients } = newest;
      setLoaded(
        (current) =>
          current && {
            ...current,
            saved: draftOf(newest, current.items),
            recipe: {
              ...current.recipe,
              number,
              startsOn,
              saveId: newestId,
              usesNoIngredients,
            },
          },
      );
      await send(number, false);
    }
  }

  async function handleFailure(error: unknown) {
    const reason = error instanceof InventoryApiError ? error.reason : undefined;
    if (isRefused(error)) saveId.renew();
    setUnconfirmed(!isRefused(error));
    if (reason === 'RECIPE_CHANGED') {
      setMessage({ tone: 'changedElsewhere' });
      return;
    }
    if (reason === 'SIZES_CHANGED') {
      try {
        const newest = await getRecipe(productId);
        const known = recipe.sizes.map(({ id }) => id);
        const added = newest.sizes
          .map(({ id }) => id)
          .filter((id) => !known.includes(id));
        const rows = draftOf(newest, items);
        const removedIds = saved
          .map(({ itemId }) => itemId)
          .filter((itemId) => !draft.some((row) => row.itemId === itemId));
        setLoaded(
          (current) =>
            current && {
              ...current,
              saved: addSizes(current.saved, rows, added, []),
              recipe: { ...current.recipe, sizes: newest.sizes },
            },
        );
        const next = addSizes(draft, rows, added, removedIds);
        setDraft(next);
        if (usesNone && next.length > 0) {
          askForOneOfTwo(next);
          return;
        }
        setMessage({
          tone: 'danger',
          title: 'Not saved. The sizes of this product changed.',
          text: usesNone
            ? 'Save again.'
            : 'The new sizes are shown now. Check the amounts and save again.',
        });
        return;
      } catch {
        // The answer of the server below says enough.
      }
    }
    const now = isRefused(error) ? await refreshItems() : null;
    if (now && showBlockedItem(now)) return;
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
      id="recipe"
      ref={sectionRef}
      className={`recipe-section${sizes.length > 3 ? ' is-stacked' : ''}`}
      aria-labelledby="recipe-heading"
      style={{ '--recipe-sizes': sizes.length } as React.CSSProperties}
    >
      <div className="recipe-head">
        <h2 id="recipe-heading">Recipe</h2>
        {recipe.startsOn && <p>Used from {formatDate(recipe.startsOn)}</p>}
      </div>

      <div className="recipe-none">
        <label>
          <input
            type="checkbox"
            checked={usesNone}
            disabled={!usesNone && draft.length > 0}
            aria-describedby="recipe-none-help"
            onChange={(event) => changeUsesNone(event.target.checked)}
          />
          This product uses no ingredients
        </label>
        <p className="recipe-quiet" id="recipe-none-help">
          {draft.length === 0
            ? 'For example, bread that you buy ready to sell. Selling it then does not change the expected amounts of ingredients.'
            : usesNone
              ? 'Remove the ingredients below, or untick this.'
              : 'Only for a product without ingredients. Remove the ingredients below first.'}
        </p>
      </div>

      {usesNone && draft.length === 0 ? (
        <p>
          To add ingredients later, untick this, press Add ingredient, then Save
          recipe.
        </p>
      ) : draft.length === 0 ? (
        <div className="recipe-empty">
          <strong>
            {saved.length === 0 ? 'No recipe yet' : 'No ingredients'}
          </strong>
          <p>
            When this product is sold, the expected amounts of all ingredients may
            be too high. Press Add ingredient and tick what this product uses. You
            can enter the amounts later.
          </p>
        </div>
      ) : (
        <>
          {sizes.length > 1 && (
            <p className="recipe-quiet">
              Tick Not used when a size does not have that ingredient. It then
              counts as zero.
            </p>
          )}
          <div className="recipe-columns" aria-hidden="true">
            <span>Ingredient</span>
            {sizes.map(({ id, name }) => (
              <span key={id}>{name}</span>
            ))}
          </div>
          <ul className="recipe-rows" ref={listRef} onKeyDown={goToNextAmount}>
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
      {missing > 0 && !usesNone && (
        <p className="recipe-missing">
          {count(missing, 'amount is', 'amounts are')} missing. You can save now
          and enter {missing === 1 ? 'it' : 'them'} later. Until then, staff get
          no suggestion for{' '}
          {missingRows === 1 ? 'that ingredient' : 'those ingredients'} on days
          this product is sold.
        </p>
      )}
      {newSize && !usesNone && (
        <p className="recipe-quiet">
          {changed
            ? 'Save the recipe, then save the product. After that you can enter the amounts for the new size.'
            : 'Save the product first, then enter the amounts for the new size.'}
        </p>
      )}
      {farAhead ? (
        <p className="recipe-missing">
          <strong>
            {startOfChanges} only from {formatDate(recipe.nextStartsOn)}.
          </strong>{' '}
          A business day was probably opened with a wrong date: the newest one is{' '}
          {newestBusinessDay(recipe.nextStartsOn)}. Check your business days before
          you save.
        </p>
      ) : (
        message?.tone !== 'saved' &&
        (usesNone ? (
          markStart &&
          markStartText(markStart) && (
            <p className="recipe-start">{markStartText(markStart)}</p>
          )
        ) : (
          <p className="recipe-start">
            {startOfChanges} from {startText(recipe.nextStartsOn)}. Days before
            that do not change.
          </p>
        ))
      )}

      <div className="recipe-actions">
        {!usesNone && (
          <>
            <Button onClick={() => !saving && setDialog('add')}>
              Add ingredient
            </Button>
            <Button onClick={() => !saving && setDialog('copy')}>
              Copy from another product
            </Button>
          </>
        )}
        <div className="recipe-save">
          {changed && !saving && <Badge tone="warning">Not saved yet</Badge>}
          <Button
            ref={saveRef}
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
                Your entries are still here. Write down what you need before you
                load the newest recipe.
              </p>
              <Button onClick={() => void load()}>
                Discard my entries and load the newest
              </Button>
            </Notice>
          ) : message.tone === 'saved' ? (
            <Notice
              tone="success"
              title={
                usesNone
                  ? 'Saved. This product uses no ingredients.'
                  : 'Recipe saved'
              }
            >
              <p>
                {usesNone
                  ? markStartText(message.startsOn)
                  : `It will be used from ${startText(message.startsOn)}. Days before that do not change.`}
              </p>
              {productChanged && (
                <p>
                  Your changes to the product above are not saved yet. Press Save
                  product.
                </p>
              )}
              <Link ref={listLinkRef} className="recipe-size-link" {...list}>
                Back to the list
              </Link>
            </Notice>
          ) : message.tone === 'copied' ? (
            // Without the tick of a notice, which would say "saved".
            <div className="recipe-copied" role="status">
              <strong>{message.title}</strong> {message.text}
            </div>
          ) : (
            <Notice tone={message.tone} title={message.title}>
              {message.text && <p>{message.text}</p>}
            </Notice>
          )}
        </div>
      )}
      <p className="recipe-quiet">
        {usesNone
          ? 'Cups and lids still count. They come from the size settings above.'
          : 'Amounts are for one drink or piece. For “buy one, take one”, enter one drink only. Cup and lid come from the size settings above.'}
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
