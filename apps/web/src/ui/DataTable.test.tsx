import { useState } from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DataTable, type SortState } from './DataTable';

const PEOPLE = [
  { id: 'a', name: 'Mara', shifts: 2 },
  { id: 'b', name: 'Jun', shifts: 5 },
];

function People({
  rows = PEOPLE,
  stacked = false,
}: {
  rows?: typeof PEOPLE;
  stacked?: boolean;
}) {
  const [sort, setSort] = useState<SortState>({
    key: 'name',
    direction: 'asc',
  });
  const factor = sort.direction === 'asc' ? 1 : -1;
  const sorted = [...rows].sort(
    (left, right) =>
      factor *
      (sort.key === 'name'
        ? left.name.localeCompare(right.name)
        : left.shifts - right.shifts),
  );
  return (
    <DataTable
      label="People"
      stacked={stacked}
      rows={sorted}
      rowKey={(person) => person.id}
      sort={sort}
      onSort={setSort}
      empty="Nobody yet"
      details={(person) => <p>Notes for {person.name}</p>}
      detailsLabel={(person) => person.name}
      columns={[
        { key: 'name', heading: 'Name', sortable: true, cell: (person) => person.name },
        {
          key: 'shifts',
          heading: 'Shifts',
          numeric: true,
          sortable: true,
          firstDirection: 'desc',
          cell: (person) => person.shifts,
        },
      ]}
    />
  );
}

const names = () =>
  screen
    .getAllByRole('row')
    .slice(1)
    .map((row) => within(row).getAllByRole('cell')[0]!.textContent);

it('DataTable_WhenHeadingClicked_SortsAndAnnounces', async () => {
  const user = userEvent.setup();
  render(<People />);

  expect(names()).toEqual(['Jun', 'Mara']);
  expect(screen.getByRole('columnheader', { name: /Name/ })).toHaveAttribute(
    'aria-sort',
    'ascending',
  );

  await user.click(screen.getByRole('button', { name: 'Name, sorted ascending' }));
  expect(names()).toEqual(['Mara', 'Jun']);
  expect(screen.getByRole('columnheader', { name: /Name/ })).toHaveAttribute(
    'aria-sort',
    'descending',
  );

  await user.click(screen.getByRole('button', { name: 'Shifts, not sorted' }));
  expect(names()).toEqual(['Jun', 'Mara']);
  expect(screen.getByRole('columnheader', { name: /Shifts/ })).toHaveAttribute(
    'aria-sort',
    'descending',
  );
  expect(screen.getByRole('columnheader', { name: /Name/ })).toHaveAttribute(
    'aria-sort',
    'none',
  );
});

it('DataTable_WhenDetailsOpened_ShowsThemUnderTheRow', async () => {
  const user = userEvent.setup();
  render(<People />);

  const toggle = screen.getByRole('button', { name: 'Details for Jun' });
  expect(toggle).toHaveAttribute('aria-expanded', 'false');
  expect(screen.queryByText('Notes for Jun')).not.toBeInTheDocument();
  await user.click(toggle);
  expect(toggle).toHaveAttribute('aria-expanded', 'true');
  expect(screen.getByText('Notes for Jun')).toBeVisible();
});

it('DataTable_WhenEmpty_ShowsTheMessageInstead', () => {
  render(<People rows={[]} />);
  expect(screen.getByText('Nobody yet')).toBeVisible();
  expect(screen.queryByRole('table')).not.toBeInTheDocument();
});

