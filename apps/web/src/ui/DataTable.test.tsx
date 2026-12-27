import { useState } from 'react';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';
import { DataTable, type SortState } from './DataTable';

const PEOPLE = [
  { id: 'a', name: 'Mara', shifts: 2 },
  { id: 'b', name: 'Jun', shifts: 5 },
];

function People({ rows = PEOPLE }: { rows?: typeof PEOPLE }) {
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
