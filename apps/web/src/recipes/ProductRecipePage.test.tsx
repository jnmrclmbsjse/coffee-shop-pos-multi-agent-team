import {
  type InventoryItemOption,
  type Product,
  type ProductRecipe,
  type RecipeLine,
  type RecipeTask,
  RecipeUse,
  StockBaseUnit,
} from '@coffee-shop/shared';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as catalog from '../catalog/api';
import { ProductEditorPage } from '../catalog/ProductEditorPage';
import { ProductsPage } from '../catalog/ProductsPage';
import { InventoryApiError } from '../inventory/api';
import * as recipes from './api';

vi.mock('./api');
vi.mock('../catalog/api', async (original) => ({
  ...(await original<typeof catalog>()),
  getProduct: vi.fn(),
  listCategories: vi.fn(),
  listInventoryItems: vi.fn(),
  listProducts: vi.fn(),
  removeSize: vi.fn(),
  reorderSizes: vi.fn(),
  updateProduct: vi.fn(),
}));

const category = {
  id: 'coffee',
  name: 'Coffee',
  sortWeight: 10,
  active: true,
  freeUpsizeEligible: true,
  productCount: 1,
};
const size = (id: string, name: string, sortWeight: number) => ({
  id,
  name,
  priceCents: 12000,
  sortWeight,
  active: true,
  cupInventoryItemId: null,
  lidInventoryItemId: null,
});
const product = (id: string, name: string) =>
  ({
    id,
    sku: id,
    name,
    categoryId: category.id,
    category,
    packagingServings: 1,
    active: true,
    available: true,
    variants: [size('regular', 'Regular', 10), size('large', 'Large', 20)],
  }) as unknown as Product;
const milk = (amount: number): RecipeLine[] => [
  {
    inventoryItemId: 'milk',
    use: RecipeUse.AMOUNT,
    amountParts: amount * 240,
    unit: StockBaseUnit.ML,
  },
];
const recipe: ProductRecipe = {
  productId: 'latte',
  productName: 'Spanish Latte',
  number: 1,
  saveId: 'save-1',
  startsOn: '2026-12-27',
  nextStartsOn: '2026-12-29',
  usesNoIngredients: false,
  sizes: [
    { id: 'regular', name: 'Regular', lines: milk(150) },
    { id: 'large', name: 'Large', lines: milk(200) },
  ],
};
const task = (productId: string, noList: boolean, amountMissing: boolean) =>
  ({
    productId,
    productName: productId,
    usesNoIngredients: false,
    noList,
    amountMissing,
    canCopy: !noList,
  }) satisfies RecipeTask;

const confirm = vi.fn<(message?: string) => boolean>();
const scrolled = vi.fn<(id: string) => void>();

function Address() {
  const { pathname, search, hash } = useLocation();
  return <output aria-label="Address">{pathname + search + hash}</output>;
}
const address = () => screen.getByLabelText('Address').textContent;

async function open(path: string) {
  const user = userEvent.setup();
  render(
    <MemoryRouter initialEntries={[path]}>
      <Address />
      <Routes>
        <Route path="/catalog/products" element={<ProductsPage />} />
        <Route path="/catalog/products/:id/edit" element={<ProductEditorPage />} />
      </Routes>
    </MemoryRouter>,
  );
  return user;
}
async function openEditor() {
  const user = await open('/catalog/products/latte/edit');
  await screen.findByRole('button', { name: 'Save recipe' });
  return user;
}
const regularMilk = () =>
  screen.getByRole('textbox', { name: 'Full cream milk, Regular (ml)' });
const price = () => screen.getAllByLabelText(/^Price/)[0]!;
const leave = () => screen.getByRole('link', { name: 'Cancel' });
const saveProduct = () =>
  screen.getAllByRole('button', { name: 'Save product' })[0]!;
async function removeLarge(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: 'Remove Large' }));
  await user.click(screen.getByRole('button', { name: 'Remove size' }));
}
const saveRecipe = () => screen.getByRole('button', { name: 'Save recipe' });

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-28T04:00:00Z') });
  vi.stubGlobal('confirm', confirm);
  confirm.mockReturnValue(false);
  Element.prototype.scrollIntoView = function (this: Element) {
    scrolled(this.id);
  };
  vi.mocked(catalog.listCategories).mockResolvedValue([category]);
  vi.mocked(catalog.listInventoryItems).mockResolvedValue(
    [] as InventoryItemOption[],
  );
  vi.mocked(catalog.getProduct).mockResolvedValue(
    product('latte', 'Spanish Latte'),
  );
  vi.mocked(catalog.listProducts).mockResolvedValue([
    product('latte', 'Spanish Latte'),
    product('matcha', 'Matcha'),
  ]);
  vi.mocked(catalog.updateProduct).mockResolvedValue(
    product('latte', 'Spanish Latte'),
  );
  vi.mocked(catalog.removeSize).mockResolvedValue(undefined);
  vi.mocked(catalog.reorderSizes).mockResolvedValue(undefined);
  vi.mocked(recipes.getRecipe).mockResolvedValue(recipe);
  vi.mocked(recipes.listRecipeIngredients).mockResolvedValue([
    {
      id: 'milk',
      name: 'Full cream milk',
      active: true,
      unit: StockBaseUnit.ML,
      isPackaging: false,
      missingSizes: [],
      shotParts: null,
    },
  ]);
  vi.mocked(recipes.saveRecipe).mockResolvedValue({
    id: 'save-2',
    number: 2,
    startsOn: '2026-12-29',
  });
  vi.mocked(recipes.listRecipeTasks).mockResolvedValue([
    task('latte', false, true),
    task('matcha', true, false),
  ]);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
});

