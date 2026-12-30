import { fireEvent, render, screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { chooseItem } from '../test/choose-item';
import { MemoryRouter } from 'react-router-dom';
import { SignedInAs } from '../auth/session-test-utils';
import { shopDate } from '../reporting/format';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  cents,
  CountMethod,
  DayType,
  MovementType,
  StockLevel,
  type CountSheet,
  type CurrentOpenBusinessDay,
  type StockMovementList,
  type StockMovementListItem,
} from '@coffee-shop/shared';
import {
  ClosingCountPage,
  OpeningCountPage,
  StockMovementsPage,
} from './StaffInventoryPages';
import { readCountDraft } from './count-draft';

const quantityItem = {
  id: '31d7904f-7d96-44e5-a87a-c6fe9191cc23',
  name: 'Cup',
  size: '16 oz',
  unit: 'pcs',
  countMethod: CountMethod.QUANTITY,
  critical: true,
  reconciled: false,
  categoryId: '5b7e2f4a-5f4f-4f1a-9f2b-2f9f7f3f1a01',
  categoryName: 'Packaging',
  lastStorageQuarters: null,
  lastStorageDate: null,
};

const levelItem = {
  id: 'b4d5169f-3747-44a0-a011-1b22cadf26eb',
  name: 'Coffee beans',
  size: null,
  unit: 'bag',
  countMethod: CountMethod.LEVEL,
  critical: true,
  reconciled: false,
  categoryId: '5b7e2f4a-5f4f-4f1a-9f2b-2f9f7f3f1a02',
  categoryName: 'Beans',
  lastStorageQuarters: null,
  lastStorageDate: null,
};

const nonCriticalItem = {
  id: 'fdd09371-e3d0-4acb-a2c2-0df5cfa9686d',
  name: 'Napkins',
  size: null,
  unit: 'pack',
  countMethod: CountMethod.QUANTITY,
  critical: false,
  reconciled: false,
  categoryId: '5b7e2f4a-5f4f-4f1a-9f2b-2f9f7f3f1a01',
  categoryName: 'Packaging',
  lastStorageQuarters: null,
  lastStorageDate: null,
};

const todayEntries = () =>
  within(screen.getByRole('list', { name: 'Entries of 30 Jul 2026' }));

const openDay = {
  isOpen: true,
  businessDate: '2026-07-30',
  dayType: DayType.NORMAL,
  openingFloatCents: cents(50000),
  openedByDisplayName: 'Maya Santos',
  openedAt: '2026-07-30T07:00:00.000Z',
};

const noOpenDay = {
  isOpen: false,
  businessDate: null,
  dayType: null,
  openingFloatCents: null,
  openedByDisplayName: null,
  openedAt: null,
};

const activeStaff = [
  {
    id: '8ce77958-342f-4c1a-a8dd-bc3fcd71a96a',
    displayName: 'Maya Santos',
  },
];

function response(status: number, body?: unknown): Response {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function sheet(
  phase: 'open' | 'close',
  items: CountSheet['items'] = [quantityItem, levelItem],
  businessDay: CurrentOpenBusinessDay = openDay,
  submittedCount: CountSheet['submittedCount'] = null,
): CountSheet {
  return {
    phase,
    businessDay,
    items,
    submittedCount,
    lastClosingCount: null,
  };
}

function withLastClosing(
  nextSheet: CountSheet,
  lines: NonNullable<CountSheet['lastClosingCount']>['lines'],
): CountSheet {
  return {
    ...nextSheet,
    lastClosingCount: {
      id: 'closing-count-id',
      locationId: null,
      businessDate: '2026-07-29',
      phase: 'close',
      submittedByStaffMemberId: activeStaff[0]!.id,
      submittedByNameSnapshot: 'Maya Santos',
      shiftLeadStaffMemberId: null,
      shiftLeadNameSnapshot: null,
      notes: null,
      recordedAt: '2026-07-29T17:00:00.000Z',
      cutOffAt: '2026-07-29T17:00:00.000Z',
      lines,
    },
  };
}

function installCountFetch(nextSheet: CountSheet) {
  vi.mocked(fetch).mockImplementation(async (url) => {
    const path = new URL(String(url)).pathname;
    if (path === '/inventory/counts/staff') {
      return response(200, activeStaff);
    }
    if (path.endsWith('-sheet')) return response(200, nextSheet);
    return response(500);
  });
}

function renderPage(
  page: React.ReactElement,
  signedInStaffMemberId: string | null = null,
) {
  return render(
    <SignedInAs staffMemberId={signedInStaffMemberId}>
      <MemoryRouter>{page}</MemoryRouter>
    </SignedInAs>,
  );
}

async function openNote(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: /^Add a note for Cup/ }));
}

/** Submits, also when the page first asks about items that are still empty. */
async function submitCount(user: ReturnType<typeof userEvent.setup>) {
  await user.click(
    screen.getByRole('button', { name: /^Submit (opening|closing) count$/ }),
  );
  const anyway = screen.queryByRole('button', { name: 'Submit anyway' });
  if (anyway) await user.click(anyway);
}

