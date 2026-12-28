import type { RecipeTask } from '@coffee-shop/shared';
import { useCallback, useEffect, useState } from 'react';
import { Button } from '../ui/Button';
import { listRecipeTasks } from './api';
import './recipes.css';

/** Empty is "all products". Also the value for the page address. */
export type RecipeFilter = '' | 'no-list' | 'amount-missing';

const FILTERS: [Exclude<RecipeFilter, ''>, string, keyof RecipeTask][] = [
  ['no-list', 'No ingredient list', 'noList'],
  ['amount-missing', 'Amount missing', 'amountMissing'],
];

/** The title of the list when a filter has nothing left. */
export const NOTHING_LEFT: Record<Exclude<RecipeFilter, ''>, string> = {
  'no-list': 'No active product here is without an ingredient list',
  'amount-missing': 'No amounts are missing here',
};

/** The filter in the page address. Anything else is "all products". */
export function recipeFilterOf(params: URLSearchParams): RecipeFilter {
  const value = params.get('recipe');
  return FILTERS.find(([filter]) => filter === value)?.[0] ?? '';
}

/** The product list with the same filter. */
export function productListPath(filter: RecipeFilter): string {
  return `/catalog/products${filter && `?recipe=${filter}`}`;
}

/** The product, or its recipe while the owner works through a filter. */
export function productEditPath(productId: string, filter: RecipeFilter): string {
  return `/catalog/products/${productId}/edit${filter && `?recipe=${filter}#recipe`}`;
}

/** What the recipes of the active products still miss, for the product list. */
export function useRecipeTasks() {
  const [tasks, setTasks] = useState<Map<string, RecipeTask> | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(() => {
    setFailed(false);
    listRecipeTasks()
      .then((list) =>
        setTasks(new Map(list.map((task) => [task.productId, task]))),
      )
      .catch(() => setFailed(true));
  }, []);
  useEffect(load, [load]);

  return {
    failed,
    loading: tasks === null && !failed,
    load,
    matches(productId: string, filter: RecipeFilter): boolean {
      const flag = FILTERS.find(([value]) => value === filter)?.[2];
      return flag === undefined || Boolean(tasks?.get(productId)?.[flag]);
    },
  };
}

export function RecipeFilters({
  tasks,
  productIds,
  value,
  onChange,
}: {
  tasks: ReturnType<typeof useRecipeTasks>;
  /** The products that the other filters leave, which the counts are for. */
  productIds: string[];
  value: RecipeFilter;
  onChange: (filter: RecipeFilter) => void;
}) {
  if (tasks.failed) {
    return (
      <div className="recipe-filters">
        <span role="alert">Recipes could not be checked.</span>
        <Button onClick={tasks.load}>Try again</Button>
      </div>
    );
  }
  return (
    <div className="recipe-filters" role="group" aria-label="Recipes to complete">
      <span aria-hidden="true">Recipes</span>
      {FILTERS.map(([filter, label]) => (
        <Button
          key={filter}
          className="recipe-filter"
          aria-pressed={value === filter}
          onClick={() => onChange(value === filter ? '' : filter)}
        >
          {label}{' '}
          <strong>
            {tasks.loading
              ? '…'
              : productIds.filter((id) => tasks.matches(id, filter)).length}
          </strong>
        </Button>
      ))}
    </div>
  );
}
