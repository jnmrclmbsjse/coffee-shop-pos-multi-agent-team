import {
  type ProductRecipe,
  type RecipeIngredient,
  type RecipeLine,
  RecipeUse,
  type SaveRecipeInput,
  StockBaseUnit,
} from '@coffee-shop/shared';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { InventoryApiError } from '../inventory/api';
import {
  getRecipe,
  listRecipeIngredients,
  listRecipeTasks,
  saveRecipe,
} from './api';
import { RecipeSection } from './RecipeSection';

vi.mock('./api');

const ingredient = (
  id: string,
  name: string,
  changes: Partial<RecipeIngredient> = {},
): RecipeIngredient => ({
  id,
  name,
  active: true,
  unit: StockBaseUnit.ML,
  isPackaging: false,
  missingSizes: [],
  ...changes,
});
const stock = [
  ingredient('milk', 'Full cream milk'),
  ingredient('condensed', 'Condensed milk'),
  ingredient('straw', 'Boba straw', { unit: StockBaseUnit.PIECE }),
  ingredient('oat', 'Oat milk', { missingSizes: ['FULL_SIZE'] }),
  ingredient('cup', 'Cup', { isPackaging: true }),
  ingredient('old', 'Old syrup', { active: false }),
];

const ml = (inventoryItemId: string, amount: number): RecipeLine => ({
  inventoryItemId,
  use: RecipeUse.AMOUNT,
  amountParts: amount * 240,
  unit: StockBaseUnit.ML,
});
const recipe = (
  regular: RecipeLine[] | null,
  large: RecipeLine[] | null = regular,
  changes: Partial<ProductRecipe> = {},
): ProductRecipe => ({
  productId: 'latte',
  productName: 'Spanish Latte',
  number: regular === null ? 0 : 1,
  saveId: regular === null ? null : 'save-1',
  startsOn: regular === null ? null : '2026-12-27',
  nextStartsOn: '2026-12-29',
  sizes: [
    { id: 'regular', name: 'Regular', lines: regular },
    { id: 'large', name: 'Large', lines: large },
  ],
  ...changes,
});

const refusal = (reason: string, message = 'Refused', savedId?: string) =>
  new InventoryApiError(
    reason === 'RECIPE_CHANGED' ? 409 : 400,
    [message],
    undefined,
    reason,
    savedId,
  );

async function show(loaded: ProductRecipe, sizeIds?: string[]) {
  vi.mocked(getRecipe).mockResolvedValue(loaded);
  const user = userEvent.setup();
  const view = render(<RecipeSection productId="latte" sizeIds={sizeIds} />);
  await screen.findByRole('button', { name: 'Save recipe' });
  return { user, ...view };
}
const amount = (item: string, size: string, unit = 'ml') =>
  screen.getByRole('textbox', { name: `${item}, ${size} (${unit})` });
const notUsed = (item: string, size: string) =>
  screen.getByRole('checkbox', { name: `Not used: ${item}, ${size}` });
const saveButton = () => screen.getByRole('button', { name: 'Save recipe' });
const sent = (call = 0): SaveRecipeInput =>
  vi.mocked(saveRecipe).mock.calls[call]![1];

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(listRecipeIngredients).mockResolvedValue(stock);
  vi.mocked(saveRecipe).mockResolvedValue({
    id: 'save-2',
    number: 2,
    startsOn: '2026-12-29',
  });
});