it('says in the list which products use no ingredients', async () => {
  vi.mocked(recipes.listRecipeTasks).mockResolvedValue([
    task('latte', true, false),
    { ...task('matcha', false, false), usesNoIngredients: true },
  ]);
  const user = await open('/catalog/products');

  await user.click(
    await screen.findByRole('button', { name: 'No recipe 1' }),
  );
  expect(screen.queryByText('Matcha')).not.toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'No recipe 1' }));
  expect(screen.getByRole('row', { name: /Matcha/ })).toHaveTextContent(
    '2 sizes · Uses no ingredients',
  );
  expect(screen.getByRole('row', { name: /Spanish Latte/ })).not.toHaveTextContent(
    'Uses no ingredients',
  );
});

describe('leaving a product with its recipe', () => {
  it('asks when only "uses no ingredients" was ticked', async () => {
    vi.mocked(recipes.getRecipe).mockResolvedValue({
      ...recipe,
      number: 0,
      saveId: null,
      startsOn: null,
      sizes: recipe.sizes.map((one) => ({ ...one, lines: null })),
    });
    const user = await openEditor();
    await user.click(
      screen.getByRole('checkbox', { name: 'This product uses no ingredients' }),
    );
    await user.click(leave());

    expect(confirm).toHaveBeenCalledOnce();
    expect(address()).toBe('/catalog/products/latte/edit');
  });

  it('asks nothing when nothing changed', async () => {
    const user = await openEditor();
    await user.click(leave());

    expect(confirm).not.toHaveBeenCalled();
    expect(address()).toBe('/catalog/products');
  });

  it('still protects the price after the recipe was saved', async () => {
    const user = await openEditor();
    await user.clear(price());
    await user.type(price(), '135');
    await user.type(regularMilk(), '0');
    await user.click(leave());
    expect(confirm).toHaveBeenLastCalledWith(
      'The product and its recipe have changes that are not saved. Leave without saving them?',
    );

    await user.click(saveRecipe());
    expect(
      await screen.findByText(
        'Your changes to the product above are not saved yet. Press Save product.',
      ),
    ).toBeVisible();
    await user.click(leave());

    expect(confirm).toHaveBeenLastCalledWith(
      'The product has changes that are not saved. Leave without saving them?',
    );
    expect(price()).toHaveValue('135');
  });

  it('asks about the recipe alone', async () => {
    const user = await openEditor();
    await user.type(regularMilk(), '0');
    await user.click(leave());

    expect(confirm).toHaveBeenLastCalledWith(
      'The recipe has changes that are not saved. Leave without saving them?',
    );
    expect(regularMilk()).toHaveValue('1500');
  });

  it('asks nothing after a change was taken back', async () => {
    const user = await openEditor();
    await user.clear(price());
    await user.type(price(), '120');
    await user.click(leave());

    expect(confirm).not.toHaveBeenCalled();
  });

  it('does not count a size order or a removal that the server already has', async () => {
    const user = await openEditor();
    screen.getByRole('button', { name: /^Reorder Regular/ }).focus();
    await user.keyboard(' {ArrowDown} ');
    await waitFor(() => expect(catalog.reorderSizes).toHaveBeenCalled());
    await removeLarge(user);
    await waitFor(() =>
      expect(screen.queryByDisplayValue('Large')).not.toBeInTheDocument(),
    );
    await user.click(leave());

    expect(confirm).not.toHaveBeenCalled();
    expect(address()).toBe('/catalog/products');
  });

  it('asks its own question for Save product, and saves only after a yes', async () => {
    const user = await openEditor();
    await user.type(regularMilk(), '0');
    await user.click(saveProduct());

    const question = screen.getByRole('alertdialog', {
      name: 'Save the product without its recipe?',
    });
    expect(question).toHaveTextContent(
      'The recipe is not saved yet. If you save the product now, your recipe changes are lost.',
    );
    await user.click(within(question).getByRole('button', { name: 'Cancel' }));
    expect(catalog.updateProduct).not.toHaveBeenCalled();
    expect(regularMilk()).toHaveValue('1500');

    await user.click(saveProduct());
    await user.click(screen.getByRole('button', { name: 'Save product anyway' }));
    await waitFor(() => expect(address()).toBe('/catalog/products'));
    expect(catalog.updateProduct).toHaveBeenCalledTimes(1);
    expect(confirm).not.toHaveBeenCalled();
  });

  it('locks the recipe while the product is saved, because the save leaves the page', async () => {
    let refuse!: (error: Error) => void;
    vi.mocked(catalog.updateProduct).mockReturnValue(
      new Promise((_, reject) => (refuse = reject)),
    );
    const user = await openEditor();
    await user.click(saveProduct());
    await waitFor(() =>
      expect(regularMilk().closest('[inert]')).not.toBeNull(),
    );

    refuse(new Error('offline'));
    await waitFor(() => expect(regularMilk().closest('[inert]')).toBeNull());
  });

  it('saves the product without a question when the recipe has no changes', async () => {
    const user = await openEditor();
    await user.clear(price());
    await user.type(price(), '135');
    await user.click(saveProduct());

    await waitFor(() => expect(address()).toBe('/catalog/products'));
    expect(confirm).not.toHaveBeenCalled();
  });
});

