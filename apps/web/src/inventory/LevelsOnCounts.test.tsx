import {
  cents,
  CountMethod,
  DayType,
  NO_ITEM_SIZES,
  StockLevel,
  type CountSheetItem,
  type StockCountPhase,
  type SubmitStockCountInput,
  type SubmittedStockCount,
} from '@coffee-shop/shared';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SignedInAs } from '../auth/session-test-utils';
import { ClosingCountPage, OpeningCountPage } from './StaffInventoryPages';

const straws: CountSheetItem = {
  ...NO_ITEM_SIZES,
  id: 'straws',
  name: 'Straws',
  size: null,
  unit: 'pcs',
  countMethod: CountMethod.QUANTITY,
  critical: true,
  reconciled: false,
  categoryId: 'bar',
  categoryName: 'Bar',
  lastStorageQuarters: null,
  lastStoragePackQuarters: null,
  lastStorageDate: null,
};
const milk = { ...straws, id: 'milk', name: 'Milk', unit: 'carton', openOneMeasured: true };
const syrup = {
  ...straws,
  id: 'syrup',
  name: 'Syrup',
  unit: 'bottle',
  countMethod: CountMethod.LEVEL,
};

const saved = (phase: StockCountPhase): SubmittedStockCount => {
  const line = {
    quantity: null,
    level: null,
    openLevel: null,
    storageQuarters: null,
    storageByPack: null,
    totalQuantity: null,
    notes: null,
  };
  return {
    id: 'count-1',
    locationId: null,
    businessDate: '2026-07-30',
    phase,
    submittedByStaffMemberId: 'maya',
    submittedByNameSnapshot: 'Maya',
    shiftLeadStaffMemberId: null,
    shiftLeadNameSnapshot: null,
    notes: null,
    recordedAt: '2026-07-30T12:00:00.000Z',
    cutOffAt: '2026-07-30T12:00:00.000Z',
    lines: [
      { ...line, inventoryItemId: 'syrup', itemName: 'Syrup', level: StockLevel.HALF },
      {
        ...line,
        inventoryItemId: 'milk',
        itemName: 'Milk',
        quantity: 9,
        openLevel: StockLevel.LOW,
      },
    ],
  };
};

describe.each(['open', 'close'] as const)('Levels on the count sheet: %s', (phase) => {
  const user = userEvent.setup();
  let sent: SubmitStockCountInput | null;

  beforeEach(() => {
    sent = null;
    window.localStorage.clear();
    vi.useFakeTimers({ toFake: ['Date'] });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  async function show(
    items: CountSheetItem[],
    submittedCount: SubmittedStockCount | null = null,
  ) {
    const json = (body: unknown) =>
      new Response(JSON.stringify(body), {
        headers: { 'Content-Type': 'application/json' },
      });
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      const path = new URL(url).pathname;
      if (path.endsWith('/staff')) return json([{ id: 'maya', displayName: 'Maya' }]);
      if (path.endsWith('-sheet')) {
        return json({
          phase,
          businessDay: {
            isOpen: true,
            businessDate: '2026-07-30',
            dayType: DayType.NORMAL,
            openingFloatCents: cents(0),
            openedByDisplayName: 'Maya',
            openedAt: '2026-07-30T00:00:00.000Z',
          },
          items,
          submittedCount,
          lastClosingCount: null,
        });
      }
      sent = JSON.parse(String(init!.body)) as SubmitStockCountInput;
      return json(saved(phase));
    });
    render(
      <SignedInAs staffMemberId="maya">
        <MemoryRouter>
          {phase === 'open' ? <OpeningCountPage /> : <ClosingCountPage />}
        </MemoryRouter>
      </SignedInAs>,
    );
    await screen.findByText(items[0]!.name);
  }

  const radio = (name: string) => screen.getByRole('radio', { name });
  const syrupLevel = () => within(screen.getByRole('group', { name: 'Level for Syrup' }));
  const openCarton = () =>
    within(screen.getByRole('group', { name: 'How full is the open carton? (Milk)' }));
  const drawings = () => document.querySelectorAll('.level-drawing');
  const later = () => vi.setSystemTime(Date.now() + 1000);

  it('changes every level at once, keeps the answers and sends the same level', async () => {
    await show([syrup, milk, straws]);
    expect(radio('Words')).toBeChecked();
    expect(drawings()).toHaveLength(0);
    await user.click(syrupLevel().getByRole('radio', { name: 'Half' }));

    await user.click(radio('Pictures'));
    expect(drawings()).toHaveLength(16);
    expect(syrupLevel().getByRole('radio', { name: 'Half' })).toBeChecked();
    later();
    await user.type(screen.getByLabelText(/^Quantity for Milk/), '9');
    await user.click(openCarton().getByRole('radio', { name: 'Low' }));
    await user.click(screen.getByRole('button', { name: /^Submit (open|clos)ing/ }));
    await user.click(screen.getByRole('button', { name: 'Submit anyway' }));

    expect(sent!.lines).toEqual([
      expect.objectContaining({ inventoryItemId: 'syrup', level: 'HALF' }),
      expect.objectContaining({ inventoryItemId: 'milk', quantity: 9, openLevel: 'LOW' }),
    ]);
    // Saved: only read, so no switch, and one drawing for each level.
    await screen.findByText('Count submitted');
    expect(screen.queryByRole('radio')).not.toBeInTheDocument();
    expect(drawings()).toHaveLength(2);
    expect(screen.getByText('Half')).toBeVisible();
  });

  it('has the switch only at the step that asks for a level', async () => {
    await show([milk]);
    await user.click(radio('Pictures'));
    await user.click(screen.getByRole('button', { name: '2. Storage' }));
    expect(screen.queryByRole('radio')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '1. Counter' }));
    expect(radio('Pictures')).toBeChecked();
    expect(drawings()).toHaveLength(8);
  });

  it('does not submit the count with Return on the switch', async () => {
    await show([syrup]);
    await user.click(syrupLevel().getByRole('radio', { name: 'Half' }));
    await user.click(radio('Pictures'));
    await user.keyboard('{Enter}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(sent).toBeNull();
  });

  it('has no switch when no item has a level', async () => {
    await show([straws]);
    expect(screen.queryByRole('radio')).not.toBeInTheDocument();
  });

  it('changes the saved level of a correction with the switch', async () => {
    await show([syrup, milk], saved(phase));
    expect(drawings()).toHaveLength(0);
    await user.click(screen.getByRole('button', { name: /^Record another/ }));

    const savedLines = () => screen.getAllByText(/^Saved:/);
    const words = ['Saved: Half', 'Saved: 9 cartons, open one: Low'];
    const shown = () => savedLines().map((line) => line.textContent);
    const drawn = () => savedLines().map((line) => line.querySelectorAll('svg').length);
    expect(shown()).toEqual(words);
    expect(drawn()).toEqual([0, 0]);

    await user.click(radio('Pictures'));
    expect(shown()).toEqual(words);
    expect(drawn()).toEqual([1, 1]);
  });
});
