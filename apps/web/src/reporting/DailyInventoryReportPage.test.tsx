import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Link, MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  cents,
  CountMethod,
  DayType,
  StockLevel,
  type DailyInventoryReport,
} from '@coffee-shop/shared';
import { DailyInventoryReportPage } from './DailyInventoryReportPage';

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}

function renderPage(search = '') {
  return render(
    <MemoryRouter initialEntries={[`/reports/daily-inventory${search}`]}>
      <DailyInventoryReportPage />
    </MemoryRouter>,
  );
}

function reconciliationRow(
  overrides: Partial<DailyInventoryReport['reconciliation'][number]> = {},
): DailyInventoryReport['reconciliation'][number] {
  return {
    inventoryItemId: 'cup-8',
    itemName: '8 oz hot cup',
    openingQty: 12,
    deliveriesQty: 3,
    wastageQty: 1,
    soldQty: 14,
    expectedQty: 0,
    actualQty: 0,
    varianceQty: 0,
    ...overrides,
  };
}

function restockRow(
  overrides: Partial<DailyInventoryReport['restock']['rows'][number]> = {},
): DailyInventoryReport['restock']['rows'][number] {
  return {
    inventoryItemId: 'item',
    itemName: 'Item',
    critical: false,
    countMethod: CountMethod.QUANTITY,
    quantity: 2,
    level: null,
    par: 10,
    parLevel: null,
    status: 'LOW',
    notes: null,
    ...overrides,
  };
}

function dailyReport(
  overrides: Partial<DailyInventoryReport> = {},
): DailyInventoryReport {
  return {
    businessDate: '2026-07-26',
    locationId: null,
    hasInventoryInformation: true,
    reconciliation: [reconciliationRow()],
    countNotes: [],
    restock: {
      businessDay: {
        isOpen: false,
        businessDate: '2026-07-26',
        dayType: DayType.NORMAL,
        openingFloatCents: cents(0),
        openedByDisplayName: 'Maya Santos',
        openedAt: '2026-07-26T00:00:00.000Z',
      },
      hasCount: true,
      selectedPhase: 'close',
      selectedCountId: 'closing-count',
      selectedCountRecordedAt: '2026-07-26T13:42:00.000Z',
      rows: [],
    },
    ...overrides,
  };
}

vi.mock('../inventory/IngredientGuidePanel', () => ({
  IngredientGuidePanel: () => <p>Ingredients</p>,
}));
vi.mock('../inventory/StockGapsPanel', () => ({ StockGapsPanel: () => null }));