describe('the sizes of the page and of the recipe', () => {
  it('explains a size that was just added above', async () => {
    const note = 'Save the product first, then enter the amounts for the new size.';
    const user = await openEditor();
    expect(screen.queryByText(note)).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Add size' }));

    expect(screen.getByText(note)).toBeVisible();
  });

  it('hides a size that this page removed, and shows one from another screen', async () => {
    const user = await openEditor();
    await removeLarge(user);
    await waitFor(() =>
      expect(
        screen.queryByRole('textbox', { name: 'Full cream milk, Large (ml)' }),
      ).not.toBeInTheDocument(),
    );
    vi.mocked(recipes.saveRecipe).mockRejectedValueOnce(
      new InventoryApiError(409, ['Changed'], undefined, 'SIZES_CHANGED'),
    );
    vi.mocked(recipes.getRecipe).mockResolvedValue({
      ...recipe,
      sizes: [recipe.sizes[0]!, { id: 'small', name: 'Small', lines: null }],
    });
    await user.type(regularMilk(), '0');
    await user.click(saveRecipe());

    await user.type(
      await screen.findByRole('textbox', { name: 'Full cream milk, Small (ml)' }),
      '90',
    );
    await user.click(saveRecipe());

    await screen.findByText('Recipe saved');
    expect(
      vi.mocked(recipes.saveRecipe).mock.calls[1]![1].sizes.map(
        ({ sizeId }) => sizeId,
      ),
    ).toEqual(['regular', 'small']);
  });
});

describe('working through the menu', () => {
  it('goes from the filter to the recipe, and back to the same filter', async () => {
    const user = await open('/catalog/products');
    await user.click(
      await screen.findByRole('button', { name: 'Amount missing 1' }),
    );
    expect(address()).toBe('/catalog/products?recipe=amount-missing');

    await user.click(screen.getByRole('link', { name: 'Edit' }));
    expect(address()).toBe(
      '/catalog/products/latte/edit?recipe=amount-missing#recipe',
    );
    await screen.findByRole('button', { name: 'Save recipe' });
    expect(scrolled).toHaveBeenCalledWith('recipe');

    await user.type(regularMilk(), '0');
    await user.click(saveRecipe());
    await user.click(await screen.findByRole('link', { name: 'Back to the list' }));

    expect(address()).toBe('/catalog/products?recipe=amount-missing');
    expect(
      await screen.findByRole('button', { name: 'Amount missing 1' }),
    ).toHaveAttribute('aria-pressed', 'true');
    expect(await screen.findAllByRole('link', { name: 'Edit' })).toHaveLength(1);
  });

  it('does not scroll or change the links without a filter', async () => {
    const user = await open('/catalog/products?recipe=nonsense');
    await user.click((await screen.findAllByRole('link', { name: 'Edit' }))[0]!);
    await screen.findByRole('button', { name: 'Save recipe' });

    expect(address()).toBe('/catalog/products/latte/edit');
    expect(scrolled).not.toHaveBeenCalledWith('recipe');
  });

  it.each([
    ['no-list', 'Every active product here has a recipe or uses no ingredients'],
    ['amount-missing', 'No amounts are missing here'],
  ])('says that %s is done', async (filter, title) => {
    vi.mocked(recipes.listRecipeTasks).mockResolvedValue([
      task('latte', false, false),
      task('matcha', false, false),
    ]);
    await open(`/catalog/products?recipe=${filter}`);

    expect(await screen.findByRole('heading', { name: title })).toBeVisible();
    expect(screen.queryByText('No product names match')).not.toBeInTheDocument();
  });

  it('does not say that all is done while it checks, or when it could not', async () => {
    let fail: (error: Error) => void = () => {};
    vi.mocked(recipes.listRecipeTasks).mockReturnValue(
      new Promise((_, reject) => {
        fail = reject;
      }),
    );
    await open('/catalog/products?recipe=no-list');
    await screen.findByRole('option', { name: 'Coffee' });
    expect(screen.queryByText(/Every active product here/)).not.toBeInTheDocument();
    expect(screen.getByText('Loading products…')).toBeVisible();

    fail(new TypeError('Failed to fetch'));

    expect(await screen.findByText('Recipes could not be checked.')).toBeVisible();
    expect(within(screen.getByRole('table')).getByText('Matcha')).toBeVisible();
    expect(screen.queryByText(/Every active product here/)).not.toBeInTheDocument();
  });
});
