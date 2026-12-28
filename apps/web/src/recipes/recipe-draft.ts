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
  /** The unit of `text`. It can differ from the unit that the item has now. */
  unit?: StockBaseUnit | null;
  /** An amount in another unit. It comes back when that unit does. */
  was?: { text: string; unit: StockBaseUnit | null };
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
  // The server names every ingredient of a size, also one with no amount yet.
  // An empty list is no recipe.
  if (line ? line.use === RecipeUse.NOT_USED : lines.length > 0) {
    return { text: '', notUsed: true };
  }
  if (line?.use !== RecipeUse.AMOUNT) return EMPTY_CELL;
  return inUnit(
    {
      text: String(recipeAmount(line.amountParts)),
      notUsed: false,
      unit: line.unit,
    },
    items.get(itemId),
  );
}

/** 35 ml is not 35 g, so after a change of unit the amount is asked again. */
function inUnit(cell: DraftCell, item: RecipeIngredient | undefined): DraftCell {
  const text = cell.text.trim();
  if (!item?.unit || (text !== '' && cell.unit === item.unit)) return cell;
  const { notUsed, was } = cell;
  const other = text === '' ? undefined : { text, unit: cell.unit ?? null };
  if (was?.unit === item.unit) return { ...was, notUsed, was: other };
  return other ? { text: '', notUsed, was: other } : cell;
}

/** What the server has after a save. It keeps no amount in an old unit. */
export function savedDraft(draft: DraftRow[]): DraftRow[] {
  return draft.map(({ itemId, cells }) => ({
    itemId,
    cells: Object.fromEntries(
      Object.entries(cells).map(([sizeId, cell]) => [
        sizeId,
        { ...cell, was: undefined },
      ]),
    ),
  }));
}

/** Adds the saved amounts of sizes that were not on the screen before. */
export function addSizes(
  draft: DraftRow[],
  loaded: DraftRow[],
  sizeIds: string[],
  /** Ingredients that the owner removed. They do not come back. */
  removedIds: string[],
): DraftRow[] {
  const from = new Map(loaded.map((row) => [row.itemId, row]));
  const filled = draft.map((row) => {
    const other = from.get(row.itemId);
    if (!other) return row;
    const cells = sizeIds.map((id) => [id, cellOf(other, id)]);
    return { ...row, cells: { ...row.cells, ...Object.fromEntries(cells) } };
  });
  const added = loaded.filter(
    (row) =>
      !removedIds.includes(row.itemId) &&
      !draft.some(({ itemId }) => itemId === row.itemId) &&
      sizeIds.some((id) => !cellOf(row, id).notUsed),
  );
  return [...filled, ...added];
}

/** Call with the stock items each time they were loaded again. */
export function inUnitsOf(draft: DraftRow[], items: RecipeItems): DraftRow[] {
  return draft.map((row) => ({
    itemId: row.itemId,
    cells: Object.fromEntries(
      Object.entries(row.cells).map(([sizeId, cell]) => [
        sizeId,
        inUnit(cell, items.get(row.itemId)),
      ]),
    ),
  }));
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
  /** How many ingredients are new, or have a new amount. */
  copied: number;
  /** The names of the inactive items that were left out. */
  inactive: string[];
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
  const found = itemIdsOf(source.sizes, items).filter(
    (id) => items.has(id) && !items.get(id)!.isPackaging,
  );
  let copied = 0;
  for (const itemId of found.filter((id) => items.get(id)!.active)) {
    const row = rows.get(itemId);
    const cells = Object.fromEntries(
      sizes.map(({ id, name }) => {
        const cell = row && cellOf(row, id);
        if (cell && !isMissing(cell)) return [id, cell];
        const other = toCell(from.get(sameName(name)) ?? null, itemId, items);
        return [id, cell && isMissing(other) ? cell : other];
      }),
    );
    const isNew = sizes.some(({ id }) => !row || cells[id] !== cellOf(row, id));
    if (!isNew) continue;
    copied += 1;
    rows.set(itemId, { itemId, cells });
  }
  return {
    draft: [...rows.values()],
    copied,
    inactive: found
      .filter((id) => !items.get(id)!.active && !rows.has(id))
      .map((id) => items.get(id)!.name),
    unmatchedSizes: sizes
      .filter(({ name }) => !from.get(sameName(name)))
      .map(({ name }) => name),
  };
}

/** Call only when no cell is wrong. */
export function toSizes(
  draft: DraftRow[],
  sizeIds: string[],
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
        unit: cell.unit!,
      };
    }),
  }));
}
