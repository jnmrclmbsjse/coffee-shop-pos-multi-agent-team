import { Link, MemoryRouter, Route, Routes } from 'react-router-dom';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CountMethod, DayType, StockLevel } from '@coffee-shop/shared';
import { InventoryItemEditorPage, validateParDraft } from './InventoryItemEditorPage';
import { InventoryPage } from './InventoryPage';
import { tapAgainAsSoonAsPossible } from '../test/tap-again';

function response(status: number, body?: unknown): Response {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

const category = {
  id: '6d229ad5-11b5-4f66-8ad8-e792dbf83470',
  name: 'Cups',
  sortWeight: 10,
  active: true,
  itemCount: 1,
};

const item = {
  id: '31d7904f-7d96-44e5-a87a-c6fe9191cc23',
  sku: '16OZ-PET-CUP',
  name: '16oz PET Cup',
  categoryId: category.id,
  category,
  unit: 'pcs',
  size: '16oz',
  countMethod: CountMethod.QUANTITY,
  critical: true,
  reconciled: true,
  active: true,
  parLevels: [
    {
      id: '6661de19-bd4f-4684-ac46-9df9bc651af4',
      inventoryItemId: '31d7904f-7d96-44e5-a87a-c6fe9191cc23',
      dayType: DayType.NORMAL,
      parQty: 100,
      parLevel: null,
      lowThreshold: 40,
      urgentThreshold: 20,
    },
    {
      id: '438422c5-90fb-458c-80ca-ef9bbb97f198',
      inventoryItemId: '31d7904f-7d96-44e5-a87a-c6fe9191cc23',
      dayType: DayType.PEAK,
      parQty: 180,
      parLevel: null,
      lowThreshold: 70,
      urgentThreshold: 30,
    },
  ],
};

const editableQuantityItem = { ...item, reconciled: false };

const levelItem = {
  ...item,
  name: 'Vanilla Syrup',
  unit: 'bottle',
  countMethod: CountMethod.LEVEL,
  reconciled: false,
  parLevels: [
    {
      ...item.parLevels[0],
      parQty: null,
      parLevel: StockLevel.HALF,
      lowThreshold: null,
      urgentThreshold: null,
    },
    {
      ...item.parLevels[1],
      parQty: null,
      parLevel: StockLevel.THREE_QUARTERS,
      lowThreshold: null,
      urgentThreshold: null,
    },
  ],
};

function renderEditor(path = '/inventory/items/new') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Link to="/inventory/items/new">Add another item</Link>
      <Routes>
        <Route path="/inventory/items/new" element={<InventoryItemEditorPage />} />
        <Route path="/inventory/items/:id/edit" element={<InventoryItemEditorPage />} />
        <Route path="/inventory" element={<div>Inventory list</div>} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('inventory management pages', () => {
  const fetchMock = vi.fn<typeof fetch>();

  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('combines item search and every selected filter in one request', async () => {
    fetchMock.mockImplementation(async (url) => {
      if (String(url).endsWith('/inventory/categories')) {
        return response(200, [category]);
      }
      return response(200, [item]);
    });
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <InventoryPage />
      </MemoryRouter>,
    );

    await screen.findByText('16oz PET Cup');
    await user.type(screen.getByLabelText('Item name'), 'cup');
    await user.selectOptions(screen.getByLabelText('Category'), category.id);
    await user.selectOptions(screen.getByLabelText('Count method'), CountMethod.QUANTITY);
    await user.selectOptions(screen.getByLabelText('Reconciled'), 'true');
    await user.selectOptions(screen.getByLabelText('Critical'), 'true');
    await user.selectOptions(screen.getByLabelText('Status'), 'true');

    await waitFor(() => {
      expect(
        fetchMock.mock.calls.some(([url]) => {
          const parsed = new URL(String(url));
          return (
            parsed.pathname === '/inventory/items' &&
            parsed.searchParams.get('search') === 'cup' &&
            parsed.searchParams.get('categoryId') === category.id &&
            parsed.searchParams.get('countMethod') === CountMethod.QUANTITY &&
            parsed.searchParams.get('reconciled') === 'true' &&
            parsed.searchParams.get('critical') === 'true' &&
            parsed.searchParams.get('active') === 'true'
          );
        }),
      ).toBe(true);
    });
  });

  it('forces Quantity and disables Level when Reconciled is enabled', async () => {
    fetchMock.mockImplementation(async (url, init) => {
      const path = new URL(String(url)).pathname;
      if (path === '/inventory/categories') return response(200, [category]);
      if (path === '/inventory/items' && init?.method === 'POST') {
        return response(201, { ...item, name: 'Test Lid', parLevels: [] });
      }
      if (path.includes('/par-levels/')) {
        return response(200, {});
      }
      return response(200, []);
    });
    const user = userEvent.setup();
    renderEditor();

    await screen.findByRole('heading', { name: 'Add stock item' });
    await user.selectOptions(screen.getByLabelText(/Category/), category.id);
    await user.type(screen.getByLabelText(/Item name/), 'Test Lid');
    await user.click(screen.getByRole('radio', { name: /Level/ }));
    await user.click(screen.getByRole('switch', { name: 'Reconciled' }));

    expect(screen.getByRole('radio', { name: /Quantity/ })).toBeChecked();
    expect(screen.getByRole('radio', { name: /Level/ })).toBeDisabled();

    await user.click(screen.getAllByRole('button', { name: 'Save stock item' })[0]!);
    await screen.findByText('Inventory list');

    const createCall = fetchMock.mock.calls.find(
      ([url, init]) =>
        new URL(String(url)).pathname === '/inventory/items' &&
        init?.method === 'POST',
    );
    expect(
      JSON.parse(String(createCall?.[1]?.body)),
    ).toMatchObject({
      name: 'Test Lid',
      unit: 'pcs',
      reconciled: true,
      countMethod: CountMethod.QUANTITY,
    });
    expect(
      fetchMock.mock.calls.filter(([url]) => String(url).includes('/par-levels/')),
    ).toHaveLength(2);
  });

  describe('a new item whose par settings have no clear answer', () => {
    let parAnswer: (dayType: string) => Response | Promise<Response>;
    const stored = { ...item, name: 'Test Lid', parLevels: [] };
    const PLACE = `/inventory/items/${item.id}`;
    const TITLE = 'Edit Test Lid';

    async function addItem() {
      fetchMock.mockImplementation(async (url, init) => {
        const path = new URL(String(url)).pathname;
        if (path === '/inventory/categories') return response(200, [category]);
        if (path.includes('/par-levels/')) return parAnswer(path);
        if (init?.method === 'POST' || init?.method === 'PATCH') {
          return response(200, stored);
        }
        return response(200, path === PLACE ? stored : []);
      });
      const user = userEvent.setup();
      renderEditor();
      await screen.findByRole('heading', { name: 'Add stock item' });
      await user.selectOptions(screen.getByLabelText(/Category/), category.id);
      await user.type(screen.getByLabelText(/Item name/), 'Test Lid');
      const normalPar = document.querySelector<HTMLInputElement>('#normal-par');
      await user.clear(normalPar!);
      await user.type(normalPar!, '7');
      const save = () =>
        user.click(screen.getByRole('button', { name: 'Save stock item' }));
      await save();
      return { user, save, normalPar: () => document.querySelector('#normal-par') };
    }
    const itemWrites = () =>
      fetchMock.mock.calls
        .filter(([url]) => !String(url).includes('/par-levels/'))
        .map(([, init]) => init?.method)
        .filter((method) => method && method !== 'GET');

    it('NewItem_WhenAParSettingFails_IsNotAddedTwice', async () => {
      parAnswer = () => response(504, {});
      const { save } = await addItem();
      const alert = await screen.findByRole('alert');
      expect(alert).toHaveTextContent(
        'The item is saved. We could not confirm its Normal day and Peak day par settings. Tap Save stock item again: the item will not be added twice.',
      );
      expect(screen.queryByText(/reload|marked fields/i)).toBeNull();
      expect(document.querySelector('[aria-invalid="true"]')).toBeNull();

      parAnswer = () => response(200, {});
      await save();
      await screen.findByText('Inventory list');
      expect(itemWrites()).toEqual(['POST', 'PATCH']);
    });

    it('NewItem_WhenAParSettingFailsAndSaveIsTappedAtOnce_IsNotAddedTwice', async () => {
      parAnswer = () => response(504, {});
      const again = tapAgainAsSoonAsPossible('Save stock item', () => {
        parAnswer = () => response(200, {});
      });
      await addItem();
      await screen.findByText('Inventory list');
      again.stop();
      expect(again.hasTapped()).toBe(true);
      expect(itemWrites()).toEqual(['POST', 'PATCH']);
    });

    it('NewItem_AfterAnItemThatFailedTwice_IsAddedAsItsOwnItem', async () => {
      vi.stubGlobal('confirm', () => true);
      parAnswer = () => response(504, {});
      const again = tapAgainAsSoonAsPossible('Save stock item', () => {
        // Slow, so the address of the first item is there before it fails.
        parAnswer = () =>
          new Promise((resolve) =>
            setTimeout(() => resolve(response(504, {})), 100),
          );
      });
      const { user, save } = await addItem();
      const parWrites = () =>
        fetchMock.mock.calls.filter(([url]) => String(url).includes('/par-levels/'));
      await waitFor(() => expect(parWrites()).toHaveLength(4));
      again.stop();
      await waitFor(() => expect(document.querySelector('form[inert]')).toBeNull());

      await user.click(screen.getByRole('link', { name: 'Add another item' }));
      await screen.findByRole('heading', { name: 'Add stock item' });
      expect(await screen.findByLabelText(/Item name/)).toHaveValue('');
      await user.selectOptions(screen.getByLabelText(/Category/), category.id);
      await user.type(screen.getByLabelText(/Item name/), 'Test Straw');
      parAnswer = () => response(200, {});
      await save();
      await screen.findByText('Inventory list');
      expect(itemWrites()).toEqual(['POST', 'PATCH', 'POST']);
    });

    it('NewItem_WhenSaved_StaysLockedUntilTheListShows', async () => {
      parAnswer = () => response(200, {});
      const again = tapAgainAsSoonAsPossible('Save stock item');
      await addItem();
      await screen.findByText('Inventory list');
      again.stop();
      expect(again.hasTapped()).toBe(false);
      expect(itemWrites()).toEqual(['POST']);
    });

    it('NewItem_WhenAParSettingFails_HasItsOwnAddressAndKeepsWhatWasTyped', async () => {
      parAnswer = (path) => response(path.endsWith('NORMAL') ? 504 : 200, {});
      const { normalPar } = await addItem();
      // The address of the stored item, so a reload cannot add it again.
      expect(await screen.findByRole('heading', { name: TITLE })).toBeVisible();
      expect(document.title).toBe('Edit Test Lid · UCM Coffee Studio');
      expect(screen.getByRole('alert')).toHaveTextContent(
        'We could not confirm its Normal day par setting.',
      );
      expect(normalPar()).toHaveValue('7');
    });

    it('NewItem_WhenAParSettingIsRefused_MarksItsField', async () => {
      parAnswer = (path) =>
        path.endsWith('NORMAL')
          ? response(422, { message: 'Par is too high.', field: 'parQty' })
          : response(200, {});
      const { normalPar } = await addItem();
      expect(
        await screen.findByText('Normal day: Par is too high.'),
      ).toBeVisible();
      expect(normalPar()).toHaveAttribute('aria-invalid', 'true');
      expect(screen.getByText('Check the marked fields before saving.')).toBeVisible();
      expect(screen.queryByText(/could not confirm/)).toBeNull();
    });
  });

  it('NewItem_WithoutAnAnswer_SendsTheOwnerToTheInventoryList', async () => {
    fetchMock.mockImplementation(async (url, init) => {
      const path = new URL(String(url)).pathname;
      if (path === '/inventory/categories') return response(200, [category]);
      return response(init?.method === 'POST' ? 504 : 200, []);
    });
    const user = userEvent.setup();
    renderEditor();
    await screen.findByRole('heading', { name: 'Add stock item' });
    await user.selectOptions(screen.getByLabelText(/Category/), category.id);
    await user.type(screen.getByLabelText(/Item name/), 'Test Lid');
    await user.click(screen.getByRole('button', { name: 'Save stock item' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'reload the page and check the Inventory list before you save it again.',
    );
  });

  it('shows a referenced-item delete explanation and keeps the editor open', async () => {
    fetchMock.mockImplementation(async (url, init) => {
      const path = new URL(String(url)).pathname;
      if (path === '/inventory/categories') return response(200, [category]);
      if (path === `/inventory/items/${item.id}` && init?.method === 'DELETE') {
        return response(409, {
          message: 'This stock item is referenced by a catalog product size.',
        });
      }
      if (path === `/inventory/items/${item.id}`) return response(200, item);
      return response(200, []);
    });
    const user = userEvent.setup();
    renderEditor(`/inventory/items/${item.id}/edit`);

    await screen.findByRole('heading', { name: 'Edit 16oz PET Cup' });
    await user.click(screen.getByRole('button', { name: 'Delete stock item' }));
    await user.click(
      within(screen.getByRole('alertdialog')).getByRole('button', {
        name: 'Delete stock item',
      }),
    );

    expect(
      await screen.findByText(
        'This stock item is referenced by a catalog product size.',
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: 'Edit 16oz PET Cup' }),
    ).toBeInTheDocument();
  });

  it('ItemEditor_WithUnsavedEdits_AsksBeforeLeaving', async () => {
    const confirm = vi.fn().mockReturnValue(false);
    vi.stubGlobal('confirm', confirm);
    fetchMock.mockImplementation(async (url) =>
      new URL(String(url)).pathname === '/inventory/categories'
        ? response(200, [category])
        : response(200, item),
    );
    const user = userEvent.setup();
    renderEditor(`/inventory/items/${item.id}/edit`);
    const name = await screen.findByDisplayValue(item.name);
    const cancel = () => user.click(screen.getByRole('link', { name: 'Cancel' }));

    await user.type(name, 's');
    await cancel();
    expect(confirm).toHaveBeenCalledWith(
      'Leave this stock item without saving? Your changes will be lost.',
    );
    expect(name).toHaveValue(`${item.name}s`);

    await user.type(name, '{Backspace}');
    await cancel();
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(name).not.toBeInTheDocument();
  });

  it('ItemEditor_WithUnsavedSizes_AsksBeforeLeaving', async () => {
    const confirm = vi.fn().mockReturnValue(false);
    vi.stubGlobal('confirm', confirm);
    fetchMock.mockImplementation(async (url) =>
      new URL(String(url)).pathname === '/inventory/categories'
        ? response(200, [category])
        : response(200, item),
    );
    const user = userEvent.setup();
    renderEditor(`/inventory/items/${item.id}/edit`);
    await user.selectOptions(
      await screen.findByLabelText('Pack name'),
      'sleeve',
    );
    await user.click(screen.getByRole('link', { name: 'Cancel' }));
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText('Pack name')).toHaveValue('sleeve');
  });

  it('ItemEditor_WhileSaving_LocksItsFields', async () => {
    let answer!: (reply: Response) => void;
    fetchMock.mockImplementation((url, init) =>
      init?.method === 'PATCH'
        ? new Promise((resolve) => (answer = resolve))
        : Promise.resolve(
            new URL(String(url)).pathname === '/inventory/categories'
              ? response(200, [category])
              : response(200, item),
          ),
    );
    const user = userEvent.setup();
    renderEditor(`/inventory/items/${item.id}/edit`);
    const name = await screen.findByDisplayValue(item.name);
    await user.type(name, 's');
    await user.click(screen.getByRole('button', { name: 'Save stock item' }));
    await waitFor(() => expect(name.closest('[inert]')).not.toBeNull());

    act(() => answer(response(500, {})));
    await waitFor(() => expect(name.closest('[inert]')).toBeNull());
    expect(name).toHaveValue(`${item.name}s`);
  });

  it('ItemEditor_LeftDuringADelete_AsksAboutTheDelete', async () => {
    const confirm = vi.fn().mockReturnValue(false);
    vi.stubGlobal('confirm', confirm);
    fetchMock.mockImplementation((url, init) => {
      const { pathname } = new URL(String(url));
      if (init?.method === 'DELETE') return new Promise(() => undefined);
      return Promise.resolve(
        response(200, pathname === '/inventory/categories' ? [category] : item),
      );
    });
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={[`/inventory/items/${item.id}/edit`]}>
        <Routes>
          <Route
            path="/inventory/items/:id/edit"
            element={<InventoryItemEditorPage />}
          />
        </Routes>
      </MemoryRouter>,
    );
    await user.click(
      await screen.findByRole('button', { name: 'Delete stock item' }),
    );
    await user.click(
      within(screen.getByRole('alertdialog')).getByRole('button', {
        name: 'Delete stock item',
      }),
    );
    // The window covers the page, so the click goes to the link itself.
    fireEvent.click(screen.getByText('Cancel', { selector: 'a' }));
    expect(confirm).toHaveBeenCalledWith(
      'This is still being deleted. If you leave now, you will not see whether it was deleted. Leave anyway?',
    );
  });

  it('ItemEditor_LeftDuringASave_AsksAndStaysAway', async () => {
    const confirm = vi.fn().mockReturnValue(true);
    vi.stubGlobal('confirm', confirm);
    let answer!: (reply: Response) => void;
    fetchMock.mockImplementation((url, init) => {
      const { pathname } = new URL(String(url));
      if (init?.method === 'PATCH')
        return new Promise((resolve) => (answer = resolve));
      if (pathname === '/inventory/categories')
        return Promise.resolve(response(200, [category]));
      if (pathname === '/inventory/items')
        return Promise.resolve(response(200, []));
      return Promise.resolve(response(200, item));
    });
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={[`/inventory/items/${item.id}/edit`]}>
        <Routes>
          <Route
            path="/inventory/items/:id/edit"
            element={<InventoryItemEditorPage />}
          />
          <Route path="/inventory" element={<InventoryPage />} />
        </Routes>
      </MemoryRouter>,
    );
    await user.click(
      await screen.findByRole('button', { name: 'Save stock item' }),
    );
    await user.click(screen.getByRole('link', { name: 'Cancel' }));
    expect(confirm).toHaveBeenCalledWith(
      expect.stringContaining('This is still being saved.'),
    );
    await screen.findByRole('heading', { name: 'Inventory' });
    await act(async () => answer(response(200, item)));
    await act(async () => undefined);
    expect(screen.queryByText(/was saved/)).toBeNull();
  });

  it.each([
    ['saved', 'Save stock item'],
    ['deleted', 'Delete stock item'],
  ])('ItemEditor_WhenDone_SaysSoOnTheList (%s)', async (outcome, action) => {
    fetchMock.mockImplementation(async (url, init) => {
      const { pathname } = new URL(String(url));
      if (init?.method === 'DELETE') return response(204);
      if (pathname === '/inventory/categories') return response(200, [category]);
      if (pathname === '/inventory/items') return response(200, []);
      return response(200, item);
    });
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={[`/inventory/items/${item.id}/edit`]}>
        <Routes>
          <Route
            path="/inventory/items/:id/edit"
            element={<InventoryItemEditorPage />}
          />
          <Route path="/inventory" element={<InventoryPage />} />
        </Routes>
      </MemoryRouter>,
    );
    await user.click(await screen.findByRole('button', { name: action }));
    if (outcome === 'deleted') {
      await user.click(
        within(screen.getByRole('alertdialog')).getByRole('button', {
          name: action,
        }),
      );
    }
    expect(
      await screen.findByText(`16oz PET Cup was ${outcome}.`),
    ).toBeInTheDocument();
  });

  it('ItemDelete_WhenTapped_AsksFirst', async () => {
    fetchMock.mockImplementation(async (url, init) => {
      const path = new URL(String(url)).pathname;
      if (init?.method === 'DELETE') return response(204);
      if (path === '/inventory/categories') return response(200, [category]);
      return response(200, item);
    });
    const deletes = () =>
      fetchMock.mock.calls.filter(([, init]) => init?.method === 'DELETE');
    const user = userEvent.setup();
    renderEditor(`/inventory/items/${item.id}/edit`);

    await screen.findByRole('heading', { name: 'Edit 16oz PET Cup' });
    await user.click(screen.getByRole('button', { name: 'Delete stock item' }));
    const dialog = screen.getByRole('alertdialog', {
      name: 'Delete 16oz PET Cup?',
    });
    expect(deletes()).toHaveLength(0);

    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(deletes()).toHaveLength(0);

    await user.click(screen.getByRole('button', { name: 'Delete stock item' }));
    await user.click(
      within(screen.getByRole('alertdialog')).getByRole('button', {
        name: 'Delete stock item',
      }),
    );
    expect(await screen.findByText('Inventory list')).toBeInTheDocument();
    expect(deletes()).toHaveLength(1);
  });

  it('CategoryWindow_WhenTypingInAnyField_KeepsFocusThere', async () => {
    fetchMock.mockImplementation(async (url) =>
      response(
        200,
        String(url).endsWith('/inventory/categories') ? [category] : [item],
      ),
    );
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={['/inventory?tab=categories']}>
        <InventoryPage />
      </MemoryRouter>,
    );
    await user.click(await screen.findByText('Categories', { selector: 'button' }));
    await user.click(await screen.findByRole('button', { name: 'Edit' }));
    await waitFor(() =>
      expect(screen.getByLabelText(/Category name/)).toHaveFocus(),
    );

    const weight = screen.getByLabelText(/Sort number/);
    await user.clear(weight);
    await user.type(weight, '2');
    await new Promise((resolve) => requestAnimationFrame(resolve));
    expect(weight).toHaveFocus();
    await user.keyboard('5');
    expect(weight).toHaveValue(25);
  });

  it('CategoryLimits_WhenOver_SaysSoBeforeSending', async () => {
    fetchMock.mockImplementation(async (url) =>
      response(
        200,
        String(url).endsWith('/inventory/categories') ? [category] : [item],
      ),
    );
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={['/inventory?tab=categories']}>
        <InventoryPage />
      </MemoryRouter>,
    );
    await user.click(await screen.findByText('Categories', { selector: 'button' }));
    await user.click(await screen.findByRole('button', { name: 'Edit' }));
    fireEvent.change(screen.getByLabelText(/Category name/), {
      target: { value: 'x'.repeat(256) },
    });
    fireEvent.change(screen.getByLabelText(/Sort number/), {
      target: { value: '2147483648' },
    });
    await user.click(screen.getByRole('button', { name: /^Save/ }));

    expect(screen.getByLabelText(/Category name/)).toHaveAccessibleDescription(
      'The category name can have at most 255 characters.',
    );
    expect(screen.getByLabelText(/Sort number/)).toHaveAccessibleDescription(
      'This sort number is too long. Enter a shorter one, such as 10.',
    );
    expect(
      fetchMock.mock.calls.filter(([, init]) => init?.method === 'PATCH'),
    ).toHaveLength(0);
  });

  it('ItemSave_WithWrongPar_MovesToTheFirstMarkedField', async () => {
    fetchMock.mockImplementation(async (url) =>
      response(
        200,
        String(url).endsWith('/inventory/categories') ? [category] : item,
      ),
    );
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={[`/inventory/items/${item.id}/edit`]}>
        <Routes>
          <Route
            path="/inventory/items/:id/edit"
            element={<InventoryItemEditorPage />}
          />
        </Routes>
      </MemoryRouter>,
    );
    const par = (await screen.findAllByRole('textbox', { name: /^Par quantity/ }))[0]!;
    await user.clear(par);
    await user.type(par, '1000001');
    await user.click(screen.getByRole('button', { name: /^Save/ }));

    await waitFor(() => expect(par).toHaveFocus());
    expect(par).toHaveAccessibleDescription(
      'Normal day par can be at most 1,000,000.',
    );
  });

  async function openItem(unit: string) {
    const saves: { unit: string }[] = [];
    fetchMock.mockImplementation(async (url, init) => {
      const { pathname } = new URL(String(url));
      if (init?.method === 'PATCH') saves.push(JSON.parse(String(init.body)));
      return response(
        200,
        pathname === '/inventory/categories' ? [category] : { ...item, unit },
      );
    });
    renderEditor(`/inventory/items/${item.id}/edit`);
    const list = await screen.findByLabelText(/^Unit/);
    const user = userEvent.setup();
    const save = async () => {
      await user.click(screen.getByRole('button', { name: 'Save stock item' }));
      await waitFor(() => expect(saves.length).toBeGreaterThan(0));
      return saves.at(-1)!.unit;
    };
    return { user, list, save, saves };
  }
  const ownUnit = () => screen.queryByLabelText(/^Your word for the unit/);

  it.each([
    ['pcs', 'pieces'],
    ['pc', 'pieces'],
    ['container', 'container'],
    ['bundle', 'bundle'],
    ['carton', 'carton'],
    ['cooler', 'cooler'],
    ['Cartons', 'carton'],
    ['boxes', 'box'],
    ['g', 'Another word…'],
    ['btl', 'Another word…'],
  ])(
    'ItemUnit_Saved%s_ShowsAs%sAndStaysAsItWas',
    async (unit, shown) => {
      const { user, list, save } = await openItem(unit);
      expect(list).toHaveDisplayValue(shown);
      expect(ownUnit()?.getAttribute('value') ?? unit).toBe(unit);
      expect(ownUnit() ?? list).not.toHaveFocus();
      await user.type(screen.getByDisplayValue(item.name), 's');
      expect(await save()).toBe(unit);
    },
  );

  it('ItemUnit_WithAnotherWord_SavesThatWord', async () => {
    const { user, list, save, saves } = await openItem('pcs');
    await user.selectOptions(list, 'Another word…');
    expect(ownUnit()).toHaveFocus();
    await user.click(screen.getByRole('button', { name: 'Save stock item' }));
    expect(ownUnit()).toBeInvalid();
    expect(list).not.toBeInvalid();
    expect(saves).toHaveLength(0);

    // "can" is in the list, and the box stays open on the way.
    await user.type(ownUnit()!, 'canister');
    expect(await screen.findByText(/^Old deliveries and wastage/)).toBeVisible();
    expect(await save()).toBe('canister');
  });

  it('ItemUnit_BackToTheList_SavesTheChoice', async () => {
    const { user, list, save } = await openItem('btl');
    await user.selectOptions(list, 'bottle');
    expect(ownUnit()).not.toBeInTheDocument();
    expect(await save()).toBe('bottle');
  });

  it.each(['ml', 'g', 'oz', 'Litre'])(
    'ItemUnit_WithMeasure%s_WarnsAndStillSaves',
    async (unit) => {
      const { user, list, save } = await openItem('pcs');
      await user.selectOptions(list, 'Another word…');
      expect(screen.queryByText(/^This is a measure/)).not.toBeInTheDocument();
      await user.type(ownUnit()!, unit);
      expect(await screen.findByText(/^This is a measure/)).toBeVisible();
      expect(await save()).toBe(unit);
    },
  );

  it('ItemUnit_FromMeasureToWord_SaysHowOldAmountsAreRead', async () => {
    const { user, list } = await openItem('g');
    await user.selectOptions(list, 'container');
    expect(screen.getByText(/^Old deliveries/)).toHaveTextContent(
      'Old deliveries and wastage can then be read as containers, not g: 500 g become 500 containers. Check them on the Deliveries page before you save.',
    );
    expect(screen.queryByText(/do not change/)).not.toBeInTheDocument();
  });

  it('ItemUnit_FromWordToWord_SaysTheNumbersStay', async () => {
    const { user, list } = await openItem('carton');
    await user.selectOptions(list, 'box');
    expect(screen.getByText(/^Old deliveries/)).toHaveTextContent(
      /Their numbers do not change\.$/,
    );
  });

  it('ItemUnit_StartsLikeAMeasure_DoesNotWarnOnTheWay', async () => {
    const { user, list } = await openItem('pcs');
    await user.selectOptions(list, 'Another word…');
    for (const letter of 'galon') {
      await user.keyboard(letter);
      expect(screen.queryByText(/^This is a measure/)).not.toBeInTheDocument();
    }
    expect(await screen.findByText(/^Old deliveries/)).toBeVisible();
    expect(screen.queryByText(/^This is a measure/)).not.toBeInTheDocument();
  });

  it('ItemUnit_ForAHowFullItem_SaysWhereStaffSeeIt', async () => {
    const { user, list } = await openItem('bottle');
    expect(list).toHaveAccessibleDescription(
      'The word staff see beside the number.',
    );
    await user.click(screen.getByRole('switch', { name: /^Reconciled/ }));
    await user.click(screen.getByRole('radio', { name: /^Level/ }));
    expect(list).toHaveAccessibleDescription(
      'Staff see this word under the item name. Beside the storage number they see the pack name.',
    );
  });

  it('ItemUnit_AnotherSpelling_SaysNothingAboutOldDeliveries', async () => {
    const { user, list } = await openItem('Cartons');
    await user.selectOptions(list, 'Another word…');
    await user.type(ownUnit()!, 'carton');
    expect(screen.queryByText(/^Old deliveries/)).not.toBeInTheDocument();
  });

  it('ItemPar_WithCommaOrPoint_ReadsItLikeTheSizes', async () => {
    const { user } = await openItem('carton');
    const par = within(
      screen.getByRole('group', { name: 'Normal day (cartons)' }),
    ).getByRole('textbox', { name: /^Par quantity/ });
    await user.clear(par);
    await user.type(par, '1.5');
    expect(par).toHaveAccessibleDescription(
      'Normal day par must be a whole number, 0 or more.',
    );
    await user.clear(par);
    await user.type(par, '1,000');
    expect(par).not.toBeInvalid();
    await user.click(screen.getByRole('button', { name: 'Save stock item' }));
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.map(([, init]) => String(init?.body)),
      ).toContainEqual(expect.stringContaining('"parQty":1000')),
    );
  });

  it('CategoryDelete_WhenTapped_AsksFirst', async () => {
    fetchMock.mockImplementation(async (url, init) => {
      if (init?.method === 'DELETE') return response(204);
      return response(
        200,
        String(url).endsWith('/inventory/categories') ? [category] : [item],
      );
    });
    const deletes = () =>
      fetchMock.mock.calls.filter(([, init]) => init?.method === 'DELETE');
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={['/inventory?tab=categories']}>
        <InventoryPage />
      </MemoryRouter>,
    );
    await user.click(await screen.findByText('Categories', { selector: 'button' }));
    await user.click(await screen.findByRole('button', { name: 'Edit' }));
    await user.click(screen.getByRole('button', { name: 'Delete category' }));
    expect(deletes()).toHaveLength(0);
    await user.click(
      within(
        screen.getByRole('alertdialog', { name: 'Delete Cups?' }),
      ).getByRole('button', { name: 'Delete category' }),
    );
    await waitFor(() =>
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument(),
    );
    expect(deletes()).toHaveLength(1);
  });

  it('renders saved level targets as independent level controls', async () => {
    fetchMock.mockImplementation(async (url) => {
      const path = new URL(String(url)).pathname;
      if (path === '/inventory/categories') return response(200, [category]);
      if (path === `/inventory/items/${item.id}`) return response(200, levelItem);
      return response(200, []);
    });
    renderEditor(`/inventory/items/${item.id}/edit`);

    await screen.findByRole('heading', { name: 'Edit Vanilla Syrup' });
    const normal = screen.getByRole('group', { name: 'Normal day' });
    const peak = screen.getByRole('group', { name: 'Peak day' });
    expect(within(normal).getAllByRole('radio')).toHaveLength(8);
    expect(within(normal).getByRole('radio', { name: 'Half' })).toBeChecked();
    expect(
      within(peak).getByRole('radio', { name: 'Three-quarters' }),
    ).toBeChecked();
    expect(screen.queryByLabelText(/Par quantity/)).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Low threshold')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Urgent threshold')).not.toBeInTheDocument();
  });

  it('keeps quantity par fields unchanged for quantity-counted items', async () => {
    fetchMock.mockImplementation(async (url) => {
      const path = new URL(String(url)).pathname;
      if (path === '/inventory/categories') return response(200, [category]);
      if (path === `/inventory/items/${item.id}`) {
        return response(200, editableQuantityItem);
      }
      return response(200, []);
    });
    renderEditor(`/inventory/items/${item.id}/edit`);

    await screen.findByRole('heading', { name: 'Edit 16oz PET Cup' });
    expect(screen.getAllByLabelText(/Par quantity/)).toHaveLength(2);
    expect(screen.getAllByLabelText('Low threshold')).toHaveLength(2);
    expect(screen.getAllByLabelText('Urgent threshold')).toHaveLength(2);
    expect(screen.queryByRole('radio', { name: 'Half' })).not.toBeInTheDocument();
  });

  it('re-presents the selected count method before save and restores draft values', async () => {
    fetchMock.mockImplementation(async (url) => {
      const path = new URL(String(url)).pathname;
      if (path === '/inventory/categories') return response(200, [category]);
      if (path === `/inventory/items/${item.id}`) {
        return response(200, editableQuantityItem);
      }
      return response(200, []);
    });
    const user = userEvent.setup();
    renderEditor(`/inventory/items/${item.id}/edit`);

    await screen.findByRole('heading', { name: 'Edit 16oz PET Cup' });
    const normalPar = screen.getAllByLabelText(/Par quantity/)[0]!;
    await user.clear(normalPar);
    await user.type(normalPar, '125');
    await user.click(screen.getByRole('radio', { name: /Level/ }));

    expect(screen.queryByLabelText(/Par quantity/)).not.toBeInTheDocument();
    expect(screen.getAllByRole('radio', { name: 'Half' })).toHaveLength(2);
    expect(screen.getByText(/No quantity values were converted/)).toBeVisible();

    await user.click(screen.getByRole('radio', { name: /Quantity/ }));
    expect(screen.getAllByLabelText(/Par quantity/)[0]).toHaveValue('125');
    expect(screen.getByText(/quantity entries.*are restored/i)).toBeVisible();
  });

  it('saves distinct Normal and Peak level targets without quantity fields', async () => {
    fetchMock.mockImplementation(async (url, init) => {
      const path = new URL(String(url)).pathname;
      if (path === '/inventory/categories') return response(200, [category]);
      if (path === `/inventory/items/${item.id}` && init?.method === 'PATCH') {
        return response(200, levelItem);
      }
      if (path === `/inventory/items/${item.id}`) return response(200, levelItem);
      if (path.includes('/par-levels/')) return response(200, {});
      return response(200, []);
    });
    const user = userEvent.setup();
    renderEditor(`/inventory/items/${item.id}/edit`);

    await screen.findByRole('heading', { name: 'Edit Vanilla Syrup' });
    const normal = screen.getByRole('group', { name: 'Normal day' });
    const peak = screen.getByRole('group', { name: 'Peak day' });
    await user.click(within(normal).getByRole('radio', { name: 'Low' }));
    await user.click(within(peak).getByRole('radio', { name: 'Full' }));
    expect(within(normal).getByRole('radio', { name: 'Low' })).toBeChecked();
    expect(within(peak).getByRole('radio', { name: 'Full' })).toBeChecked();

    await user.click(screen.getByRole('button', { name: 'Save stock item' }));
    await screen.findByText('Inventory list');
    const parCalls = fetchMock.mock.calls.filter(([url]) =>
      String(url).includes('/par-levels/'),
    );
    expect(JSON.parse(String(parCalls[0]?.[1]?.body))).toEqual({
      parLevel: StockLevel.LOW,
    });
    expect(JSON.parse(String(parCalls[1]?.[1]?.body))).toEqual({
      parLevel: StockLevel.FULL,
    });
  });

  it('blocks save and identifies an unset level day without clearing selections', async () => {
    fetchMock.mockImplementation(async (url) => {
      const path = new URL(String(url)).pathname;
      if (path === '/inventory/categories') return response(200, [category]);
      if (path === `/inventory/items/${item.id}`) {
        return response(200, editableQuantityItem);
      }
      return response(200, []);
    });
    const user = userEvent.setup();
    renderEditor(`/inventory/items/${item.id}/edit`);

    await screen.findByRole('heading', { name: 'Edit 16oz PET Cup' });
    await user.click(screen.getByRole('radio', { name: /Level/ }));
    const normal = screen.getByRole('group', { name: 'Normal day' });
    const peak = screen.getByRole('group', { name: 'Peak day' });
    await user.click(within(normal).getByRole('radio', { name: 'Quarter' }));
    await user.click(screen.getByRole('button', { name: 'Save stock item' }));

    expect(await screen.findByText('Choose a level for Peak day.')).toBeVisible();
    expect(peak).toHaveAttribute('aria-invalid', 'true');
    expect(within(normal).getByRole('radio', { name: 'Quarter' })).toBeChecked();
    expect(
      fetchMock.mock.calls.some(([, init]) => init?.method === 'PATCH'),
    ).toBe(false);
  });

  it('maps a rejected par write to the affected day control and keeps the form populated', async () => {
    fetchMock.mockImplementation(async (url, init) => {
      const path = new URL(String(url)).pathname;
      if (path === '/inventory/categories') return response(200, [category]);
      if (path === `/inventory/items/${item.id}` && init?.method === 'PATCH') {
        return response(200, levelItem);
      }
      if (path === `/inventory/items/${item.id}`) return response(200, levelItem);
      if (path.endsWith(`/par-levels/${DayType.NORMAL}`)) {
        return response(400, {
          message: 'Level-counted items require a level target',
          field: 'parLevel',
          reason: 'PAR_VALUE_REQUIRED',
        });
      }
      if (path.includes('/par-levels/')) return response(200, {});
      return response(200, []);
    });
    const user = userEvent.setup();
    renderEditor(`/inventory/items/${item.id}/edit`);

    await screen.findByRole('heading', { name: 'Edit Vanilla Syrup' });
    await user.click(screen.getByRole('button', { name: 'Save stock item' }));

    expect(
      await screen.findByText(
        'Normal day: Level-counted items require a level target',
      ),
    ).toBeVisible();
    const normal = screen.getByRole('group', { name: 'Normal day' });
    expect(normal).toHaveAttribute('aria-invalid', 'true');
    expect(within(normal).getByRole('radio', { name: 'Half' })).toBeChecked();
    expect(screen.getByRole('heading', { name: 'Edit Vanilla Syrup' })).toBeVisible();
  });
});