describe('RecipeSection', () => {
  it('starts a recipe: tick ingredients, enter one amount, save the rest as missing', async () => {
    const { user } = await show(recipe(null));
    expect(screen.getByText('No recipe yet')).toBeVisible();
    expect(
      screen.getByText("Staff get no suggestion for this drink's ingredients."),
    ).toBeVisible();
    expect(saveButton()).toBeDisabled();

    await user.click(screen.getByRole('button', { name: 'Add ingredient' }));
    const window = screen.getByRole('dialog', { name: 'Add ingredients' });
    await user.click(within(window).getByRole('checkbox', { name: /Full cream milk/ }));
    await user.click(within(window).getByRole('checkbox', { name: /Boba straw/ }));
    await user.click(within(window).getByRole('button', { name: 'Add 2' }));

    await user.type(amount('Full cream milk', 'Regular'), '150');
    await user.click(notUsed('Boba straw', 'Large'));
    expect(screen.getByText(/2 amounts are missing/)).toBeVisible();
    await user.click(saveButton());

    expect(await screen.findByText('Recipe saved')).toBeVisible();
    expect(sent()).toEqual({
      clientGeneratedId: expect.any(String),
      basedOnNumber: 0,
      sizes: [
        {
          sizeId: 'regular',
          lines: [
            { inventoryItemId: 'milk', use: 'AMOUNT', amount: 150, unit: 'ML' },
            { inventoryItemId: 'straw', use: 'AMOUNT_MISSING' },
          ],
        },
        {
          sizeId: 'large',
          lines: [
            { inventoryItemId: 'milk', use: 'AMOUNT_MISSING' },
            { inventoryItemId: 'straw', use: 'NOT_USED' },
          ],
        },
      ],
    });
    expect(screen.getByText('Used from 29 Dec 2026')).toBeVisible();
    expect(saveButton()).toBeDisabled();
  });

  it('keeps the focus while the owner types 150', async () => {
    const { user } = await show(recipe([ml('milk', 35)]));
    const field = amount('Full cream milk', 'Regular');

    await user.clear(field);
    await user.type(field, '150', { skipClick: true });

    expect(field).toHaveFocus();
    expect(field).toHaveValue('150');
  });

  it('shows a saved recipe, its start and the start of the next one', async () => {
    await show(
      recipe(
        [ml('milk', 150)],
        [{ inventoryItemId: 'milk', use: RecipeUse.NOT_USED }],
      ),
    );

    expect(amount('Full cream milk', 'Regular')).toHaveValue('150');
    expect(amount('Full cream milk', 'Large')).toBeDisabled();
    expect(notUsed('Full cream milk', 'Large')).toBeChecked();
    expect(screen.getByText('Used from 27 Dec 2026')).toBeVisible();
    expect(
      screen.getByText(/A recipe saved now is used from 29 Dec 2026\. Earlier days keep the old recipe\./),
    ).toBeVisible();
  });

  it('offers no cup, lid or inactive item, and links an item without a size', async () => {
    const { user } = await show(recipe(null));
    await user.click(screen.getByRole('button', { name: 'Add ingredient' }));
    const window = within(screen.getByRole('dialog'));

    expect(window.queryByText('Cup')).not.toBeInTheDocument();
    expect(window.queryByText('Old syrup')).not.toBeInTheDocument();
    expect(window.queryByRole('checkbox', { name: /Oat milk/ })).not.toBeInTheDocument();
    expect(
      window.getByRole('link', { name: /Enter its size first: Oat milk/ }),
    ).toHaveAttribute('href', '/inventory/items/oat/edit');
  });

  it('lets the owner tick an item after its size was entered in the other tab', async () => {
    const { user } = await show(recipe(null));
    await user.click(screen.getByRole('button', { name: 'Add ingredient' }));
    vi.mocked(listRecipeIngredients).mockResolvedValue([
      ingredient('oat', 'Oat milk'),
    ]);

    act(() => void window.dispatchEvent(new Event('focus')));

    expect(await screen.findByRole('checkbox', { name: /Oat milk/ })).toBeEnabled();
  });

  it('marks a wrong amount, moves there and saves nothing', async () => {
    const { user } = await show(recipe([ml('milk', 150)]));
    const field = amount('Full cream milk', 'Large');
    await user.clear(field);
    await user.type(field, '2.55');
    await user.click(saveButton());

    expect(screen.getByRole('alert')).toHaveTextContent('Correct the marked amounts');
    expect(field).toBeInvalid();
    expect(field).toHaveAccessibleDescription(/above zero, with one decimal/);
    await waitFor(() => expect(field).toHaveFocus());
    expect(saveRecipe).not.toHaveBeenCalled();
  });

  it('puts a removed ingredient back with its amounts', async () => {
    const { user } = await show(recipe([ml('condensed', 35), ml('milk', 150)]));

    await user.click(screen.getByRole('button', { name: 'Remove Condensed milk' }));
    expect(screen.getByRole('button', { name: 'Undo' })).toHaveFocus();
    await user.click(screen.getByRole('button', { name: 'Undo' }));

    expect(amount('Condensed milk', 'Regular')).toHaveValue('35');
    expect(saveButton()).toBeDisabled();
  });

  it('asks before the owner leaves with changes, and not after a save', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const { user } = await show(recipe([ml('milk', 150)]));
    const link = document.createElement('a');
    link.href = '/catalog/products';
    link.addEventListener('click', (event) => event.preventDefault());
    document.body.append(link);

    await user.type(amount('Full cream milk', 'Regular'), '0');
    expect(screen.getByText('Not saved yet')).toBeVisible();
    await user.click(link);
    expect(confirm).toHaveBeenCalledWith(expect.stringMatching(/not saved/));

    confirm.mockClear();
    await user.click(saveButton());
    await screen.findByText('Recipe saved');
    await user.click(link);
    expect(confirm).not.toHaveBeenCalled();
    link.remove();
    confirm.mockRestore();
  });

  it('keeps everything after a lost answer, and sends the same id again', async () => {
    vi.mocked(saveRecipe).mockRejectedValueOnce(new TypeError('Failed to fetch'));
    const { user } = await show(recipe([ml('milk', 150)]));
    await user.type(amount('Full cream milk', 'Regular'), '0');
    await user.click(saveButton());

    expect(await screen.findByText('We could not confirm the save')).toBeVisible();
    expect(amount('Full cream milk', 'Regular')).toHaveValue('1500');
    await user.click(saveButton());

    expect(await screen.findByText('Recipe saved')).toBeVisible();
    expect(sent(1)).toEqual(sent(0));
  });

  it('saves newer changes on top of an earlier try that did arrive', async () => {
    const { user } = await show(recipe([ml('milk', 150)]));
    vi.mocked(saveRecipe)
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockRejectedValueOnce(
        refusal('ALREADY_SAVED_DIFFERENTLY', 'Saved before', 'save-2'),
      );
    const field = amount('Full cream milk', 'Regular');
    await user.type(field, '0');
    await user.click(saveButton());
    await screen.findByText('We could not confirm the save');
    vi.mocked(getRecipe).mockResolvedValue(
      recipe([ml('milk', 1500)], undefined, { number: 2, saveId: 'save-2' }),
    );
    await user.type(field, '0');
    await user.click(saveButton());

    expect(await screen.findByText('Recipe saved')).toBeVisible();
    expect(sent(2)).toMatchObject({ basedOnNumber: 2 });
    expect(sent(2).sizes).toEqual(sent(1).sizes);
    expect(sent(2).clientGeneratedId).not.toBe(sent(0).clientGeneratedId);
  });

  it('keeps the entries when another owner saved first, until the owner loads the newest', async () => {
    vi.mocked(saveRecipe).mockRejectedValueOnce(refusal('RECIPE_CHANGED'));
    const { user } = await show(recipe([ml('milk', 150)]));
    await user.type(amount('Full cream milk', 'Regular'), '0');
    await user.click(saveButton());

    expect(
      await screen.findByText(/This recipe was changed on another screen/),
    ).toBeVisible();
    expect(amount('Full cream milk', 'Regular')).toHaveValue('1500');
    vi.mocked(getRecipe).mockResolvedValue(
      recipe([ml('milk', 180)], undefined, { number: 2 }),
    );
    await user.click(screen.getByRole('button', { name: 'Load the newest recipe' }));

    await waitFor(() =>
      expect(amount('Full cream milk', 'Regular')).toHaveValue('180'),
    );
  });

  it('says why the server refused', async () => {
    vi.mocked(saveRecipe).mockRejectedValueOnce(
      refusal('SIZE_MISSING', 'Full cream milk has no size yet. Enter its size first.'),
    );
    const { user } = await show(recipe([ml('milk', 150)]));
    await user.type(amount('Full cream milk', 'Regular'), '0');
    await user.click(saveButton());

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Recipe not savedFull cream milk has no size yet. Enter its size first.',
    );
  });

  it('shows a size that was added on another screen, and keeps the entries', async () => {
    vi.mocked(saveRecipe).mockRejectedValueOnce(refusal('SIZES_CHANGED'));
    const { user } = await show(recipe([ml('milk', 150)]));
    await user.type(amount('Full cream milk', 'Regular'), '0');
    const now = recipe([ml('milk', 150)]);
    vi.mocked(getRecipe).mockResolvedValue({
      ...now,
      sizes: [...now.sizes, { id: 'small', name: 'Small', lines: null }],
    });
    await user.click(saveButton());

    expect(await screen.findByText(/The sizes of this product changed/)).toBeVisible();
    expect(amount('Full cream milk', 'Small')).toHaveValue('');
    expect(amount('Full cream milk', 'Regular')).toHaveValue('1500');
  });

  it('leaves out a size that the page just removed', async () => {
    await show(recipe([ml('milk', 150)]), ['regular']);

    expect(screen.queryByText('Large')).not.toBeInTheDocument();
    // With one size, "not used" would only say what Remove says.
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
  });

  it('asks for the amount again after the unit changed', async () => {
    vi.mocked(listRecipeIngredients).mockResolvedValue([
      ingredient('milk', 'Full cream milk', { unit: StockBaseUnit.G }),
    ]);
    await show(recipe([ml('milk', 35)]));

    expect(amount('Full cream milk', 'Regular', 'g')).toHaveAccessibleDescription(
      'It was 35 ml. Enter it in g.',
    );
  });

  it('copies from another drink, and says that nothing is saved yet', async () => {
    vi.mocked(listRecipeTasks).mockResolvedValue(
      [
        ['latte', 'Spanish Latte', true],
        ['mocha', 'Mocha', true],
        ['tea', 'Iced Tea', false],
      ].map(([productId, productName, canCopy]) => ({
        productId: productId as string,
        productName: productName as string,
        canCopy: canCopy as boolean,
        noList: false,
        amountMissing: false,
      })),
    );
    const { user } = await show(recipe(null));
    await user.click(screen.getByRole('button', { name: 'Copy from another drink' }));
    const window = within(screen.getByRole('dialog'));
    await window.findByRole('option', { name: 'Mocha' });
    expect(window.getAllByRole('option').map((option) => option.textContent)).toEqual([
      'Choose a drink',
      'Mocha',
    ]);

    vi.mocked(getRecipe).mockResolvedValue(
      recipe([ml('condensed', 35), ml('milk', 150)], null, {
        productId: 'mocha',
        productName: 'Mocha',
      }),
    );
    await user.selectOptions(window.getByLabelText('Drink'), 'mocha');
    await user.click(window.getByRole('button', { name: 'Copy' }));

    expect(
      await screen.findByText('Copied 2 ingredients from Mocha. Not saved yet.'),
    ).toBeVisible();
    expect(screen.getByText(/Mocha has no recipe for Large/)).toBeVisible();
    expect(amount('Condensed milk', 'Regular')).toHaveValue('35');
    expect(saveRecipe).not.toHaveBeenCalled();
    expect(saveButton()).toBeEnabled();
  });

  it('can be loaded again after a failure', async () => {
    vi.mocked(getRecipe).mockRejectedValueOnce(new TypeError('Failed to fetch'));
    const user = userEvent.setup();
    render(<RecipeSection productId="latte" />);
    expect(await screen.findByRole('alert')).toHaveTextContent('could not be loaded');

    vi.mocked(getRecipe).mockResolvedValue(recipe([ml('milk', 150)]));
    await user.click(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByText('Full cream milk')).toBeVisible();
  });
});