describe('daily inventory report page', () => {
  const fetchMock = vi.fn<typeof fetch>();

  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date('2026-07-25T16:00:00.000Z'));
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it.each([
    ['the day of the link', '?date=2026-07-20', '2026-07-20'],
    ['today without a day', '', '2026-07-26'],
    ['today for a day that does not exist', '?date=2026-02-30', '2026-07-26'],
    ['today for other words', '?date=yesterday', '2026-07-26'],
    ['today for a day that has not come yet', '?date=2026-07-27', '2026-07-26'],
  ])('opens on %s', async (_, search, businessDate) => {
    fetchMock.mockImplementation(async () =>
      jsonResponse(dailyReport({ businessDate })),
    );
    renderPage(search);

    expect(screen.getByLabelText('Business date')).toHaveValue(businessDate);
    await waitFor(() =>
      expect(fetchMock.mock.calls.map(([url]) => String(url))).toContainEqual(
        expect.stringContaining(`/daily-inventory?date=${businessDate}`),
      ),
    );
  });

  it('CupsLink_ForADayWithoutCounts_LandsOnTheExplanation', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(
        dailyReport({
          hasInventoryInformation: false,
          hasSales: false,
          reconciliation: [],
        }),
      ),
    );
    renderPage('?date=2026-07-26#cup-gaps');

    const heading = await screen.findByRole('heading', {
      name: 'Nothing was counted or sold on this day',
    });
    await waitFor(() => expect(heading).toHaveFocus());
    expect(screen.queryByText(/Gaps in cups/)).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('shows both phases of session notes, attributed, marking corrections', async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse(
        dailyReport({
          countNotes: [
            {
              stockCountId: 'open-count',
              phase: 'open',
              notes: 'Chest freezer reading 4C.',
              submittedByNameSnapshot: 'Maya Santos',
              recordedAt: '2026-07-26T01:00:00.000Z',
              isCorrection: false,
              itemNotes: [],
            },
            {
              stockCountId: 'close-count',
              phase: 'close',
              notes: 'Recount after the late delivery.',
              submittedByNameSnapshot: 'Ana Cruz',
              recordedAt: '2026-07-26T13:00:00.000Z',
              isCorrection: true,
              itemNotes: [],
            },
          ],
        }),
      ),
    );

    renderPage();

    expect(
      await screen.findByRole('heading', { name: 'Inventory session notes' }),
    ).toBeInTheDocument();

    // Scoped to the panel: the report renders staff names elsewhere too (the
    // business day's openedByDisplayName), so a page-wide text query would
    // match the wrong node and pass for the wrong reason.
    const panel = within(
      screen.getByRole('region', { name: 'Inventory session notes' }),
    );
    expect(panel.getByText('Chest freezer reading 4C.')).toBeInTheDocument();
    expect(
      panel.getByText('Recount after the late delivery.'),
    ).toBeInTheDocument();
    expect(panel.getByText('Opening')).toBeInTheDocument();
    expect(panel.getByText('Closing')).toBeInTheDocument();
    expect(panel.getByText(/Maya Santos/)).toBeInTheDocument();
    expect(panel.getByText(/Ana Cruz/)).toBeInTheDocument();
    // Append-only counts mean a day can carry an original and a correction.
    // Without the label the two notes read as a contradiction.
    expect(panel.getByText('Correction')).toBeInTheDocument();
  });

  it('shows item notes in the restock table, not repeated in the notes panel', async () => {
    const base = dailyReport();
    fetchMock.mockResolvedValueOnce(
      jsonResponse(
        dailyReport({
          restock: {
            ...base.restock,
            rows: [
              restockRow({
                inventoryItemId: 'lids',
                itemName: '8 oz lids',
                status: 'LOW',
                notes: '3 cracked, set aside',
              }),
            ],
          },
          countNotes: [
            {
              // The same count the table is built from.
              stockCountId: 'closing-count',
              phase: 'close',
              notes: null,
              itemNotes: [
                {
                  inventoryItemId: 'lids',
                  itemName: '8 oz lids',
                  notes: '3 cracked, set aside',
                },
              ],
              submittedByNameSnapshot: 'Ana Cruz',
              recordedAt: '2026-07-26T13:42:00.000Z',
              isCorrection: false,
            },
          ],
        }),
      ),
    );

    renderPage();

    const table = await screen.findByRole('table', {
      name: /Items below their restock threshold/,
    });
    expect(
      within(table).getByRole('columnheader', { name: 'Notes' }),
    ).toBeInTheDocument();
    expect(within(table).getByText('3 cracked, set aside')).toBeInTheDocument();

    // A count whose only notes are shown in the table leaves no entry behind.
    const panel = within(
      screen.getByRole('region', { name: 'Inventory session notes' }),
    );
    expect(panel.queryByText('3 cracked, set aside')).not.toBeInTheDocument();
    expect(panel.getByText('No session notes for this day')).toBeInTheDocument();
  });

  it("keeps a different count's item notes in the panel so they are not lost", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse(
        dailyReport({
          countNotes: [
            {
              // The table uses the closing count; this is the opening one.
              stockCountId: 'opening-count',
              phase: 'open',
              notes: null,
              itemNotes: [
                {
                  inventoryItemId: 'beans',
                  itemName: 'House blend beans',
                  notes: 'Bag split in transit',
                },
              ],
              submittedByNameSnapshot: 'Maya Santos',
              recordedAt: '2026-07-26T01:00:00.000Z',
              isCorrection: false,
            },
          ],
        }),
      ),
    );

    renderPage();

    const panel = within(
      await screen.findByRole('region', { name: 'Inventory session notes' }),
    );
    expect(panel.getByText('House blend beans')).toBeInTheDocument();
    expect(panel.getByText('Bag split in transit')).toBeInTheDocument();
  });

  it('states plainly when no note was recorded', async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse(dailyReport({ countNotes: [] })),
    );

    renderPage();

    expect(
      await screen.findByText('No session notes for this day'),
    ).toBeInTheDocument();
  });

  it('renders recorded zeroes separately from every unavailable count combination', async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse(
        dailyReport({
          reconciliation: [
            reconciliationRow(),
            reconciliationRow({
              inventoryItemId: 'missing-opening',
              itemName: 'Missing opening',
              openingQty: null,
              expectedQty: null,
              actualQty: 8,
              varianceQty: null,
            }),
            reconciliationRow({
              inventoryItemId: 'missing-closing',
              itemName: 'Missing closing',
              expectedQty: 4,
              actualQty: null,
              varianceQty: null,
            }),
            reconciliationRow({
              inventoryItemId: 'missing-both',
              itemName: 'Missing both',
              openingQty: null,
              expectedQty: null,
              actualQty: null,
              varianceQty: null,
            }),
          ],
        }),
      ),
    );
    renderPage();

    const table = await screen.findByRole('table', {
      name: /Cup and lid counts for 26 Jul 2026/,
    });
    const rows = within(table).getAllByRole('row');

    expect(within(rows[1]!).getAllByText('0')).toHaveLength(3);
    expect(within(rows[1]!).getByText('Even')).toBeInTheDocument();
    expect(
      within(rows[2]!).getByLabelText(/opening count not submitted/),
    ).toHaveTextContent('Unavailable');
    expect(
      within(rows[2]!).getByLabelText(/expected closing cannot be calculated/),
    ).toHaveTextContent('Unavailable');
    expect(
      within(rows[3]!).getByLabelText(/closing count not submitted/),
    ).toHaveTextContent('Unavailable');
    expect(
      within(rows[4]!).getAllByText('Unavailable'),
    ).toHaveLength(4);
    expect(within(rows[2]!).queryByText('0')).not.toBeInTheDocument();
    expect(screen.getByText(/It is not the same as a count of zero/)).toBeInTheDocument();
  });

  it('ReportDay_IsInTheAddressAndFollowsIt', async () => {
    fetchMock.mockImplementation(async () => jsonResponse(dailyReport()));
    function Address() {
      return <output>{useLocation().search}</output>;
    }
    render(
      <MemoryRouter initialEntries={['/reports/daily-inventory?date=2026-07-20']}>
        <Link to="/reports/daily-inventory">Menu</Link>
        <DailyInventoryReportPage />
        <Address />
      </MemoryRouter>,
    );
    const day = screen.getByLabelText('Business date');
    expect(day).toHaveValue('2026-07-20');
    fireEvent.change(day, { target: { value: '2026-07-21' } });
    expect(document.querySelector('output')).toHaveTextContent('?date=2026-07-21');
    fireEvent.click(screen.getByRole('link', { name: 'Menu' }));
    expect(day).toHaveValue('2026-07-26');
    await waitFor(() =>
      expect(String(fetchMock.mock.calls.at(-1)![0])).toContain('2026-07-26'),
    );
  });

  it.each([
    ['nowhere', null, true],
    ['for an item', 4, false],
  ])(
    'RestockCount_WithStorageCounted_SaysWhenItIsTheCounterOnly (%s)',
    async (_where, storageQuarters, says) => {
      fetchMock.mockResolvedValueOnce(
        jsonResponse(
          dailyReport({
            restock: {
              ...dailyReport().restock,
              rows: [restockRow({ storageQuarters })],
            },
          }),
        ),
      );
      renderPage();
      await screen.findByRole('table', { name: /Items below their restock/ });
      const note = screen.queryByText(
        'Storage was not counted separately.', { exact: false },
      );
      expect(Boolean(note)).toBe(says);
    },
  );

  describe('once cups and lids are counted in two places', () => {
    const full = { counterQty: 40, storageQty: 100, totalQty: 140 };
    const half = { counterQty: 30, storageQty: null, totalQty: null };
    const both = (
      overrides: Partial<DailyInventoryReport['reconciliation'][number]>,
    ) =>
      reconciliationRow({
        basis: 'COUNTER_AND_STORAGE',
        openingCount: full,
        closingCount: { counterQty: 20, storageQty: 100, totalQty: 120 },
        startingPoint: { qty: 140, phase: 'open', businessDate: '2026-07-26' },
        openingQty: 140,
        deliveriesQty: 0,
        wastageQty: 0,
        soldQty: 18,
        expectedQty: 122,
        actualQty: 120,
        varianceQty: -2,
        ...overrides,
      });

    async function cellsOf(
      row: DailyInventoryReport['reconciliation'][number],
    ) {
      fetchMock.mockResolvedValueOnce(
        jsonResponse(dailyReport({ reconciliation: [row] })),
      );
      renderPage();
      const table = await screen.findByRole('table', {
        name: /Cup and lid counts/,
      });
      const cell = (label: string) =>
        table.querySelector(`tbody [data-label="${label}"]`)!;
      return cell;
    }

    it('CupReport_WithFullCounts_ShowsBothPlacesAndTheTotal', async () => {
      const cell = await cellsOf(both({}));
      expect(cell('Opening')).toHaveTextContent(
        /^140 ?Counter 40 · Storage 100$/,
      );
      expect(cell('Actual closing')).toHaveTextContent(
        /^120 ?Counter 20 · Storage 100$/,
      );
      expect(cell('Expected closing')).toHaveTextContent(/^122$/);
      expect(
        screen.getByText(/Expected closing is the starting total plus deliveries/),
      ).toBeInTheDocument();
    });

    it('CupReport_StartingFromAnEarlierCount_NamesIt', async () => {
      const cell = await cellsOf(
        both({
          openingCount: half,
          openingQty: null,
          startingPoint: { qty: 150, phase: 'close', businessDate: '2026-07-24' },
          expectedQty: 132,
          varianceQty: -12,
        }),
      );
      expect(cell('Opening')).toHaveTextContent(
        /^Half counted ?Counter 30 · Storage not counted$/,
      );
      expect(cell('Expected closing')).toHaveTextContent(
        /^132 ?From 150, closing count of 24 Jul 2026$/,
      );
    });

    it('CupReport_WithoutAFullCount_SaysWhatIsMissing', async () => {
      const cell = await cellsOf(
        both({
          openingCount: half,
          openingQty: null,
          startingPoint: null,
          expectedQty: null,
          closingCount: { counterQty: null, storageQty: 60, totalQty: null },
          actualQty: null,
          varianceQty: null,
        }),
      );
      expect(cell('Expected closing')).toHaveTextContent(/^No full count yet$/);
      expect(cell('Actual closing')).toHaveTextContent(
        /^Half counted ?Counter not counted · Storage 60$/,
      );
      expect(cell('Variance')).toHaveTextContent(/^Needs counter and storage$/);
    });

    it('CupReport_WithOnlyTheStartMissing_AsksForAnEarlierFullCount', async () => {
      const cell = await cellsOf(
        both({
          openingCount: half,
          openingQty: null,
          startingPoint: null,
          expectedQty: null,
          varianceQty: null,
        }),
      );
      expect(cell('Actual closing')).toHaveTextContent(/^120/);
      expect(cell('Variance')).toHaveTextContent(
        /^Needs an earlier full count$/,
      );
    });

    it('CupReport_OnAStorageDay_ExplainsTheWordsItShows', async () => {
      const cell = await cellsOf(
        both({
          openingCount: null,
          openingQty: null,
          startingPoint: null,
          expectedQty: null,
          closingCount: null,
          actualQty: null,
          varianceQty: null,
        }),
      );
      expect(cell('Opening')).toHaveTextContent(/^Not counted$/);
      expect(cell('Expected closing')).toHaveTextContent(/^No full count yet$/);
      expect(cell('Actual closing')).toHaveTextContent(/^Not counted$/);
      expect(cell('Variance')).toHaveTextContent(/^Needs counter and storage$/);
      const note = document.querySelector('.report-footnote')!;
      for (const words of ['Not counted', 'Half counted', 'No full count yet']) {
        expect(within(note as HTMLElement).getByText(words)).toBeVisible();
      }
      expect(note).not.toHaveTextContent('Unavailable');
    });

    it('CupReport_BeforeStorageWasCounted_KeepsTheOldWords', async () => {
      const cell = await cellsOf(
        reconciliationRow({
          basis: 'COUNTER_ONLY',
          openingCount: { counterQty: 12, storageQty: null, totalQty: null },
          closingCount: { counterQty: 0, storageQty: null, totalQty: null },
        }),
      );
      expect(cell('Opening')).toHaveTextContent(/^12$/);
      expect(cell('Actual closing')).toHaveTextContent(/^0$/);
      expect(
        screen.getByText(/Expected closing is opening plus deliveries/),
      ).toBeInTheDocument();
    });

    it('CupReport_WhenTheSavedClosingDiffers_ShowsNoPlaces', async () => {
      // The day closed with 120. A count that says otherwise is not its parts.
      const cell = await cellsOf(
        both({ closingCount: { counterQty: 25, storageQty: 100, totalQty: 125 } }),
      );
      expect(cell('Actual closing')).toHaveTextContent(/^120$/);
    });

    it('CupReport_WhenTheDayClosedWithoutAFullCount_ExplainsUnavailable', async () => {
      // Both places were counted only after the day had closed.
      const cell = await cellsOf(both({ actualQty: null, varianceQty: null }));
      expect(cell('Actual closing')).toHaveTextContent(/^Unavailable$/);
      expect(cell('Variance')).toHaveTextContent(/^Unavailable$/);
      expect(document.querySelector('.report-footnote')).toHaveTextContent(
        'Unavailable means that the day was closed without a full count.',
      );
    });
  });

  it('RestockCount_WithStorage_ShowsTotalAndPlaces', async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse(
        dailyReport({
          restock: {
            ...dailyReport().restock,
            rows: [
              restockRow({
                inventoryItemId: 'milk',
                itemName: 'Milk',
                quantity: 3,
                storageQuarters: 8,
                countedByPack: true,
                packName: 'case',
                totalQuantity: 27,
              }),
              restockRow({
                inventoryItemId: 'straws',
                itemName: 'Straws',
                quantity: 5,
                storageQuarters: 9,
                countedByPack: true,
                totalQuantity: null,
              }),
              restockRow({
                inventoryItemId: 'napkins',
                itemName: 'Napkins',
                quantity: 7,
                storageQuarters: null,
                totalQuantity: null,
              }),
              restockRow({
                inventoryItemId: 'syrup',
                itemName: 'Syrup',
                countMethod: CountMethod.LEVEL,
                quantity: null,
                level: StockLevel.HALF,
                par: null,
                parLevel: StockLevel.FULL,
                storageQuarters: 5,
                countedByPack: true,
                packName: 'bottle',
              }),
            ],
          },
        }),
      ),
    );
    renderPage();
    const table = await screen.findByRole('table', {
      name: /Items below their restock threshold/,
    });
    const counted = (name: RegExp) =>
      within(table)
        .getByRole('row', { name })
        .querySelector('[data-label="Counted amount"]')!;
    expect(counted(/Milk/)).toHaveTextContent(
      /^27 ?Counter 3 · Storage 2 cases$/,
    );
    // Without a size there is no total, so no number stands alone.
    expect(counted(/Straws/)).toHaveTextContent(
      /^Counter 5 · Storage 2¼ packs$/,
    );
    expect(counted(/Napkins/)).toHaveTextContent(
      /^Counter 7 · Storage not counted$/,
    );
    expect(counted(/Syrup/)).toHaveTextContent(
      /^Half ?Storage 1¼ bottles$/,
    );
  });

  it('shows quantity, level, par-less, urgency, and count provenance restock states', async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse(
        dailyReport({
          restock: {
            ...dailyReport().restock,
            rows: [
              {
                inventoryItemId: 'oat-milk',
                itemName: 'Oat milk',
                critical: true,
                countMethod: CountMethod.QUANTITY,
                quantity: 2,
                level: null,
                par: null,
                parLevel: null,
                status: 'URGENT',
                notes: null,
              },
              {
                inventoryItemId: 'chocolate',
                itemName: 'Chocolate powder',
                critical: false,
                countMethod: CountMethod.LEVEL,
                quantity: null,
                level: StockLevel.HALF,
                par: null,
                parLevel: null,
                status: 'BELOW_PAR',
                notes: null,
              },
            ],
          },
        }),
      ),
    );
    renderPage();

    expect(
      await screen.findByText(/uses the closing count submitted on 26 Jul 2026, 9:42 PM/),
    ).toBeInTheDocument();
    const table = screen.getByRole('table', { name: /Items below their restock threshold/ });
    const oatRow = within(table).getByRole('row', { name: /Oat milk/ });
    const levelRow = within(table).getByRole('row', { name: /Chocolate powder/ });
    expect(oatRow).toHaveTextContent('Oat milk Critical2UnavailableUrgent');
    expect(levelRow).toHaveTextContent('Chocolate powderHalfUnavailableBelow par');
    expect(within(levelRow).getByText('Half')).toHaveClass('restock-level');
    expect(within(table).getAllByText('Unavailable')).toHaveLength(2);
  });

  it('shows the configured level par as the target for a level-counted item', async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse(
        dailyReport({
          restock: {
            ...dailyReport().restock,
            rows: [
              {
                inventoryItemId: 'matcha',
                itemName: 'Ceremonial matcha',
                critical: true,
                countMethod: CountMethod.LEVEL,
                quantity: null,
                level: StockLevel.QUARTER,
                par: null,
                parLevel: StockLevel.FULL,
                status: 'LOW',
                notes: null,
              },
            ],
          },
        }),
      ),
    );
    renderPage();

    const table = await screen.findByRole('table', {
      name: /Items below their restock threshold/,
    });
    const row = within(table).getByRole('row', { name: /Ceremonial matcha/ });
    expect(row).toHaveTextContent('Ceremonial matcha CriticalQuarterFullLow');
    expect(within(table).queryByText('Unavailable')).not.toBeInTheDocument();
  });

  it('hides Enough items by default and reveals them with the toggle', async () => {
    const rows = [
      {
        inventoryItemId: 'beans',
        itemName: 'House blend beans',
        critical: true,
        countMethod: CountMethod.QUANTITY,
        quantity: 2,
        level: null,
        par: 10,
        parLevel: null,
        status: 'LOW' as const,
        notes: null,
      },
      {
        inventoryItemId: 'cups',
        itemName: 'Plenty of cups',
        critical: false,
        countMethod: CountMethod.QUANTITY,
        quantity: 90,
        level: null,
        par: 20,
        parLevel: null,
        status: 'ENOUGH' as const,
        notes: null,
      },
    ];
    fetchMock.mockResolvedValueOnce(
      jsonResponse(
        dailyReport({ restock: { ...dailyReport().restock, rows } }),
      ),
    );
    renderPage();

    // Default: restock needs only, exactly as before the toggle existed.
    const table = await screen.findByRole('table', {
      name: /Items below their restock threshold/,
    });
    expect(within(table).getByRole('row', { name: /House blend beans/ })).toBeInTheDocument();
    expect(within(table).queryByRole('row', { name: /Plenty of cups/ })).not.toBeInTheDocument();
    expect(
      screen.getByText(/1 item with Enough stock is hidden/),
    ).toBeInTheDocument();

    const user = userEvent.setup();
    await user.click(screen.getByLabelText('Show all counted items'));

    const allTable = await screen.findByRole('table', {
      name: /All counted items/,
    });
    expect(within(allTable).getByRole('row', { name: /House blend beans/ })).toBeInTheDocument();
    expect(within(allTable).getByRole('row', { name: /Plenty of cups/ })).toBeInTheDocument();
    expect(
      screen.getByText(/Showing all 2 counted items/),
    ).toBeInTheDocument();
  });

  it('shows every item when the toggle is on even if nothing needs restocking', async () => {
    const rows = [
      {
        inventoryItemId: 'cups',
        itemName: 'Plenty of cups',
        critical: false,
        countMethod: CountMethod.QUANTITY,
        quantity: 90,
        level: null,
        par: 20,
        parLevel: null,
        status: 'ENOUGH' as const,
        notes: null,
      },
    ];
    fetchMock.mockResolvedValueOnce(
      jsonResponse(
        dailyReport({ restock: { ...dailyReport().restock, rows } }),
      ),
    );
    renderPage();

    // This is the case the old server-side filter made impossible to reach:
    // every row was ENOUGH, so the page received none and could only ever say
    // "nothing needs restocking".
    expect(await screen.findByText('Nothing needs restocking')).toBeInTheDocument();

    const user = userEvent.setup();
    await user.click(screen.getByLabelText('Show all counted items'));

    const allTable = await screen.findByRole('table', { name: /All counted items/ });
    expect(within(allTable).getByRole('row', { name: /Plenty of cups/ })).toBeInTheDocument();
  });

  it('shows a positive empty state when a submitted count needs no restocking', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(dailyReport()));
    renderPage();

    expect(await screen.findByText('Nothing needs restocking')).toBeInTheDocument();
    expect(screen.queryByRole('table', { name: /Items below/ })).not.toBeInTheDocument();
  });

  it('shows a no-count restock state without a misleading restock table', async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse(
        dailyReport({
          restock: {
            ...dailyReport().restock,
            hasCount: false,
            selectedPhase: null,
            selectedCountId: null,
            selectedCountRecordedAt: null,
            rows: [],
          },
        }),
      ),
    );
    renderPage();

    expect(await screen.findByText('No count submitted for this day')).toBeInTheDocument();
    expect(screen.queryByRole('table', { name: /Items below/ })).not.toBeInTheDocument();
  });

  it.each([
    [true, 'Nothing was counted on this day'],
    [false, 'Nothing was counted or sold on this day'],
  ])('says what is missing on an opened day (sales: %s)', async (hasSales, title) => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse(
        dailyReport({
          hasInventoryInformation: false,
          hasSales,
          reconciliation: [],
          restock: {
            ...dailyReport().restock,
            hasCount: false,
            selectedPhase: null,
            selectedCountId: null,
            selectedCountRecordedAt: null,
            rows: [],
          },
        }),
      ),
    );
    renderPage();

    expect(await screen.findByText(title)).toBeInTheDocument();
    expect(screen.getByText(/was opened, but it has no counts/)).toHaveTextContent(
      'The business day for 26 Jul 2026 at UCM Coffee Studio was opened',
    );
    // The estimates, or that they could not be saved.
    expect(screen.getByText('Ingredients')).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });

  it('shows the not-opened empty state when no business day exists', async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse(
        dailyReport({
          hasInventoryInformation: false,
          reconciliation: [],
          restock: {
            ...dailyReport().restock,
            businessDay: {
              isOpen: false,
              businessDate: null,
              dayType: null,
              openingFloatCents: null,
              openedByDisplayName: null,
              openedAt: null,
            },
            hasCount: false,
            selectedPhase: null,
            selectedCountId: null,
            selectedCountRecordedAt: null,
            rows: [],
          },
        }),
      ),
    );
    renderPage();

    expect(await screen.findByText('Business day not opened')).toBeInTheDocument();
    expect(screen.getByText(/No business day was opened/)).toHaveTextContent(
      'No business day was opened for 26 Jul 2026 at UCM Coffee Studio',
    );
    expect(screen.queryByText('Ingredients')).not.toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });

  it('keeps the loaded report identity over dimmed content until a day change finishes', async () => {
    let resolveNext: ((response: Response) => void) | undefined;
    fetchMock
      .mockResolvedValueOnce(jsonResponse(dailyReport()))
      .mockImplementationOnce(
        () => new Promise<Response>((resolve) => { resolveNext = resolve; }),
      );
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    renderPage();
    await screen.findByText('Nothing needs restocking');

    const input = screen.getByLabelText('Business date');
    await user.clear(input);
    await user.type(input, '2026-07-27');

    expect(await screen.findByText('Updating…')).toBeInTheDocument();
    expect(screen.getByText('26 Jul 2026 · UCM Coffee Studio')).toBeInTheDocument();
    expect(screen.getByText('Nothing needs restocking').closest('.report-content'))
      .toHaveAttribute('aria-busy', 'true');

    resolveNext?.(jsonResponse(dailyReport({ businessDate: '2026-07-27' })));
    await waitFor(() =>
      expect(screen.getByText('27 Jul 2026 · UCM Coffee Studio')).toBeInTheDocument(),
    );
  });
});
