import type {
  ProductRecipe,
  RecipeIngredient,
  RecipeTask,
  SavedRecipe,
  SaveRecipeInput,
} from '@coffee-shop/shared';
import { sessionFetch } from '../auth/session-fetch';
import { InventoryApiError } from '../inventory/api';

/** Fails with the error of the stock pages, so `inventory/saving` can read it. */
async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await sessionFetch(path, {
    ...init,
    headers: { 'Content-Type': 'application/json' },
  });
  if (response.ok) return (await response.json()) as T;

  const body = (await response.json().catch(() => ({}))) as {
    message?: string | string[];
    reason?: string;
    savedId?: string;
  };
  throw new InventoryApiError(
    response.status,
    [body.message ?? []].flat(),
    undefined,
    body.reason,
    body.savedId,
  );
}

export function getRecipe(productId: string): Promise<ProductRecipe> {
  return request(`/recipes/products/${productId}`);
}

export function listRecipeIngredients(): Promise<RecipeIngredient[]> {
  return request('/recipes/ingredients');
}

export function listRecipeTasks(): Promise<RecipeTask[]> {
  return request('/recipes/products');
}

export function saveRecipe(
  productId: string,
  input: SaveRecipeInput,
): Promise<SavedRecipe> {
  return request(`/recipes/products/${productId}`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
}
