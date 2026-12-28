import type { ProductRecipe, RecipeTask } from '@coffee-shop/shared';
import { useEffect, useState } from 'react';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { Field } from '../ui/Field';
import { getRecipe, listRecipeTasks } from './api';

export function CopyRecipeDialog({
  productId,
  onCopy,
  onClose,
}: {
  productId: string;
  onCopy: (source: ProductRecipe) => void;
  onClose: () => void;
}) {
  const [drinks, setDrinks] = useState<RecipeTask[] | null>(null);
  const [chosen, setChosen] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    let open = true;
    listRecipeTasks()
      .then((tasks) => {
        if (!open) return;
        setDrinks(
          tasks.filter((task) => task.canCopy && task.productId !== productId),
        );
      })
      .catch(() => {
        if (open) {
          setError('The other drinks could not be loaded. Close this and try again.');
        }
      });
    return () => {
      open = false;
    };
  }, [productId]);

  async function copy() {
    if (chosen === '') {
      setError('Choose a drink.');
      return;
    }
    setLoading(true);
    setError('');
    try {
      onCopy(await getRecipe(chosen));
    } catch {
      setError('This recipe could not be loaded. Try again.');
      setLoading(false);
    }
  }

  return (
    <Dialog
      title="Copy from another drink"
      description="Adds its ingredients, and its amounts for sizes with the same name. What you already entered stays."
      busy={loading}
      onClose={onClose}
      onSubmit={(event) => {
        event.preventDefault();
        void copy();
      }}
      actions={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button
            kind="primary"
            type="submit"
            busy={loading}
            disabled={!drinks?.length}
          >
            {loading ? 'Copying…' : 'Copy'}
          </Button>
        </>
      }
    >
      {drinks?.length === 0 ? (
        <p className="recipe-quiet">No other drink has a recipe yet.</p>
      ) : (
        <Field label="Drink" error={error}>
          {(control) => (
            <select
              {...control}
              disabled={drinks === null}
              value={chosen}
              onChange={(event) => {
                setChosen(event.target.value);
                setError('');
              }}
            >
              <option value="">
                {drinks === null && !error ? 'Loading…' : 'Choose a drink'}
              </option>
              {drinks?.map((drink) => (
                <option key={drink.productId} value={drink.productId}>
                  {drink.productName}
                </option>
              ))}
            </select>
          )}
        </Field>
      )}
    </Dialog>
  );
}
