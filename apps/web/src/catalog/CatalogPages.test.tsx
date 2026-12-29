import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CategoriesPage } from './CategoriesPage';
import { ProductEditorPage } from './ProductEditorPage';
import { ProductsPage } from './ProductsPage';
import { tapAgainAsSoonAsPossible } from '../test/tap-again';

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
    await user.click(screen.getByRole('button', { name: 'Remove size' }));

    expect(
      await screen.findByText(
        'This size cannot be removed because it is used by an existing sale',
      ),
    ).toBeInTheDocument();
    expect(screen.getByDisplayValue('Large')).toBeInTheDocument();
  });

  describe('the way back from the product editor', () => {
    const product = {
      id: '9bbf25dd-dfe1-449a-b613-86662980f6b1',
      sku: 'LATTE',
      name: 'Spanish Latte',
      categoryId: categories[0]!.id,
      category: categories[0]!,
      packagingServings: 1,
      active: true,
      available: true,
      variants: [
        {
          id: 'size-regular',
          name: 'Regular',
          priceCents: 14500,
          sortWeight: 10,
          active: true,
          cupInventoryItemId: null,
          lidInventoryItemId: null,
        },
        {
          id: 'size-large',
          name: 'Large',
          priceCents: 14500,
          sortWeight: 20,
          active: true,
          cupInventoryItemId: null,
          lidInventoryItemId: null,
        },
      ],
    };

    function Address() {
      const { pathname, search } = useLocation();
      return <output>{pathname + search}</output>;
    }

    function renderCatalog(path: string) {
      fetchMock.mockImplementation(async (url) => {
        const { pathname } = new URL(String(url));
        if (pathname === '/catalog/categories') return response(200, categories);
        if (pathname === '/catalog/products') return response(200, [product]);
        if (pathname.startsWith('/catalog/products/')) return response(200, product);
        return response(200, inventoryItems);
      });
      render(
        <MemoryRouter initialEntries={[path]}>
          <Address />
          <Routes>
            <Route path="/catalog/products" element={<ProductsPage />} />
            <Route path="/catalog/products/new" element={<ProductEditorPage />} />
            <Route
              path="/catalog/products/:id/edit"
              element={<ProductEditorPage />}
            />
          </Routes>
        </MemoryRouter>,
      );
    }
    const listRequests = () =>
      fetchMock.mock.calls
        .map(([url]) => new URL(String(url)))
        .filter(({ pathname }) => pathname === '/catalog/products');

    it('ProductSearch_WhenTyped_IsInTheAddress', async () => {
      const user = userEvent.setup();
      renderCatalog('/catalog/products');
      await screen.findByText('Spanish Latte');
      await user.type(screen.getByLabelText('Product name'), 'latte');
      await user.selectOptions(
        screen.getByLabelText('Category'),
        categories[0]!.id,
      );
      await user.selectOptions(screen.getByLabelText('On the menu'), 'active');
      expect(document.querySelector('output')).toHaveTextContent(
        `/catalog/products?search=latte&category=${categories[0]!.id}&status=active`,
      );
    });

    it.each(['Save product', 'Cancel'])(
      'ProductSearch_AfterTheEditor_IsKept (%s)',
      async (leave) => {
        const user = userEvent.setup();
        renderCatalog('/catalog/products?search=latte&status=active');
        expect(await screen.findByDisplayValue('latte')).toBeInTheDocument();
        await user.click(await screen.findByRole('link', { name: 'Edit' }));
        await user.click((await screen.findAllByText(leave))[0]!);

        expect(await screen.findByDisplayValue('latte')).toBeInTheDocument();
        expect(screen.getByLabelText('On the menu')).toHaveValue('active');
        expect(document.querySelector('output')).toHaveTextContent(
          '/catalog/products?search=latte&status=active',
        );
        expect(listRequests().at(-1)!.search).toContain('search=latte');
        expect(listRequests().at(-1)!.search).toContain('active=true');
      },
    );

    it('ProductEditor_WhileSaving_LocksItsFields', async () => {
      let answer!: (reply: Response) => void;
      const user = userEvent.setup();
      renderCatalog(`/catalog/products/${product.id}/edit`);
      const name = await screen.findByLabelText(/Product name/);
      fetchMock.mockImplementation(
        () => new Promise((resolve) => (answer = resolve)),
      );
      await user.type(name, 's');
      await user.click(screen.getAllByText('Save product')[0]!);
      await waitFor(() => expect(name.closest('[inert]')).not.toBeNull());

      act(() => answer(response(500, {})));
      await waitFor(() => expect(name.closest('[inert]')).toBeNull());
      expect(name).toHaveValue(`${product.name}s`);
      await waitFor(() => expect(screen.getByRole('alert')).toHaveFocus());
      expect(screen.getByRole('alert')).toHaveTextContent(
        'We could not confirm that the product was saved. It may already be saved. When the connection is back, reload the page and check the Products list before you save it again.',
      );
    });

    it('ProductEditor_LeftDuringASave_AsksAndStaysAway', async () => {
      const confirm = vi.fn().mockReturnValue(false);
      vi.stubGlobal('confirm', confirm);
      const user = userEvent.setup();
      renderCatalog(`/catalog/products/${product.id}/edit?search=latte`);
      const name = await screen.findByLabelText(/Product name/);
      let answer!: (reply: Response) => void;
      const reads = fetchMock.getMockImplementation()!;
      fetchMock.mockImplementation((url, init) =>
        init?.method === 'PATCH'
          ? new Promise((resolve) => (answer = resolve))
          : reads(url, init),
      );
      await user.click(screen.getAllByText('Save product')[0]!);
      await user.click(screen.getByRole('link', { name: 'Cancel' }));
      expect(confirm).toHaveBeenCalledWith(
        'This is still being saved. If you leave now, you will not see whether it was saved. Leave anyway?',
      );
      expect(name).toBeInTheDocument();

      confirm.mockReturnValue(true);
      await user.click(screen.getByRole('link', { name: 'Cancel' }));
      await screen.findByLabelText('Product name');
      await act(async () => answer(response(200, product)));
      expect(screen.queryByText('Spanish Latte was saved.')).toBeNull();
    });

    it('ProductEditor_LeftDuringASizeDelete_AsksAboutTheDelete', async () => {
      const confirm = vi.fn().mockReturnValue(false);
      vi.stubGlobal('confirm', confirm);
      const user = userEvent.setup();
      renderCatalog(`/catalog/products/${product.id}/edit`);
      await screen.findByLabelText(/Product name/);
      fetchMock.mockImplementation(() => new Promise(() => undefined));
      await user.click(screen.getAllByRole('button', { name: /^Remove / })[0]!);
      await user.click(screen.getByRole('button', { name: 'Remove size' }));
      // The window covers the page, so the click goes to the link itself.
      fireEvent.click(screen.getByText('Cancel', { selector: 'a' }));
      expect(confirm).toHaveBeenCalledWith(
        'This is still being deleted. If you leave now, you will not see whether it was deleted. Leave anyway?',
      );
    });

    it('ProductSave_WhenDone_SaysSoOnce', async () => {
      const user = userEvent.setup();
      renderCatalog(`/catalog/products/${product.id}/edit`);
      await user.click((await screen.findAllByText('Save product'))[0]!);
      expect(
        await screen.findByText('Spanish Latte was saved.'),
      ).toBeInTheDocument();

      await user.click(await screen.findByRole('link', { name: 'Edit' }));
      await user.click(await screen.findByText('Cancel'));
      await screen.findByLabelText('Product name');
      expect(
        screen.queryByText('Spanish Latte was saved.'),
      ).not.toBeInTheDocument();
    });

    it('ProductCreate_WhenSaved_ShowsTheWholeList', async () => {
      const user = userEvent.setup();
      renderCatalog('/catalog/products/new?search=mocha');
      await user.selectOptions(
        await screen.findByLabelText(/Category/),
        categories[0]!.id,
      );
      await user.type(screen.getByLabelText(/Product name/), 'Spanish Latte');
      await user.type(screen.getByLabelText(/^Label/), 'Solo');
      const again = tapAgainAsSoonAsPossible('Save product');
      await user.click(screen.getAllByText('Save product')[0]!);
      await screen.findByText('Spanish Latte was saved.');
      again.stop();
      expect(document.querySelector('output')).toHaveTextContent(
        /^\/catalog\/products$/,
      );
      // The form stays locked until the list shows, so nothing is added twice.
      expect(again.hasTapped()).toBe(false);
      expect(
        fetchMock.mock.calls.filter(
          ([, init]) => (init as RequestInit | undefined)?.method === 'POST',
        ),
      ).toHaveLength(1);
    });
  });

  it('ProductEditor_WithUnsavedEdits_AsksBeforeLeaving', async () => {
    const confirm = vi.fn().mockReturnValue(false);
    vi.stubGlobal('confirm', confirm);
    fetchMock
      .mockResolvedValueOnce(response(200, categories))
      .mockResolvedValueOnce(response(200, inventoryItems));
    const user = userEvent.setup();
    renderEditor();
    const name = await screen.findByLabelText(/^Product name/);
    const cancel = () => user.click(screen.getByRole('link', { name: 'Cancel' }));

    await user.type(name, 'Latte');
    await cancel();
    expect(confirm).toHaveBeenCalledWith(
      'The product has changes that are not saved. Leave without saving them?',
    );
    expect(name).toHaveValue('Latte');

    // Back to how it was: nothing to lose, so nothing to ask.
    await user.clear(name);
    await cancel();
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(name).not.toBeInTheDocument();
  });

  it('SizeOrder_WhenSaved_StillAsksAboutTypedPrices', async () => {
    const confirm = vi.fn().mockReturnValue(false);
    vi.stubGlobal('confirm', confirm);
    const productId = '9bbf25dd-dfe1-449a-b613-86662980f6b1';
    const size = {
      priceCents: 14500,
      active: true,
      cupInventoryItemId: null,
      lidInventoryItemId: null,
    };
    fetchMock
      .mockResolvedValueOnce(response(200, categories))
      .mockResolvedValueOnce(response(200, inventoryItems))
      .mockResolvedValueOnce(
        response(200, {
          id: productId,
          sku: 'LATTE',
          name: 'Spanish Latte',
          categoryId: categories[0]!.id,
          category: categories[0]!,
          packagingServings: 1,
          active: true,
          available: true,
          variants: [
            { ...size, id: 'size-regular', name: 'Regular', sortWeight: 10 },
            { ...size, id: 'size-large', name: 'Large', sortWeight: 20 },
          ],
        }),
      )
      .mockResolvedValue(response(204));
    const user = userEvent.setup();
    renderEditor(`/catalog/products/${productId}/edit`);
    const large = await screen.findByDisplayValue('Large');
    const cancel = () => user.click(screen.getByRole('link', { name: 'Cancel' }));
    const move = async (key: string) => {
      document
        .querySelector<HTMLButtonElement>('[data-size-handle="size-large"]')!
        .focus();
      await user.keyboard(key);
      await screen.findByText('Size order saved.');
      // The page gives focus back to the handle in the next frame.
      await new Promise((resolve) => requestAnimationFrame(resolve));
    };

    await user.type(large, 'r');
    await move(' {ArrowUp}');
    await cancel();
    expect(confirm).toHaveBeenCalledTimes(1);

    // With the typing undone, only the saved order is left.
    await user.type(screen.getByDisplayValue('Larger'), '{Backspace}');
    await cancel();
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(screen.queryByDisplayValue('Large')).not.toBeInTheDocument();
  });

  it('SizeDelete_WhenSaved_AsksFirst', async () => {
    const productId = '9bbf25dd-dfe1-449a-b613-86662980f6b1';
    const size = {
      priceCents: 14500,
      active: true,
      cupInventoryItemId: null,
      lidInventoryItemId: null,
    };
    fetchMock
      .mockResolvedValueOnce(response(200, categories))
      .mockResolvedValueOnce(response(200, inventoryItems))
      .mockResolvedValueOnce(
        response(200, {
          id: productId,
          sku: 'LATTE',
          name: 'Spanish Latte',
          categoryId: categories[0]!.id,
          category: categories[0]!,
          packagingServings: 1,
          active: true,
          available: true,
          variants: [
            { ...size, id: 'size-regular', name: 'Regular', sortWeight: 10 },
            { ...size, id: 'size-large', name: 'Large', sortWeight: 20 },
          ],
        }),
      )
      .mockResolvedValueOnce(response(204));
    const user = userEvent.setup();
    renderEditor(`/catalog/products/${productId}/edit`);
    await screen.findByRole('heading', { name: 'Edit Spanish Latte' });

    await user.click(screen.getByRole('button', { name: 'Remove Large' }));
    expect(fetchMock).toHaveBeenCalledTimes(3);
    await user.click(
      within(screen.getByRole('alertdialog', { name: 'Remove Large?' })).getByRole(
        'button',
        { name: 'Remove size' },
      ),
    );
    await waitFor(() =>
      expect(screen.queryByDisplayValue('Large')).not.toBeInTheDocument(),
    );
    expect(fetchMock).toHaveBeenCalledTimes(4);

    // A size that was never saved has nothing to lose, so it goes at once.
    await user.click(screen.getByRole('button', { name: 'Add size' }));
    await user.click(screen.getByRole('button', { name: 'Remove size 2' }));
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(4);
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
