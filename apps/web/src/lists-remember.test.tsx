import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  MemoryRouter,
  Route,
  Routes,
  useLocation,
  useNavigate,
} from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CountMethod } from '@coffee-shop/shared';
import { ProductEditorPage } from './catalog/ProductEditorPage';
import { ProductsPage } from './catalog/ProductsPage';
import { InventoryItemEditorPage } from './inventory/InventoryItemEditorPage';
import { InventoryPage } from './inventory/InventoryPage';
import { StaffPage } from './staff/StaffPage';

vi.mock('./recipes/RecipeSection', () => ({ RecipeSection: () => null }));

const category = { id: 'cat-1', name: 'Cold', sortWeight: 10, active: true };
const product = {
  id: 'latte',
  sku: 'LATTE',
  name: 'Iced Latte',
  categoryId: category.id,
  category,
  packagingServings: 1,
  active: true,
  available: true,
  variants: [
    {
      id: 'solo',
      name: 'Solo',
      priceCents: 12000,
      sortWeight: 10,
      active: true,
      cupInventoryItemId: null,
      lidInventoryItemId: null,
    },
  ],
};
const item = {
  id: 'lid',
  sku: 'LID',
  name: 'Flat Lid',
  categoryId: category.id,
  category,
  unit: 'pcs',
  size: null,
  countMethod: CountMethod.QUANTITY,
  critical: false,
  reconciled: false,
  active: true,
  parLevels: [],
};
const person = {
  id: 'one',
  displayName: 'Person One',
  isActive: true,
  baseSalaryCents: null,
  hasAccount: false,
  accountUsername: null,
  employmentType: null,
  nextMilestone: null,
};

/** What each list asks the API for, and what it answers. */
const LISTS = {
  Products: {
    path: '/catalog/products',
    api: '/catalog/products',
    row: product.name,
    search: 'Product name',
    filters: 'category=cat-1&status=active',
    asked: { search: 'iced', categoryId: 'cat-1', active: 'true' },
  },
  Inventory: {
    path: '/inventory',
    api: '/inventory/items',
    row: item.name,
    search: 'Item name',
    filters:
      'category=cat-1&countMethod=QUANTITY&reconciled=false&critical=false&active=true',
    asked: {
      search: 'iced',
      categoryId: 'cat-1',
      countMethod: 'QUANTITY',
      reconciled: 'false',
      critical: 'false',
      active: 'true',
    },
  },
  Staff: {
    path: '/staff',
    api: '/staff',
    row: person.displayName,
    search: 'Search staff',
    filters: 'active=true',
    asked: { search: 'iced', active: 'true' },
  },
};
const NAMES = Object.keys(LISTS) as (keyof typeof LISTS)[];

const fetchMock = vi.fn<typeof fetch>();
let goBack: () => void;

function Address() {
  const { pathname, search } = useLocation();
  const navigate = useNavigate();
  goBack = () => navigate(-1);
  return <output aria-label="Address">{pathname + search}</output>;
}
const address = () => screen.getByLabelText('Address').textContent;

function open(path: string) {
  render(
    <MemoryRouter initialEntries={['/dashboard', path]} initialIndex={1}>
      <Address />
      <Routes>
        <Route path="/dashboard" element={<h1>Dashboard</h1>} />
        <Route path="/catalog/products" element={<ProductsPage />} />
        <Route path="/catalog/products/:id/edit" element={<ProductEditorPage />} />
        <Route path="/inventory" element={<InventoryPage />} />
        <Route path="/inventory/items/new" element={<InventoryItemEditorPage />} />
        <Route
          path="/inventory/items/:id/edit"
          element={<InventoryItemEditorPage />}
        />
        <Route path="/staff" element={<StaffPage />} />
      </Routes>
    </MemoryRouter>,
  );
  return userEvent.setup();
}

/** What each request for a list asked for. */
function allAsked(api: string) {
  return fetchMock.mock.calls
    .filter(([, init]) => (init?.method ?? 'GET') === 'GET')
    .map(([address]) => new URL(String(address)))
    .filter(({ pathname }) => pathname === api)
    .map(({ searchParams }) => Object.fromEntries(searchParams));
}

/** What the list on screen was loaded with. */
const lastAsked = (api: string) => allAsked(api).at(-1)!;

