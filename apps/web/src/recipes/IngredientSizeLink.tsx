import type { RecipeIngredient } from '@coffee-shop/shared';

/** In a new tab, so what is typed here stays. */
export function IngredientSizeLink({ item }: { item: RecipeIngredient }) {
  return (
    <a
      className="recipe-size-link"
      href={`/inventory/items/${item.id}/edit`}
      target="_blank"
      rel="noreferrer"
      aria-label={`Enter its size first: ${item.name}, opens in a new tab`}
    >
      Enter its size first
    </a>
  );
}
