import {
  Fragment,
  useId,
  useState,
  type ComponentProps,
  type ReactNode,
} from 'react';

export type SortDirection = 'asc' | 'desc';

export interface SortState<Key extends string = string> {
  key: Key;
  direction: SortDirection;
}

export interface Column<Row> {
  key: string;
  heading: ReactNode;
  /** Shown beside the value when a phone stacks the row. */
  label?: string;
  cell: (row: Row, index: number) => ReactNode;
  /** Right-aligned with equal-width digits. */
  numeric?: boolean;
  sortable?: boolean;
  /** Where the first click starts. Amounts usually start at the largest. */
  firstDirection?: SortDirection;
  /** The cell that names the row. */
  rowHeader?: boolean;
  width?: string;
}

function SortHeading({
  label,
  direction,
  onClick,
}: {
  label: ReactNode;
  direction: SortDirection | null;
  onClick: () => void;
}) {
  const state =
    direction === null
      ? 'not sorted'
      : direction === 'asc'
        ? 'sorted ascending'
        : 'sorted descending';
  return (
    <button
      className="ui-sort"
      type="button"
      aria-label={typeof label === 'string' ? `${label}, ${state}` : undefined}
      onClick={onClick}
    >
      {label}
      <span aria-hidden="true">
        {direction === 'asc' ? '↑' : direction === 'desc' ? '↓' : ''}
      </span>
    </button>
  );
}

/**
 * The one table. The page keeps the rows and the sort; the table shows them,
 * announces the sort, or shows `empty` when there are none.
 */
export function DataTable<Row, Key extends string = string>({
  label,
  columns,
  rows,
  rowKey,
  sort,
  onSort,
  loading = false,
  empty,
  details,
  detailsLabel,
  footer,
  rowProps,
  stacked = false,
  minWidth,
  className = '',
}: {
  /** The table's spoken name. */
  label: string;
  columns: readonly Column<Row>[];
  rows: readonly Row[];
  rowKey: (row: Row) => string;
  sort?: SortState<Key>;
  onSort?: (sort: SortState<Key>) => void;
  loading?: boolean;
  /** Shown in place of the table. */
  empty?: ReactNode;
  /** Extra fields that do not fit, opened under the row. */
  details?: (row: Row) => ReactNode;
  detailsLabel?: (row: Row) => string;
  footer?: ReactNode;
  rowProps?: (row: Row) => ComponentProps<'tr'>;
  /** On a phone, each row becomes a card. */
  stacked?: boolean;
  /** Below this width the table scrolls sideways inside its card. */
  minWidth?: string;
  className?: string;
}) {
  const [openRows, setOpenRows] = useState<ReadonlySet<string>>(new Set());
  const id = useId();
  if (rows.length === 0 && !loading) return <>{empty}</>;
  const columnCount = columns.length + (details ? 1 : 0);

  function sortBy(column: Column<Row>) {
    const direction =
      sort?.key === column.key
        ? sort.direction === 'asc'
          ? 'desc'
          : 'asc'
        : (column.firstDirection ?? 'asc');
    onSort?.({ key: column.key as Key, direction });
  }

  function toggleDetails(key: string) {
    setOpenRows((current) => {
      const next = new Set(current);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  }

  return (
    <div
      className="ui-table-region"
      {...(minWidth && {
        role: 'region',
        tabIndex: 0,
        'aria-label': `${label}, scrolls sideways`,
      })}
    >
      <table
        className={`ui-table${stacked ? ' is-stacked' : ''} ${className}`.trim()}
        style={minWidth ? { minWidth } : undefined}
        aria-label={label}
      >
        {columns.some((column) => column.width) && (
          <colgroup>
            {columns.map((column) => (
              <col key={column.key} style={{ width: column.width }} />
            ))}
            {details && <col />}
          </colgroup>
        )}
        <thead>
          <tr>
            {columns.map((column) => {
              const direction =
                sort?.key === column.key ? sort.direction : null;
              return (
                <th
                  key={column.key}
                  scope="col"
                  className={column.numeric ? 'num' : undefined}
                  aria-sort={
                    column.sortable
                      ? direction === null
                        ? 'none'
                        : direction === 'asc'
                          ? 'ascending'
                          : 'descending'
                      : undefined
                  }
                >
                  {column.sortable ? (
                    <SortHeading
                      label={column.heading}
                      direction={direction}
                      onClick={() => sortBy(column)}
                    />
                  ) : (
                    column.heading
                  )}
                </th>
              );
            })}
            {details && (
              <th scope="col">
                <span className="sr-only">Details</span>
              </th>
            )}
          </tr>
        </thead>
        <tbody>
          {loading && rows.length === 0 ? (
            <LoadingRows columns={columnCount} />
          ) : (
            rows.map((row, index) => {
              const key = rowKey(row);
              const open = openRows.has(key);
              return (
                <Fragment key={key}>
                  <tr {...rowProps?.(row)}>
                    {columns.map((column) => {
                      const Cell = column.rowHeader ? 'th' : 'td';
                      return (
                        <Cell
                          key={column.key}
                          scope={column.rowHeader ? 'row' : undefined}
                          className={column.numeric ? 'num' : undefined}
                          data-label={
                            column.label ??
                            (typeof column.heading === 'string'
                              ? column.heading
                              : undefined)
                          }
                        >
                          {column.cell(row, index)}
                        </Cell>
                      );
                    })}
                    {details && (
                      <td className="ui-table-actions">
                        <button
                          className="ui-table-details"
                          type="button"
                          aria-expanded={open}
                          aria-controls={`${id}-${key}`}
                          aria-label={`Details for ${detailsLabel?.(row) ?? key}`}
                          onClick={() => toggleDetails(key)}
                        >
                          Details
                          <span aria-hidden="true">{open ? '▴' : '▾'}</span>
                        </button>
                      </td>
                    )}
                  </tr>
                  {details && open && (
                    <tr className="ui-table-details-row" id={`${id}-${key}`}>
                      <td colSpan={columnCount}>{details(row)}</td>
                    </tr>
                  )}
                </Fragment>
              );
            })
          )}
        </tbody>
        {footer && <tfoot>{footer}</tfoot>}
      </table>
    </div>
  );
}

export function LoadingRows({ columns = 5 }: { columns?: number }) {
  return (
    <>
      {[0, 1, 2].map((row) => (
        <tr className="ui-table-loading" key={row}>
          {Array.from({ length: columns }, (_, column) => (
            <td key={column}>
              <span />
            </td>
          ))}
        </tr>
      ))}
    </>
  );
}

/** Nothing to show, and what to do about it. */
export function EmptyState({
  title,
  children,
}: {
  title: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="ui-empty">
      <h2>{title}</h2>
      {children}
    </div>
  );
}