describe('staff inventory screens', () => {
  const fetchMock = vi.fn<typeof fetch>();

  beforeEach(() => {
    window.localStorage.clear();
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('renders the opening sheet from the critical-only API response', async () => {
    installCountFetch(sheet('open', [levelItem, quantityItem]));

    renderPage(<OpeningCountPage />);

    expect(await screen.findByText('Coffee beans')).toBeInTheDocument();
    expect(screen.getByText('Cup')).toBeInTheDocument();
    expect(screen.queryByText('Napkins')).not.toBeInTheDocument();
  });

  it('groups count items under their category heading', async () => {
    installCountFetch(
      sheet('close', [quantityItem, nonCriticalItem, levelItem]),
    );

    renderPage(<ClosingCountPage />);

    await screen.findByText('Coffee beans');
    const groups = document.querySelectorAll('.staff-count-group');
    expect(
      [...groups].map((group) =>
        group.querySelector('.staff-count-group-title')?.textContent,
      ),
    ).toEqual(['Packaging', 'Beans']);
    expect(
      [...groups].map((group) =>
        group.querySelectorAll('.staff-count-row').length,
      ),
    ).toEqual([2, 1]);
  });

  it('defaults Submitted by to the signed-in staff member', async () => {
    installCountFetch(sheet('open'));

    renderPage(<OpeningCountPage />, activeStaff[0]!.id);

    expect(await screen.findByLabelText('Submitted by *')).toHaveValue(
      activeStaff[0]!.id,
    );
  });

  it('leaves Submitted by empty when the signed-in user has no roster member', async () => {
    installCountFetch(sheet('open'));

    renderPage(<OpeningCountPage />, null);

    expect(await screen.findByLabelText('Submitted by *')).toHaveValue('');
  });

  it('keeps the closing sheet ordering returned by the API', async () => {
    installCountFetch(
      sheet('close', [levelItem, quantityItem, nonCriticalItem]),
    );

    renderPage(<ClosingCountPage />);

    await screen.findByText('Coffee beans');
    const rows = document.querySelectorAll('.staff-count-row');
    expect([...rows].map((row) => row.textContent)).toEqual([
      expect.stringContaining('Coffee beans'),
      expect.stringContaining('Cup'),
      expect.stringContaining('Napkins'),
    ]);
  });

  it('uses only active staff returned by the API in count and movement selects', async () => {
    installCountFetch(sheet('open'));
    const opening = renderPage(<OpeningCountPage />);

    await screen.findByRole('heading', { name: 'Opening count' });
    expect(screen.getByLabelText(/Submitted by/)).toHaveTextContent('Maya Santos');
    expect(screen.getByLabelText(/Shift lead/)).toHaveTextContent(
      'Maya Santos',
    );
    expect(screen.queryByText('Inactive Person')).not.toBeInTheDocument();
    opening.unmount();

    const movements: StockMovementList = {
      businessDay: openDay,
      movements: [],
    };
    fetchMock.mockImplementation(async (url) => {
      const path = new URL(String(url)).pathname;
      if (path === '/inventory/movements') return response(200, movements);
      if (path === '/inventory/counts/closing-sheet') {
        return response(200, sheet('close'));
      }
      if (path === '/inventory/counts/staff') return response(200, activeStaff);
      return response(500);
    });
    renderPage(<StockMovementsPage />);

    expect(await screen.findByLabelText(/Recorded by/)).toHaveTextContent(
      'Maya Santos',
    );
    expect(screen.queryByText('Inactive Person')).not.toBeInTheDocument();
  });

  it('starts every level choice unset and floors quantity counts at zero', async () => {
    installCountFetch(sheet('open'));
    renderPage(<OpeningCountPage />);

    await screen.findByText('Coffee beans');
    for (const label of [
      'Empty',
      'Low',
      'Quarter',
      'One-third',
      'Half',
      'Two-thirds',
      'Three-quarters',
      'Full',
    ]) {
      expect(screen.getByRole('radio', { name: label })).not.toBeChecked();
    }

    const quantity = screen.getByLabelText(/Quantity for Cup/);
    fireEvent.change(quantity, { target: { value: '-4' } });
    expect(quantity).toHaveValue(0);
  });

  it('fills empty quantity and level fields from the last closing count', async () => {
    installCountFetch(
      withLastClosing(sheet('open'), [
        {
          inventoryItemId: quantityItem.id,
          itemName: quantityItem.name,
          quantity: 0,
          level: null,
          storageQuarters: null,
          totalQuantity: null,
          notes: null,
        },
        {
          inventoryItemId: levelItem.id,
          itemName: levelItem.name,
          quantity: null,
          level: StockLevel.EMPTY,
          storageQuarters: null,
          totalQuantity: null,
          notes: null,
        },
      ]),
    );
    renderPage(<OpeningCountPage />);

    const user = userEvent.setup();
    expect(
      await screen.findByText('Fill from the last closing count'),
    ).toBeInTheDocument();
    expect(
      screen.getByText('Closing count for 29 Jul 2026, submitted by Maya Santos.'),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        'Fills only untouched empty fields. Values you entered are kept.',
      ),
    ).toBeInTheDocument();
    const fillStatus = screen.getByRole('status');
    expect(fillStatus).toBeEmptyDOMElement();

    await user.click(
      screen.getByRole('button', { name: 'Fill counter except cups and lids' }),
    );

    const quantity = screen.getByLabelText(/Quantity for Cup/);
    const level = screen.getByRole('radio', { name: 'Empty' });
    expect(quantity).toHaveValue(0);
    expect(level).toBeChecked();
    expect(screen.getByRole('button', { name: /^Add a note for Cup/ })).toBeEnabled();
    expect(screen.getByText('Filled 2 items from the closing count of 29 Jul 2026.'))
      .toBeInTheDocument();
    expect(screen.getAllByText('From last closing')).toHaveLength(2);
    expect(quantity).toHaveAttribute(
      'aria-describedby',
      `open-${quantityItem.id}-filled`,
    );
    expect(level.closest('fieldset')).toHaveAttribute(
      'aria-describedby',
      `open-${levelItem.id}-filled`,
    );

    await user.click(screen.getByRole('radio', { name: 'Full' }));
    expect(screen.getAllByText('From last closing')).toHaveLength(1);
    expect(quantity).toHaveAttribute(
      'aria-describedby',
      `open-${quantityItem.id}-filled`,
    );
    expect(level.closest('fieldset')).not.toHaveAttribute('aria-describedby');
  });

  it('keeps entered values and omits fill actions for items with no source', async () => {
    installCountFetch(
      withLastClosing(sheet('open'), [
        {
          inventoryItemId: quantityItem.id,
          itemName: quantityItem.name,
          quantity: 12,
          level: null,
          storageQuarters: null,
          totalQuantity: null,
          notes: null,
        },
      ]),
    );
    renderPage(<OpeningCountPage />);

    const user = userEvent.setup();
    const quantity = await screen.findByLabelText(/Quantity for Cup/);
    await user.type(quantity, '0');
    await user.click(
      screen.getByRole('button', { name: 'Fill counter except cups and lids' }),
    );

    expect(quantity).toHaveValue(0);
    expect(screen.getByRole('radio', { name: 'Empty' })).not.toBeChecked();
    expect(
      screen.queryByRole('button', {
        name: 'Fill Coffee beans from last closing count',
      }),
    ).not.toBeInTheDocument();
    expect(screen.getByText('Nothing more to fill.')).toBeInTheDocument();
  });

  it('fills one item and never refills it after the staff member clears it', async () => {
    installCountFetch(
      withLastClosing(sheet('open'), [
        {
          inventoryItemId: quantityItem.id,
          itemName: quantityItem.name,
          quantity: 12,
          level: null,
          storageQuarters: null,
          totalQuantity: null,
          notes: null,
        },
        {
          inventoryItemId: levelItem.id,
          itemName: levelItem.name,
          quantity: null,
          level: StockLevel.HALF,
          storageQuarters: null,
          totalQuantity: null,
          notes: null,
        },
      ]),
    );
    renderPage(<OpeningCountPage />);

    const user = userEvent.setup();
    const quantity = await screen.findByLabelText(/Quantity for Cup/);
    await user.click(
      screen.getByRole('button', {
        name: 'Fill Cup · 16 oz from last closing count',
      }),
    );

    expect(quantity).toHaveValue(12);
    expect(screen.getByRole('radio', { name: 'Half' })).not.toBeChecked();
    expect(screen.getByText('From last closing')).toBeInTheDocument();
    expect(
      screen.getByText('Filled Cup from the closing count of 29 Jul 2026.'),
    ).toBeInTheDocument();

    await user.clear(quantity);
    expect(quantity).toHaveValue(null);
    expect(screen.queryByText('From last closing')).not.toBeInTheDocument();
    expect(quantity).not.toHaveAttribute('aria-describedby');

    await user.click(
      screen.getByRole('button', { name: 'Fill counter except cups and lids' }),
    );
    expect(quantity).toHaveValue(null);
    expect(screen.getByRole('radio', { name: 'Half' })).toBeChecked();
    expect(
      screen.queryByRole('button', {
        name: 'Fill Cup · 16 oz from last closing count',
      }),
    ).not.toBeInTheDocument();
  });

  it('never fills cups and lids, and says that staff count them', async () => {
    const lid = { ...nonCriticalItem, name: 'Flat lid', reconciled: true };
    const line = (item: typeof lid | typeof quantityItem) => ({
      inventoryItemId: item.id,
      itemName: item.name,
      quantity: 12,
      level: null,
      storageQuarters: null,
      totalQuantity: null,
      notes: null,
    });
    installCountFetch(
      withLastClosing(sheet('open', [quantityItem, lid]), [
        line(quantityItem),
        line(lid),
      ]),
    );
    renderPage(<OpeningCountPage />);
    const user = userEvent.setup();

    expect(
      await screen.findByText('Count these yourself: Flat lid.'),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /^Fill Flat lid/ }),
    ).not.toBeInTheDocument();
    await user.click(
      screen.getByRole('button', { name: 'Fill counter except cups and lids' }),
    );

    expect(screen.getByLabelText(/Quantity for Cup/)).toHaveValue(12);
    expect(screen.getByLabelText(/Quantity for Flat lid/)).toHaveValue(null);
    expect(
      screen.getByText('Filled 1 item from the closing count of 29 Jul 2026.'),
    ).toBeInTheDocument();
  });

  it('explains when no previous closing count is available', async () => {
    installCountFetch(sheet('open'));
    renderPage(<OpeningCountPage />);

    expect(
      await screen.findByText(
        'No previous closing count. There is nothing to fill from yet, so enter this opening count by hand.',
      ),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /last closing count/i }),
    ).not.toBeInTheDocument();
  });

  it('submits filled values with the same payload as typed values', async () => {
    const nextSheet = withLastClosing(sheet('open'), [
      {
        inventoryItemId: quantityItem.id,
        itemName: quantityItem.name,
        quantity: 0,
        level: null,
        storageQuarters: null,
        totalQuantity: null,
        notes: null,
      },
      {
        inventoryItemId: levelItem.id,
        itemName: levelItem.name,
        quantity: null,
        level: StockLevel.EMPTY,
        storageQuarters: null,
        totalQuantity: null,
        notes: null,
      },
    ]);
    fetchMock.mockImplementation(async (url, init) => {
      const path = new URL(String(url)).pathname;
      if (path === '/inventory/counts/staff') return response(200, activeStaff);
      if (path === '/inventory/counts/opening-sheet') {
        return response(200, nextSheet);
      }
      if (path === '/inventory/counts' && init?.method === 'POST') {
        return response(201, {
          ...nextSheet.lastClosingCount,
          id: 'opening-count-id',
          businessDate: openDay.businessDate,
          phase: 'open',
        });
      }
      return response(500);
    });
    renderPage(<OpeningCountPage />);

    const user = userEvent.setup();
    await user.click(
      await screen.findByRole('button', {
        name: 'Fill counter except cups and lids',
      }),
    );
    await user.selectOptions(
      screen.getByLabelText(/Submitted by/),
      activeStaff[0]!.id,
    );
    await submitCount(user);

    const post = await waitFor(() => {
      const call = fetchMock.mock.calls.find(
        ([url, init]) =>
          new URL(String(url)).pathname === '/inventory/counts' &&
          init?.method === 'POST',
      );
      expect(call).toBeDefined();
      return call!;
    });
    expect(JSON.parse(String(post[1]!.body))).toEqual({
      clientGeneratedId: expect.any(String),
      businessDate: openDay.businessDate,
      phase: 'open',
      submittedByStaffMemberId: activeStaff[0]!.id,
      shiftLeadStaffMemberId: null,
      notes: null,
      correctsStockCountId: null,
      seenStockCountId: null,
      lines: [
        {
          inventoryItemId: quantityItem.id,
          quantity: 0,
          notes: null,
        },
        {
          inventoryItemId: levelItem.id,
          level: StockLevel.EMPTY,
          notes: null,
        },
      ],
    });
  });

  it('keeps count submission disabled without a submitter and while in flight', async () => {
    let resolveSubmit!: (value: Response) => void;
    const pendingSubmit = new Promise<Response>((resolve) => {
      resolveSubmit = resolve;
    });
    fetchMock.mockImplementation(async (url, init) => {
      const path = new URL(String(url)).pathname;
      if (path === '/inventory/counts/staff') {
        return response(200, activeStaff);
      }
      if (path === '/inventory/counts/opening-sheet') {
        return response(200, sheet('open'));
      }
      if (path === '/inventory/counts' && init?.method === 'POST') {
        return pendingSubmit;
      }
      return response(500);
    });
    renderPage(<OpeningCountPage />);

    const user = userEvent.setup();
    const submit = await screen.findByRole('button', {
      name: 'Submit opening count',
    });
    await user.type(screen.getByLabelText(/Quantity for Cup/), '4');
    expect(submit).toBeDisabled();
    expect(
      screen.getByText('Choose Submitted by to enable submission.'),
    ).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText(/Submitted by/), activeStaff[0]!.id);
    expect(submit).toBeEnabled();
    await submitCount(user);
    expect(
      screen.getByRole('button', { name: 'Submitting count…' }),
    ).toHaveAttribute('aria-disabled', 'true');
    expect(
      fetchMock.mock.calls.filter(
        ([url, init]) =>
          new URL(String(url)).pathname === '/inventory/counts' &&
          init?.method === 'POST',
      ),
    ).toHaveLength(1);

    resolveSubmit(
      response(201, {
        id: 'count-id',
        locationId: null,
        businessDate: '2026-07-30',
        phase: 'open',
        submittedByStaffMemberId: activeStaff[0]!.id,
        submittedByNameSnapshot: 'Maya Santos',
        shiftLeadStaffMemberId: null,
        shiftLeadNameSnapshot: null,
        notes: null,
        recordedAt: '2026-07-30T08:00:00.000Z',
        cutOffAt: '2026-07-30T08:00:00.000Z',
        lines: [],
      }),
    );
    expect(await screen.findByText('Count submitted')).toBeInTheDocument();
  });

  it('sends the session note with the count and trims it', async () => {
    installCountFetch(sheet('open'));
    renderPage(<OpeningCountPage />);

    const user = userEvent.setup();
    // Wait for the sheet to load before touching its fields.
    await screen.findByRole('button', {
      name: 'Submit opening count',
    });
    await user.type(screen.getByLabelText(/Quantity for Cup/), '4');
    await user.selectOptions(
      screen.getByLabelText(/Submitted by/),
      activeStaff[0]!.id,
    );
    await user.type(
      screen.getByLabelText(/Notes/),
      '  Chest freezer reading 4C.  ',
    );
    await submitCount(user);

    const post = fetchMock.mock.calls.find(
      ([url, init]) =>
        new URL(String(url)).pathname === '/inventory/counts' &&
        init?.method === 'POST',
    );
    expect(post).toBeDefined();
    expect(JSON.parse(String(post![1]!.body))).toMatchObject({
      notes: 'Chest freezer reading 4C.',
    });
  });

  it('sends null rather than an empty string when no note is written', async () => {
    installCountFetch(sheet('open'));
    renderPage(<OpeningCountPage />);

    const user = userEvent.setup();
    // Wait for the sheet to load before touching its fields.
    await screen.findByRole('button', {
      name: 'Submit opening count',
    });
    await user.type(screen.getByLabelText(/Quantity for Cup/), '4');
    await user.selectOptions(
      screen.getByLabelText(/Submitted by/),
      activeStaff[0]!.id,
    );
    await submitCount(user);

    const post = fetchMock.mock.calls.find(
      ([url, init]) =>
        new URL(String(url)).pathname === '/inventory/counts' &&
        init?.method === 'POST',
    );
    expect(JSON.parse(String(post![1]!.body)).notes).toBeNull();
    // A first count corrects nothing.
    expect(JSON.parse(String(post![1]!.body)).correctsStockCountId).toBeNull();
  });

  it('sends a per-item note on the line it was typed against', async () => {
    installCountFetch(sheet('open'));
    renderPage(<OpeningCountPage />);

    const user = userEvent.setup();
    await screen.findByRole('button', {
      name: 'Submit opening count',
    });
    await user.type(screen.getByLabelText(/Quantity for Cup/), '4');
    await user.selectOptions(
      screen.getByLabelText(/Submitted by/),
      activeStaff[0]!.id,
    );
    await openNote(user);
    await user.type(screen.getByLabelText(/Note for Cup/), '3 lids cracked');
    await submitCount(user);

    const post = fetchMock.mock.calls.find(
      ([url, init]) =>
        new URL(String(url)).pathname === '/inventory/counts' &&
        init?.method === 'POST',
    );
    const body = JSON.parse(String(post![1]!.body));
    expect(body.lines).toHaveLength(1);
    expect(body.lines[0]).toMatchObject({ notes: '3 lids cracked' });
    // The session note is a separate field and stays empty.
    expect(body.notes).toBeNull();
  });

  it('disables an item note until that item is counted', async () => {
    installCountFetch(sheet('open'));
    renderPage(<OpeningCountPage />);

    const user = userEvent.setup();
    await screen.findByRole('button', { name: 'Submit opening count' });
    const note = screen.getByRole('button', { name: /^Add a note for Cup/ });
    // An uncounted item produces no line, so a note would have nothing to
    // attach to. Disabling says that rather than dropping it silently.
    expect(note).toBeDisabled();

    await user.type(screen.getByLabelText(/Quantity for Cup/), '4');
    expect(note).toBeEnabled();
  });

  it('clears an item note when its count is cleared, rather than dropping it silently', async () => {
    installCountFetch(sheet('open'));
    renderPage(<OpeningCountPage />);

    const user = userEvent.setup();
    await screen.findByRole('button', { name: 'Submit opening count' });
    const quantity = screen.getByLabelText(/Quantity for Cup/);

    await user.type(quantity, '4');
    await openNote(user);
    const note = screen.getByLabelText(/Note for Cup/);
    expect(note).toHaveFocus();
    await user.type(note, '3 lids cracked');
    expect(note).toHaveValue('3 lids cracked');

    // Uncounting the item leaves no line for the note to travel on. The field
    // must not keep showing text that the submit would then discard.
    await user.clear(quantity);
    expect(note).toBeDisabled();
    expect(note).toHaveValue('');

    // Counting it again starts from an empty note, not the discarded one.
    await user.type(quantity, '5');
    expect(note).toBeEnabled();
    expect(note).toHaveValue('');
  });

  it('reads a submitted item note back on the read-only view', async () => {
    installCountFetch(
      sheet('open', [quantityItem, levelItem], openDay, {
        id: 'count-id',
        locationId: null,
        businessDate: '2026-07-30',
        phase: 'open',
        submittedByStaffMemberId: activeStaff[0]!.id,
        submittedByNameSnapshot: 'Maya Santos',
        shiftLeadStaffMemberId: null,
        shiftLeadNameSnapshot: null,
        notes: null,
        recordedAt: '2026-07-30T08:00:00.000Z',
        cutOffAt: '2026-07-30T08:00:00.000Z',
        lines: [
          {
            inventoryItemId: quantityItem.id,
            itemName: quantityItem.name,
            quantity: 12,
            level: null,
            storageQuarters: null,
            totalQuantity: null,
            notes: '3 lids cracked',
          },
        ],
      }),
    );

    renderPage(<OpeningCountPage />);

    expect(await screen.findByText('Count submitted')).toBeInTheDocument();
    expect(screen.getByText('3 lids cracked')).toBeInTheDocument();
    // Immutable once submitted, like the count itself.
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });

  it('offers the note on a closing count too, not only opening', async () => {
    installCountFetch(sheet('close'));
    renderPage(<ClosingCountPage />);

    // Opening and closing are the same record shape; the field is deliberately
    // not restricted to one phase.
    expect(await screen.findByLabelText(/Notes/)).toBeInTheDocument();
  });

  it('reads a submitted note back without offering to edit it', async () => {
    installCountFetch(
      sheet('open', [quantityItem, levelItem], openDay, {
        id: 'count-id',
        locationId: null,
        businessDate: '2026-07-30',
        phase: 'open',
        submittedByStaffMemberId: activeStaff[0]!.id,
        submittedByNameSnapshot: 'Maya Santos',
        shiftLeadStaffMemberId: null,
        shiftLeadNameSnapshot: null,
        notes: 'Chest freezer reading 4C, flagged to maintenance.',
        recordedAt: '2026-07-30T08:00:00.000Z',
        cutOffAt: '2026-07-30T08:00:00.000Z',
        lines: [],
      }),
    );

    renderPage(<OpeningCountPage />);

    expect(await screen.findByText('Count submitted')).toBeInTheDocument();
    expect(
      screen.getByText('Chest freezer reading 4C, flagged to maintenance.'),
    ).toBeInTheDocument();
    // Counts are append-only, so the note is immutable once submitted. No
    // editable control may appear on the read-only view.
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });

  it('shows submitted counts read-only with no edit or delete affordance', async () => {
    installCountFetch(
      sheet('open', [quantityItem, levelItem], openDay, {
        id: 'count-id',
        locationId: null,
        businessDate: '2026-07-30',
        phase: 'open',
        submittedByStaffMemberId: activeStaff[0]!.id,
        submittedByNameSnapshot: 'Maya Santos',
        shiftLeadStaffMemberId: null,
        shiftLeadNameSnapshot: null,
        notes: null,
        recordedAt: '2026-07-30T08:00:00.000Z',
        cutOffAt: '2026-07-30T08:00:00.000Z',
        lines: [
          {
            inventoryItemId: quantityItem.id,
            itemName: quantityItem.name,
            quantity: 12,
            level: null,
            storageQuarters: null,
            totalQuantity: null,
            notes: null,
          },
        ],
      }),
    );

    renderPage(<OpeningCountPage />);

    expect(await screen.findByText('Count submitted')).toBeInTheDocument();
    const row = (name: string) =>
      screen.getByText(name).closest<HTMLElement>('.staff-count-row')!;
    const shown = (name: string) =>
      [...row(name).querySelectorAll('dl > div')].map(({ children }) =>
        [...children].map((part) => part.textContent).join(': '),
      );
    // One place counted is never a total.
    expect(shown('Cup')).toEqual([
      'Counter: 12 pcs',
      'Storage: Not counted',
      'Total: No total',
    ]);
    expect(shown('Coffee beans')).toEqual([
      'Counter: Not counted',
      'Sealed packs: Not counted',
    ]);
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /edit|delete/i })).not.toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Record another opening count' }),
    ).toBeInTheDocument();
  });

  it('links a recorded-again count to the count it corrects', async () => {
    installCountFetch(
      withLastClosing(
        sheet('open', [quantityItem, levelItem], openDay, {
          id: 'count-id',
          locationId: null,
          businessDate: '2026-07-30',
          phase: 'open',
          submittedByStaffMemberId: activeStaff[0]!.id,
          submittedByNameSnapshot: 'Maya Santos',
          shiftLeadStaffMemberId: null,
          shiftLeadNameSnapshot: null,
          notes: null,
          recordedAt: '2026-07-30T08:00:00.000Z',
          cutOffAt: '2026-07-30T08:00:00.000Z',
          lines: [],
        }),
        [
          {
            inventoryItemId: quantityItem.id,
            itemName: quantityItem.name,
            quantity: 4,
            level: null,
            storageQuarters: null,
            totalQuantity: null,
            notes: null,
          },
        ],
      ),
    );
    renderPage(<OpeningCountPage />);

    const user = userEvent.setup();
    await user.click(
      await screen.findByRole('button', { name: 'Record another opening count' }),
    );
    await screen.findByRole('button', {
      name: 'Submit opening count',
    });
    expect(
      screen.getByText(
        'This corrects the latest opening count. The values you enter replace the saved ones. Items you leave empty keep their saved count.',
      ),
    ).toBeInTheDocument();
    await user.click(
      screen.getByRole('button', {
        name: 'Fill Cup · 16 oz from last closing count',
      }),
    );
    expect(screen.getByLabelText(/Quantity for Cup/)).toHaveValue(4);
    await user.selectOptions(
      screen.getByLabelText(/Submitted by/),
      activeStaff[0]!.id,
    );
    await submitCount(user);

    const post = await waitFor(() => {
      const call = fetchMock.mock.calls.find(
        ([url, init]) =>
          new URL(String(url)).pathname === '/inventory/counts' &&
          init?.method === 'POST',
      );
      expect(call).toBeDefined();
      return call!;
    });
    // Without this link the back office cannot tell a correction from a
    // second, unrelated count, and never shows the Correction label.
    expect(JSON.parse(String(post[1]!.body)).correctsStockCountId).toBe(
      'count-id',
    );
  });

  describe('counting the counter and the storage', () => {
    const cup = {
      ...quantityItem,
      lastStorageQuarters: 400,
      lastStorageDate: '2026-07-27',
    };
    const beans = { ...levelItem, lastStorageQuarters: 11 };
    const milk = {
      ...nonCriticalItem,
      name: 'Milk',
      unit: 'carton',
      packName: 'case',
      storageByPack: true,
    };
    const step = (name: '1. Counter' | '2. Storage') =>
      screen.getByRole('button', { name });
    const saved = (
      lines: NonNullable<CountSheet['submittedCount']>['lines'],
    ): NonNullable<CountSheet['submittedCount']> => ({
      id: 'saved-id',
      locationId: null,
      businessDate: '2026-07-30',
      phase: 'close',
      submittedByStaffMemberId: activeStaff[0]!.id,
      submittedByNameSnapshot: 'Maya Santos',
      shiftLeadStaffMemberId: null,
      shiftLeadNameSnapshot: null,
      notes: null,
      recordedAt: '2026-07-30T13:00:00.000Z',
      cutOffAt: '2026-07-30T12:00:00.000Z',
      lines,
    });
    const savedCup = {
      inventoryItemId: cup.id,
      itemName: 'Cup',
      quantity: 35,
      level: null,
      storageQuarters: 200,
      totalQuantity: 85,
      notes: null,
    };

    /** Answers saves with `saved`, and returns what the page sent. */
    function installSaves(
      nextSheet: CountSheet,
      answer = saved([savedCup]),
    ) {
      const posts: { lines: unknown[]; correctsStockCountId: string | null }[] =
        [];
      vi.mocked(fetch).mockImplementation(async (url, init) => {
        const path = new URL(String(url)).pathname;
        if (path === '/inventory/counts/staff') {
          return response(200, activeStaff);
        }
        if (init?.method === 'POST') {
          posts.push(JSON.parse(String(init.body)));
          return response(201, answer);
        }
        return response(200, nextSheet);
      });
      return posts;
    }
    const openPage = async () => {
      const page = renderPage(<ClosingCountPage />, activeStaff[0]!.id);
      await screen.findByText('Cup');
      return page;
    };

    it('shows the same items in the same order in both steps', async () => {
      installSaves(sheet('close', [cup, nonCriticalItem, beans]));
      await openPage();
      const user = userEvent.setup();
      const names = () =>
        [...document.querySelectorAll('.staff-count-item-name')].map(
          (name) => name.textContent,
        );
      const counterNames = names();

      await user.click(step('2. Storage'));

      expect(names()).toEqual(counterNames);
      expect(step('2. Storage')).toHaveAttribute('aria-current', 'step');
      expect(step('1. Counter')).not.toHaveAttribute('aria-current');
    });

    it('keeps the steps below the POS header, whatever its height', async () => {
      let resize: () => void = () => undefined;
      const observe = vi.fn();
      vi.stubGlobal(
        'ResizeObserver',
        class {
          constructor(callback: () => void) {
            resize = callback;
          }
          observe = observe;
          disconnect() {}
        },
      );
      installSaves(sheet('close', [cup]));
      const top = () =>
        document
          .querySelector('form')!
          .style.getPropertyValue('--staff-count-steps-top');

      // Without that header the steps stay at the top of the page.
      const page = await openPage();
      expect(step('2. Storage')).toBeEnabled();
      expect(top()).toBe('');
      page.unmount();

      const header = document.createElement('header');
      header.className = 'staff-workspace-header';
      let height = 190;
      header.getBoundingClientRect = () => ({ height }) as DOMRect;
      document.body.append(header);
      await openPage();
      // The page starts to watch the header just after it is drawn.
      await waitFor(() => expect(observe).toHaveBeenCalledWith(header));
      resize();
      expect(top()).toBe('190px');
      height = 64;
      resize();
      expect(top()).toBe('64px');
      header.remove();
    });

    it('names the time of the count that a correction belongs to', async () => {
      const first = {
        ...saved([]),
        cutOffAt: '2026-07-30T13:40:00.000Z',
      };
      installSaves(sheet('close', [cup, beans], openDay, first));
      await openPage();
      const user = userEvent.setup();
      await user.click(
        screen.getByRole('button', { name: 'Record another closing count' }),
      );
      await user.type(screen.getByLabelText(/Quantity for Cup/), '35');
      await user.click(
        screen.getByRole('button', { name: 'Submit closing count' }),
      );

      expect(
        screen.getByText(
          'If you add a count later, enter what was there at 30 Jul 2026, 9:40 PM.',
        ),
      ).toBeInTheDocument();
    });

    it('works with an older server that does not know storage', async () => {
      const older = (item: typeof cup) => {
        const copy: Partial<typeof cup> = { ...item };
        delete copy.lastStorageQuarters;
        delete copy.lastStorageDate;
        return copy as typeof cup;
      };
      const saved = {
        id: 'saved-count-id',
        locationId: null,
        businessDate: openDay.businessDate,
        phase: 'close',
        submittedByStaffMemberId: activeStaff[0]!.id,
        submittedByNameSnapshot: 'Maya Santos',
        shiftLeadStaffMemberId: null,
        shiftLeadNameSnapshot: null,
        notes: null,
        recordedAt: '2026-07-30T18:00:00.000Z',
        lines: [
          {
            inventoryItemId: cup.id,
            itemName: cup.name,
            quantity: 9,
            level: null,
            notes: null,
          },
        ],
      } as unknown as NonNullable<CountSheet['submittedCount']>;
      const olderSheet = sheet('close', [older(cup)], openDay, saved);
      fetchMock.mockImplementation(async (url, init) => {
        const path = new URL(String(url)).pathname;
        if (init?.method === 'POST') {
          return response(400, {
            message: [
              'property businessDate should not exist',
              'lines.0.property storageQuarters should not exist',
            ],
          });
        }
        if (path === '/inventory/counts/staff') {
          return response(200, activeStaff);
        }
        return response(200, olderSheet);
      });
      await openPage();
      const user = userEvent.setup();
      await user.click(
        screen.getByRole('button', { name: 'Record another closing count' }),
      );

      expect(
        screen.getByText(
          'Enter what was there at the time of that count, not what is there now.',
        ),
      ).toBeInTheDocument();
      await user.click(step('2. Storage'));
      expect(document.body).not.toHaveTextContent(/NaN|undefined|Last count/);
      await user.type(screen.getByLabelText('Storage for Cup · 16 oz'), '50');
      await submitCount(user);

      expect(await screen.findByRole('alert')).toHaveTextContent(
        /^The system is being updated\. Your count is kept\. Try again soon\.$/,
      );
      expect(screen.getByLabelText('Storage for Cup · 16 oz')).toHaveValue(50);
    });

    it('keeps both answers when staff go back and forth, and sends them', async () => {
      const posts = installSaves(sheet('close', [cup, beans]));
      await openPage();
      const user = userEvent.setup();

      await user.type(screen.getByLabelText(/Quantity for Cup/), '35');
      await user.click(screen.getByRole('radio', { name: 'Half' }));
      await user.click(step('2. Storage'));
      await user.type(screen.getByLabelText('Storage for Cup · 16 oz'), '50');
      await user.type(
        screen.getByLabelText('Sealed packs for Coffee beans'),
        '2.75',
      );
      await user.click(step('1. Counter'));
      expect(screen.getByLabelText(/Quantity for Cup/)).toHaveValue(35);
      await user.click(step('2. Storage'));
      expect(screen.getByLabelText('Storage for Cup · 16 oz')).toHaveValue(50);

      expect(screen.getByText('All counted')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();
      await user.click(
        screen.getByRole('button', { name: 'Submit closing count' }),
      );

      // Nothing is missing, so no window asks.
      expect(await screen.findByText('Count submitted')).toBeInTheDocument();
      expect(posts[0]!.lines).toEqual([
        {
          inventoryItemId: cup.id,
          quantity: 35,
          notes: null,
          storageQuarters: 200,
        },
        {
          inventoryItemId: beans.id,
          level: StockLevel.HALF,
          notes: null,
          storageQuarters: 11,
        },
      ]);
      expect(screen.getByText('35 pcs')).toBeInTheDocument();
      expect(screen.getByText('50 pcs')).toBeInTheDocument();
      expect(screen.getByText('85 pcs')).toBeInTheDocument();
    });

    it('starts storage empty, and fills the last count with one tap', async () => {
      installSaves(sheet('close', [cup, beans, nonCriticalItem]));
      await openPage();
      const user = userEvent.setup();
      await user.click(step('2. Storage'));

      expect(screen.getByLabelText('Storage for Cup · 16 oz')).toHaveValue(null);
      // The amount is on the button, which the next lines use.
      expect(screen.getByText('Last count, 27 Jul')).toBeInTheDocument();
      expect(screen.getByText('3 left')).toBeInTheDocument();
      // Never counted before, so there is nothing to repeat.
      expect(
        screen.queryByRole('button', { name: /^Use .*, the last count, for Napkins/ }),
      ).not.toBeInTheDocument();

      await user.click(
        screen.getByRole('button', { name: 'Use 100, the last count, for Cup · 16 oz' }),
      );
      await user.click(
        screen.getByRole('button', { name: 'Use 2¾, the last count, for Coffee beans' }),
      );

      expect(screen.getByLabelText('Storage for Cup · 16 oz')).toHaveValue(100);
      expect(
        screen.getByLabelText('Sealed packs for Coffee beans'),
      ).toHaveValue(2.75);
      expect(screen.getByText('1 left')).toBeInTheDocument();
    });

    it('changes packs by a quarter, and not below zero', async () => {
      installSaves(sheet('close', [milk]));
      renderPage(<ClosingCountPage />, activeStaff[0]!.id);
      const user = userEvent.setup();
      await user.click(await screen.findByRole('button', { name: '2. Storage' }));
      const packs = screen.getByLabelText('Cases in storage for Milk');
      const more = screen.getByRole('button', {
        name: 'A quarter case more for Milk',
      });
      const less = screen.getByRole('button', {
        name: 'A quarter case less for Milk',
      });

      expect(less).toHaveAttribute('aria-disabled', 'true');
      await user.click(more);
      await user.click(more);
      expect(packs).toHaveValue(0.5);
      await user.click(less);
      await user.click(less);
      expect(packs).toHaveValue(0);
      expect(less).toHaveAttribute('aria-disabled', 'true');
    });

    it.each([
      ['opening', 'open' as const, null],
      ['closing', 'close' as const, null],
      [
        'corrected',
        'close' as const,
        [
          {
            inventoryItemId: beans.id,
            itemName: beans.name,
            quantity: null,
            level: StockLevel.HALF,
            notes: null,
            storageQuarters: 11,
          },
        ],
      ],
    ])(
      'takes a typed part of a sealed one in the %s count, without buttons',
      async (_name, phase, lines) => {
        const posts = installSaves({
          ...sheet(phase, [beans]),
          submittedCount: lines && saved(lines as Parameters<typeof saved>[0]),
        });
        renderPage(
          phase === 'open' ? <OpeningCountPage /> : <ClosingCountPage />,
          activeStaff[0]!.id,
        );
        const user = userEvent.setup();
        if (lines) {
          expect(await screen.findByText('Sealed packs')).toBeInTheDocument();
          expect(screen.getByText('2¾')).toBeInTheDocument();
          await user.click(
            screen.getByRole('button', { name: 'Record another closing count' }),
          );
        }
        await user.click(await screen.findByRole('button', { name: '2. Storage' }));
        expect(
          screen.queryByRole('button', { name: /quarter/ }),
        ).not.toBeInTheDocument();
        await user.type(
          screen.getByLabelText('Sealed packs for Coffee beans'),
          '2.5',
        );
        await submitCount(user);
        await waitFor(() => expect(posts).toHaveLength(1));
        expect(posts[0]!.lines).toEqual([
          { inventoryItemId: beans.id, storageQuarters: 10 },
        ]);
      },
    );

    it.each([
      ['1. Counter', 'How to count at the counter', 'The row has only the buttons Empty to Full'],
      ['2. Storage', 'How to count in storage', 'The row says "sealed"'],
    ] as const)(
      'explains step %s in a window, and keeps what was typed',
      async (name, title, heading) => {
        const posts = installSaves(sheet('close', [cup, beans]));
        await openPage();
        const user = userEvent.setup();
        await user.click(step(name));
        const box = () =>
          screen.getByLabelText(
            name === '1. Counter' ? /Quantity for Cup/ : /Storage for Cup/,
          );
        await user.type(box(), '35');
        const help = screen.getByRole('button', { name: 'How to count' });

        await user.click(help);
        const window = screen.getByRole('dialog', { name: title });
        expect(within(window).getByText(heading)).toBeInTheDocument();
        await user.keyboard('{Escape}');
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        expect(help).toHaveFocus();

        await user.click(help);
        await user.click(
          screen.getByRole('button', { name: 'Back to the count' }),
        );
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        expect(box()).toHaveValue(35);
        expect(posts).toHaveLength(0);
      },
    );

    it('jumps to the first empty item, then on to the storage', async () => {
      installSaves(sheet('close', [cup, beans, nonCriticalItem]));
      await openPage();
      const user = userEvent.setup();
      const next = screen.getByRole('button', { name: 'Next' });
      expect(screen.getByText('3 left')).toBeInTheDocument();

      await user.click(next);
      expect(screen.getByLabelText(/Quantity for Cup/)).toHaveFocus();
      await user.keyboard('4');
      await user.click(next);
      expect(screen.getByRole('radio', { name: 'Empty' })).toHaveFocus();
      // Left empty for now: the next press goes on, and later comes back.
      await user.click(next);
      expect(screen.getByLabelText(/Quantity for Napkins/)).toHaveFocus();
      await user.keyboard('2');
      await user.click(next);
      expect(screen.getByRole('radio', { name: 'Empty' })).toHaveFocus();
      await user.click(screen.getByRole('radio', { name: 'Full' }));

      expect(
        screen.getByText('Counter done. 3 left in storage'),
      ).toBeInTheDocument();
      await user.click(next);
      expect(screen.getByLabelText('Storage for Cup · 16 oz')).toHaveFocus();
      expect(screen.getByText('3 left')).toBeInTheDocument();
    });

    it('counts a zero as counted, and an emptied box as left', async () => {
      installSaves(sheet('close', [cup, beans, nonCriticalItem]));
      await openPage();
      const user = userEvent.setup();
      const left = () => document.querySelector('.staff-count-steps p');
      const box = screen.getByLabelText(/Quantity for Cup/);
      expect(left()).toHaveTextContent('3 left');

      await user.type(box, '0');
      expect(left()).toHaveTextContent('2 left');
      await user.clear(box);
      expect(left()).toHaveTextContent('3 left');
    });

    it('is not done before both places are counted', async () => {
      installSaves(sheet('close', [cup]));
      await openPage();
      const user = userEvent.setup();
      const left = () => document.querySelector('.staff-count-steps p');

      await user.type(screen.getByLabelText(/Quantity for Cup/), '4');
      expect(left()).toHaveTextContent('Counter done. 1 left in storage');
      await user.click(step('2. Storage'));
      await user.type(screen.getByLabelText(/^Storage for Cup/), '0');
      expect(left()).toHaveTextContent('All counted');
      await user.clear(screen.getByLabelText(/^Storage for Cup/));
      expect(left()).toHaveTextContent('1 left');
    });

    it('keeps what is left and Save together in the bar that stays in view', async () => {
      installSaves(sheet('close', [cup]));
      await openPage();
      const bar = screen.getByRole('group', { name: 'Count steps' });

      expect(within(bar).getByText('1 left')).toBeInTheDocument();
      expect(
        within(bar).getByRole('button', { name: 'Submit closing count' }),
      ).toHaveAccessibleDescription(
        'Count at least one item to enable submission.',
      );
    });

    it('lists what is missing, and still lets staff submit', async () => {
      const posts = installSaves(sheet('close', [cup, beans, nonCriticalItem]));
      await openPage();
      const user = userEvent.setup();
      await user.type(screen.getByLabelText(/Quantity for Cup/), '35');
      const submit = screen.getByRole('button', {
        name: 'Submit closing count',
      });
      await user.click(submit);

      const window = screen.getByRole('dialog', {
        name: '2 not counted, 1 half counted',
      });
      expect(
        screen.getByText(
          'If you add a count later, enter what was there at the time of this count.',
        ),
      ).toBeInTheDocument();
      expect(window).toHaveTextContent('Not counted (2): Coffee beans, Napkins');
      expect(window).toHaveTextContent('Storage not counted (1): Cup 16 oz');
      expect(window).toHaveTextContent(
        'You can still submit. The owner sees these as not counted.',
      );
      await user.click(
        within(window).getByRole('button', { name: 'Go back and count' }),
      );
      expect(posts).toHaveLength(0);
      expect(screen.getByLabelText(/Quantity for Cup/)).toHaveValue(35);

      await user.click(submit);
      await user.click(screen.getByRole('button', { name: 'Submit anyway' }));
      expect(await screen.findByText('Count submitted')).toBeInTheDocument();
      // Blank is left out. It is never sent as zero.
      expect(posts.map(({ lines }) => lines)).toEqual([
        [{ inventoryItemId: cup.id, quantity: 35, notes: null }],
      ]);
    });

    const submitButton = () =>
      screen.getByRole('button', { name: 'Submit closing count' });
    const isMain = (name: string) =>
      screen.getByRole('button', { name }).classList.contains('is-primary');

    it('leads staff to the storage when all of it is missing', async () => {
      const posts = installSaves(sheet('close', [cup, nonCriticalItem]));
      await openPage();
      const user = userEvent.setup();
      expect(isMain('Go to 2. Storage')).toBe(true);
      await user.type(screen.getByLabelText(/Quantity for Cup/), '35');
      await user.type(screen.getByLabelText(/Quantity for Napkins/), '4');
      await user.click(submitButton());

      expect(screen.getByRole('dialog')).toHaveTextContent(
        'Storage not counted (2): Cup 16 oz, Napkins',
      );
      expect(isMain('Go back and count')).toBe(true);
      expect(isMain('Submit anyway')).toBe(false);
      await user.click(
        screen.getByRole('button', { name: 'Go back and count' }),
      );

      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(screen.getByLabelText('Storage for Cup · 16 oz')).toHaveFocus();
      await user.keyboard('50');
      await user.type(screen.getByLabelText('Storage for Napkins'), '6');
      await user.click(step('1. Counter'));
      expect(isMain('Go to 2. Storage')).toBe(false);
      expect(posts).toHaveLength(0);
    });

    it('goes back to a missing item of the step on screen first', async () => {
      installSaves(sheet('close', [cup, nonCriticalItem]));
      await openPage();
      const user = userEvent.setup();
      await user.click(step('2. Storage'));
      await user.type(screen.getByLabelText('Storage for Cup · 16 oz'), '50');
      await user.click(submitButton());
      expect(screen.getByRole('dialog')).toHaveTextContent(
        /Not counted \(1\): Napkins.*Counter not counted \(1\): Cup 16 oz/,
      );
      await user.click(
        screen.getByRole('button', { name: 'Go back and count' }),
      );

      expect(screen.getByLabelText('Storage for Napkins')).toHaveFocus();
    });

    it.each([
      ['1. Counter', '2. Storage', /Quantity for Cup/, 'Counter'],
      ['2. Storage', '1. Counter', 'Storage for Cup · 16 oz', 'Storage'],
    ] as const)(
      'finds a wrong number of step %s from step %s',
      async (wrongStep, otherStep, label, place) => {
        const posts = installSaves(sheet('close', [cup, nonCriticalItem]));
        await openPage();
        const user = userEvent.setup();
        await user.click(step(wrongStep));
        await user.type(screen.getByLabelText(label), '1.5');
        await user.click(step(otherStep));
        await user.click(submitButton());

        const box = screen.getByLabelText(label);
        expect(screen.getByRole('alert')).toHaveTextContent(
          `${place}: Cup · 16 oz must be a whole number.`,
        );
        expect(box).toHaveFocus();
        expect(box).toHaveAttribute('aria-invalid', 'true');
        expect(box).toHaveAccessibleDescription(/must be a whole number/);
        await user.clear(box);
        await user.type(box, '2');
        expect(box).not.toHaveAttribute('aria-invalid', 'true');
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
        expect(posts).toHaveLength(0);
      },
    );

    it('says where to count, for each step and each number box', async () => {
      installSaves(sheet('close', [cup, beans]));
      await openPage();
      const user = userEvent.setup();

      expect(screen.getByText('at the counter')).toBeInTheDocument();
      expect(
        screen.getByText(
          'Count what is at the counter. If an item has levels, choose how full the open one is.',
        ),
      ).toBeInTheDocument();
      await user.click(step('2. Storage'));
      expect(screen.getByText('pieces in storage')).toBeInTheDocument();
      expect(screen.getByText('sealed packs')).toBeInTheDocument();
      expect(
        screen.getByText(
          'Count what is in storage. If a row says "sealed", add sealed ones at the counter.',
        ),
      ).toBeInTheDocument();
    });

    it('shows the saved message at the top after a save', async () => {
      const scrollTo = vi.fn();
      vi.stubGlobal('scrollTo', scrollTo);
      installSaves(sheet('close', [cup]));
      await openPage();
      const user = userEvent.setup();
      await user.type(screen.getByLabelText(/Quantity for Cup/), '35');
      await submitCount(user);

      const message = await screen.findByText('Count submitted');
      expect(message.parentElement).toHaveFocus();
      expect(scrollTo).toHaveBeenCalledWith(0, 0);
    });

    it('keeps the focus on Submit when a save fails', async () => {
      installSaves(sheet('close', [cup]));
      await openPage();
      const user = userEvent.setup();
      await user.type(screen.getByLabelText(/Quantity for Cup/), '35');
      const load = fetchMock.getMockImplementation()!;
      fetchMock.mockImplementation(async (url, init) => {
        if (init?.method === 'POST') throw new TypeError('Failed to fetch');
        return load(url, init);
      });
      await submitCount(user);

      await screen.findByText(/We could not confirm that the count was saved/);
      expect(submitButton()).toHaveFocus();
    });

    it('goes on to the next item with Return, and does not submit', async () => {
      const posts = installSaves(
        sheet('close', [cup, nonCriticalItem, beans]),
      );
      await openPage();
      const user = userEvent.setup();

      await user.type(screen.getByLabelText(/Quantity for Napkins/), '4{Enter}');
      expect(screen.getByRole('radio', { name: 'Empty' })).toHaveFocus();
      await user.click(screen.getByRole('radio', { name: 'Half' }));
      // Nothing is left after the last item, so it starts at the top again.
      await user.click(screen.getByRole('button', { name: 'Next' }));
      expect(screen.getByLabelText(/Quantity for Cup/)).toHaveFocus();
      await user.keyboard('35{Enter}');
      expect(screen.getByLabelText('Storage for Cup · 16 oz')).toHaveFocus();
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(posts).toHaveLength(0);
    });

    it('continues after the last item it went to, also when that one is counted', async () => {
      const third = { ...nonCriticalItem, id: 'third-id', name: 'Straw' };
      installSaves(sheet('close', [cup, nonCriticalItem, third]));
      await openPage();
      const user = userEvent.setup();
      const next = screen.getByRole('button', { name: 'Next' });
      await user.click(next);
      await user.click(next);
      expect(screen.getByLabelText(/Quantity for Napkins/)).toHaveFocus();
      await user.keyboard('4');
      await user.click(next);

      expect(screen.getByLabelText(/Quantity for Straw/)).toHaveFocus();
    });

    it('opens a step at the top of the list', async () => {
      const scrolled: string[] = [];
      Element.prototype.scrollIntoView = function (this: Element) {
        scrolled.push(this.textContent ?? '');
      };
      installSaves(sheet('close', [cup]));
      await openPage();
      await userEvent.setup().click(step('2. Storage'));

      expect(scrolled).toEqual(['Count what is in storage.']);
      Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
    });

    it('does not ask the browser to scroll when a level is tapped', async () => {
      installSaves(sheet('close', [cup, levelItem]));
      await openPage();
      const focus = vi.spyOn(HTMLElement.prototype, 'focus');
      const half = screen.getByRole<HTMLInputElement>('radio', { name: 'Half' });
      fireEvent.click(half.labels![0]!);

      expect(half).toBeChecked();
      expect(half).toHaveFocus();
      expect(focus.mock.calls).toEqual([[{ preventScroll: true }]]);
      focus.mockRestore();
    });

    it('keeps a typed amount that is not in quarters', async () => {
      installSaves(sheet('close', [milk]));
      renderPage(<ClosingCountPage />, activeStaff[0]!.id);
      const user = userEvent.setup();
      await user.click(await screen.findByRole('button', { name: '2. Storage' }));
      await user.type(
        screen.getByLabelText('Cases in storage for Milk'),
        '2.3',
      );

      for (const name of [/A quarter case more/, /A quarter case less/]) {
        expect(screen.getByRole('button', { name })).toBeDisabled();
      }
    });

    it('can submit storage before the counter is counted', async () => {
      const posts = installSaves(sheet('close', [cup]));
      await openPage();
      const user = userEvent.setup();
      await user.click(step('2. Storage'));
      await user.type(screen.getByLabelText('Storage for Cup · 16 oz'), '0');
      await submitCount(user);

      expect(await screen.findByText('Count submitted')).toBeInTheDocument();
      expect(posts[0]!.lines).toEqual([
        { inventoryItemId: cup.id, storageQuarters: 0 },
      ]);
    });

    it.each([
      ['Storage for Cup · 16 oz', '1.5', 'Storage: Cup · 16 oz must be a whole number.'],
      [
        'Sealed packs for Coffee beans',
        '2.3',
        'Storage: Coffee beans must be a whole number, or end in .25, .5 or .75.',
      ],
    ])('refuses a wrong amount: %s %s', async (label, value, message) => {
      const posts = installSaves(sheet('close', [cup, beans]));
      await openPage();
      const user = userEvent.setup();
      await user.click(step('2. Storage'));
      await user.type(screen.getByLabelText(label), value);
      await user.click(
        screen.getByRole('button', { name: 'Submit closing count' }),
      );

      expect(screen.getByRole('alert')).toHaveTextContent(message);
      expect(posts).toHaveLength(0);
    });

    it('continues in the same step with the storage after a reload', async () => {
      installSaves(sheet('close', [cup, beans]));
      const first = await openPage();
      const user = userEvent.setup();
      await user.click(step('2. Storage'));
      await user.type(screen.getByLabelText('Storage for Cup · 16 oz'), '50');
      first.unmount();

      await openPage();
      expect(step('2. Storage')).toHaveAttribute('aria-current', 'step');
      expect(screen.getByLabelText('Storage for Cup · 16 oz')).toHaveValue(50);
    });

    it('corrects the storage alone and keeps the saved counter', async () => {
      const posts = installSaves(
        sheet('close', [cup], openDay, saved([savedCup])),
      );
      await openPage();
      const user = userEvent.setup();
      await user.click(
        screen.getByRole('button', { name: 'Record another closing count' }),
      );

      expect(screen.getByText(/Enter what was there at .*8:00/)).toBeInTheDocument();
      expect(screen.getByText('Saved: 35')).toBeInTheDocument();
      expect(screen.getByText('All counted')).toBeInTheDocument();
      await user.click(step('2. Storage'));
      expect(screen.getByText('Saved: 50')).toBeInTheDocument();
      await user.type(screen.getByLabelText('Storage for Cup · 16 oz'), '45');
      await user.click(
        screen.getByRole('button', { name: 'Submit closing count' }),
      );

      expect(await screen.findByText('Count submitted')).toBeInTheDocument();
      expect(posts[0]).toMatchObject({
        correctsStockCountId: 'saved-id',
        lines: [{ inventoryItemId: cup.id, storageQuarters: 180 }],
      });
    });
  });

  describe('a save whose reply was lost', () => {
    const savedDifferently = (savedId = 'saved-count-id') =>
      response(409, {
        message: 'This entry was already saved, with different values.',
        reason: 'ALREADY_SAVED_DIFFERENTLY',
        savedId,
      });
    const savedCount = (quantity: number) => ({
      id: 'saved-count-id',
      locationId: null,
      businessDate: '2026-07-30',
      phase: 'close' as const,
      submittedByStaffMemberId: activeStaff[0]!.id,
      submittedByNameSnapshot: 'Maya Santos',
      shiftLeadStaffMemberId: null,
      shiftLeadNameSnapshot: null,
      notes: null,
      recordedAt: '2026-07-30T18:00:00.000Z',
      cutOffAt: '2026-07-30T18:00:00.000Z',
      lines: [
        {
          inventoryItemId: quantityItem.id,
          itemName: quantityItem.name,
          quantity,
          level: null,
          storageQuarters: null,
          totalQuantity: null,
          notes: null,
        },
      ],
    });
    const savedDelivery = {
      id: 'movement-id',
      locationId: null,
      businessDate: '2026-07-30',
      inventoryItemId: quantityItem.id,
      itemName: quantityItem.name,
      type: MovementType.DELIVERY,
      quantity: 2,
      recordedByStaffMemberId: null,
      recordedByNameSnapshot: null,
      reason: null,
      recordedAt: '2026-07-30T09:00:00.000Z',
      correctsStockMovementId: null,
      correctedByStockMovementId: null,
    };

    /** Answers each POST in turn; a null reply never arrives. */
    function installReplies(
      path: string,
      replies: (Response | null)[],
      newest: CountSheet['submittedCount'] = savedCount(9),
      laterDay: CurrentOpenBusinessDay = openDay,
      failedReloads = 0,
    ) {
      const posts: Record<string, unknown>[] = [];
      fetchMock.mockImplementation(async (url, init) => {
        const requested = new URL(String(url)).pathname;
        if (requested === path && init?.method === 'POST') {
          posts.push(JSON.parse(String(init.body)));
          const reply = replies.shift();
          if (!reply) throw new TypeError('Failed to fetch');
          return reply;
        }
        const isReload = posts.length > 0;
        if (isReload && failedReloads > 0) {
          failedReloads -= 1;
          return response(503);
        }
        if (requested === '/inventory/movements') {
          return response(200, {
            businessDay: isReload ? laterDay : openDay,
            movements:
              isReload && laterDay === openDay ? [savedDelivery] : [],
          });
        }
        if (requested === '/inventory/counts/staff') {
          return response(200, activeStaff);
        }
        return response(
          200,
          sheet(
            'close',
            [quantityItem, levelItem],
            posts.length > 0 ? laterDay : openDay,
            posts.length > 0 ? newest : null,
          ),
        );
      });
      return posts;
    }

    async function countCups(user: ReturnType<typeof userEvent.setup>) {
      await user.type(await screen.findByLabelText(/Quantity for Cup/), '9');
      await user.selectOptions(
        screen.getByLabelText(/Submitted by/),
        activeStaff[0]!.id,
      );
      await submitCount(user);
    }

    it('keeps the count and sends the same save again', async () => {
      const posts = installReplies('/inventory/counts', [
        null,
        response(201, savedCount(9)),
      ]);
      const user = userEvent.setup();
      renderPage(<ClosingCountPage />);
      await countCups(user);

      expect(
        await screen.findByText(/We could not confirm that the count was saved/),
      ).toBeInTheDocument();
      expect(screen.getByLabelText(/Quantity for Cup/)).toHaveValue(9);
      await submitCount(user);

      expect(await screen.findByText('Count submitted')).toBeInTheDocument();
      expect(posts[0]!.clientGeneratedId).toEqual(expect.any(String));
      expect(posts[1]!.clientGeneratedId).toBe(posts[0]!.clientGeneratedId);
    });

    it('turns a changed count into a correction of the saved one', async () => {
      const posts = installReplies('/inventory/counts', [
        null,
        savedDifferently(),
        response(201, savedCount(8)),
      ]);
      const user = userEvent.setup();
      renderPage(<ClosingCountPage />);
      await countCups(user);
      const cups = screen.getByLabelText(/Quantity for Cup/);
      await waitFor(() => expect(cups).toBeEnabled());
      await user.clear(cups);
      await user.type(cups, '8');
      await submitCount(user);

      expect(
        await screen.findByText(/An earlier try was saved, without your latest changes/),
      ).toBeInTheDocument();
      expect(screen.getByLabelText(/Quantity for Cup/)).toHaveValue(8);
      await submitCount(user);

      await waitFor(() => expect(posts).toHaveLength(3));
      expect(posts[2]!.correctsStockCountId).toBe('saved-count-id');
      expect(posts[2]!.lines).toEqual([
        { inventoryItemId: quantityItem.id, quantity: 8, notes: null },
      ]);
      expect(posts[2]!.clientGeneratedId).not.toBe(posts[0]!.clientGeneratedId);
    });

    async function changeCupsTo(
      user: ReturnType<typeof userEvent.setup>,
      value: string,
    ) {
      const cups = screen.getByLabelText(/Quantity for Cup/);
      await waitFor(() => expect(cups).toBeEnabled());
      await user.clear(cups);
      await user.type(cups, value);
      await submitCount(user);
    }

    it('shows a newer count from someone else before replacing it', async () => {
      const posts = installReplies(
        '/inventory/counts',
        [null, savedDifferently(), response(201, savedCount(8))],
        {
          ...savedCount(30),
          id: 'newer-count-id',
          submittedByNameSnapshot: 'Bruno Reyes',
        },
      );
      const user = userEvent.setup();
      renderPage(<ClosingCountPage />);
      await countCups(user);
      await changeCupsTo(user, '8');

      expect(
        await screen.findByText(
          /Bruno Reyes saved a newer count after it \(Cup · 16 oz: 30\)\. Submit again only if your values should replace those/,
        ),
      ).toBeInTheDocument();
      expect(posts).toHaveLength(2);
      await submitCount(user);
      await waitFor(() => expect(posts).toHaveLength(3));
      expect(posts[2]!.correctsStockCountId).toBe('newer-count-id');
    });

    it('says what was saved when the day closed between the tries', async () => {
      installReplies('/inventory/counts', [null, savedDifferently()], null, noOpenDay);
      const user = userEvent.setup();
      renderPage(<ClosingCountPage />);
      await countCups(user);
      await changeCupsTo(user, '8');

      expect(await screen.findByRole('alert')).toHaveTextContent(
        'An earlier try was saved, but the business day has closed since then. Your latest changes were not saved.',
      );
      expect(screen.getByText(/No business day is open/)).toBeInTheDocument();
    });

    it('can still save when an earlier try belongs to an earlier day', async () => {
      const posts = installReplies(
        '/inventory/counts',
        [null, savedDifferently(), response(201, savedCount(8))],
        null,
      );
      const user = userEvent.setup();
      renderPage(<ClosingCountPage />);
      await countCups(user);
      await changeCupsTo(user, '8');
      expect(
        await screen.findByText(/saved for an earlier business day/),
      ).toBeInTheDocument();
      expect(screen.getByLabelText(/Quantity for Cup/)).toHaveValue(8);
      await submitCount(user);

      expect(await screen.findByText('Count submitted')).toBeInTheDocument();
      expect(posts[2]!.clientGeneratedId).not.toBe(posts[0]!.clientGeneratedId);
      expect(posts[2]!.correctsStockCountId).toBeNull();
    });

    const nextDay = { ...openDay, businessDate: '2026-07-31' };

    it('warns before correcting a count of the next day', async () => {
      installReplies(
        '/inventory/counts',
        [null, savedDifferently()],
        {
          ...savedCount(30),
          id: 'next-day-count-id',
          businessDate: '2026-07-31',
          submittedByNameSnapshot: 'Bruno Reyes',
        },
        nextDay,
      );
      const user = userEvent.setup();
      renderPage(<ClosingCountPage />);
      await countCups(user);
      await changeCupsTo(user, '8');

      expect(
        await screen.findByText(
          /saved for an earlier business day.*only if these values are for the day that is open now: they will correct the count that Bruno Reyes already saved/,
        ),
      ).toBeInTheDocument();
    });

    describe('when another business day is open than the one on the page', () => {
      const otherDayOpen = () =>
        response(409, {
          code: 'OTHER_DAY_OPEN',
          message:
            'The open day is now 31 Jul 2026. Check that your numbers are for that day before you save this count.',
          openBusinessDate: '2026-07-31',
        });

      const typedTheDayBefore =
        'These numbers were typed for 30 Jul 2026. Check that they are right for 31 Jul 2026 before you submit.';

      it('keeps what was typed, names the new day, and saves only after staff submit again', async () => {
        const posts = installReplies(
          '/inventory/counts',
          [otherDayOpen(), response(201, savedCount(9))],
          null,
          nextDay,
        );
        const user = userEvent.setup();
        renderPage(<ClosingCountPage />);
        await countCups(user);

        expect(await screen.findByRole('alert')).toHaveTextContent(
          'This was not saved. The open day is now 31 Jul 2026.',
        );
        expect(screen.getByText(typedTheDayBefore)).toBeInTheDocument();
        expect(screen.getByLabelText(/Quantity for Cup/)).toHaveValue(9);
        expect(posts).toHaveLength(1);

        await submitCount(user);
        expect(await screen.findByText('Count submitted')).toBeInTheDocument();
        expect(posts.map((post) => post.businessDate)).toEqual([
          openDay.businessDate,
          '2026-07-31',
        ]);
        expect(posts[1]!.clientGeneratedId).not.toBe(
          posts[0]!.clientGeneratedId,
        );
      });

      it('keeps the warning after an edit and a reload, until staff submit', async () => {
        const posts = installReplies(
          '/inventory/counts',
          [otherDayOpen(), null, response(201, savedCount(9))],
          null,
          nextDay,
        );
        const user = userEvent.setup();
        const page = renderPage(<ClosingCountPage />, activeStaff[0]!.id);
        await countCups(user);
        await screen.findByText(typedTheDayBefore);
        await user.type(screen.getByRole('textbox', { name: /^Notes/ }), 'Late');
        expect(screen.getByText(typedTheDayBefore)).toBeInTheDocument();
        page.unmount();

        renderPage(<ClosingCountPage />, activeStaff[0]!.id);
        expect(await screen.findByText(typedTheDayBefore)).toBeInTheDocument();
        expect(screen.getByLabelText(/Quantity for Cup/)).toHaveValue(9);
        // This try gets no answer, so nobody knows yet if it was saved.
        await submitCount(user);
        await screen.findByText(/We could not confirm that the count was saved/);
        expect(screen.getByText(typedTheDayBefore)).toBeInTheDocument();
        await submitCount(user);

        expect(await screen.findByText('Count submitted')).toBeInTheDocument();
        expect(posts.map((post) => post.businessDate)).toEqual([
          openDay.businessDate,
          '2026-07-31',
          '2026-07-31',
        ]);
        expect(readCountDraft('close')).toBeNull();
      });

      it('keeps naming the first day when the day changes twice', async () => {
        const open = { ...nextDay };
        const posts = installReplies(
          '/inventory/counts',
          [otherDayOpen(), otherDayOpen()],
          null,
          open,
        );
        const user = userEvent.setup();
        renderPage(<ClosingCountPage />);
        await countCups(user);
        await screen.findByText(typedTheDayBefore);

        open.businessDate = '2026-08-01';
        await submitCount(user);

        expect(
          await screen.findByText(
            'These numbers were typed for 30 Jul 2026. Check that they are right for 1 Aug 2026 before you submit.',
          ),
        ).toBeInTheDocument();
        expect(posts[1]!.businessDate).toBe('2026-07-31');
        expect(readCountDraft('close')).toMatchObject({
          businessDate: '2026-08-01',
          typedFor: '2026-07-30',
        });
      });

      it('forgets the earlier day when staff start again', async () => {
        installReplies('/inventory/counts', [otherDayOpen()], null, nextDay);
        const user = userEvent.setup();
        renderPage(<ClosingCountPage />);
        await countCups(user);
        await screen.findByText(typedTheDayBefore);

        await user.click(screen.getByRole('button', { name: 'Start again' }));
        await user.click(
          within(screen.getByRole('alertdialog')).getByRole('button', {
            name: /^Delete|^Start/,
          }),
        );

        expect(screen.queryByText(typedTheDayBefore)).not.toBeInTheDocument();
        await user.type(await screen.findByLabelText(/Quantity for Cup/), '4');
        expect(readCountDraft('close')).toMatchObject({
          businessDate: '2026-07-31',
          typedFor: null,
        });
      });

      it('warns before correcting a count that the new day already has', async () => {
        const posts = installReplies(
          '/inventory/counts',
          [otherDayOpen(), response(201, savedCount(9))],
          {
            ...savedCount(30),
            id: 'next-day-count-id',
            businessDate: '2026-07-31',
            submittedByNameSnapshot: 'Bruno Reyes',
          },
          nextDay,
        );
        const user = userEvent.setup();
        renderPage(<ClosingCountPage />);
        await countCups(user);

        expect(
          await screen.findByText(
            /typed for 30 Jul 2026.*They will correct the count that Bruno Reyes already saved\./,
          ),
        ).toBeInTheDocument();
        await submitCount(user);
        await waitFor(() => expect(posts).toHaveLength(2));
        expect(posts[1]!.correctsStockCountId).toBe('next-day-count-id');
      });

      it('keeps the entries with their own day when the new day cannot be loaded', async () => {
        installReplies(
          '/inventory/counts',
          [otherDayOpen()],
          null,
          nextDay,
          1,
        );
        const user = userEvent.setup();
        renderPage(<ClosingCountPage />);
        await countCups(user);

        expect(await screen.findByRole('alert')).toHaveTextContent(
          /This was not saved\. The open day is now 31 Jul 2026.*That day could not be loaded/,
        );
        expect(screen.getByLabelText(/Quantity for Cup/)).toHaveValue(9);
        expect(readCountDraft('close')).toMatchObject({
          businessDate: openDay.businessDate,
          saveId: null,
        });
      });
    });

    it('knows its own count when the page was opened the day before', async () => {
      installReplies(
        '/inventory/counts',
        [null, savedDifferently()],
        { ...savedCount(9), businessDate: '2026-07-31' },
        nextDay,
      );
      const user = userEvent.setup();
      renderPage(<ClosingCountPage />);
      await countCups(user);
      await changeCupsTo(user, '8');

      const alert = await screen.findByRole('alert');
      expect(alert).toHaveTextContent(/without your latest changes/);
      expect(alert).not.toHaveTextContent(/earlier business day/);
    });

    it.each([500, 502, 504])(
      'does not claim that a count was not saved after a %s',
      async (status) => {
        const posts = installReplies('/inventory/counts', [
          response(status, { message: 'Internal server error' }),
          response(201, savedCount(9)),
        ]);
        const user = userEvent.setup();
        renderPage(<ClosingCountPage />);
        await countCups(user);

        expect(await screen.findByRole('alert')).toHaveTextContent(
          'We could not confirm that the count was saved. Your entries are still here. Submit again: it will not be saved twice.',
        );
        await submitCount(user);
        expect(await screen.findByText('Count submitted')).toBeInTheDocument();
        expect(posts[1]!.clientGeneratedId).toBe(posts[0]!.clientGeneratedId);
      },
    );

    it('keeps the save id of an unclear try after a refused count', async () => {
      const posts = installReplies('/inventory/counts', [
        null,
        response(400, { message: 'Count level is invalid' }),
        response(201, savedCount(9)),
      ]);
      const user = userEvent.setup();
      renderPage(<ClosingCountPage />);
      await countCups(user);
      await screen.findByText(/We could not confirm/);
      screen.getByRole('button', {
        name: 'Submit closing count',
      });
      await submitCount(user);
      await screen.findByText('Count level is invalid');
      await submitCount(user);

      await waitFor(() => expect(posts).toHaveLength(3));
      expect(new Set(posts.map((post) => post.clientGeneratedId)).size).toBe(1);
    });

    it('loads the saved count on the next submit when the first load fails', async () => {
      const posts = installReplies(
        '/inventory/counts',
        [null, savedDifferently(), savedDifferently()],
        savedCount(9),
        openDay,
        1,
      );
      const user = userEvent.setup();
      renderPage(<ClosingCountPage />);
      await countCups(user);
      await changeCupsTo(user, '8');
      expect(await screen.findByRole('alert')).toHaveTextContent(
        'An earlier try was saved, but it could not be loaded. Your latest changes were not saved. Submit again to load it.',
      );
      await submitCount(user);

      expect(
        await screen.findByText(/Submit again to correct it/),
      ).toBeInTheDocument();
      expect(posts[2]!.clientGeneratedId).toBe(posts[0]!.clientGeneratedId);
    });

    it('uses a new save id for the count after a saved one', async () => {
      const posts = installReplies('/inventory/counts', [
        response(201, savedCount(9)),
        response(201, savedCount(9)),
      ]);
      const user = userEvent.setup();
      renderPage(<ClosingCountPage />);
      await countCups(user);
      await user.click(
        await screen.findByRole('button', {
          name: 'Record another closing count',
        }),
      );
      await countCups(user);

      await waitFor(() => expect(posts).toHaveLength(2));
      expect(posts[1]!.clientGeneratedId).not.toBe(posts[0]!.clientGeneratedId);
    });

    it.each([
      ['the saved count', savedCount(9)],
      ['a newer count', { ...savedCount(9), id: 'newer-count-id' }],
    ])('names an item that was cleared, for %s', async (_label, newest) => {
      installReplies('/inventory/counts', [null, savedDifferently()], newest);
      const user = userEvent.setup();
      renderPage(<ClosingCountPage />);
      await countCups(user);
      const cups = screen.getByLabelText(/Quantity for Cup/);
      await waitFor(() => expect(cups).toBeEnabled());
      await user.clear(cups);
      await user.click(
        within(
          screen.getByRole('group', { name: /Coffee beans/ }),
        ).getByLabelText('Half'),
      );
      await submitCount(user);

      expect(
        await screen.findByText(
          /Enter the right count for Cup · 16 oz: an empty item keeps its saved value/,
        ),
      ).toBeInTheDocument();
    });

    it.each([
      ['3', /\(Coffee beans: 2¾ sealed\)/],
      ['', /Enter the right count for Coffee beans \(sealed\)/],
    ])('says "sealed" about a newer count, after "%s"', async (value, words) => {
      const [line] = savedCount(9).lines;
      installReplies('/inventory/counts', [null, savedDifferently()], {
        ...savedCount(9),
        id: 'newer-count-id',
        lines: [
          {
            ...line!,
            inventoryItemId: levelItem.id,
            itemName: levelItem.name,
            quantity: null,
            storageQuarters: 11,
          },
        ],
      });
      const user = userEvent.setup();
      renderPage(<ClosingCountPage />, activeStaff[0]!.id);
      await user.click(await screen.findByRole('button', { name: '2. Storage' }));
      const cups = screen.getByLabelText(/^Storage for Cup/);
      const packs = screen.getByLabelText('Sealed packs for Coffee beans');
      await user.type(cups, '5');
      await user.type(packs, '2');
      await submitCount(user);
      await waitFor(() => expect(packs).toBeEnabled());
      await user.clear(packs);
      if (value) await user.type(packs, value);
      await submitCount(user);
      expect(await screen.findByText(words)).toBeInTheDocument();
    });

    it('sends the same delivery again, then a new id for the next one', async () => {
      const posts = installReplies('/inventory/movements', [
        null,
        response(201, savedDelivery),
        response(201, { ...savedDelivery, id: 'next-movement-id' }),
      ]);
      const user = userEvent.setup();
      renderPage(<StockMovementsPage />);
      const record = async () =>
        user.click(screen.getByRole('button', { name: 'Record movement' }));
      const fill = async () => {
        await chooseItem(user, await screen.findByRole('combobox', { name: 'Item' }), 'Cup');
        await user.type(screen.getByLabelText(/^Total amount/), '2');
      };
      await fill();
      await record();
      expect(
        await screen.findByText(/We could not confirm that the movement was saved/),
      ).toBeInTheDocument();
      await record();
      await screen.findByText(/Movement recorded/);
      await fill();
      await record();

      await waitFor(() => expect(posts).toHaveLength(3));
      const ids = posts.map((post) => post.clientGeneratedId);
      expect(ids[1]).toBe(ids[0]);
      expect(ids[2]).not.toBe(ids[0]);
    });

    it('shows the saved delivery when the entry was changed', async () => {
      const posts = installReplies('/inventory/movements', [
        null,
        savedDifferently(savedDelivery.id),
      ]);
      const user = userEvent.setup();
      renderPage(<StockMovementsPage />);
      await chooseItem(user, await screen.findByRole('combobox', { name: 'Item' }), 'Cup');
      const quantity = screen.getByLabelText(/^Total amount/);
      await user.type(quantity, '2');
      await user.click(screen.getByRole('button', { name: 'Record movement' }));
      await waitFor(() => expect(quantity).toBeEnabled());
      await user.type(quantity, '0');
      await user.click(screen.getByRole('button', { name: 'Record movement' }));

      expect(
        await screen.findByText(/An earlier try was saved\. It is in the list below/),
      ).toBeInTheDocument();
      expect(quantity).toHaveValue(20);
      expect(
        todayEntries().getByText('Cup · 16 oz'),
      ).toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'Record movement' }));
      await waitFor(() => expect(posts).toHaveLength(3));
      expect(posts[2]!.clientGeneratedId).not.toBe(posts[1]!.clientGeneratedId);
    });

    async function recordChangedDelivery() {
      const user = userEvent.setup();
      renderPage(<StockMovementsPage />);
      await chooseItem(user, await screen.findByRole('combobox', { name: 'Item' }), 'Cup');
      const quantity = screen.getByLabelText(/^Total amount/);
      await user.type(quantity, '2');
      await user.click(screen.getByRole('button', { name: 'Record movement' }));
      await waitFor(() => expect(quantity).toBeEnabled());
      await user.type(quantity, '0');
      await user.click(screen.getByRole('button', { name: 'Record movement' }));
      return user;
    }

    it.each([
      [
        'the day has closed',
        noOpenDay,
        /An earlier try was saved, but the business day has closed since then\. Your latest changes were not saved/,
      ],
      [
        'the next day is open',
        nextDay,
        /saved for an earlier business day, so it is not in the list below/,
      ],
    ])('says where the saved delivery is when %s', async (_label, day, text) => {
      installReplies(
        '/inventory/movements',
        [null, savedDifferently(savedDelivery.id)],
        null,
        day,
      );
      await recordChangedDelivery();

      expect(await screen.findByText(text)).toBeInTheDocument();
    });

    it('loads the saved delivery on the next try when the first load fails', async () => {
      const posts = installReplies(
        '/inventory/movements',
        [
          null,
          savedDifferently(savedDelivery.id),
          savedDifferently(savedDelivery.id),
        ],
        null,
        openDay,
        1,
      );
      const user = await recordChangedDelivery();
      expect(
        await screen.findByText(/the list could not be loaded/),
      ).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Record movement' }));

      expect(
        await screen.findByText(/It is in the list below/),
      ).toBeInTheDocument();
      expect(posts[2]!.clientGeneratedId).toBe(posts[0]!.clientGeneratedId);
    });

    it('does not say that nothing was recorded when a field is empty', async () => {
      installReplies('/inventory/movements', [response(504)]);
      const user = userEvent.setup();
      renderPage(<StockMovementsPage />);
      await chooseItem(user, await screen.findByRole('combobox', { name: 'Item' }), 'Cup');
      const quantity = screen.getByLabelText(/^Total amount/);
      await user.type(quantity, '2');
      await user.click(screen.getByRole('button', { name: 'Record movement' }));
      expect(await screen.findByRole('alert')).toHaveTextContent(
        /We could not confirm that the movement was saved/,
      );
      await user.clear(quantity);
      await user.click(screen.getByRole('button', { name: 'Record movement' }));

      expect(screen.getByRole('alert')).toHaveTextContent(
        /^Enter the total amount and try again\.$/,
      );
    });
  });

  describe('a delivery that is already there', () => {
    const owners: StockMovementListItem = {
      id: 'owner-delivery',
      locationId: null,
      businessDate: '2026-07-30',
      inventoryItemId: quantityItem.id,
      itemName: quantityItem.name,
      type: MovementType.DELIVERY,
      quantity: 200,
      recordedByStaffMemberId: null,
      recordedByNameSnapshot: 'Bruno',
      reason: null,
      recordedAt: '2026-07-30T02:45:00.000Z',
      correctsStockMovementId: null,
      correctedByStockMovementId: null,
    };
    const repeat = () =>
      response(409, { message: 'Repeat', reason: 'LIKELY_REPEAT', repeats: [owners] });

    async function record(replies: (Response | null)[], day: object = openDay) {
      const posts: Record<string, unknown>[] = [];
      fetchMock.mockImplementation(async (url, init) => {
        const path = new URL(String(url)).pathname;
        if (init?.method === 'POST') {
          posts.push(JSON.parse(String(init.body)));
          const reply = replies.shift();
          if (!reply) throw new TypeError('Failed to fetch');
          return reply;
        }
        if (path === '/inventory/movements') {
          return response(200, {
            businessDay: posts.length > 0 ? day : openDay,
            movements: posts.length > 0 ? [owners] : [],
          });
        }
        if (path === '/inventory/counts/staff') return response(200, activeStaff);
        return response(200, sheet('close'));
      });
      const user = userEvent.setup();
      renderPage(<StockMovementsPage />);
      await chooseItem(user, await screen.findByRole('combobox', { name: 'Item' }), 'Cup');
      await user.type(screen.getByLabelText(/^Total amount/), '200');
      await user.click(screen.getByRole('button', { name: 'Record movement' }));
      return { user, posts };
    }
    const question = () =>
      screen.findByRole('dialog', { name: 'Is this the same delivery?' });

    it('asks staff, names the owner, and leaves one entry after "Do not save"', async () => {
      const { user, posts } = await record([repeat()]);
      const dialog = await question();
      expect(dialog).toHaveTextContent(
        'This item already has a delivery of 200 pieces at 10:45 AM by Bruno.',
      );
      expect(posts[0]).toMatchObject({
        seenDeliveryIds: [],
        businessDate: '2026-07-30',
      });
      await user.click(within(dialog).getByRole('button', { name: 'Do not save' }));

      expect(
        await screen.findByText('What you typed is still in the form.'),
      ).toBeInTheDocument();
      expect(screen.getByText('Not saved.')).toBeInTheDocument();
      expect(posts).toHaveLength(1);
      expect(screen.getByLabelText(/^Total amount/)).toHaveValue(200);
      expect(todayEntries().getByText(/^Recorded by Bruno, /)).toBeInTheDocument();
    });

    it('saves another delivery after a second yes, with the same save id', async () => {
      const { user, posts } = await record([
        repeat(),
        response(201, { ...owners, id: 'second' }),
      ]);
      await user.click(
        within(await question()).getByRole('button', { name: 'Save as another delivery' }),
      );

      expect(await screen.findByText(/^Movement recorded/)).toBeInTheDocument();
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(posts[1]).toEqual({ ...posts[0], seenDeliveryIds: ['owner-delivery'] });
    });

    it('stays open after a lost reply, and does not say that nothing was saved', async () => {
      const { user } = await record([repeat(), null]);
      const dialog = within(await question());
      await user.click(dialog.getByRole('button', { name: 'Save as another delivery' }));
      expect(await dialog.findByRole('alert')).toHaveTextContent(/^We could not confirm/);
      await user.click(dialog.getByRole('button', { name: 'Do not save' }));

      expect(
        await screen.findByText(/^We do not know if this delivery was saved/),
      ).toBeInTheDocument();
    });

    it('names the new day when another day is open, and keeps the values', async () => {
      await record(
        [
          response(409, {
            code: 'OTHER_DAY_OPEN',
            message: 'The open day is now 31 Jul 2026. Check that it is the right day before you save this entry.',
            openBusinessDate: '2026-07-31',
          }),
        ],
        { ...openDay, businessDate: '2026-07-31' },
      );

      expect(
        await screen.findByText(
          'This was not saved. The open day is now 31 Jul 2026. Check that it is the right day before you save this entry.',
        ),
      ).toBeInTheDocument();
      expect(screen.getByLabelText(/^Total amount/)).toHaveValue(200);
    });
  });

  describe('a delivery on a busy till', () => {
    const entryOf = (id: string, quantity: number): StockMovementListItem => ({
      id,
      locationId: null,
      businessDate: '2026-07-30',
      inventoryItemId: quantityItem.id,
      itemName: quantityItem.name,
      type: MovementType.DELIVERY,
      quantity,
      recordedByStaffMemberId: null,
      recordedByNameSnapshot: null,
      reason: null,
      recordedAt: '2026-07-30T02:45:00.000Z',
      correctsStockMovementId: null,
      correctedByStockMovementId: null,
    });
    const repeat = () =>
      response(409, {
        message: 'Repeat',
        reason: 'LIKELY_REPEAT',
        repeats: [entryOf('first', 200)],
      });

    /** `list` answers every load after the first one. */
    async function openForm(
      replies: Response[],
      list: () => Response | Promise<Response>,
    ) {
      const posts: Record<string, unknown>[] = [];
      let loads = 0;
      fetchMock.mockImplementation(async (url, init) => {
        const path = new URL(String(url)).pathname;
        if (init?.method === 'POST') {
          posts.push(JSON.parse(String(init.body)));
          return replies.shift()!;
        }
        if (path === '/inventory/movements') {
          loads += 1;
          return loads > 1
            ? list()
            : response(200, { businessDay: openDay, movements: [] });
        }
        if (path === '/inventory/counts/staff') return response(200, activeStaff);
        return response(200, sheet('close'));
      });
      const user = userEvent.setup();
      renderPage(<StockMovementsPage />);
      await chooseItem(user, await screen.findByRole('combobox', { name: 'Item' }), 'Cup');
      const record = () =>
        user.click(screen.getByRole('button', { name: 'Record movement' }));
      const doNotSave = async () =>
        user.click(await screen.findByRole('button', { name: 'Do not save' }));
      return { user, posts, record, doNotSave };
    }
    const amount = () => document.querySelector<HTMLInputElement>('#movement-quantity')!;

    it('sends the day that the entry was typed for, until staff are told of the new one', async () => {
      const nextOpenDay = { ...openDay, businessDate: '2026-07-31' };
      const { user, posts, record, doNotSave } = await openForm(
        [
          repeat(),
          response(409, { code: 'OTHER_DAY_OPEN', message: 'The open day is now 31 Jul 2026.' }),
          response(201, { ...entryOf('second', 200), businessDate: '2026-07-31' }),
        ],
        () => response(200, { businessDay: nextOpenDay, movements: [] }),
      );
      await user.type(amount(), '200');
      await record();
      await doNotSave();
      await waitFor(() => expect(screen.getByText('No movements recorded on this day.')).toBeVisible());
      await record();
      expect(await screen.findByText(/^This was not saved\. The open day is now/)).toBeVisible();
      await record();
      await screen.findByText(/^Movement recorded/);

      expect(posts.map(({ businessDate }) => businessDate)).toEqual([
        '2026-07-30',
        '2026-07-30',
        '2026-07-31',
      ]);
    });

    it('sends the day staff were told of, also after a question left overnight', async () => {
      const days = ['2026-07-31', '2026-08-01', '2026-08-01'];
      const { user, posts, record, doNotSave } = await openForm(
        [
          response(409, {
            code: 'OTHER_DAY_OPEN',
            message: 'The open day is now 31 Jul 2026.',
            openBusinessDate: '2026-07-31',
          }),
          repeat(),
          response(201, { ...entryOf('second', 200), businessDate: '2026-07-31' }),
        ],
        () =>
          response(200, {
            businessDay: { ...openDay, businessDate: days.shift()! },
            movements: [],
          }),
      );
      await user.type(amount(), '200');
      await record();
      await screen.findByText(/^This was not saved\. The open day is now/);
      await record();
      await doNotSave();
      await waitFor(() => expect(days).toHaveLength(1));
      await record();
      await screen.findByText(/^Movement recorded/);

      expect(posts.map(({ businessDate }) => businessDate)).toEqual([
        '2026-07-30',
        '2026-07-31',
        '2026-07-31',
      ]);
    });

    it('sends the day staff were told of, although the page could not load it', async () => {
      const { user, posts, record } = await openForm(
        [
          response(409, {
            code: 'OTHER_DAY_OPEN',
            message: 'The open day is now 31 Jul 2026.',
            openBusinessDate: '2026-07-31',
          }),
          response(201, { ...entryOf('second', 200), businessDate: '2026-07-31' }),
        ],
        () => response(500, {}),
      );
      await user.type(amount(), '200');
      await record();
      await screen.findByText(/^This was not saved\. The open day is now/);
      await record();
      await screen.findByText(/^Movement recorded/);

      expect(posts[1]!.businessDate).toBe('2026-07-31');
    });

    it('keeps a quick new save when an older list arrives late', async () => {
      const old = response(200, { businessDay: openDay, movements: [entryOf('first', 200)] });
      let late = () => {};
      const lists: (() => Response | Promise<Response>)[] = [
        () => new Promise<Response>((resolve) => (late = () => resolve(old))),
        () =>
          response(200, {
            businessDay: openDay,
            movements: [entryOf('second', 77), entryOf('first', 200)],
          }),
      ];
      const { user, record, doNotSave } = await openForm(
        [repeat(), response(201, entryOf('second', 77))],
        () => lists.shift()!(),
      );
      await user.type(amount(), '200');
      await record();
      await doNotSave();
      await user.clear(amount());
      await user.type(amount(), '77');
      await record();
      await screen.findByText(/^Movement recorded/);
      late();
      await new Promise((resolve) => setTimeout(resolve, 50));

      expect(todayEntries().getAllByRole('listitem')).toHaveLength(2);
      expect(todayEntries().getByText('Added 77 pieces')).toBeInTheDocument();
      expect(todayEntries().getByText('Added 200 pieces')).toBeInTheDocument();
    });

    it('names the unit of the chosen item', async () => {
      const { user } = await openForm([], () => response(500, {}));

      expect(screen.getByLabelText(/^Total amount \(pieces\)/)).toBe(amount());
      await user.click(screen.getByRole('button', { name: 'Clear item' }));
      expect(screen.getByLabelText(/^Total amount( \*)?$/)).toBe(amount());
    });

    it('goes back to the Record button when Enter in the amount opened the question', async () => {
      const { user, doNotSave } = await openForm([repeat()], () =>
        response(200, { businessDay: openDay, movements: [entryOf('first', 200)] }),
      );
      await user.type(amount(), '200{Enter}');
      await doNotSave();

      await waitFor(() =>
        expect(screen.getByRole('button', { name: 'Record movement' })).toHaveFocus(),
      );
    });

    it.each([
      [
        'inventoryItemId must reference an active inventory item',
        'This was not saved. The item may be switched off. Choose another item and save again.',
      ],
      [
        'recordedByStaffMemberId must reference an active staff member',
        'This was not saved. The staff member may be switched off. Choose another name and save again.',
      ],
    ])('explains "%s" in plain words', async (message, text) => {
      const { user, record } = await openForm([response(400, { message })], () => response(500, {}));
      await user.type(amount(), '2');
      await record();

      expect(await screen.findByRole('alert')).toHaveTextContent(text);
    });

    it('refuses an amount that is too large before it is sent', async () => {
      const { user, posts, record } = await openForm([], () => response(500, {}));
      await user.type(amount(), '1000001');
      await record();

      expect(screen.getByRole('alert')).toHaveTextContent('This is too large. Check the number.');
      expect(posts).toHaveLength(0);
    });
  });

  describe('correcting an entry', () => {
    const delivery = {
      id: 'delivery-id',
      locationId: null,
      businessDate: '2026-07-30',
      inventoryItemId: quantityItem.id,
      itemName: quantityItem.name,
      type: MovementType.DELIVERY,
      quantity: 500,
      recordedByStaffMemberId: null,
      recordedByNameSnapshot: null,
      reason: 'Supplier',
      recordedAt: '2026-07-30T09:00:00.000Z',
      correctsStockMovementId: null,
      correctedByStockMovementId: null,
    };
    const corrected = [
      {
        ...delivery,
        id: 'correction-id',
        quantity: 50,
        correctsStockMovementId: delivery.id,
      },
      { ...delivery, correctedByStockMovementId: 'correction-id' },
    ];

    /** Lists `after` once a correction was sent; a null reply never arrives. */
    function installCorrection(
      replies: (Response | null)[],
      after: StockMovementList['movements'] = corrected,
    ) {
      const posts: { path: string; body: Record<string, unknown> }[] = [];
      fetchMock.mockImplementation(async (url, init) => {
        const path = new URL(String(url)).pathname;
        if (init?.method === 'POST') {
          posts.push({ path, body: JSON.parse(String(init.body)) });
          const reply = replies.shift();
          if (!reply) throw new TypeError('Failed to fetch');
          return reply;
        }
        if (path === '/inventory/movements') {
          return response(200, {
            businessDay: openDay,
            movements: posts.length > 0 ? after : [delivery],
          });
        }
        if (path === '/inventory/counts/staff') return response(200, activeStaff);
        return response(200, sheet('close'));
      });
      return posts;
    }

    async function openCorrection(item = 'Cup · 16 oz, 500 pieces') {
      const user = userEvent.setup();
      renderPage(<StockMovementsPage />, activeStaff[0]!.id);
      await user.click(
        await screen.findByRole('button', {
          name: (name) => name.startsWith(`Fix Delivery: ${item}, `),
        }),
      );
      const dialog = within(screen.getByRole('dialog'));
      const setQuantity = async (value: string) => {
        const quantity = dialog.getByLabelText(/^Total amount/);
        await user.clear(quantity);
        if (value) await user.type(quantity, value);
      };
      const save = () =>
        user.click(dialog.getByRole('button', { name: 'Save correction' }));
      return { user, dialog, setQuantity, save };
    }

    it('saves the corrected values and shows both entries', async () => {
      const posts = installCorrection([response(201, corrected[0])]);
      const { dialog, setQuantity, save } = await openCorrection();
      expect(dialog.getByLabelText(/^Item/)).toHaveValue(quantityItem.id);
      expect(dialog.getByLabelText(/^Total amount/)).toHaveValue(500);
      expect(dialog.getByLabelText(/^Corrected by/)).toHaveValue(
        activeStaff[0]!.id,
      );
      await setQuantity('50');
      await save();

      expect(await screen.findByText(/Correction saved/)).toBeInTheDocument();
      expect(posts).toEqual([
        {
          path: '/inventory/movements/delivery-id/corrections',
          body: {
            clientGeneratedId: expect.any(String),
            inventoryItemId: quantityItem.id,
            type: MovementType.DELIVERY,
            quantity: 50,
            recordedByStaffMemberId: activeStaff[0]!.id,
            reason: 'Supplier',
          },
        },
      ]);
      const newest = todayEntries().getAllByRole('listitem')[0]!;
      expect(within(newest).getByText('Added 50 pieces')).toBeVisible();
      const [old] = within(
        within(newest).getByRole('list', { name: 'Entries it replaced' }),
      ).getAllByRole('listitem');
      expect(old).toHaveTextContent(
        /^Old entry, not used ?Delivery, Cup · 16 oz, 500 pieces/,
      );
      expect(within(newest).getAllByRole('button')).toHaveLength(1);
      expect(within(newest).getByRole('button')).toBeEnabled();
      expect(
        screen.getByRole('heading', { name: 'Entries of 30 Jul 2026' }),
      ).toHaveFocus();
    });

    it('sends nothing when nothing changed or the quantity is not valid', async () => {
      const posts = installCorrection([]);
      const { dialog, setQuantity, save } = await openCorrection();
      await save();
      expect(dialog.getByText(/Nothing is different yet/)).toBeInTheDocument();
      await setQuantity('');
      await save();
      expect(
        dialog.getByText('Enter a whole number, zero or more.'),
      ).toBeInTheDocument();
      expect(posts).toHaveLength(0);
    });

    it('returns to the button when it is cancelled before saving', async () => {
      installCorrection([]);
      const { user, dialog } = await openCorrection();
      await user.click(dialog.getByRole('button', { name: 'Cancel' }));

      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(
        screen.getByRole('button', { name: /^Fix Delivery/ }),
      ).toHaveFocus();
    });

    it.each([
      ['the reply is lost', null],
      ['the server answers 502', response(502)],
    ])('keeps the values and saves once when %s', async (_label, firstReply) => {
      const posts = installCorrection([firstReply, response(201, corrected[0])]);
      const { dialog, setQuantity, save } = await openCorrection();
      await setQuantity('50');
      await save();
      expect(
        await dialog.findByText(/We could not confirm that the correction was saved/),
      ).toBeInTheDocument();
      expect(dialog.getByLabelText(/^Total amount/)).toHaveValue(50);
      await save();

      expect(await screen.findByText(/Correction saved/)).toBeInTheDocument();
      expect(posts[1]!.body.clientGeneratedId).toBe(
        posts[0]!.body.clientGeneratedId,
      );
    });

    it('loads the list again when staff leave after a lost reply', async () => {
      installCorrection([null]);
      const { user, dialog, setQuantity, save } = await openCorrection();
      await setQuantity('50');
      await save();
      await dialog.findByText(/We could not confirm/);
      await user.click(dialog.getByRole('button', { name: 'Cancel' }));

      expect(
        await screen.findByText(/do not know if your correction was saved/),
      ).toBeInTheDocument();
      expect(screen.getByText('Old entry, not used')).toBeInTheDocument();
    });

    it.each([
      ['ALREADY_CORRECTED', /not saved. Someone already corrected this entry/],
      ['ALREADY_SAVED_DIFFERENTLY', /first correction was saved. Your later changes were not/],
      ['ENTRY_DAY_CLOSED', /business day of this entry is closed/],
    ])('explains a refusal for %s and loads the list', async (reason, text) => {
      installCorrection([response(409, { message: 'Refused', reason })]);
      const { setQuantity, save } = await openCorrection();
      await setQuantity('50');
      await save();

      expect(await screen.findByText(text)).toBeInTheDocument();
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(screen.getByText('Old entry, not used')).toBeInTheDocument();
    });

    it.each([
      [
        'refused',
        response(409, { message: 'Closed', reason: 'ENTRY_DAY_CLOSED' }),
        /^Your correction was not saved. The business day/,
        'alert',
      ],
      [
        'saved',
        response(201, corrected[0]),
        /^Correction saved. The business day of this entry is closed now/,
        'status',
      ],
    ])('says that it was %s when the day is closed', async (_label, reply, text, role) => {
      installCorrection([reply]);
      const { setQuantity, save } = await openCorrection();
      const load = fetchMock.getMockImplementation()!;
      fetchMock.mockImplementation(async (url, init) =>
        String(url).endsWith('/inventory/movements')
          ? response(200, { businessDay: noOpenDay, movements: [] })
          : load(url, init),
      );
      await setQuantity('50');
      await save();

      expect(await screen.findByText(text)).toHaveAttribute('role', role);
      expect(screen.getByText('No business day is open.')).toBeVisible();
      expect(
        screen.getByRole('region', { name: 'Deliveries & wastage' }),
      ).toHaveFocus();
    });

    it('closes without a warning after a clear refusal', async () => {
      installCorrection([
        response(400, { message: 'inventoryItemId must reference an active inventory item' }),
      ]);
      const { user, dialog, setQuantity, save } = await openCorrection();
      await setQuantity('50');
      await save();
      expect(await dialog.findByRole('alert')).toHaveTextContent(
        /^These values were not saved/,
      );
      await user.click(dialog.getByRole('button', { name: 'Cancel' }));

      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(screen.queryByText(/do not know/)).not.toBeInTheDocument();
    });

    it('still warns when an unclear try came before the refusal', async () => {
      installCorrection([null, response(400, { message: 'Refused' })]);
      const { user, dialog, setQuantity, save } = await openCorrection();
      await setQuantity('50');
      await save();
      await dialog.findByText(/We could not confirm/);
      await save();
      await dialog.findByText(/These values were not saved/);
      await user.click(dialog.getByRole('button', { name: 'Cancel' }));

      expect(
        await screen.findByText(/do not know if your correction was saved/),
      ).toBeInTheDocument();
    });

    it('lists an entry once when its first reply was lost', async () => {
      const cup = { ...delivery, id: 'second-id', quantity: 7 };
      installCorrection([null, response(201, corrected[0]), response(201, cup)], [
        cup,
        ...corrected,
      ]);
      const { user, dialog } = await openCorrection();
      await user.click(dialog.getByRole('button', { name: 'Cancel' }));
      await chooseItem(user, screen.getByRole('combobox', { name: 'Item' }), 'Cup');
      await user.type(screen.getByLabelText(/^Total amount/), '7');
      const record = screen.getByRole('button', { name: 'Record movement' });
      await user.click(record);
      await screen.findByText(/We could not confirm/);
      await user.click(screen.getByRole('button', { name: /^Fix Delivery/ }));
      const second = within(screen.getByRole('dialog'));
      await user.clear(second.getByLabelText(/^Total amount/));
      await user.type(second.getByLabelText(/^Total amount/), '50');
      await user.click(second.getByRole('button', { name: 'Save correction' }));
      await screen.findByText(/^Correction saved/);
      await user.click(record);

      await screen.findByText(/^Movement recorded/);
      // Two entries, and the one that the correction replaced.
      expect(todayEntries().getAllByRole('listitem')).toHaveLength(3);
      expect(screen.queryByText(/^Correction saved/)).not.toBeInTheDocument();
    });

    it('keeps an item that is no longer on the sheet', async () => {
      installCorrection([]);
      const original = fetchMock.getMockImplementation()!;
      fetchMock.mockImplementation(async (url, init) =>
        String(url).includes('closing-sheet')
          ? response(200, sheet('close', [levelItem]))
          : original(url, init),
      );
      const { dialog } = await openCorrection('Cup, 500 (unit not known)');

      expect(dialog.getByLabelText(/^Item/)).toHaveDisplayValue('Cup');
    });
  });

  describe('an unfinished count', () => {
    const savedBy = (
      id: string,
      name: string,
      quantity: number,
    ): NonNullable<CountSheet['submittedCount']> => ({
      id,
      locationId: null,
      businessDate: '2026-07-30',
      phase: 'close',
      submittedByStaffMemberId: activeStaff[0]!.id,
      submittedByNameSnapshot: name,
      shiftLeadStaffMemberId: null,
      shiftLeadNameSnapshot: null,
      notes: null,
      recordedAt: '2026-07-30T18:00:00.000Z',
      cutOffAt: '2026-07-30T18:00:00.000Z',
      lines: [
        {
          inventoryItemId: quantityItem.id,
          itemName: quantityItem.name,
          quantity,
          level: null,
          storageQuarters: null,
          totalQuantity: null,
          notes: null,
        },
      ],
    });

    async function startCount(user: ReturnType<typeof userEvent.setup>) {
      installCountFetch(sheet('close'));
      const page = renderPage(<ClosingCountPage />, activeStaff[0]!.id);
      await user.type(await screen.findByLabelText(/Quantity for Cup/), '9');
      await openNote(user);
      await user.type(screen.getByLabelText(/Note for Cup/), '2 cracked');
      await user.click(
        within(screen.getByRole('group', { name: /Coffee beans/ })).getByLabelText(
          'Half',
        ),
      );
      await user.type(screen.getByRole('textbox', { name: /^Notes/ }), 'Busy');
      page.unmount();
    }

    it('comes back with every value after leaving the page', async () => {
      const user = userEvent.setup();
      await startCount(user);
      renderPage(<ClosingCountPage />, activeStaff[0]!.id);

      expect(
        await screen.findByText(/This device has an unfinished closing count/),
      ).toBeInTheDocument();
      expect(screen.getByLabelText(/Quantity for Cup/)).toHaveValue(9);
      expect(screen.getByLabelText(/Note for Cup/)).toHaveValue('2 cracked');
      expect(screen.getByLabelText('Half')).toBeChecked();
      expect(screen.getByRole('textbox', { name: /^Notes/ })).toHaveValue('Busy');
    });

    it('does not appear on the other count', async () => {
      const user = userEvent.setup();
      await startCount(user);
      installCountFetch(sheet('open'));
      renderPage(<OpeningCountPage />);

      expect(await screen.findByLabelText(/Quantity for Cup/)).toHaveValue(null);
    });

    it('is submitted by the person who is signed in now', async () => {
      const user = userEvent.setup();
      await startCount(user);
      renderPage(<ClosingCountPage />, null);

      await screen.findByText(/This device has an unfinished closing count/);
      expect(screen.getByLabelText(/Submitted by/)).toHaveValue('');
    });

    it('asks before it starts again, then forgets the values', async () => {
      const user = userEvent.setup();
      await startCount(user);
      const page = renderPage(<ClosingCountPage />);
      await user.click(
        await screen.findByRole('button', { name: 'Start again' }),
      );
      await user.click(screen.getByRole('button', { name: 'Keep it' }));
      expect(screen.getByLabelText(/Quantity for Cup/)).toHaveValue(9);
      await user.click(screen.getByRole('button', { name: 'Start again' }));
      await user.click(
        screen.getByRole('button', { name: 'Delete and start again' }),
      );
      expect(screen.getByLabelText(/Quantity for Cup/)).toHaveValue(null);
      expect(screen.getByRole('region', { name: 'Closing count' })).toHaveFocus();
      page.unmount();
      renderPage(<ClosingCountPage />);

      expect(await screen.findByLabelText(/Quantity for Cup/)).toHaveValue(null);
    });

    it('is gone once the count is submitted', async () => {
      const user = userEvent.setup();
      await startCount(user);
      installCountFetch(sheet('close'));
      const load = fetchMock.getMockImplementation()!;
      fetchMock.mockImplementation(async (url, init) =>
        init?.method === 'POST'
          ? response(201, savedBy('saved-id', 'Maya Santos', 9))
          : load(url, init),
      );
      const page = renderPage(<ClosingCountPage />, activeStaff[0]!.id);
      await screen.findByText(/This device has an unfinished closing count/);
      await submitCount(user);
      await screen.findByText('Count submitted');
      page.unmount();
      renderPage(<ClosingCountPage />);

      expect(await screen.findByLabelText(/Quantity for Cup/)).toHaveValue(null);
    });

    it('retries with the same save id after a lost reply and a reload', async () => {
      const user = userEvent.setup();
      await startCount(user);
      const ids: unknown[] = [];
      const load = fetchMock.getMockImplementation()!;
      fetchMock.mockImplementation(async (url, init) => {
        if (init?.method !== 'POST') return load(url, init);
        ids.push(JSON.parse(String(init.body)).clientGeneratedId);
        if (ids.length === 1) throw new TypeError('Failed to fetch');
        return response(201, savedBy('saved-id', 'Maya Santos', 9));
      });
      const page = renderPage(<ClosingCountPage />, activeStaff[0]!.id);
      await screen.findByText(/This device has an unfinished closing count/);
      await submitCount(user);
      await screen.findByText(/We could not confirm/);
      page.unmount();
      renderPage(<ClosingCountPage />, activeStaff[0]!.id);
      await screen.findByText(/This device has an unfinished closing count/);
      await submitCount(user);

      await screen.findByText('Count submitted');
      expect(ids[0]).toEqual(expect.any(String));
      expect(ids[1]).toBe(ids[0]);
    });

    it('asks what to do when someone saved a count in the meantime', async () => {
      const user = userEvent.setup();
      await startCount(user);
      installCountFetch(
        sheet(
          'close',
          undefined,
          openDay,
          savedBy('other-id', 'Bruno Reyes', 30),
        ),
      );
      const posts: Record<string, unknown>[] = [];
      const load = fetchMock.getMockImplementation()!;
      fetchMock.mockImplementation(async (url, init) => {
        if (init?.method !== 'POST') return load(url, init);
        posts.push(JSON.parse(String(init.body)));
        return response(201, savedBy('mine-id', 'Maya Santos', 9));
      });
      renderPage(<ClosingCountPage />, activeStaff[0]!.id);

      expect(
        await screen.findByText(/Bruno Reyes saved the closing count below/),
      ).toBeInTheDocument();
      expect(screen.getByText('30 pcs')).toBeInTheDocument();
      expect(screen.getByText(/They then replace the saved ones/)).toBeVisible();
      expect(screen.queryByText(/could not confirm it/)).not.toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: /Record another/ }),
      ).not.toBeInTheDocument();
      await user.click(
        screen.getByRole('button', { name: 'Use unfinished count' }),
      );
      expect(screen.getByLabelText(/Quantity for Cup/)).toHaveValue(9);
      expect(screen.getByText(/This corrects the latest closing count/)).toBeVisible();
      await submitCount(user);

      await waitFor(() => expect(posts).toHaveLength(1));
      expect(posts[0]!.correctsStockCountId).toBe('other-id');
    });

    it('does not choose a submitter for a login without a staff member', async () => {
      const user = userEvent.setup();
      installCountFetch(sheet('close'));
      const page = renderPage(<ClosingCountPage />);
      await user.type(await screen.findByLabelText(/Quantity for Cup/), '9');
      await user.selectOptions(
        screen.getByLabelText(/Submitted by/),
        activeStaff[0]!.id,
      );
      page.unmount();
      renderPage(<ClosingCountPage />);

      await screen.findByText(/This device has an unfinished closing count/);
      expect(screen.getByLabelText(/Submitted by/)).toHaveValue('');
      expect(screen.getByLabelText(/Quantity for Cup/)).toHaveValue(9);
    });

    it('says that an unconfirmed submit may be saved already', async () => {
      const user = userEvent.setup();
      await startCount(user);
      const page = renderPage(<ClosingCountPage />, activeStaff[0]!.id);
      await screen.findByText(/This device has an unfinished closing count/);
      await submitCount(user);
      await screen.findByText(/We could not confirm/);
      page.unmount();
      installCountFetch(
        sheet('close', undefined, openDay, savedBy('other-id', 'Bruno Reyes', 30)),
      );
      renderPage(<ClosingCountPage />, activeStaff[0]!.id);

      expect(await screen.findByText(/It may already be saved/)).toBeVisible();
    });

    it('does not say that a refused count may be saved', async () => {
      const user = userEvent.setup();
      await startCount(user);
      const load = fetchMock.getMockImplementation()!;
      fetchMock.mockImplementation(async (url, init) =>
        init?.method === 'POST'
          ? response(400, { message: 'That count has already been corrected.' })
          : load(url, init),
      );
      const page = renderPage(<ClosingCountPage />, activeStaff[0]!.id);
      await screen.findByText(/This device has an unfinished closing count/);
      await submitCount(user);
      await screen.findByText(/has already been corrected/);
      page.unmount();
      installCountFetch(
        sheet('close', undefined, openDay, savedBy('other-id', 'Bruno Reyes', 30)),
      );
      renderPage(<ClosingCountPage />, activeStaff[0]!.id);

      await screen.findByText(/Bruno Reyes saved the closing count below/);
      expect(screen.queryByText(/It may already be saved/)).not.toBeInTheDocument();
    });

    it('shows a count that was saved after all when staff start again', async () => {
      const user = userEvent.setup();
      await startCount(user);
      renderPage(<ClosingCountPage />, activeStaff[0]!.id);
      await screen.findByText(/This device has an unfinished closing count/);
      await submitCount(user);
      await screen.findByText(/We could not confirm/);
      installCountFetch(
        sheet('close', undefined, openDay, savedBy('saved-id', 'Maya Santos', 9)),
      );
      await user.click(screen.getByRole('button', { name: 'Start again' }));
      await user.click(
        screen.getByRole('button', { name: 'Delete and start again' }),
      );

      expect(await screen.findByText('Count submitted')).toBeVisible();
      expect(screen.getByText('9 pcs')).toBeVisible();
    });

    it('goes back to the saved count when the unfinished one is deleted', async () => {
      const user = userEvent.setup();
      installCountFetch(
        sheet('close', undefined, openDay, savedBy('saved-id', 'Maya Santos', 30)),
      );
      const page = renderPage(<ClosingCountPage />);
      await user.click(
        await screen.findByRole('button', { name: /Record another/ }),
      );
      await user.type(screen.getByLabelText(/Quantity for Cup/), '3');
      page.unmount();
      renderPage(<ClosingCountPage />);
      await user.click(
        await screen.findByRole('button', { name: 'Delete unfinished count' }),
      );
      await user.click(
        within(screen.getByRole('alertdialog')).getByRole('button', {
          name: 'Delete unfinished count',
        }),
      );

      expect(screen.getByText('Count submitted')).toBeVisible();
      expect(screen.getByText('30 pcs')).toBeVisible();
    });

    it('does not carry values over when another person signs in', async () => {
      const user = userEvent.setup();
      const view = (id: string) => (
        <SignedInAs staffMemberId={id}>
          <MemoryRouter>
            <ClosingCountPage />
          </MemoryRouter>
        </SignedInAs>
      );
      installCountFetch(sheet('close'));
      const page = render(view(activeStaff[0]!.id));
      await user.type(await screen.findByLabelText(/Quantity for Cup/), '9');
      installCountFetch(
        sheet('close', undefined, { ...openDay, businessDate: '2026-07-31' }),
      );
      page.rerender(view('another-staff-id'));

      await screen.findByText(/unfinished closing count for 30 Jul 2026/);
      expect(screen.getByLabelText(/Quantity for Cup/)).toHaveValue(null);
      expect(window.localStorage).toHaveLength(0);
    });

    it('stores values of a day that ended together with that day', async () => {
      const user = userEvent.setup();
      await startCount(user);
      const page = renderPage(<ClosingCountPage />, activeStaff[0]!.id);
      await screen.findByText(/This device has an unfinished closing count/);
      installCountFetch(
        sheet('close', undefined, { ...openDay, businessDate: '2026-07-31' }),
      );
      const load = fetchMock.getMockImplementation()!;
      fetchMock.mockImplementation(async (url, init) =>
        init?.method === 'POST'
          ? response(409, {
              message: 'Saved',
              reason: 'ALREADY_SAVED_DIFFERENTLY',
              savedId: 'saved-id',
            })
          : load(url, init),
      );
      await submitCount(user);
      await screen.findByText(/saved for an earlier business day/);
      expect(screen.getByLabelText(/Quantity for Cup/)).toHaveValue(9);
      expect(readCountDraft('close')).toMatchObject({
        businessDate: '2026-07-31',
        typedFor: '2026-07-30',
      });
      expect(
        screen.getByText(/These numbers were typed for 30 Jul 2026/),
      ).toBeInTheDocument();
      page.unmount();
    });

    it('says so when the day of the count is over', async () => {
      const user = userEvent.setup();
      await startCount(user);
      installCountFetch(
        sheet('close', undefined, { ...openDay, businessDate: '2026-07-31' }),
      );
      renderPage(<ClosingCountPage />);

      expect(
        await screen.findByText(/unfinished closing count for 30 Jul 2026/),
      ).toBeInTheDocument();
      expect(screen.getByLabelText(/Quantity for Cup/)).toHaveValue(null);
    });

    it('warns when the device cannot keep it', async () => {
      vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
        throw new DOMException('Full', 'QuotaExceededError');
      });
      installCountFetch(sheet('close'));
      const user = userEvent.setup();
      renderPage(<ClosingCountPage />);
      await user.type(await screen.findByLabelText(/Quantity for Cup/), '9');

      expect(
        screen.getByText(/This device cannot keep an unfinished count/),
      ).toBeInTheDocument();
      expect(
        screen.getByText(/Submit this count before you leave this page\./),
      ).toBeInTheDocument();
      expect(screen.getByLabelText(/Quantity for Cup/)).toHaveValue(9);
    });
  });

  it('defaults movement type to Delivery, switches to Wastage, and resets after save', async () => {
    const movements: StockMovementList = {
      businessDay: openDay,
      movements: [],
    };
    fetchMock.mockImplementation(async (url, init) => {
      const path = new URL(String(url)).pathname;
      if (path === '/inventory/movements' && init?.method === 'POST') {
        const saved = {
          id: 'movement-id',
          locationId: null,
          businessDate: '2026-07-30',
          inventoryItemId: quantityItem.id,
          itemName: quantityItem.name,
          type: MovementType.WASTAGE,
          quantity: 2,
          recordedByStaffMemberId: null,
          recordedByNameSnapshot: null,
          reason: null,
          recordedAt: '2026-07-30T09:00:00.000Z',
          correctsStockMovementId: null,
          correctedByStockMovementId: null,
        };
        movements.movements = [saved];
        return response(201, saved);
      }
      if (path === '/inventory/movements') return response(200, movements);
      if (path === '/inventory/counts/closing-sheet') {
        return response(200, sheet('close'));
      }
      if (path === '/inventory/counts/staff') return response(200, activeStaff);
      return response(500);
    });
    const user = userEvent.setup();
    renderPage(<StockMovementsPage />);

    const delivery = await screen.findByRole('radio', { name: 'Delivery' });
    const wastage = screen.getByRole('radio', { name: 'Wastage' });
    expect(delivery).toBeChecked();
    await user.click(wastage);
    expect(wastage).toBeChecked();
    await chooseItem(user, screen.getByRole('combobox', { name: 'Item' }), 'Cup');
    await user.type(screen.getByLabelText(/^Total amount/), '2');
    await user.click(screen.getByRole('button', { name: 'Record movement' }));

    expect(await screen.findByRole('status')).toHaveTextContent('Movement recorded.');
    expect(delivery).toBeChecked();
    expect(screen.getByRole('combobox', { name: 'Item' })).toHaveValue('');
    expect(
      todayEntries().getByText('Cup · 16 oz'),
    ).toBeInTheDocument();
  });

  it.each([
    ['today', shopDate(), "Today's entries", 'No movements recorded today.'],
    [
      'an earlier day',
      '2026-07-30',
      'Entries of 30 Jul 2026',
      'No movements recorded on this day.',
    ],
  ])('names the open day over its movements: %s', async (_day, businessDate, title, empty) => {
    const movements: StockMovementList = {
      businessDay: { ...openDay, businessDate },
      movements: [],
    };
    fetchMock.mockImplementation(async (url) => {
      const path = new URL(String(url)).pathname;
      if (path === '/inventory/movements') return response(200, movements);
      if (path === '/inventory/counts/closing-sheet') {
        return response(200, sheet('close'));
      }
      if (path === '/inventory/counts/staff') return response(200, activeStaff);
      return response(500);
    });
    renderPage(<StockMovementsPage />);
    expect(await screen.findByText(empty)).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: title })).toBeInTheDocument();
  });

  it('uses the shared no-open-day blocking state instead of a form', async () => {
    installCountFetch(sheet('open', [quantityItem], noOpenDay));
    renderPage(<OpeningCountPage />);

    expect(
      await screen.findByText('No business day is open.'),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Submit opening count' }),
    ).not.toBeInTheDocument();
  });
});
