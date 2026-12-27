import {
  type ProductRecipe,
  type ProductRecipeSize,
  recipeAmount,
  recipeAmountParts,
  type RecipeIngredient,
  type RecipeLine,
  RecipeUse,
  type SaveRecipeInput,
  type SaveRecipeLine,
  StockBaseUnit,
} from '@coffee-shop/shared';

/** What the owner typed for one ingredient in one size. Empty is "missing". */
export interface DraftCell {
  text: string;
  notUsed: boolean;
  /** The saved amount, in a unit that the item no longer has. */
  was?: string;
}

export interface DraftRow {
  itemId: string;
  cells: Record<string, DraftCell>;
}

export type RecipeItems = ReadonlyMap<string, RecipeIngredient>;

const EMPTY_CELL: DraftCell = { text: '', notUsed: false };

const UNIT_WORDS: Record<StockBaseUnit, string> = {
  ML: 'ml',
  G: 'g',
  PIECE: 'pc',
};

export function unitWord(unit: StockBaseUnit | null): string {
  return unit === null ? '' : UNIT_WORDS[unit];
}

export function cellOf(row: DraftRow, sizeId: string): DraftCell {
  return row.cells[sizeId] ?? EMPTY_CELL;
}

/** Null while the text is not an amount that can be saved. */
export function typedAmount(text: string): number | null {
  const typed = text.trim();
  if (!/^(\d+|\d{1,3}(,\d{3})+)?(\.\d?)?$/.test(typed)) return null;
  const amount = Number(typed.replaceAll(',', ''));
  return recipeAmountParts(amount) === null ? null : amount;
}

export const isMissing = (cell: DraftCell) =>
  !cell.notUsed && cell.text.trim() === '';
export const isWrong = (cell: DraftCell) =>
  !cell.notUsed && !isMissing(cell) && typedAmount(cell.text) === null;

function toCell(
  lines: RecipeLine[] | null,
  itemId: string,
  items: RecipeItems,
): DraftCell {
  if (lines === null) return EMPTY_CELL;
  const line = lines.find(({ inventoryItemId }) => inventoryItemId === itemId);
  if (!line || line.use === RecipeUse.NOT_USED) {
    return { text: '', notUsed: true };
  }
  if (line.use !== RecipeUse.AMOUNT) return EMPTY_CELL;
  const amount = String(recipeAmount(line.amountParts));
  return line.unit === items.get(itemId)?.unit
    ? { text: amount, notUsed: false }
    : { ...EMPTY_CELL, was: `${amount} ${unitWord(line.unit)}` };
}

function itemIdsOf(sizes: ProductRecipeSize[], items: RecipeItems): string[] {
  const ids = new Set(
    sizes.flatMap(({ lines }) =>
      (lines ?? []).map(({ inventoryItemId }) => inventoryItemId),
    ),
  );
  const name = (id: string) => items.get(id)?.name ?? '';
  return [...ids].sort((a, b) => name(a).localeCompare(name(b)));
}

export function draftOf(recipe: ProductRecipe, items: RecipeItems): DraftRow[] {
  return itemIdsOf(recipe.sizes, items).map((itemId) => ({
    itemId,
    cells: Object.fromEntries(
      recipe.sizes.map(({ id, lines }) => [id, toCell(lines, itemId, items)]),
    ),
  }));
}

/** The same text for two drafts that would save the same recipe. */
export function draftText(draft: DraftRow[], sizeIds: string[]): string {
  return JSON.stringify(
    draft.map((row) => [
      row.itemId,
      sizeIds.map((sizeId) => {
        const { text, notUsed } = cellOf(row, sizeId);
        return notUsed || text.trim();
      }),
    ]),
  );
}

export interface CopyResult {
  draft: DraftRow[];
  copied: number;
  /** Sizes of this drink that the other one does not have. */
  unmatchedSizes: string[];
}

/** Adds what is not there yet. Everything the owner already entered stays. */
export function copyInto(
  draft: DraftRow[],
  sizes: ProductRecipeSize[],
  source: ProductRecipe,
  items: RecipeItems,
): CopyResult {
  const sameName = (name: string) => name.trim().toLowerCase();
  const from = new Map(
    source.sizes.map((size) => [sameName(size.name), size.lines]),
  );
  const rows = new Map(draft.map((row) => [row.itemId, row]));
  const itemIds = itemIdsOf(source.sizes, items).filter(
    (id) => !items.get(id)?.isPackaging,
  );
  for (const itemId of itemIds) {
    const row = rows.get(itemId) ?? { itemId, cells: {} };
    rows.set(itemId, {
      itemId,
      cells: Object.fromEntries(
        sizes.map(({ id, name }) => {
          const cell = cellOf(row, id);
          return [
            id,
            isMissing(cell)
              ? toCell(from.get(sameName(name)) ?? null, itemId, items)
              : cell,
          ];
        }),
      ),
    });
  }
  return {
    draft: [...rows.values()],
    copied: itemIds.length,
    unmatchedSizes: sizes
      .filter(({ name }) => !from.get(sameName(name)))
      .map(({ name }) => name),
  };
}

/** Call only when no cell is wrong. */
export function toSizes(
  draft: DraftRow[],
  sizeIds: string[],
  items: RecipeItems,
): SaveRecipeInput['sizes'] {
  return sizeIds.map((sizeId) => ({
    sizeId,
    lines: draft.map((row): SaveRecipeLine => {
      const inventoryItemId = row.itemId;
      const cell = cellOf(row, sizeId);
      if (cell.notUsed) return { inventoryItemId, use: RecipeUse.NOT_USED };
      if (isMissing(cell)) {
        return { inventoryItemId, use: RecipeUse.AMOUNT_MISSING };
      }
      return {
        inventoryItemId,
        use: RecipeUse.AMOUNT,
        amount: typedAmount(cell.text)!,
        unit: items.get(inventoryItemId)!.unit!,
      };
    }),
  }));
}