it('DataTable_AsCards_SortsWithTwoLists', async () => {
  vi.stubGlobal('matchMedia', () => ({
    matches: true,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
  const user = userEvent.setup();
  render(<People stacked />);
  expect(names()).toEqual(['Jun', 'Mara']);

  await user.selectOptions(screen.getByLabelText('Direction'), 'Descending');
  expect(names()).toEqual(['Mara', 'Jun']);

  // An amount starts at the largest, as its heading does.
  await user.selectOptions(screen.getByLabelText('Sort by'), 'Shifts');
  expect(names()).toEqual(['Jun', 'Mara']);
  expect(screen.getByLabelText('Direction')).toHaveValue('desc');
  expect(screen.getByRole('columnheader', { name: 'Shifts' })).toHaveAttribute(
    'aria-sort',
    'descending',
  );
  expect(screen.queryByRole('button', { name: /sorted/ })).toBeNull();
  vi.unstubAllGlobals();
});

it('DataTable_AsCards_IsStillATable', () => {
  // Cards change the display of every part, and that can drop its meaning.
  vi.stubGlobal('matchMedia', () => ({
    matches: true,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
  render(
    <DataTable
      label="People"
      stacked
      rows={PEOPLE}
      rowKey={(person) => person.id}
      columns={[
        {
          key: 'name',
          heading: 'Name',
          rowHeader: true,
          cell: (person) => person.name,
        },
        { key: 'shifts', heading: 'Shifts', cell: (person) => person.shifts },
      ]}
    />,
  );
  vi.unstubAllGlobals();
  const roles = (selector: string) => [
    ...new Set(
      [...document.querySelectorAll(selector)].map((part) =>
        part.getAttribute('role'),
      ),
    ),
  ];
  expect(roles('table')).toEqual(['table']);
  expect(roles('thead, tbody')).toEqual(['rowgroup']);
  expect(roles('tr')).toEqual(['row']);
  expect(roles('thead th')).toEqual(['columnheader']);
  expect(roles('tbody th')).toEqual(['rowheader']);
  expect(roles('tbody td')).toEqual(['cell']);
});

describe('a table and its card', () => {
  const HINT = 'Swipe the table left to see more.';
  let resize: () => void = () => undefined;

  /** jsdom has no layout, so the test says how wide the card and table are. */
  function layOut(card: number, table: number) {
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(card);
    vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockImplementation(
      function (this: HTMLElement) {
        // Every column the table shows takes a share of its full width.
        const shown = this.querySelectorAll('thead th').length;
        return Math.max(card, (table * shown) / 4);
      },
    );
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(onResize: () => void) {
          resize = onResize;
        }
        observe() {}
        disconnect() {}
      },
    );
  }

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  function Shifts({ foldable = false }: { foldable?: boolean }) {
    return (
      <DataTable
        label="Shifts"
        rows={PEOPLE}
        rowKey={(person) => person.id}
        detailsLabel={(person) => person.name}
        columns={[
          { key: 'name', heading: 'Name', cell: (person) => person.name },
          { key: 'shifts', heading: 'Shifts', cell: (person) => person.shifts },
          {
            key: 'pay',
            heading: 'Pay',
            foldable,
            cell: (person) => `₱${person.shifts}.00`,
          },
          {
            key: 'actions',
            heading: 'Actions',
            cell: () => <button type="button">Edit</button>,
          },
        ]}
      />
    );
  }

  it('DataTable_WhenItFits_ShowsNoHint', () => {
    layOut(800, 800);
    render(<Shifts />);
    expect(screen.queryByText(HINT)).not.toBeInTheDocument();
    expect(screen.queryByRole('region')).not.toBeInTheDocument();
    expect(document.querySelector('.is-cut')).toBeNull();
  });

  it('DataTable_WhenWiderThanItsCard_SaysSoUntilItFitsAgain', () => {
    layOut(500, 800);
    render(<Shifts />);
    expect(screen.getByText(HINT)).toBeVisible();
    const region = screen.getByRole('region', { name: 'Shifts, scrolls sideways' });
    expect(region).toHaveAttribute('tabindex', '0');
    expect(region).toHaveClass('is-cut');
    for (const edit of screen.getAllByRole('button', { name: 'Edit' })) {
      expect(edit.closest('td')).toHaveClass('is-fixed');
    }

    // At the end nothing is cut, but a line stays so the page does not jump.
    region.scrollLeft = 300;
    fireEvent.scroll(region);
    expect(region).not.toHaveClass('is-cut');
    expect(screen.queryByText(HINT)).not.toBeInTheDocument();
    expect(
      screen.getByText('End of the table. Swipe right to go back.'),
    ).toBeVisible();
    region.scrollLeft = 0;
    fireEvent.scroll(region);
    expect(screen.getByText(HINT)).toBeVisible();

    layOut(800, 800);
    act(() => resize());
    expect(screen.queryByText(HINT)).not.toBeInTheDocument();
    layOut(500, 800);
    act(() => resize());
    expect(screen.getByText(HINT)).toBeVisible();
  });

  it('DataTable_WhenTooNarrow_MovesFoldableColumnsIntoDetails', async () => {
    layOut(700, 800);
    render(<Shifts foldable />);
    expect(
      screen.queryByRole('columnheader', { name: 'Pay' }),
    ).not.toBeInTheDocument();
    expect(screen.queryByText('₱5.00')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Details for Jun' }));
    expect(screen.getByText('Pay')).toBeVisible();
    expect(screen.getByText('₱5.00')).toBeVisible();

    // Wide enough for the narrow table is not wide enough for the full one.
    layOut(799, 800);
    act(() => resize());
    expect(screen.queryByRole('columnheader', { name: 'Pay' })).toBeNull();
    layOut(800, 800);
    act(() => resize());
    expect(screen.getByRole('columnheader', { name: 'Pay' })).toBeVisible();
    expect(screen.queryByRole('button', { name: /^Details/ })).toBeNull();
  });
});