beforeEach(() => {
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (url, init) => {
    const { pathname } = new URL(String(url));
    const body =
      init?.method === 'DELETE'
        ? undefined
        : pathname.endsWith('/categories')
          ? [category]
          : pathname === '/catalog/products'
            ? [product]
            : pathname.startsWith('/catalog/products/')
              ? product
              : pathname === '/inventory/items'
                ? init?.method === 'POST'
                  ? item
                  : [item]
                : pathname.startsWith('/inventory/items/')
                  ? item
                  : pathname === '/staff'
                    ? [person]
                    : [];
    return new Response(body === undefined ? null : JSON.stringify(body), {
      status: body === undefined ? 204 : 200,
      headers: { 'Content-Type': 'application/json' },
    });
  });
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

describe.each(NAMES)('the %s list', (name) => {
  const list = LISTS[name];

  it('List_TypingInSearch_KeepsOneBackStep', async () => {
    const user = open(list.path);
    await screen.findByText(list.row);
    await user.type(screen.getByLabelText(list.search), 'iced');
    expect(address()).toBe(`${list.path}?search=iced`);
    act(() => goBack());
    expect(
      await screen.findByRole('heading', { name: 'Dashboard' }),
    ).toBeInTheDocument();
  });

  it('List_SearchForTheWordAll_KeepsIt', async () => {
    const user = open(list.path);
    await screen.findByText(list.row);
    await user.type(screen.getByLabelText(list.search), 'all');
    expect(address()).toBe(`${list.path}?search=all`);
  });

  it('List_OpenedWithFilters_AsksForThem', async () => {
    open(`${list.path}?search=iced&${list.filters}`);
    await screen.findByText(list.row);
    expect(screen.getByLabelText(list.search)).toHaveValue('iced');
    // Never the whole list first, which would show for a moment.
    for (const asked of allAsked(list.api)) expect(asked).toMatchObject(list.asked);
  });

  it('List_SearchOfOnlySpaces_IsNoFilter', async () => {
    open(`${list.path}?search=%20%20`);
    await screen.findByText(list.row);
    expect(lastAsked(list.api)).not.toHaveProperty('search');
    expect(screen.queryByRole('button', { name: 'Clear filters' })).toBeNull();
  });

  it('List_UnknownFilterInAddress_IsIgnored', async () => {
    const unknown = [
      'category',
      'status',
      'countMethod',
      'reconciled',
      'critical',
      'active',
      'recipe',
      'sort',
      'direction',
      'tab',
    ].map((key) => `${key}=nonsense`);
    open(`${list.path}?${unknown.join('&')}`);
    await screen.findByText(list.row);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(Object.values(lastAsked(list.api))).not.toContain('nonsense');
    expect(lastAsked(list.api)).not.toHaveProperty('categoryId');
    expect(screen.queryByRole('button', { name: 'Clear filters' })).toBeNull();
  });

  it('ClearFilters_WhenPressed_ShowsTheWholeListInTheSameOrder', async () => {
    const order = name === 'Inventory' ? '' : 'sort=active&direction=desc';
    const user = open(`${list.path}?search=iced&${list.filters}&${order}`);
    await screen.findByText(list.row);
    await user.click(
      within(screen.getByRole('region', { name: /^Filter / })).getByRole(
        'button',
        { name: 'Clear filters' },
      ),
    );
    expect(address()).toBe(`${list.path}${order && `?${order}`}`);
    expect(screen.getByLabelText(list.search)).toHaveValue('');
    expect(screen.getByRole('region', { name: /^Filter / })).toHaveFocus();
    expect(screen.queryByRole('button', { name: 'Clear filters' })).toBeNull();
    await waitFor(() =>
      expect(lastAsked(list.api)).not.toHaveProperty('search'),
    );
    expect(lastAsked(list.api)).not.toHaveProperty('active');
  });
});

it.each(['Products', 'Staff'] as const)(
  'ListOrder_WhenChosen_IsInTheAddress (%s)',
  async (name) => {
    const user = open(LISTS[name].path);
    await screen.findByText(LISTS[name].row);
    const heading = name === 'Products' ? /^On the menu, / : /^Status, /;
    await user.click(screen.getByRole('button', { name: heading }));
    expect(address()).toBe(`${LISTS[name].path}?sort=active`);
    await user.click(screen.getByRole('button', { name: heading }));
    expect(address()).toBe(`${LISTS[name].path}?sort=active&direction=desc`);
    expect(screen.getByRole('button', { name: heading })).toHaveAccessibleName(
      /sorted descending$/,
    );
  },
);

describe('the way back from the stock item editor', () => {
  const filtered = `/inventory?search=lid&${LISTS.Inventory.filters}`;

  it.each(['Cancel', 'Save stock item', 'Delete stock item', 'Back'])(
    'InventoryFilters_AfterTheEditor_AreKept (%s)',
    async (leave) => {
      const user = open(filtered);
      await user.click(await screen.findByRole('link', { name: 'Edit' }));
      await screen.findByRole('heading', { name: 'Edit Flat Lid' });
      if (leave === 'Back') act(() => goBack());
      else {
        await user.click(
          screen.getByRole(leave === 'Cancel' ? 'link' : 'button', {
            name: leave,
          }),
        );
      }
      if (leave.startsWith('Delete')) {
        await user.click(
          within(screen.getByRole('alertdialog')).getByRole('button', {
            name: leave,
          }),
        );
      }
      expect(await screen.findByDisplayValue('lid')).toBeInTheDocument();
      expect(address()).toBe(filtered);
      await waitFor(() =>
        expect(lastAsked('/inventory/items')).toMatchObject({
          ...LISTS.Inventory.asked,
          search: 'lid',
        }),
      );
    },
  );

  it('NewItem_WhenSaved_ShowsTheWholeList', async () => {
    const user = open(filtered);
    await user.click(await screen.findByRole('link', { name: 'Add stock item' }));
    expect(address()).toContain('/inventory/items/new?search=lid');
    await user.selectOptions(await screen.findByLabelText(/Category/), 'cat-1');
    await user.type(screen.getByLabelText(/Item name/), 'Flat Lid');
    await user.click(screen.getAllByText('Save stock item')[0]!);
    await screen.findByText('Flat Lid was saved.');
    expect(address()).toBe('/inventory');
  });

  it('InventoryTab_WhenChangedAndBack_KeepsTheFiltersOfTheItems', async () => {
    const user = open('/inventory?search=lid&critical=false');
    await screen.findByText('Flat Lid');
    await user.click(screen.getByRole('button', { name: 'Categories' }));
    await screen.findByRole('table', { name: 'Stock categories' });
    await user.click(screen.getByRole('button', { name: 'Stock items' }));
    expect(screen.getByLabelText('Item name')).toHaveValue('lid');
    expect(screen.getByLabelText('Critical')).toHaveValue('false');
    expect(address()).toBe('/inventory?search=lid&critical=false');
  });
});
