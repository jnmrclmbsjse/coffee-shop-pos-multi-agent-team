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
import { type ComponentProps, StrictMode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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
  shotParts: null,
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
  usesNoIngredients: false,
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

const section = (props: Partial<ComponentProps<typeof RecipeSection>> = {}) => (
  <MemoryRouter>
    <RecipeSection
      productId="latte"
      removedSizeIds={[]}
      newSize={false}
      productChanged={false}
      list={{ to: '/catalog/products?recipe=no-list', state: {} }}
      onChanged={() => {}}
      {...props}
    />
  </MemoryRouter>
);
async function show(
  loaded: ProductRecipe,
  props?: Parameters<typeof section>[0],
) {
  vi.mocked(getRecipe).mockResolvedValue(loaded);
  const user = userEvent.setup();
  const view = render(section(props));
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
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-28T04:00:00Z') });
  vi.mocked(listRecipeIngredients).mockResolvedValue(stock);
  vi.mocked(saveRecipe).mockResolvedValue({
    id: 'save-2',
    number: 2,
    startsOn: '2026-12-29',
  });
});

afterEach(() => vi.useRealTimers());

describe('RecipeSection', () => {
  describe('This product uses no ingredients', () => {
    const box = () =>
      screen.getByRole('checkbox', { name: 'This product uses no ingredients' });
    const button = (name: string) => screen.getByRole('button', { name });
    const noButton = (name: string) =>
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
    const marked = (changes: Partial<ProductRecipe> = {}) =>
      recipe([], [], { usesNoIngredients: true, ...changes });
    const tomorrow =
      'This starts tomorrow, 29 Dec 2026, because today was already opened. Tonight’s expected amounts may still be too high.';
    const today = 'This starts today, 28 Dec 2026. Days before that do not change.';

    it('is ticked and saved like a recipe, and stops new ingredients', async () => {
      const onChanged = vi.fn();
      const { user } = await show(recipe(null), { onChanged });
      expect(box()).toHaveAccessibleDescription(
        'For example, bread that you buy ready to sell. Selling it then does not change the expected amounts of ingredients.',
      );

      await user.click(box());
      expect(onChanged).toHaveBeenLastCalledWith(true);
      expect(screen.getByText('Not saved yet')).toBeVisible();
      noButton('Add ingredient');
      noButton('Copy from another product');
      expect(screen.queryByText('No recipe yet')).not.toBeInTheDocument();
      expect(
        screen.getByText(
          'To add ingredients later, untick this, press Add ingredient, then Save recipe.',
        ),
      ).toBeVisible();

      await user.click(saveButton());
      expect(sent()).toMatchObject({
        usesNoIngredients: true,
        sizes: [
          { sizeId: 'regular', lines: [] },
          { sizeId: 'large', lines: [] },
        ],
      });
      expect(
        await screen.findByText('Saved. This product uses no ingredients.'),
      ).toBeVisible();
      expect(onChanged).toHaveBeenLastCalledWith(false);
      expect(box()).toBeChecked();
    });

    it.each([
      ['2026-12-28', today],
      ['2026-12-29', tomorrow],
      [
        '2026-12-30',
        'This starts on 30 Dec 2026. Days before that do not change.',
      ],
    ])('says what happens tonight, with a start on %s', async (startsOn, words) => {
      vi.mocked(saveRecipe).mockResolvedValue({ id: 'save-1', number: 1, startsOn });
      const { user } = await show(recipe(null, null, { nextStartsOn: startsOn }));
      await user.click(box());
      expect(screen.getByText(words)).toBeVisible();

      await user.click(saveButton());
      expect(
        (await screen.findByText('Saved. This product uses no ingredients.'))
          .parentElement,
      ).toHaveTextContent(words);
    });

    it('says when a day was opened between the visit and the save', async () => {
      const { user } = await show(
        recipe(null, null, { nextStartsOn: '2026-12-28' }),
      );
      await user.click(box());
      expect(screen.getByText(today)).toBeVisible();
      await user.click(saveButton());
      expect(await screen.findByText(tomorrow)).toBeVisible();

      await user.click(box());
      expect(
        screen.getByText(
          'Changes will be used from tomorrow, 29 Dec 2026. Days before that do not change.',
        ),
      ).toBeVisible();
    });

    it.each([
      ['2026-12-29', tomorrow],
      ['2026-12-28', today],
      ['2026-12-27', null],
    ])('says it for a saved start on %s, but not for a past one', async (startsOn, words) => {
      await show(marked({ startsOn }));
      if (words) expect(screen.getByText(words)).toBeVisible();
      else expect(screen.queryByText(/^This starts/)).not.toBeInTheDocument();
    });

    it('is not a change when it is ticked and unticked again', async () => {
      const onChanged = vi.fn();
      const { user } = await show(marked(), { onChanged });
      expect(box()).toBeChecked();
      expect(saveButton()).toBeDisabled();

      await user.click(box());
      expect(onChanged).toHaveBeenLastCalledWith(true);
      expect(button('Add ingredient')).toBeEnabled();
      await user.click(box());
      expect(onChanged).toHaveBeenLastCalledWith(false);
    });

    it('asks to remove the ingredients first', async () => {
      const { user } = await show(recipe([ml('milk', 150)]));
      expect(box()).toBeDisabled();
      expect(box()).toHaveAccessibleDescription(
        'Only for a product without ingredients. Remove the ingredients below first.',
      );

      await user.click(button('Remove Full cream milk'));
      expect(box()).toBeEnabled();
      await user.click(box());
      // An undo would bring an ingredient back.
      noButton('Undo');
      await user.click(saveButton());
      expect(sent()).toMatchObject({ basedOnNumber: 1, usesNoIngredients: true });
    });

    it('needs no amounts for a new size, and no save of the recipe', async () => {
      await show(marked(), { newSize: true });
      expect(screen.queryByText(/for the new size/)).not.toBeInTheDocument();
    });

    it('stays ticked when the sizes changed on another screen', async () => {
      vi.mocked(saveRecipe).mockRejectedValueOnce(refusal('SIZES_CHANGED'));
      const { user } = await show(recipe(null));
      await user.click(box());
      await user.click(saveButton());

      expect(
        await screen.findByText('Not saved. The sizes of this product changed.'),
      ).toBeVisible();
      expect(screen.getByText('Save again.')).toBeVisible();
      expect(box()).toBeChecked();
    });

    describe('when a size with an old ingredient was switched on elsewhere', () => {
      const conflict = async () => {
        vi.mocked(saveRecipe).mockRejectedValueOnce(refusal('SIZES_CHANGED'));
        const before = recipe([], [], { number: 2 });
        const { user } = await show({ ...before, sizes: [before.sizes[0]!] });
        await user.click(box());
        vi.mocked(getRecipe).mockResolvedValue(
          recipe([], [ml('milk', 200)], { number: 2 }),
        );
        await user.click(saveButton());
        expect(
          await screen.findByText(
            'A size that was switched on has ingredients: Full cream milk. Remove them and save again, or untick “This product uses no ingredients”.',
          ),
        ).toBeVisible();
        expect(screen.queryByText('Save again.')).not.toBeInTheDocument();
        return user;
      };

      it('shows the ingredient, and saves the mark after it is removed', async () => {
        const user = await conflict();
        expect(box()).toBeChecked();
        expect(box()).toHaveAccessibleDescription(
          'Remove the ingredients below, or untick this.',
        );
        expect(amount('Full cream milk', 'Large')).toHaveValue('200');

        // Never sent together with ingredients.
        await user.click(saveButton());
        expect(saveRecipe).toHaveBeenCalledOnce();
        expect(button('Remove Full cream milk')).toHaveFocus();

        await user.click(button('Remove Full cream milk'));
        await user.click(saveButton());
        expect(sent(1)).toMatchObject({
          usesNoIngredients: true,
          sizes: [
            { sizeId: 'regular', lines: [] },
            { sizeId: 'large', lines: [] },
          ],
        });
      });

      it('can be unticked, and then keeps the recipe', async () => {
        const user = await conflict();
        await user.click(box());

        expect(box()).not.toBeChecked();
        expect(amount('Full cream milk', 'Large')).toHaveValue('200');
        expect(button('Add ingredient')).toBeEnabled();
      });
    });
  });

  it('starts a recipe: tick ingredients, enter one amount, save the rest as missing', async () => {
    const { user } = await show(recipe(null));
    expect(screen.getByText('No recipe yet')).toBeVisible();
    expect(
      screen.getByText(
        'When this product is sold, the expected amounts of all ingredients may be too high. Press Add ingredient and tick what this product uses. You can enter the amounts later.',
      ),
    ).toBeVisible();
    expect(saveButton()).toBeDisabled();

    await user.click(screen.getByRole('button', { name: 'Add ingredient' }));
    const window = screen.getByRole('dialog', { name: 'Add ingredients' });
    await user.click(within(window).getByRole('checkbox', { name: /Full cream milk/ }));
    await user.click(within(window).getByRole('checkbox', { name: /Boba straw/ }));
    await user.click(within(window).getByRole('button', { name: 'Add 2' }));

    await user.type(amount('Full cream milk', 'Regular'), '150');
    await user.click(notUsed('Boba straw', 'Large'));
    expect(
      screen.getByText(
        '2 amounts are missing. You can save now and enter them later. Until then, staff get no suggestion for those ingredients on days this product is sold.',
      ),
    ).toBeVisible();
    expect(
      screen.getByText(
        'Tick Not used when a size does not have that ingredient. It then counts as zero.',
      ),
    ).toBeVisible();
    await user.click(saveButton());

    expect(await screen.findByText('Recipe saved')).toBeVisible();
    expect(sent()).toEqual({
      clientGeneratedId: expect.any(String),
      basedOnNumber: 0,
      usesNoIngredients: false,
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
      screen.getByText(
        'Changes will be used from tomorrow, 29 Dec 2026. Days before that do not change.',
      ),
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
    expect(field).toHaveAccessibleDescription('Enter a number from 0.1 to 1,000,000, with one decimal at most.');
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

  it('tells the page whether the recipe has changes', async () => {
    const onChanged = vi.fn();
    const { user } = await show(recipe([ml('milk', 150)]), { onChanged });
    expect(onChanged).toHaveBeenLastCalledWith(false);

    await user.type(amount('Full cream milk', 'Regular'), '0');
    expect(screen.getByText('Not saved yet')).toBeVisible();
    expect(onChanged).toHaveBeenLastCalledWith(true);

    await user.click(saveButton());
    await screen.findByText('Recipe saved');
    expect(onChanged).toHaveBeenLastCalledWith(false);
  });

  it('says from when a recipe is used, and links back to the same list', async () => {
    const { user } = await show(recipe(null));
    expect(
      screen.getByText(
        'This recipe will be used from tomorrow, 29 Dec 2026. Days before that do not change.',
      ),
    ).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Add ingredient' }));
    await user.click(screen.getByRole('checkbox', { name: /Full cream milk/ }));
    await user.click(screen.getByRole('button', { name: 'Add 1' }));
    await user.click(saveButton());

    const message = (await screen.findByText('Recipe saved')).closest('div')!;
    expect(message).toHaveTextContent(
      'It will be used from tomorrow, 29 Dec 2026. Days before that do not change.',
    );
    expect(message).not.toHaveTextContent('Save product');
    expect(screen.getByRole('link', { name: 'Back to the list' })).toHaveAttribute(
      'href',
      '/catalog/products?recipe=no-list',
    );
  });

  it('moves from Save recipe to the link, so Enter goes to the next drink', async () => {
    const { user } = await show(recipe([ml('milk', 150)], [ml('milk', 200)]));
    await user.type(amount('Full cream milk', 'Large'), '0{Enter}{Enter}');

    await screen.findByText('Recipe saved');
    expect(screen.getByRole('link', { name: 'Back to the list' })).toHaveFocus();
  });

  it('leaves the focus where the owner went during the save', async () => {
    let answer: () => void = () => {};
    vi.mocked(saveRecipe).mockReturnValue(
      new Promise((resolve) => {
        answer = () => resolve({ id: 'save-2', number: 2, startsOn: '2026-12-29' });
      }),
    );
    const { user } = await show(recipe([ml('milk', 150)]));
    const field = amount('Full cream milk', 'Regular');
    await user.type(field, '0');
    await user.click(saveButton());
    await user.click(field);
    answer();

    await screen.findByText('Recipe saved');
    expect(field).toHaveFocus();
  });

  it('says today by the clock of the shop', async () => {
    // 00:30 on 29 December in the shop.
    vi.setSystemTime('2026-12-28T16:30:00Z');
    await show(recipe(null));

    expect(
      screen.getByText(
        'This recipe will be used from today, 29 Dec 2026. Days before that do not change.',
      ),
    ).toBeVisible();
  });

  it.each([
    ['2026-12-30', false],
    ['2026-12-31', true],
  ])('with a start on %s, warns: %s', async (nextStartsOn, warns) => {
    await show(recipe([ml('milk', 150)], undefined, { nextStartsOn }));

    const warning = screen.queryByText(/A business day was probably opened/);
    if (!warns) {
      expect(warning).not.toBeInTheDocument();
      return;
    }
    expect(warning).toHaveTextContent(
      'Changes will be used only from 31 Dec 2026. A business day was probably opened with a wrong date: the newest one is 30 Dec 2026. Check your business days before you save.',
    );
  });

  it('says after a save that the product above is not saved', async () => {
    const { user } = await show(recipe([ml('milk', 150)]), {
      productChanged: true,
    });
    await user.type(amount('Full cream milk', 'Regular'), '0');
    await user.click(saveButton());

    expect(
      await screen.findByText(
        'Your changes to the product above are not saved yet. Press Save product.',
      ),
    ).toBeVisible();
  });

  it('goes to the next amount with Enter, and from the last one to Save recipe', async () => {
    const { user } = await show(
      recipe(
        [ml('condensed', 35), ml('milk', 150)],
        [
          { inventoryItemId: 'condensed', use: RecipeUse.NOT_USED },
          ml('milk', 200),
        ],
      ),
    );
    await user.clear(amount('Condensed milk', 'Regular'));

    await user.keyboard('40{Enter}');
    expect(amount('Full cream milk', 'Regular')).toHaveFocus();
    await user.keyboard('160{Enter}');
    expect(amount('Full cream milk', 'Large')).toHaveFocus();
    await user.keyboard('{Enter}');

    expect(saveButton()).toHaveFocus();
    expect(amount('Condensed milk', 'Regular')).toHaveValue('40');
    expect(amount('Full cream milk', 'Regular')).toHaveValue('160');
    expect(saveRecipe).not.toHaveBeenCalled();
  });

  it('adds several ingredients by searching, and Enter does not close the window', async () => {
    const { user } = await show(recipe(null));
    await user.click(screen.getByRole('button', { name: 'Add ingredient' }));
    const search = screen.getByRole('searchbox', { name: 'Search stock items' });

    await user.type(search, 'full');
    await user.click(screen.getByRole('checkbox', { name: /Full cream milk/ }));
    expect(search).toHaveValue('');
    expect(search).toHaveFocus();
    await user.keyboard('boba{Enter}');

    expect(screen.getByRole('dialog')).toBeVisible();
    expect(search).toHaveValue('boba');
    expect(screen.getByRole('button', { name: 'Add 1' })).toBeVisible();
  });

  it('leaves the focus on the tick when nothing was searched', async () => {
    const { user } = await show(recipe(null));
    await user.click(screen.getByRole('button', { name: 'Add ingredient' }));
    const milk = screen.getByRole('checkbox', { name: /Full cream milk/ });

    await user.click(milk);

    // On a phone, the search would open the keyboard after each tick.
    expect(milk).toHaveFocus();
  });

  it('names an item that lost its size, and moves to its link', async () => {
    vi.mocked(listRecipeIngredients).mockResolvedValue([
      ingredient('milk', 'Full cream milk'),
      ingredient('oat', 'Oat milk', { missingSizes: ['FULL_SIZE'] }),
    ]);
    const { user } = await show(recipe([ml('milk', 150), ml('oat', 20)]));
    await user.type(amount('Full cream milk', 'Regular'), '0');
    await user.click(saveButton());

    expect(screen.getByRole('alert')).toHaveTextContent(
      'Not saved. Enter the size of Oat milk first, or remove it.',
    );
    await waitFor(() =>
      expect(
        screen.getByRole('link', { name: /Enter its size first: Oat milk/ }),
      ).toHaveFocus(),
    );
    expect(saveRecipe).not.toHaveBeenCalled();
  });

  it('says the same when the server finds it first', async () => {
    const { user } = await show(recipe([ml('milk', 150)]));
    vi.mocked(saveRecipe).mockRejectedValueOnce(refusal('SIZE_MISSING'));
    vi.mocked(listRecipeIngredients).mockResolvedValue([
      ingredient('milk', 'Full cream milk', { missingSizes: ['FULL_SIZE'] }),
    ]);
    await user.type(amount('Full cream milk', 'Regular'), '0');
    await user.click(saveButton());

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Not saved. Enter the size of Full cream milk first, or remove it.',
    );
    await waitFor(() =>
      expect(
        screen.getByRole('link', { name: /Enter its size first/ }),
      ).toHaveFocus(),
    );
  });

  it('asks to remove an item that is a cup or lid now', async () => {
    const { user } = await show(recipe([ml('cup', 1), ml('milk', 150)]));
    await user.type(amount('Full cream milk', 'Regular'), '0');
    await user.click(saveButton());

    expect(screen.getByRole('alert')).toHaveTextContent(
      'Not saved. Cup is a cup or lid now. Remove it.',
    );
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Remove Cup' })).toHaveFocus(),
    );
  });

  it('explains why a new size has no column yet', async () => {
    const { user } = await show(recipe([ml('milk', 150)]), { newSize: true });

    expect(
      screen.getByText(
        'Save the product first, then enter the amounts for the new size.',
      ),
    ).toBeVisible();

    // Saving the product first would lose the recipe changes.
    await user.type(amount('Full cream milk', 'Regular'), '0');

    expect(
      screen.getByText(
        'Save the recipe, then save the product. After that you can enter the amounts for the new size.',
      ),
    ).toBeVisible();
    expect(screen.queryByText(/Save the product first/)).not.toBeInTheDocument();
  });

  it('never sends an amount in the new unit after the unit changed in another tab', async () => {
    const { user } = await show(recipe([ml('condensed', 35), ml('milk', 150)]));
    vi.mocked(listRecipeIngredients).mockResolvedValue([
      ingredient('milk', 'Full cream milk'),
      ingredient('condensed', 'Condensed milk', { unit: StockBaseUnit.G }),
    ]);
    act(() => void window.dispatchEvent(new Event('focus')));

    await waitFor(() =>
      expect(
        amount('Condensed milk', 'Regular', 'g'),
      ).toHaveAccessibleDescription('It was 35 ml. Enter it in g.'),
    );
    // The owner changed nothing.
    expect(saveButton()).toBeDisabled();
    await user.type(amount('Condensed milk', 'Regular', 'g'), '40');
    await user.click(saveButton());
    await screen.findByText('Recipe saved');

    expect(sent().sizes.map(({ lines }) => lines[0])).toEqual([
      { inventoryItemId: 'condensed', use: 'AMOUNT', amount: 40, unit: 'G' },
      { inventoryItemId: 'condensed', use: 'AMOUNT_MISSING' },
    ]);
  });

  it('gives an amount back when a wrong unit is set right again', async () => {
    const stockIn = (unit: StockBaseUnit) =>
      vi.mocked(listRecipeIngredients).mockResolvedValue([
        ingredient('milk', 'Full cream milk'),
        ingredient('condensed', 'Condensed milk', { unit }),
      ]);
    const comeBack = () => window.dispatchEvent(new Event('focus'));
    const { user } = await show(recipe([ml('condensed', 35), ml('milk', 150)]));

    stockIn(StockBaseUnit.G);
    act(() => void comeBack());
    await screen.findByRole('textbox', { name: 'Condensed milk, Regular (g)' });
    stockIn(StockBaseUnit.ML);
    act(() => void comeBack());

    await waitFor(() => expect(amount('Condensed milk', 'Regular')).toHaveValue('35'));
    expect(saveButton()).toBeDisabled();

    await user.click(screen.getByRole('button', { name: 'Remove Condensed milk' }));
    stockIn(StockBaseUnit.G);
    act(() => void comeBack());
    await waitFor(() => expect(listRecipeIngredients).toHaveBeenCalledTimes(4));
    await user.click(screen.getByRole('button', { name: 'Undo' }));

    expect(amount('Condensed milk', 'Regular', 'g')).toHaveAccessibleDescription(
      'It was 35 ml. Enter it in g.',
    );
    stockIn(StockBaseUnit.ML);
    act(() => void comeBack());
    await waitFor(() => expect(amount('Condensed milk', 'Regular')).toHaveValue('35'));
    expect(saveButton()).toBeDisabled();
  });

  it('does not show an amount as saved when it was saved as missing', async () => {
    const stockIn = (unit: StockBaseUnit) =>
      vi.mocked(listRecipeIngredients).mockResolvedValue([
        ingredient('condensed', 'Condensed milk', { unit }),
        ingredient('milk', 'Full cream milk'),
      ]);
    stockIn(StockBaseUnit.G);
    const { user } = await show(recipe([ml('condensed', 35), ml('milk', 150)]));
    await user.type(amount('Full cream milk', 'Regular'), '0');
    await user.click(saveButton());
    await screen.findByText('Recipe saved');
    expect(sent().sizes[0]!.lines[0]).toMatchObject({ use: 'AMOUNT_MISSING' });

    stockIn(StockBaseUnit.ML);
    act(() => void window.dispatchEvent(new Event('focus')));

    await waitFor(() => expect(amount('Condensed milk', 'Regular')).toHaveValue('35'));
    expect(screen.getByText('Not saved yet')).toBeVisible();
    expect(saveButton()).toBeEnabled();
  });

  it('shows the saved amounts of a size that was switched on elsewhere', async () => {
    const both = recipe([ml('milk', 150)], [ml('milk', 220)]);
    vi.mocked(saveRecipe).mockRejectedValueOnce(refusal('SIZES_CHANGED'));
    const { user } = await show({ ...both, sizes: [both.sizes[0]!] });
    const field = amount('Full cream milk', 'Regular');
    await user.type(field, '0');
    vi.mocked(getRecipe).mockResolvedValue(both);
    await user.click(saveButton());
    await screen.findByText(/The sizes of this product changed/);

    expect(amount('Full cream milk', 'Large')).toHaveValue('220');
    expect(field).toHaveValue('1500');
    await user.type(field, '{Backspace}');
    expect(saveButton()).toBeDisabled();
  });

  it('is still not saved after a lost answer when the old amount is typed back', async () => {
    const onChanged = vi.fn();
    vi.mocked(saveRecipe).mockRejectedValueOnce(new TypeError('Failed to fetch'));
    const { user } = await show(recipe([ml('milk', 150)]), { onChanged });
    const field = amount('Full cream milk', 'Regular');
    await user.type(field, '0');
    await user.click(saveButton());
    await screen.findByText('We could not confirm the save');

    await user.type(field, '{Backspace}');

    expect(field).toHaveValue('150');
    expect(onChanged).toHaveBeenLastCalledWith(true);
    expect(screen.getByText('Not saved yet')).toBeVisible();
    await user.click(saveButton());
    await screen.findByText('Recipe saved');
    expect(onChanged).toHaveBeenLastCalledWith(false);
  });

  it('builds on its own save when a second answer is lost too', async () => {
    const { user } = await show(recipe([ml('milk', 150)]));
    vi.mocked(saveRecipe)
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockRejectedValueOnce(
        refusal('ALREADY_SAVED_DIFFERENTLY', 'Saved before', 'save-2'),
      )
      .mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await user.type(amount('Full cream milk', 'Regular'), '0');
    await user.click(saveButton());
    await screen.findByText('We could not confirm the save');
    vi.mocked(getRecipe).mockResolvedValue(
      recipe([ml('milk', 1500)], [ml('milk', 150)], {
        number: 2,
        saveId: 'save-2',
      }),
    );
    await user.type(amount('Full cream milk', 'Large'), '0');
    await user.click(saveButton());
    await screen.findByText('We could not confirm the save');
    await user.click(saveButton());
    await screen.findByText('Recipe saved');

    expect(
      vi.mocked(saveRecipe).mock.calls.map(([, input]) => input.basedOnNumber),
    ).toEqual([1, 1, 2, 2]);
    expect(sent(3)).toEqual(sent(2));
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
    await user.click(screen.getByRole('button', { name: 'Discard my entries and load the newest' }));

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
    await user.click(saveButton());
    await screen.findByText('Recipe saved');
    expect(sent(1).sizes.map(({ sizeId }) => sizeId)).toEqual([
      'regular',
      'large',
      'small',
    ]);
  });

  it('leaves out a size that the page just removed', async () => {
    await show(recipe([ml('milk', 150)]), { removedSizeIds: ['large'] });

    expect(screen.queryByText('Large')).not.toBeInTheDocument();
    // With one size, "not used" would only say what Remove says.
    expect(
      screen.queryByRole('checkbox', { name: /^Not used/ }),
    ).not.toBeInTheDocument();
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

  it('keeps what the owner typed when an older load answers late', async () => {
    const answers: ((loaded: ProductRecipe) => void)[] = [];
    vi.mocked(getRecipe).mockImplementation(
      () => new Promise((resolve) => answers.push(resolve)),
    );
    const user = userEvent.setup();
    // React loads twice here, as it does in development.
    render(<StrictMode>{section()}</StrictMode>);
    expect(answers).toHaveLength(2);
    await act(async () => answers[1]!(recipe([ml('milk', 150)])));
    await user.clear(amount('Full cream milk', 'Large'));
    await user.type(amount('Full cream milk', 'Large'), '210');
    await act(async () => answers[0]!(recipe([ml('milk', 150)])));

    expect(amount('Full cream milk', 'Large')).toHaveValue('210');
    expect(saveButton()).toBeEnabled();
  });

  it('copies from another product, and says that nothing is saved yet', async () => {
    vi.mocked(listRecipeTasks).mockResolvedValue(
      [
        ['latte', 'Spanish Latte', true],
        ['mocha', 'Mocha', true],
        ['tea', 'Iced Tea', false],
      ].map(([productId, productName, canCopy]) => ({
        productId: productId as string,
        productName: productName as string,
        canCopy: canCopy as boolean,
        usesNoIngredients: false,
        noList: false,
        amountMissing: false,
      })),
    );
    const { user } = await show(recipe(null));
    await user.click(screen.getByRole('button', { name: 'Copy from another product' }));
    const window = within(screen.getByRole('dialog'));
    await window.findByRole('option', { name: 'Mocha' });
    expect(window.getAllByRole('option').map((option) => option.textContent)).toEqual([
      'Choose a product',
      'Mocha',
    ]);

    vi.mocked(getRecipe).mockResolvedValue(
      recipe([ml('condensed', 35), ml('milk', 150)], null, {
        productId: 'mocha',
        productName: 'Mocha',
      }),
    );
    await user.selectOptions(window.getByLabelText('Product'), 'mocha');
    await user.click(window.getByRole('button', { name: 'Copy' }));

    expect(
      await screen.findByText('Copied 2 ingredients from Mocha. Not saved yet.'),
    ).toBeVisible();
    expect(screen.getByText(/Mocha has no recipe for Large/)).toBeVisible();
    // A tick would say that it is saved.
    expect(document.querySelector('.catalog-notice.success')).toBeNull();
    expect(amount('Condensed milk', 'Regular')).toHaveValue('35');
    expect(saveRecipe).not.toHaveBeenCalled();
    expect(saveButton()).toBeEnabled();
    await waitFor(() => expect(amount('Condensed milk', 'Large')).toHaveFocus());
  });

  it('goes to the first missing amount, also when a frame comes before the copied rows', async () => {
    vi.stubGlobal('requestAnimationFrame', (draw: FrameRequestCallback) => {
      draw(0);
      return 0;
    });
    try {
      vi.mocked(listRecipeTasks).mockResolvedValue([
        {
          productId: 'mocha',
          productName: 'Mocha',
          canCopy: true,
          usesNoIngredients: false,
          noList: false,
          amountMissing: false,
        },
      ]);
      const { user } = await show(recipe(null));
      await user.click(screen.getByRole('button', { name: 'Copy from another product' }));
      const window = within(screen.getByRole('dialog'));
      await window.findByRole('option', { name: 'Mocha' });
      vi.mocked(getRecipe).mockResolvedValue(
        recipe([ml('condensed', 35)], null, {
          productId: 'mocha',
          productName: 'Mocha',
        }),
      );
      await user.selectOptions(window.getByLabelText('Product'), 'mocha');
      await user.click(window.getByRole('button', { name: 'Copy' }));

      await screen.findByText('Copied 1 ingredient from Mocha. Not saved yet.');
      expect(amount('Condensed milk', 'Large')).toHaveFocus();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('goes to Save recipe after a copy that has every amount', async () => {
    vi.mocked(listRecipeTasks).mockResolvedValue([
      {
        productId: 'mocha',
        productName: 'Mocha',
        canCopy: true,
        usesNoIngredients: false,
        noList: false,
        amountMissing: false,
      },
    ]);
    const { user } = await show(recipe(null));
    await user.click(screen.getByRole('button', { name: 'Copy from another product' }));
    await screen.findByRole('option', { name: 'Mocha' });
    vi.mocked(getRecipe).mockResolvedValue(
      recipe([ml('milk', 200)], undefined, { productName: 'Mocha' }),
    );
    await user.selectOptions(screen.getByLabelText('Product'), 'mocha');
    await user.click(screen.getByRole('button', { name: 'Copy' }));

    await screen.findByText(/Copied 1 ingredient from Mocha/);
    await waitFor(() => expect(saveButton()).toHaveFocus());
  });

  it.each([
    ['milk', 'Nothing to copy. This product already has all of it.'],
    ['old', 'Nothing was copied. Old syrup is inactive, so it was left out.'],
  ])('says when nothing was copied (%s)', async (itemId, text) => {
    vi.mocked(listRecipeTasks).mockResolvedValue([
      {
        productId: 'mocha',
        productName: 'Mocha',
        canCopy: true,
        usesNoIngredients: false,
        noList: false,
        amountMissing: false,
      },
    ]);
    const { user } = await show(recipe([ml('milk', 150)]));
    await user.click(screen.getByRole('button', { name: 'Copy from another product' }));
    await screen.findByRole('option', { name: 'Mocha' });
    vi.mocked(getRecipe).mockResolvedValue(recipe([ml(itemId, 200)]));
    await user.selectOptions(screen.getByLabelText('Product'), 'mocha');
    await user.click(screen.getByRole('button', { name: 'Copy' }));

    await waitFor(() =>
      expect(document.querySelector('.recipe-copied')).toHaveTextContent(text),
    );
    expect(amount('Full cream milk', 'Regular')).toHaveValue('150');
    expect(saveButton()).toBeDisabled();
  });

  it('can be loaded again after a failure', async () => {
    vi.mocked(getRecipe).mockRejectedValueOnce(new TypeError('Failed to fetch'));
    const user = userEvent.setup();
    render(section());
    expect(await screen.findByRole('alert')).toHaveTextContent('could not be loaded');

    vi.mocked(getRecipe).mockResolvedValue(recipe([ml('milk', 150)]));
    await user.click(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByText('Full cream milk')).toBeVisible();
  });
});
