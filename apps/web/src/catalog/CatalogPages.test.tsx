import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CategoriesPage } from './CategoriesPage';
import { ProductEditorPage } from './ProductEditorPage';
import { ProductsPage } from './ProductsPage';

// It has its own tests, and its requests would use up the answers below.
vi.mock('../recipes/RecipeSection', () => ({ RecipeSection: () => null }));

function response(status: number, body?: unknown): Response {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

const categories = [
  {
    id: 'd84d2cc2-e80c-44ac-b5b7-803f44347f2e',
    name: 'Coffee',
    sortWeight: 10,
    active: true,
    freeUpsizeEligible: true,
    productCount: 2,
  },
  {
    id: 'b07a6dc0-af49-427f-bbf1-9a2b861d94da',
    name: 'Pastries',
    sortWeight: 20,
    active: true,
    freeUpsizeEligible: false,
    productCount: 1,
  },
];

const inventoryItems = [
  {
    id: '71158db2-faf1-40a3-8da8-77889c2fe138',
    name: 'Hot Cup 12oz',
  },
];

function renderEditor(path = '/catalog/products/new') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route
          path="/catalog/products/new"
          element={<ProductEditorPage />}
        />
        <Route
          path="/catalog/products/:id/edit"
          element={<ProductEditorPage />}
        />
        <Route path="/catalog/products" element={<div>Product list</div>} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('catalog management pages', () => {
  const fetchMock = vi.fn<typeof fetch>();

  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('persists category order changed with the keyboard', async () => {
    fetchMock
      .mockResolvedValueOnce(response(200, categories))
      .mockResolvedValueOnce(response(204));
    const user = userEvent.setup();

    render(
      <MemoryRouter>
        <CategoriesPage />
      </MemoryRouter>,
    );

    const handle = await screen.findByRole('button', {
      name: /Reorder Coffee/,
    });
    handle.focus();
    await user.keyboard(' ');
    await user.keyboard('{ArrowDown}');

    await waitFor(() =>
      expect(fetchMock).toHaveBeenLastCalledWith(
        'http://localhost:3000/catalog/categories/reorder',
        expect.objectContaining({
          method: 'PUT',
          body: JSON.stringify({
            items: [
              { id: categories[1]!.id, sortWeight: 10 },
              { id: categories[0]!.id, sortWeight: 20 },
            ],
          }),
        }),
      ),
    );
    expect(screen.getByText('Category order saved.')).toBeInTheDocument();
  });

  it('shows and updates which categories qualify for the free upsize', async () => {
    fetchMock
      .mockResolvedValueOnce(response(200, categories))
      .mockResolvedValueOnce(
        response(200, {
          ...categories[0],
          freeUpsizeEligible: false,
        }),
      );
    const user = userEvent.setup();

    render(
      <MemoryRouter>
        <CategoriesPage />
      </MemoryRouter>,
    );

    expect(await screen.findByText('Qualifies')).toBeInTheDocument();
    expect(screen.getByText('Not eligible')).toBeInTheDocument();
    await user.click(screen.getAllByRole('button', { name: 'Edit' })[0]!);
    const eligibility = screen.getByRole('switch', {
      name: 'Category qualifies for free upsize',
    });
    expect(eligibility).toHaveAttribute('aria-checked', 'true');
    await user.click(eligibility);
    await user.click(screen.getByRole('button', { name: 'Save category' }));

    await waitFor(() =>
      expect(fetchMock).toHaveBeenLastCalledWith(
        `http://localhost:3000/catalog/categories/${categories[0]!.id}`,
        expect.objectContaining({
          method: 'PATCH',
          body: JSON.stringify({
            name: 'Coffee',
            active: true,
            freeUpsizeEligible: false,
          }),
        }),
      ),
    );
  });

  it('creates a product with a zero-price size sent as integer cents', async () => {
    fetchMock
      .mockResolvedValueOnce(response(200, categories))
      .mockResolvedValueOnce(response(200, inventoryItems))
      .mockResolvedValueOnce(
        response(201, {
          id: '21e1b424-10a8-4280-8ec0-ebf4ce30b5d0',
        }),
      );
    const user = userEvent.setup();

    renderEditor();

    await screen.findByRole('heading', { name: 'Create product' });
    expect(
      screen.getByLabelText(/Drinks handed over per item sold/),
    ).toHaveValue(1);
    await user.selectOptions(
      screen.getByLabelText(/Category/),
      categories[0]!.id,
    );
    await user.type(screen.getByLabelText(/Product name/), 'Espresso');
    await user.type(screen.getByLabelText(/^Label/), 'Solo');
    await user.click(screen.getAllByRole('button', { name: 'Save product' })[0]!);

    await screen.findByText('Product list');
    const postCall = fetchMock.mock.calls.find(
      ([url, init]) =>
        String(url).endsWith('/catalog/products') &&
        (init as RequestInit | undefined)?.method === 'POST',
    );
    expect(postCall).toBeDefined();
    expect(
      JSON.parse(String((postCall?.[1] as RequestInit | undefined)?.body)),
    ).toMatchObject({
      categoryId: categories[0]!.id,
      name: 'Espresso',
      packagingServings: 1,
      sizes: [
        {
          name: 'Solo',
          priceCents: 0,
          sortWeight: 10,
          cupInventoryItemId: null,
          lidInventoryItemId: null,
        },
      ],
    });
  });

  it('keeps a sale-referenced size and shows the API explanation', async () => {
    const productId = '9bbf25dd-dfe1-449a-b613-86662980f6b1';
    const product = {
      id: productId,
      sku: 'LATTE',
      name: 'Spanish Latte',
      categoryId: categories[0]!.id,
      category: categories[0]!,
      packagingServings: 1,
      active: true,
      available: true,
      variants: [
        {
          id: '8d404c23-4b1f-41f5-9e60-eeed8510ac12',
          name: 'Regular',
          priceCents: 14500,
          sortWeight: 10,
          active: true,
          cupInventoryItemId: null,
          lidInventoryItemId: null,
        },
        {
          id: '4794b66f-fcee-47f6-8239-b6e131dbb3a7',
          name: 'Large',
          priceCents: 16500,
          sortWeight: 20,
          active: true,
          cupInventoryItemId: null,
          lidInventoryItemId: null,
        },
      ],
    };
    fetchMock
      .mockResolvedValueOnce(response(200, categories))
      .mockResolvedValueOnce(response(200, inventoryItems))
      .mockResolvedValueOnce(response(200, product))
      .mockResolvedValueOnce(
        response(409, {
          message:
            'This size cannot be removed because it is used by an existing sale',
        }),
      );
    const user = userEvent.setup();

    renderEditor(`/catalog/products/${productId}/edit`);

    await screen.findByRole('heading', { name: 'Edit Spanish Latte' });
    await user.click(screen.getByRole('button', { name: 'Remove Large' }));

    expect(
      await screen.findByText(
        'This size cannot be removed because it is used by an existing sale',
      ),
    ).toBeInTheDocument();
    expect(screen.getByDisplayValue('Large')).toBeInTheDocument();
  });

  it('loads and saves a product servings count', async () => {
    const productId = '9bbf25dd-dfe1-449a-b613-86662980f6b2';
    const product = {
      id: productId,
      sku: 'B1T1-LATTE',
      name: 'Buy One Take One Latte',
      categoryId: categories[0]!.id,
      category: categories[0]!,
      packagingServings: 1,
      active: true,
      available: true,
      variants: [
        {
          id: '8d404c23-4b1f-41f5-9e60-eeed8510ac13',
          name: 'Regular',
          priceCents: 19000,
          sortWeight: 10,
          active: true,
          cupInventoryItemId: null,
          lidInventoryItemId: null,
        },
      ],
    };
    const updatedProduct = { ...product, packagingServings: 2 };
    fetchMock
      .mockResolvedValueOnce(response(200, categories))
      .mockResolvedValueOnce(response(200, inventoryItems))
      .mockResolvedValueOnce(response(200, product))
      .mockResolvedValueOnce(response(200, updatedProduct));
    const user = userEvent.setup();

    const firstRender = renderEditor(`/catalog/products/${productId}/edit`);

    const servings = await screen.findByLabelText(
      /Drinks handed over per item sold/,
    );
    expect(servings).toHaveValue(1);
    await user.clear(servings);
    await user.type(servings, '2');
    expect(screen.getByText('2 drinks / sale')).toBeInTheDocument();
    await user.click(screen.getAllByRole('button', { name: 'Save product' })[0]!);

    await screen.findByText('Product list');
    expect(fetchMock).toHaveBeenLastCalledWith(
      `http://localhost:3000/catalog/products/${productId}`,
      expect.objectContaining({
        method: 'PATCH',
        body: expect.stringContaining('"packagingServings":2'),
      }),
    );

    firstRender.unmount();
    fetchMock
      .mockResolvedValueOnce(response(200, categories))
      .mockResolvedValueOnce(response(200, inventoryItems))
      .mockResolvedValueOnce(response(200, updatedProduct));

    renderEditor(`/catalog/products/${productId}/edit`);

    expect(
      await screen.findByLabelText(/Drinks handed over per item sold/),
    ).toHaveValue(2);
    expect(screen.getByText('2 drinks / sale')).toBeInTheDocument();
  });

  it('says the highest price when a size costs more', async () => {
    fetchMock
      .mockResolvedValueOnce(response(200, categories))
      .mockResolvedValueOnce(response(200, inventoryItems));
    renderEditor();

    const price = (await screen.findAllByLabelText(/Price/))[0]!;
    await userEvent.clear(price);
    await userEvent.type(price, '20000.01');
    await userEvent.click(
      screen.getAllByRole('button', { name: 'Save product' })[0]!,
    );

    expect(
      await screen.findByText(
        /enter a price from ₱0\.00 to ₱20,000\.00, with up to two decimal places\./,
      ),
    ).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it.each(['', '0', '-1', '1.5'])(
    'rejects an invalid product servings count of %j',
    async (value) => {
      fetchMock
        .mockResolvedValueOnce(response(200, categories))
        .mockResolvedValueOnce(response(200, inventoryItems));
      const user = userEvent.setup();

      renderEditor();

      const servings = await screen.findByLabelText(
        /Drinks handed over per item sold/,
      );
      await user.clear(servings);
      if (value) await user.type(servings, value);
      await user.click(
        screen.getAllByRole('button', { name: 'Save product' })[0]!,
      );

      expect(
        await screen.findByText('Enter a whole number of 1 or greater.'),
      ).toBeInTheDocument();
      expect(servings).toHaveAttribute('aria-invalid', 'true');
      expect(
        fetchMock.mock.calls.some(
          ([url, init]) =>
            String(url).endsWith('/catalog/products') &&
            (init as RequestInit | undefined)?.method === 'POST',
        ),
      ).toBe(false);
    },
  );

  it('marks products that hand over more than one drink', async () => {
    const products = [
      {
        id: 'product-1',
        sku: 'ESPRESSO',
        name: 'Espresso',
        categoryId: categories[0]!.id,
        category: categories[0]!,
        packagingServings: 1,
        active: true,
        available: true,
        variants: [],
      },
      {
        id: 'product-2',
        sku: 'B1T1-LATTE',
        name: 'Buy One Take One Latte',
        categoryId: categories[0]!.id,
        category: categories[0]!,
        packagingServings: 2,
        active: true,
        available: true,
        variants: [],
      },
    ];
    fetchMock.mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/catalog/categories')) {
        return response(200, categories);
      }
      if (url.includes('/catalog/products')) {
        return response(200, products);
      }
      throw new Error(`Unexpected request: ${url}`);
    });

    render(
      <MemoryRouter>
        <ProductsPage />
      </MemoryRouter>,
    );

    expect(await screen.findByText('2 drinks / sale')).toBeInTheDocument();
    expect(screen.queryByText('1 drinks / sale')).not.toBeInTheDocument();
  });

  describe('when a change of availability fails', () => {
    const latte = {
      id: 'product-1',
      name: 'Latte',
      categoryId: categories[0]!.id,
      category: categories[0],
      description: null,
      productPromotion: 'NONE',
      packagingServings: 1,
      active: true,
      available: true,
      variants: [],
    };
    const NOT_CONFIRMED = 'We could not confirm that Latte was changed. Tap it again.';

    async function markSoldOut(change: () => Promise<Response>, stored: () => Response) {
      fetchMock.mockImplementation(async (input, init) => {
        const url = String(input);
        if (init?.method === 'PATCH') return change();
        if (url.endsWith('/catalog/categories')) return response(200, categories);
        if (url.endsWith('/catalog/products/product-1')) return stored();
        return response(200, [latte]);
      });
      render(
        <MemoryRouter>
          <ProductsPage />
        </MemoryRouter>,
      );
      const available = await screen.findByRole('switch', { name: 'Latte availability' });
      await userEvent.click(available);
      return available;
    }
    const lost = async () => {
      throw new TypeError('offline');
    };

    it('Availability_ThatWasStored_StaysChanged', async () => {
      const available = await markSoldOut(lost, () =>
        response(200, { ...latte, available: false }),
      );
      expect(await screen.findByText('Latte marked sold out.')).toBeInTheDocument();
      expect(available).not.toBeChecked();
      expect(screen.queryByText(NOT_CONFIRMED)).not.toBeInTheDocument();
    });

    it.each([
      ['WasNotStored', lost, () => response(200, latte)],
      ['IsUnknown', async () => response(504), () => response(504)],
    ])('Availability_That%s_AsksForAnotherTap', async (_name, change, stored) => {
      const available = await markSoldOut(change, stored);
      expect(await screen.findByText(NOT_CONFIRMED)).toBeInTheDocument();
      await waitFor(() => expect(available).toBeChecked());
      expect(available).toBeEnabled();
    });

    it('Availability_ThatIsRefused_SaysNotChanged', async () => {
      const available = await markSoldOut(
        async () => response(404),
        () => response(500),
      );
      expect(
        await screen.findByText('Latte availability could not be changed.'),
      ).toBeInTheDocument();
      expect(available).toBeChecked();
    });
  });
});