describe('par-level validation', () => {
  it('accepts zero and equal Urgent, Low, and Par values', () => {
    expect(
      validateParDraft(
        { parQty: '0', parLevel: '', lowThreshold: '0', urgentThreshold: '0' },
        'Normal day',
        CountMethod.QUANTITY,
      ),
    ).toEqual({
      input: { parQty: 0, lowThreshold: 0, urgentThreshold: 0 },
      errors: {},
    });
  });

  it('takes a Par of 1,000,000 and not more', () => {
    const par = (parQty: string) =>
      validateParDraft(
        { parQty, parLevel: '', lowThreshold: '', urgentThreshold: '' },
        'Normal day',
        CountMethod.QUANTITY,
      ).errors.parQty;
    expect(par('1000000')).toBeUndefined();
    expect(par('1000001')).toBe('Normal day par can be at most 1,000,000.');
  });

  it('rejects an Urgent threshold without Low and ordering violations', () => {
    expect(
      validateParDraft(
        { parQty: '10', parLevel: '', lowThreshold: '', urgentThreshold: '2' },
        'Peak day',
        CountMethod.QUANTITY,
      ).errors.urgentThreshold,
    ).toBe('Enter Peak day Low before adding Urgent.');
    expect(
      validateParDraft(
        { parQty: '10', parLevel: '', lowThreshold: '8', urgentThreshold: '9' },
        'Peak day',
        CountMethod.QUANTITY,
      ).errors.urgentThreshold,
    ).toBe('Peak day Urgent must be less than or equal to Low.');
  });

  it('requires a closed-stock-level value for level pars', () => {
    expect(
      validateParDraft(
        { parQty: '', parLevel: '', lowThreshold: '', urgentThreshold: '' },
        'Normal day',
        CountMethod.LEVEL,
      ),
    ).toEqual({
      errors: { parLevel: 'Choose a level for Normal day.' },
    });
    expect(
      validateParDraft(
        {
          parQty: '',
          parLevel: StockLevel.TWO_THIRDS,
          lowThreshold: '',
          urgentThreshold: '',
        },
        'Peak day',
        CountMethod.LEVEL,
      ),
    ).toEqual({
      input: { parLevel: StockLevel.TWO_THIRDS },
      errors: {},
    });
  });
});
