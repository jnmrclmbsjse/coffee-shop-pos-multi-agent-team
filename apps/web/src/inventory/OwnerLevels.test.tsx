import { CountMethod, DayType, StockLevel } from '@coffee-shop/shared';
import { render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RestockNeedsPanel } from '../reporting/components';
import { InventoryItemEditorPage } from './InventoryItemEditorPage';
import { InventoryPage } from './InventoryPage';

const category = { id: 'syrups', name: 'Syrups', sortWeight: 10, active: true, itemCount: 2 };
const target = (dayType: DayType, parLevel: StockLevel | null) => ({
  id: dayType,
  inventoryItemId: 'vanilla',
  dayType,
  parQty: parLevel === null ? 100 : null,
  parLevel,
  lowThreshold: null,
  urgentThreshold: null,
});
const vanilla = {
  id: 'vanilla',
  sku: 'VANILLA',
  name: 'Vanilla Syrup',
  categoryId: category.id,
  category,
  unit: 'bottle',
  size: null,
  countMethod: CountMethod.LEVEL,
  critical: false,
  reconciled: false,
  active: true,
  parLevels: [
    target(DayType.NORMAL, StockLevel.HALF),
    target(DayType.PEAK, StockLevel.THREE_QUARTERS),
  ],
};
const cup = {
  ...vanilla,
  id: 'cup',
  name: '16oz PET Cup',
  unit: 'pcs',
  countMethod: CountMethod.QUANTITY,
  parLevels: [target(DayType.NORMAL, null)],
};

const drawings = (element: HTMLElement) => element.querySelectorAll('.level-drawing');

/** OwnerLevel_ShowsDrawingAndWords, on each page that shows a level. */
describe('Levels on the owner pages', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', async (url: string) => {
      const path = new URL(url).pathname;
      let body: unknown = [vanilla, cup];
      if (path.endsWith('/categories')) body = [category];
      if (path.endsWith('/vanilla')) body = vanilla;
      return new Response(JSON.stringify(body), {
        headers: { 'Content-Type': 'application/json' },
      });
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('shows the targets in the item list, and no drawing for an item in numbers', async () => {
    render(<InventoryPage />, { wrapper: MemoryRouter });

    const row = await screen.findByRole('row', { name: /Vanilla Syrup/ });
    expect(within(row).getByText('Half')).toBeInTheDocument();
    expect(within(row).getByText('Three-quarters')).toBeInTheDocument();
    expect(drawings(row)).toHaveLength(2);
    expect(drawings(screen.getByRole('row', { name: /16oz PET Cup/ }))).toHaveLength(0);
  });

  it('shows both in the target choices, with no switch', async () => {
    render(
      <MemoryRouter initialEntries={['/inventory/items/vanilla/edit']}>
        <Routes>
          <Route path="/inventory/items/:id/edit" element={<InventoryItemEditorPage />} />
        </Routes>
      </MemoryRouter>,
    );

    const normal = await screen.findByRole('group', { name: 'Normal day' });
    expect(within(normal).getByRole('radio', { name: 'Half' })).toBeChecked();
    expect(within(normal).getByText('Two-thirds')).toBeInTheDocument();
    expect(drawings(normal)).toHaveLength(8);
    expect(screen.queryByRole('radio', { name: 'Pictures' })).not.toBeInTheDocument();
  });

  it('shows both in the daily inventory report', () => {
    render(
      <RestockNeedsPanel
        businessDate="2026-12-28"
        location="UCM Coffee Studio"
        restock={
          {
            hasCount: true,
            selectedPhase: 'close',
            selectedCountRecordedAt: '2026-12-28T13:42:00Z',
            rows: [
              {
                inventoryItemId: 'vanilla',
                itemName: 'Vanilla Syrup',
                critical: false,
                countMethod: CountMethod.LEVEL,
                quantity: null,
                level: StockLevel.QUARTER,
                par: null,
                parLevel: StockLevel.FULL,
                status: 'LOW',
                notes: null,
              },
            ],
          } as never
        }
      />,
    );

    const row = screen.getByRole('row', { name: /Vanilla Syrup/ });
    expect(within(row).getByText('Quarter')).toBeInTheDocument();
    expect(within(row).getByText('Full')).toBeInTheDocument();
    expect(drawings(row)).toHaveLength(2);
  });
});
