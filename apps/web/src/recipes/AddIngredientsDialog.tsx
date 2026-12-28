import { type RecipeIngredient, recipeItemProblem } from '@coffee-shop/shared';
import { useRef, useState } from 'react';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { Field } from '../ui/Field';
import { IngredientSizeLink } from './IngredientSizeLink';
import { unitWord } from './recipe-draft';

export function AddIngredientsDialog({
  items,
  onAdd,
  onClose,
}: {
  /** The stock items that are not in the recipe yet. */
  items: RecipeIngredient[];
  onAdd: (itemIds: string[]) => void;
  onClose: () => void;
}) {
  const [search, setSearch] = useState('');
  const [ticked, setTicked] = useState<string[]>([]);
  const searchRef = useRef<HTMLInputElement>(null);
  const wanted = search.trim().toLowerCase();
  const found = items.filter(({ name }) => name.toLowerCase().includes(wanted));

  function tick(itemId: string, on: boolean) {
    setTicked((current) =>
      on ? [...current, itemId] : current.filter((id) => id !== itemId),
    );
    // Ready for the next name. Without a search, a phone would open its keyboard.
    if (on && wanted !== '') {
      setSearch('');
      searchRef.current?.focus();
    }
  }

  return (
    <Dialog
      title="Add ingredients"
      description="Tick everything this product uses. You can enter the amounts later."
      initialFocusRef={searchRef}
      onClose={onClose}
      onSubmit={(event) => {
        event.preventDefault();
        if (ticked.length > 0) onAdd(ticked);
      }}
      actions={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button kind="primary" type="submit" disabled={ticked.length === 0}>
            {ticked.length > 0 ? `Add ${ticked.length}` : 'Add'}
          </Button>
        </>
      }
    >
      <Field label="Search stock items">
        {(control) => (
          <input
            {...control}
            ref={searchRef}
            type="search"
            autoComplete="off"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') event.preventDefault();
            }}
          />
        )}
      </Field>
      {found.length === 0 ? (
        <p className="recipe-quiet">
          {items.length === 0
            ? 'Every stock item is already in this recipe.'
            : 'No stock item has this name.'}
        </p>
      ) : (
        <ul className="recipe-pick-list">
          {found.map((item) => (
            <li key={item.id}>
              {recipeItemProblem(item) === null ? (
                <label className="recipe-pick">
                  <input
                    type="checkbox"
                    checked={ticked.includes(item.id)}
                    onChange={(event) => tick(item.id, event.target.checked)}
                  />
                  <span>{item.name}</span>
                  <small>{unitWord(item.unit)}</small>
                </label>
              ) : (
                <div className="recipe-pick is-blocked">
                  <span>{item.name}</span>
                  <IngredientSizeLink item={item} />
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </Dialog>
  );
}
