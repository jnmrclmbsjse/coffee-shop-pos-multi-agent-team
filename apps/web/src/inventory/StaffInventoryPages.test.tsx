import { fireEvent, render, screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { SignedInAs } from '../auth/session-test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  cents,
  CountMethod,
  DayType,
  MovementType,
  StockLevel,
  type CountSheet,
  type CurrentOpenBusinessDay,
  type RestockStatus,
  type RestockStatusResult,
  type StockMovementList,
  type StockMovementListItem,
} from '@coffee-shop/shared';
import {
  ClosingCountPage,
  OpeningCountPage,
  RestockStatusPage,
  StockMovementsPage,
} from './StaffInventoryPages';

const quantityItem = {
  id: '31d7904f-7d96-44e5-a87a-c6fe9191cc23',
  name: 'Cup',
  size: '16 oz',
  unit: 'pcs',
  countMethod: CountMethod.QUANTITY,
  critical: true,
  categoryId: '5b7e2f4a-5f4f-4f1a-9f2b-2f9f7f3f1a01',
  categoryName: 'Packaging',
};

const levelItem = {
  id: 'b4d5169f-3747-44a0-a011-1b22cadf26eb',
  name: 'Coffee beans',
  size: null,
  unit: 'bag',
  countMethod: CountMethod.LEVEL,
  critical: true,
  categoryId: '5b7e2f4a-5f4f-4f1a-9f2b-2f9f7f3f1a02',
  categoryName: 'Beans',
};

