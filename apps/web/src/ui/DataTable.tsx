import {
  Fragment,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
  type CSSProperties,
  type ReactNode,
  type Ref,
} from 'react';
import { Field } from './Field';
import { useMediaQuery } from './useMediaQuery';

export type SortDirection = 'asc' | 'desc';

export interface SortState<Key extends string = string> {
  key: Key;
  direction: SortDirection;
}

/** What a list says for ascending, then for descending. */
type SortWords = readonly [string, string];

export const SORT_WORDS = {
  text: ['A to Z', 'Z to A'],
  number: ['Smallest first', 'Largest first'],
  date: ['Oldest first', 'Newest first'],
} as const satisfies Record<string, SortWords>;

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
  /** For cards. Without it, by number or from A to Z. */
  sortWords?: SortWords;
  /** The cell that names the row. */
  rowHeader?: boolean;
  width?: string;
  /** Moves into Details while the table is wider than its card, and in cards. */
  foldable?: boolean;
}

/** How a table sits in its card. `cut` means more is hidden on the right. */
interface Fit {
  wide: boolean;
  cut: boolean;
  /** The card's width, for the details under a row. */
  view: number;
  /** The width the full table needs, while its foldable columns are away. */
  foldedAt: number | null;
}

/** Follows the real widths, so it is right after a resize and for new rows. */
function useFit(canFold: boolean) {
  const [fit, setFit] = useState<Fit>({
    wide: false,
    cut: false,
    view: 0,
    foldedAt: null,
  });
  const regionRef = useRef<HTMLDivElement | null>(null);

  const measure = useCallback(() => {
    const region = regionRef.current;
    if (!region) return;
    const { clientWidth: view, scrollWidth, scrollLeft } = region;
    const wide = scrollWidth - view > 1;
    setFit((current) => {
      const next: Fit = {
        wide,
        cut: wide && scrollLeft + view < scrollWidth - 1,
        view,
        foldedAt:
          current.foldedAt === null
            ? canFold && wide
              ? scrollWidth
              : null
            : view >= current.foldedAt
              ? null
              : current.foldedAt,
      };
      return (Object.keys(next) as (keyof Fit)[]).every(
        (key) => next[key] === current[key],
      )
        ? current
        : next;
    });
  }, [canFold]);

  useLayoutEffect(measure);

  const hasRegion = useCallback(
    (region: HTMLDivElement | null) => {
      regionRef.current = region;
      if (!region || typeof ResizeObserver === 'undefined') return;
      const observer = new ResizeObserver(measure);
      observer.observe(region);
      if (region.firstElementChild) observer.observe(region.firstElementChild);
      return () => {
        regionRef.current = null;
        observer.disconnect();
      };
    },
    [measure],
  );

  useEffect(() => {
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [measure]);

  return { fit, measure, regionRef: hasRegion };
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

/** Cards have no headings to press, so a phone sorts with two lists. */
function SortFields<Row, Key extends string>({
  columns,
  sort,
  onSort,
}: {
  columns: readonly Column<Row>[];
  sort: SortState<Key> | undefined;
  onSort: (sort: SortState<Key>) => void;
}) {
  const sorted = columns.find(({ key }) => key === sort?.key);
  const words =
    sorted?.sortWords ?? SORT_WORDS[sorted?.numeric ? 'number' : 'text'];
  return (
    <div className="ui-table-sort">
      <Field label="Sort by">
        {(control) => (
          <select
            {...control}
            value={sort?.key ?? ''}
            onChange={(event) => {
              const next = columns.find(({ key }) => key === event.target.value);
              if (!next) return;
              onSort({
                key: next.key as Key,
                direction: next.firstDirection ?? 'asc',
              });
            }}
          >
            {!sort && <option value="">Not sorted</option>}
            {columns.map((column) => (
              <option key={column.key} value={column.key}>
                {column.label ?? column.heading}
              </option>
            ))}
          </select>
        )}
      </Field>
      <Field label="Direction">
        {(control) => (
          <select
            {...control}
            value={sort?.direction ?? ''}
            disabled={!sort}
            onChange={(event) =>
              sort &&
              onSort({
                key: sort.key,
                direction: event.target.value as SortDirection,
              })
            }
          >
            <option value="asc">{words[0]}</option>
            <option value="desc">{words[1]}</option>
          </select>
        )}
      </Field>
    </div>
  );
}

/**
 * The one table. The page keeps the rows and the sort; the table shows them,
 * announces the sort, or shows `empty` when there are none.
 */
export function DataTable<Row, Key extends string = string>({
  label,
  columns: allColumns,
  rows,
  rowKey,
  sort,
  onSort,
  loading = false,
  empty,
  details: pageDetails,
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
  /** Each row becomes a card: on a phone, or already on an upright tablet. */
  stacked?: boolean | 'tablet';
  /**
   * Below this width the table scrolls sideways inside its card. Any table that
   * is wider than its card says so and keeps its last actions in view.
   */
  minWidth?: string;
  className?: string;
}) {
  const [openRows, setOpenRows] = useState<ReadonlySet<string>>(new Set());
  const id = useId();
  const isNarrow = useMediaQuery(
    stacked === 'tablet' ? '(max-width: 900px)' : '(max-width: 760px)',
  );
  const { fit, measure, regionRef } = useFit(
    allColumns.some((column) => column.foldable),
  );
  const isPhone = useMediaQuery('(max-width: 760px)');
  if (rows.length === 0 && !loading) return <>{empty}</>;
  const isCards = Boolean(stacked) && isNarrow;
  const folded =
    fit.foldedAt === null && !isCards
      ? []
      : allColumns.filter((column) => column.foldable);
  const columns = allColumns.filter((column) => !folded.includes(column));
  const details = (pageDetails || folded.length > 0) && ((row: Row) => (
    <>
      {folded.length > 0 && (
        <dl className="ui-facts">
          {folded.map((column) => (
            <div key={column.key}>
              <dt>{column.heading}</dt>
              <dd>{column.cell(row, rows.indexOf(row))}</dd>
            </div>
          ))}
        </dl>
      )}
      {pageDetails?.(row)}
    </>
  ));
  const sortable = columns.filter((column) => column.sortable);
  const hasSortFields =
    isCards && isPhone && onSort !== undefined && sortable.length > 0;
  // Cards are not laid out as a table, and a browser then forgets that it is
  // one. The roles keep it a table for a screen reader.
  const role = (name: string) => (isCards ? name : undefined);
  const columnCount = columns.length + (details ? 1 : 0);
  const fixedKey =
    !details && columns.at(-1)?.key === 'actions' ? 'actions' : undefined;
  const cellClass = (column: Column<Row>) =>
    [column.numeric && 'num', column.key === fixedKey && 'is-fixed']
      .filter(Boolean)
      .join(' ') || undefined;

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
    <div className="ui-table-frame">
      {hasSortFields && (
        <SortFields columns={sortable} sort={sort} onSort={onSort} />
      )}
      {fit.wide && (
        <p className="ui-table-hint">
          {fit.cut
            ? 'Swipe the table left to see more.'
            : 'End of the table. Swipe right to go back.'}
        </p>
      )}
      <div
        ref={regionRef}
        className={[
          'ui-table-region',
          fit.wide && 'is-wide',
          fit.cut && 'is-cut',
          (details || fixedKey) && 'has-fixed',
        ]
          .filter(Boolean)
          .join(' ')}
        onScroll={measure}
        {...(fit.wide && {
          role: 'region',
          tabIndex: 0,
          'aria-label': `${label}, scrolls sideways`,
          style: { '--ui-table-view': `${fit.view}px` } as CSSProperties,
        })}
      >
        <table
          role={role('table')}
          className={`ui-table${isCards ? ' is-stacked' : ''} ${className}`.trim()}
          style={
            minWidth && fit.foldedAt === null && !isCards
              ? { minWidth }
              : undefined
          }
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
          <thead role={role('rowgroup')}>
            <tr role={role('row')}>
              {columns.map((column) => {
                const direction =
                  sort?.key === column.key ? sort.direction : null;
                return (
                  <th
                    key={column.key}
                    role={role('columnheader')}
                    scope="col"
                    className={cellClass(column)}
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
                    {column.sortable && !hasSortFields ? (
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
                <th
                  role={role('columnheader')}
                  scope="col"
                  className="is-fixed"
                >
                  <span className="sr-only">Details</span>
                </th>
              )}
            </tr>
          </thead>
          <tbody role={role('rowgroup')}>
            {loading && rows.length === 0 ? (
              <LoadingRows columns={columnCount} />
            ) : (
              rows.map((row, index) => {
                const key = rowKey(row);
                const open = openRows.has(key);
                return (
                  <Fragment key={key}>
                    <tr role={role('row')} {...rowProps?.(row)}>
                      {columns.map((column) => {
                        const Cell = column.rowHeader ? 'th' : 'td';
                        return (
                          <Cell
                            key={column.key}
                            role={role(column.rowHeader ? 'rowheader' : 'cell')}
                            scope={column.rowHeader ? 'row' : undefined}
                            className={cellClass(column)}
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
                        <td
                          role={role('cell')}
                          className="ui-table-actions is-fixed"
                        >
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
                      <tr
                        role={role('row')}
                        className="ui-table-details-row"
                        id={`${id}-${key}`}
                      >
                        <td role={role('cell')} colSpan={columnCount}>
                          <div className="ui-table-details-body">
                            {details(row)}
                          </div>
                        </td>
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
  headingRef,
  children,
}: {
  title: ReactNode;
  /** For a page that moves the focus to this message. */
  headingRef?: Ref<HTMLHeadingElement>;
  children?: ReactNode;
}) {
  return (
    <div className="ui-empty">
      <h2 ref={headingRef} tabIndex={headingRef ? -1 : undefined}>
        {title}
      </h2>
      {children}
    </div>
  );
}
