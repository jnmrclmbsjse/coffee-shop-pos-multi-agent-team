import { CountMethod, NO_ITEM_SIZES, StockBaseUnit } from '@coffee-shop/shared';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { InventoryItemEditorPage } from './InventoryItemEditorPage';

const category = { id: 'syrups', name: 'Syrups', sortWeight: 10, active: true, itemCount: 1 };
const syrup = {
  ...NO_ITEM_SIZES,
  id: 'syrup',
  sku: 'SYRUP',
  name: 'Hazelnut syrup',
  categoryId: category.id,
  category,
  unit: 'bottle',
  size: null,
  countMethod: CountMethod.LEVEL,
  baseUnit: StockBaseUnit.ML,
  fullSize: 360,
  packName: 'can',
  packSize: 360,
  critical: false,
  reconciled: false,
  active: true,
  suggestAtClosing: true,
  parLevels: ['NORMAL', 'PEAK'].map((dayType) => ({
    id: dayType,
    inventoryItemId: 'syrup',
    dayType,
    parQty: null,
    parLevel: 'HALF',
    lowThreshold: null,
    urgentThreshold: null,
  })),
};

describe('Show a suggestion at closing', () => {
  const user = userEvent.setup();
  afterEach(() => vi.unstubAllGlobals());

  async function open(item: object) {
    const saved: Record<string, unknown>[] = [];
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      const path = new URL(url).pathname;
      if (init?.method === 'PATCH') {
        saved.push(JSON.parse(String(init.body)) as Record<string, unknown>);
      }
      return new Response(
        JSON.stringify(path.endsWith('/categories') ? [category] : item),
        { headers: { 'Content-Type': 'application/json' } },
      );
    });
    render(
      <MemoryRouter initialEntries={['/inventory/items/syrup/edit']}>
        <Routes>
          <Route path="/inventory/items/:id/edit" element={<InventoryItemEditorPage />} />
          <Route path="/inventory" element={<p>Saved list</p>} />
        </Routes>
      </MemoryRouter>,
    );
    await screen.findByRole('switch', { name: 'Critical' });
    return saved;
  }
  const setting = () =>
    screen.queryByRole('switch', { name: 'Show a suggestion at closing' });
  const save = async () => {
    await user.click(screen.getByRole('button', { name: 'Save stock item' }));
    await screen.findByText('Saved list');
  };

  it('is on at the start, and is sent when the owner switches it off', async () => {
    const saved = await open(syrup);
    expect(setting()).toBeChecked();
    await user.click(setting()!);
    await save();
    expect(saved[0]).toMatchObject({ suggestAtClosing: false });
  });

  it('is not sent when it did not change, also to an older server', async () => {
    const older: Partial<typeof syrup> = { ...syrup };
    delete older.suggestAtClosing;
    const saved = await open(older);
    expect(setting()).toBeChecked();
    await save();
    await waitFor(() => expect(saved).not.toHaveLength(0));
    expect(saved[0]).not.toHaveProperty('suggestAtClosing');
  });

  it('is not there for cups and lids, or without a size', async () => {
    await open({ ...syrup, fullSize: null });
    expect(setting()).toBeNull();
    await user.type(
      screen.getByLabelText('The open one, when full, holds (ml)'),
      '360',
    );
    expect(setting()).toBeInTheDocument();
    await user.click(screen.getByRole('switch', { name: 'Reconciled' }));
    expect(setting()).toBeNull();
  });
});