const nonCriticalItem = {
  id: 'fdd09371-e3d0-4acb-a2c2-0df5cfa9686d',
  name: 'Napkins',
  size: null,
  unit: 'pack',
  countMethod: CountMethod.QUANTITY,
  critical: false,
  categoryId: '5b7e2f4a-5f4f-4f1a-9f2b-2f9f7f3f1a01',
  categoryName: 'Packaging',
};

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
  items = [quantityItem, levelItem],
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
          notes: null,
        },
        {
          inventoryItemId: levelItem.id,
          itemName: levelItem.name,
          quantity: null,
          level: StockLevel.EMPTY,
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
      screen.getByText('Closing count for Jul 29, 2026, submitted by Maya Santos.'),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        'Fills only untouched empty fields. Values you entered are kept.',
      ),
    ).toBeInTheDocument();
    const fillStatus = screen.getByRole('status');
    expect(fillStatus).toBeEmptyDOMElement();

    await user.click(
      screen.getByRole('button', { name: 'Fill all from last closing count' }),
    );

    const quantity = screen.getByLabelText(/Quantity for Cup/);
    const level = screen.getByRole('radio', { name: 'Empty' });
    expect(quantity).toHaveValue(0);
    expect(level).toBeChecked();
    expect(screen.getByLabelText(/Note for Cup/)).toBeEnabled();
    expect(screen.getByText('Filled 2 items from the closing count of Jul 29, 2026.'))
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
          notes: null,
        },
      ]),
    );
    renderPage(<OpeningCountPage />);

    const user = userEvent.setup();
    const quantity = await screen.findByLabelText(/Quantity for Cup/);
    await user.type(quantity, '0');
    await user.click(
      screen.getByRole('button', { name: 'Fill all from last closing count' }),
    );

    expect(quantity).toHaveValue(0);
    expect(screen.getByRole('radio', { name: 'Empty' })).not.toBeChecked();
    expect(
      screen.queryByRole('button', {
        name: 'Fill Coffee beans from last closing count',
      }),
    ).not.toBeInTheDocument();
    expect(screen.getByText('No empty fields to fill.')).toBeInTheDocument();
  });

  it('fills one item and never refills it after the staff member clears it', async () => {
    installCountFetch(
      withLastClosing(sheet('open'), [
        {
          inventoryItemId: quantityItem.id,
          itemName: quantityItem.name,
          quantity: 12,
          level: null,
          notes: null,
        },
        {
          inventoryItemId: levelItem.id,
          itemName: levelItem.name,
          quantity: null,
          level: StockLevel.HALF,
          notes: null,
        },
      ]),
    );
    renderPage(<OpeningCountPage />);

    const user = userEvent.setup();
    const quantity = await screen.findByLabelText(/Quantity for Cup/);
    await user.click(
      screen.getByRole('button', {
        name: 'Fill Cup from last closing count',
      }),
    );

    expect(quantity).toHaveValue(12);
    expect(screen.getByRole('radio', { name: 'Half' })).not.toBeChecked();
    expect(screen.getByText('From last closing')).toBeInTheDocument();
    expect(
      screen.getByText('Filled Cup from the closing count of Jul 29, 2026.'),
    ).toBeInTheDocument();

    await user.clear(quantity);
    expect(quantity).toHaveValue(null);
    expect(screen.queryByText('From last closing')).not.toBeInTheDocument();
    expect(quantity).not.toHaveAttribute('aria-describedby');

    await user.click(
      screen.getByRole('button', { name: 'Fill all from last closing count' }),
    );
    expect(quantity).toHaveValue(null);
    expect(screen.getByRole('radio', { name: 'Half' })).toBeChecked();
    expect(
      screen.queryByRole('button', {
        name: 'Fill Cup from last closing count',
      }),
    ).not.toBeInTheDocument();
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
        notes: null,
      },
      {
        inventoryItemId: levelItem.id,
        itemName: levelItem.name,
        quantity: null,
        level: StockLevel.EMPTY,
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
        name: 'Fill all from last closing count',
      }),
    );
    await user.selectOptions(
      screen.getByLabelText(/Submitted by/),
      activeStaff[0]!.id,
    );
    await user.click(
      screen.getByRole('button', { name: 'Submit opening count' }),
    );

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
      phase: 'open',
      submittedByStaffMemberId: activeStaff[0]!.id,
      shiftLeadStaffMemberId: null,
      notes: null,
      correctsStockCountId: null,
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
    await user.click(submit);
    expect(
      screen.getByRole('button', { name: 'Submitting count…' }),
    ).toBeDisabled();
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
    const submit = await screen.findByRole('button', {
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
    await user.click(submit);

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
    const submit = await screen.findByRole('button', {
      name: 'Submit opening count',
    });
    await user.type(screen.getByLabelText(/Quantity for Cup/), '4');
    await user.selectOptions(
      screen.getByLabelText(/Submitted by/),
      activeStaff[0]!.id,
    );
    await user.click(submit);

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
    const submit = await screen.findByRole('button', {
      name: 'Submit opening count',
    });
    await user.type(screen.getByLabelText(/Quantity for Cup/), '4');
    await user.selectOptions(
      screen.getByLabelText(/Submitted by/),
      activeStaff[0]!.id,
    );
    await user.type(screen.getByLabelText(/Note for Cup/), '3 lids cracked');
    await user.click(submit);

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
    const note = screen.getByLabelText(/Note for Cup/);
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
    const note = screen.getByLabelText(/Note for Cup/);

    await user.type(quantity, '4');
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
        lines: [
          {
            inventoryItemId: quantityItem.id,
            itemName: quantityItem.name,
            quantity: 12,
            level: null,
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
        lines: [
          {
            inventoryItemId: quantityItem.id,
            itemName: quantityItem.name,
            quantity: 12,
            level: null,
            notes: null,
          },
        ],
      }),
    );

    renderPage(<OpeningCountPage />);

    expect(await screen.findByText('Count submitted')).toBeInTheDocument();
    expect(screen.getByText('12 pcs')).toBeInTheDocument();
    expect(screen.getByText('Not counted')).toBeInTheDocument();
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
          lines: [],
        }),
        [
          {
            inventoryItemId: quantityItem.id,
            itemName: quantityItem.name,
            quantity: 4,
            level: null,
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
    const submit = await screen.findByRole('button', {
      name: 'Submit opening count',
    });
    expect(
      screen.getByText(
        'This corrects the latest opening count. The values you enter replace the saved ones. Items you leave empty keep their saved count.',
      ),
    ).toBeInTheDocument();
    await user.click(
      screen.getByRole('button', {
        name: 'Fill Cup from last closing count',
      }),
    );
    expect(screen.getByLabelText(/Quantity for Cup/)).toHaveValue(4);
    await user.selectOptions(
      screen.getByLabelText(/Submitted by/),
      activeStaff[0]!.id,
    );
    await user.click(submit);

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
      lines: [
        {
          inventoryItemId: quantityItem.id,
          itemName: quantityItem.name,
          quantity,
          level: null,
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
      await user.click(
        screen.getByRole('button', { name: 'Submit closing count' }),
      );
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
      await user.click(
        screen.getByRole('button', { name: 'Submit closing count' }),
      );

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
      await user.click(
        screen.getByRole('button', { name: 'Submit closing count' }),
      );

      expect(
        await screen.findByText(/An earlier try was saved, without your latest changes/),
      ).toBeInTheDocument();
      expect(screen.getByLabelText(/Quantity for Cup/)).toHaveValue(8);
      await user.click(
        screen.getByRole('button', { name: 'Submit closing count' }),
      );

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
      await user.click(
        screen.getByRole('button', { name: 'Submit closing count' }),
      );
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
      await user.click(
        screen.getByRole('button', { name: 'Submit closing count' }),
      );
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
      await user.click(
        screen.getByRole('button', { name: 'Submit closing count' }),
      );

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
        await user.click(
          screen.getByRole('button', { name: 'Submit closing count' }),
        );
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
      const submit = screen.getByRole('button', {
        name: 'Submit closing count',
      });
      await user.click(submit);
      await screen.findByText('Count level is invalid');
      await user.click(submit);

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
      await user.click(
        screen.getByRole('button', { name: 'Submit closing count' }),
      );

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
      await user.click(
        screen.getByRole('button', { name: 'Submit closing count' }),
      );

      expect(
        await screen.findByText(
          /Enter the right count for Cup · 16 oz: an empty item keeps its saved value/,
        ),
      ).toBeInTheDocument();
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
        await user.selectOptions(
          await screen.findByLabelText(/^Item/),
          quantityItem.id,
        );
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
      await user.selectOptions(
        await screen.findByLabelText(/^Item/),
        quantityItem.id,
      );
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
        within(screen.getByRole('table')).getByText('Cup · 16 oz'),
      ).toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'Record movement' }));
      await waitFor(() => expect(posts).toHaveLength(3));
      expect(posts[2]!.clientGeneratedId).not.toBe(posts[1]!.clientGeneratedId);
    });

    async function recordChangedDelivery() {
      const user = userEvent.setup();
      renderPage(<StockMovementsPage />);
      await user.selectOptions(
        await screen.findByLabelText(/^Item/),
        quantityItem.id,
      );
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
      await user.selectOptions(
        await screen.findByLabelText(/^Item/),
        quantityItem.id,
      );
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
      await user.selectOptions(await screen.findByLabelText(/^Item/), quantityItem.id);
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
      expect(within(screen.getByRole('table')).getByText('Bruno')).toBeInTheDocument();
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
      await user.selectOptions(await screen.findByLabelText(/^Item/), quantityItem.id);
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
      await waitFor(() => expect(screen.getByText('No movements recorded today.')).toBeVisible());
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

      const table = within(screen.getByRole('table'));
      expect(table.getByText('77')).toBeInTheDocument();
      expect(table.getByText('200')).toBeInTheDocument();
    });

    it('names the unit of the chosen item', async () => {
      const { user } = await openForm([], () => response(500, {}));

      expect(screen.getByLabelText(/^Total amount \(pieces\)/)).toBe(amount());
      await user.selectOptions(screen.getByLabelText(/^Item/), '');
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

    async function openCorrection(item = 'Cup · 16 oz') {
      const user = userEvent.setup();
      renderPage(<StockMovementsPage />, activeStaff[0]!.id);
      await user.click(
        await screen.findByRole('button', {
          name: `Fix Delivery: ${item}, 500`,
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
      const [newest, original] = screen.getAllByRole('row').slice(1);
      expect(within(newest!).getByText(/Was: Delivery, Cup · 16 oz, 500/)).toBeVisible();
      expect(within(newest!).getByRole('button')).toBeEnabled();
      expect(
        within(original!).getByText('Old entry, not used'),
      ).toBeVisible();
      expect(within(original!).queryByRole('button')).not.toBeInTheDocument();
      expect(
        screen.getByRole('heading', { name: "Today's entries" }),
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
      await user.selectOptions(screen.getByLabelText(/^Item/), quantityItem.id);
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
      expect(screen.getAllByRole('row').slice(1)).toHaveLength(3);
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
      const { dialog } = await openCorrection('Cup');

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
      lines: [
        {
          inventoryItemId: quantityItem.id,
          itemName: quantityItem.name,
          quantity,
          level: null,
          notes: null,
        },
      ],
    });

    async function startCount(user: ReturnType<typeof userEvent.setup>) {
      installCountFetch(sheet('close'));
      const page = renderPage(<ClosingCountPage />, activeStaff[0]!.id);
      await user.type(await screen.findByLabelText(/Quantity for Cup/), '9');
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
      await user.click(
        screen.getByRole('button', { name: 'Submit closing count' }),
      );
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
      await user.click(
        screen.getByRole('button', { name: 'Submit closing count' }),
      );
      await screen.findByText(/We could not confirm/);
      page.unmount();
      renderPage(<ClosingCountPage />, activeStaff[0]!.id);
      await screen.findByText(/This device has an unfinished closing count/);
      await user.click(
        screen.getByRole('button', { name: 'Submit closing count' }),
      );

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
      expect(screen.getByText(/its values replace the saved/)).toBeVisible();
      expect(screen.queryByText(/could not confirm it/)).not.toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: /Record another/ }),
      ).not.toBeInTheDocument();
      await user.click(
        screen.getByRole('button', { name: 'Use unfinished count' }),
      );
      expect(screen.getByLabelText(/Quantity for Cup/)).toHaveValue(9);
      expect(screen.getByText(/This corrects the latest closing count/)).toBeVisible();
      await user.click(
        screen.getByRole('button', { name: 'Submit closing count' }),
      );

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
      await user.click(
        screen.getByRole('button', { name: 'Submit closing count' }),
      );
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
      await user.click(
        screen.getByRole('button', { name: 'Submit closing count' }),
      );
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
      await user.click(
        screen.getByRole('button', { name: 'Submit closing count' }),
      );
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

    it('does not store values of a day that ended until staff change them', async () => {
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
      await user.click(
        screen.getByRole('button', { name: 'Submit closing count' }),
      );
      await screen.findByText(/saved for an earlier business day/);
      expect(screen.getByLabelText(/Quantity for Cup/)).toHaveValue(9);
      expect(window.localStorage).toHaveLength(0);
      await user.type(screen.getByRole('textbox', { name: /^Notes/ }), '!');
      expect(window.localStorage).toHaveLength(1);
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
        screen.getByText('Submit this count before you leave this page.'),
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
    await user.selectOptions(screen.getByLabelText(/^Item/), quantityItem.id);
    await user.type(screen.getByLabelText(/^Total amount/), '2');
    await user.click(screen.getByRole('button', { name: 'Record movement' }));

    expect(await screen.findByRole('status')).toHaveTextContent('Movement recorded.');
    expect(delivery).toBeChecked();
    expect(screen.getByLabelText(/^Item/)).toHaveValue('');
    expect(
      within(screen.getByRole('table')).getByText('Cup · 16 oz'),
    ).toBeInTheDocument();
  });

  it('renders the movement and restock empty states', async () => {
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
    const movementView = renderPage(<StockMovementsPage />);
    expect(
      await screen.findByText('No movements recorded today.'),
    ).toBeInTheDocument();
    movementView.unmount();

    const restock: RestockStatusResult = {
      businessDay: openDay,
      hasCount: false,
      selectedPhase: null,
      selectedCountId: null,
      selectedCountRecordedAt: null,
      rows: [],
    };
    fetchMock.mockResolvedValue(response(200, restock));
    renderPage(<RestockStatusPage />);
    expect(
      await screen.findByText('No count has been submitted for this day yet.'),
    ).toBeInTheDocument();
  });

  it.each([
    ['open', 'Using opening count submitted at'],
    ['close', 'Using closing count submitted at'],
  ] as const)('names the %s count selected by the restock API', async (phase, label) => {
    const restock: RestockStatusResult = {
      businessDay: openDay,
      hasCount: true,
      selectedPhase: phase,
      selectedCountId: 'count-id',
      selectedCountRecordedAt: '2026-07-30T08:00:00.000Z',
      rows: [
        {
          inventoryItemId: levelItem.id,
          itemName: levelItem.name,
          critical: true,
          countMethod: CountMethod.LEVEL,
          quantity: null,
          level: StockLevel.HALF,
          par: null,
          parLevel: null,
          status: 'BELOW_PAR',
          notes: null,
        },
      ],
    };
    fetchMock.mockResolvedValue(response(200, restock));
    renderPage(<RestockStatusPage />);

    expect(await screen.findByText(new RegExp(label))).toBeInTheDocument();
    const row = screen.getByText('Coffee beans').closest('tr')!;
    expect(within(row).getByText('Half')).toBeInTheDocument();
    expect(within(row).getByText('—')).toBeInTheDocument();
  });

  it('formats business dates and count timestamps in the shop timezone', async () => {
    const nodeProcess = (
      globalThis as typeof globalThis & {
        process: { env: Record<string, string | undefined> };
      }
    ).process;
    const previousTimezone = nodeProcess.env.TZ;
    nodeProcess.env.TZ = 'America/Los_Angeles';
    const recordedAt = '2026-07-30T23:30:00.000Z';
    const restock: RestockStatusResult = {
      businessDay: openDay,
      hasCount: true,
      selectedPhase: 'close',
      selectedCountId: 'count-id',
      selectedCountRecordedAt: recordedAt,
      rows: [],
    };
    fetchMock.mockResolvedValue(response(200, restock));

    try {
      renderPage(<RestockStatusPage />);

      const manilaTimestamp = new Intl.DateTimeFormat('en-PH', {
        dateStyle: 'medium',
        timeStyle: 'short',
        timeZone: 'Asia/Manila',
      }).format(new Date(recordedAt));
      expect(
        await screen.findByText(`Using closing count submitted at ${manilaTimestamp}`),
      ).toBeInTheDocument();
      expect(screen.getByText('Restock status for Jul 30, 2026')).toBeInTheDocument();
    } finally {
      if (previousTimezone === undefined) delete nodeProcess.env.TZ;
      else nodeProcess.env.TZ = previousTimezone;
    }
  });

  function restockResult(
    rows: RestockStatusResult['rows'],
  ): RestockStatusResult {
    return {
      businessDay: openDay,
      hasCount: true,
      selectedPhase: 'close',
      selectedCountId: 'count-id',
      selectedCountRecordedAt: '2026-07-30T08:00:00.000Z',
      rows,
    };
  }

  function levelRow(
    level: StockLevel,
    parLevel: StockLevel | null,
    status: RestockStatus,
  ): RestockStatusResult['rows'][number] {
    return {
      inventoryItemId: levelItem.id,
      itemName: levelItem.name,
      critical: true,
      countMethod: CountMethod.LEVEL,
      quantity: null,
      level,
      par: null,
      parLevel,
      status,
      notes: null,
    };
  }

  async function restockCells(): Promise<string[]> {
    await screen.findByText('Coffee beans');
    const row = screen.getByText('Coffee beans').closest('tr')!;
    return [...row.querySelectorAll('td')].map((cell) =>
      cell.textContent!.replace('Critical', '').trim(),
    );
  }

  it.each([
    [
      'below par',
      StockLevel.QUARTER,
      StockLevel.FULL,
      'LOW' as const,
      ['Coffee beans', 'QuarterLevel', 'Full', 'Low'],
    ],
    [
      'at par',
      StockLevel.HALF,
      StockLevel.HALF,
      'ENOUGH' as const,
      ['Coffee beans', 'HalfLevel', 'Half', 'Enough'],
    ],
    [
      'above par',
      StockLevel.TWO_THIRDS,
      StockLevel.HALF,
      'ENOUGH' as const,
      ['Coffee beans', 'Two-thirdsLevel', 'Half', 'Enough'],
    ],
  ])(
    'shows the configured level par on the staff restock table when %s',
    async (_case, level, parLevel, status, expected) => {
      fetchMock.mockResolvedValue(
        response(200, restockResult([levelRow(level, parLevel, status)])),
      );

      renderPage(<RestockStatusPage />);

      expect(await restockCells()).toEqual(expected);
    },
  );

  it('falls back to a dash when a level item has no configured par', async () => {
    fetchMock.mockResolvedValue(
      response(200, restockResult([levelRow(StockLevel.HALF, null, 'BELOW_PAR')])),
    );

    renderPage(<RestockStatusPage />);

    expect(await restockCells()).toEqual([
      'Coffee beans',
      'HalfLevel',
      '\u2014',
      'Below par',
    ]);
  });

  it('keeps the numeric par for a quantity-counted item', async () => {
    fetchMock.mockResolvedValue(
      response(
        200,
        restockResult([
          {
            inventoryItemId: levelItem.id,
            itemName: levelItem.name,
            critical: false,
            countMethod: CountMethod.QUANTITY,
            quantity: 4,
            level: null,
            par: 10,
            parLevel: null,
            status: 'BELOW_PAR',
            notes: null,
          },
        ]),
      ),
    );

    renderPage(<RestockStatusPage />);

    expect(await restockCells()).toEqual([
      'Coffee beans',
      '4',
      '10',
      'Below par',
    ]);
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
